import { GITHUB } from './constants';
import { alignGitLabUrlToTarget, downloadGitLabAssetBuffer, gitLabBaseUrl, GitLabFailure, GitLabTarget, requestGitLabApi } from './gitlabIdentity';
import { extractLvVersionFromXml, extractVersionFromTopics, getLvVersionDisplay, parseDevEnvironmentFileName } from './labviewVersionDetector';
import { getLogger, Logger } from './logger';
import { CsmModuleEntry, ModuleBranchInfo, ModuleCommitInfo, ModuleRawVisibility, ModuleReleaseAssetInfo, ModuleReleaseInfo, ModuleTagInfo } from './types';

export interface GitLabGroupSummary {
	id: number;
	fullPath: string;
	fullName?: string;
}

export interface CreateGitLabProjectOptions {
	name: string;
	namespaceId?: number;
	description?: string;
	visibility: ModuleRawVisibility;
	topics: string[];
}

export interface CreatedGitLabProject {
	id: number;
	name: string;
	path: string;
	fullPath: string;
	owner: string;
	description: string;
	rawVisibility: ModuleRawVisibility;
	defaultBranch: string;
	repoUrl: string;
	httpCloneUrl: string;
	topics: string[];
	moduleEntry: CsmModuleEntry;
}

const MODULE_TOPIC = GITHUB.moduleTopic.toLowerCase();
const PER_PAGE = 100;
const MAX_PAGES = 50;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const CATALOG_TIMEOUT_MS = 15_000;

interface GitLabProjectPayload {
	id?: unknown;
	name?: unknown;
	path?: unknown;
	path_with_namespace?: unknown;
	web_url?: unknown;
	http_url_to_repo?: unknown;
	description?: unknown;
	visibility?: unknown;
	archived?: unknown;
	forked_from_project?: unknown;
	default_branch?: unknown;
	topics?: unknown;
	tag_list?: unknown;
	readme_url?: unknown;
	last_activity_at?: unknown;
	updated_at?: unknown;
	marked_for_deletion_on?: unknown;
	marked_for_deletion_at?: unknown;
	namespace?: {
		full_path?: unknown;
	} | null;
}

export class GitLabCatalogError extends Error {
	constructor(public readonly failure: GitLabFailure) {
		super(`GitLab catalog request failed: ${failure}`);
		this.name = 'GitLabCatalogError';
	}
}

function normalizeVisibility(raw: unknown): ModuleRawVisibility {
	if (raw === 'public' || raw === 'internal' || raw === 'private') {
		return raw;
	}
	return 'private';
}

function normalizeTopics(project: GitLabProjectPayload): string[] {
	const rawList = Array.isArray(project.topics) && project.topics.length > 0
		? project.topics
		: Array.isArray(project.tag_list)
			? project.tag_list
			: [];
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of rawList) {
		if (typeof item !== 'string') {
			continue;
		}
		const trimmed = item.trim();
		if (!trimmed) {
			continue;
		}
		const lower = trimmed.toLowerCase();
		if (!seen.has(lower)) {
			seen.add(lower);
			result.push(trimmed);
		}
	}
	return result;
}

/**
 * 从 GitLab 项目返回的 readme_url 中仅提取仓库内的相对文件路径提示，
 * 不信任或直接请求返回的外部网页 URL。
 */
export function extractGitLabReadmePath(readmeUrl: unknown, defaultBranch: string): string | undefined {
	if (typeof readmeUrl !== 'string' || !readmeUrl.trim()) {
		return undefined;
	}
	try {
		const parsed = new URL(readmeUrl);
		const pathname = decodeURIComponent(parsed.pathname);
		const branchMarker = `/-/blob/${defaultBranch}/`;
		const legacyMarker = `/blob/${defaultBranch}/`;
		const idx = pathname.indexOf(branchMarker);
		const rawRelative = idx >= 0
			? pathname.slice(idx + branchMarker.length)
			: (() => {
				const legacyIdx = pathname.indexOf(legacyMarker);
				return legacyIdx >= 0 ? pathname.slice(legacyIdx + legacyMarker.length) : undefined;
			})();
		return rawRelative ? normalizeRepoRelativePath(rawRelative) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * 规范化仓库内相对文件路径，拒绝绝对路径、控制字符或 .. 目录逃逸。
 */
export function normalizeRepoRelativePath(rawPath: string, baseDir = ''): string | undefined {
	const clean = rawPath.trim().replace(/\\/g, '/').split(/[?#]/, 1)[0];
	if (!clean || clean.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean) || /\p{Cc}/u.test(clean)) {
		return undefined;
	}
	const combined = baseDir ? `${baseDir.replace(/\/+$/, '')}/${clean}` : clean;
	const parts = combined.split('/');
	const resolved: string[] = [];
	for (const part of parts) {
		if (!part || part === '.') {
			continue;
		}
		if (part === '..') {
			if (resolved.length === 0) {
				return undefined;
			}
			resolved.pop();
			continue;
		}
		resolved.push(part);
	}
	return resolved.length > 0 ? resolved.join('/') : undefined;
}

function parseNextPageLink(linkHeader: string | string[] | undefined, expectedPrefix: string): string | undefined {
	const raw = Array.isArray(linkHeader) ? linkHeader.join(',') : linkHeader;
	if (!raw) {
		return undefined;
	}
	for (const part of raw.split(',')) {
		const match = part.trim().match(/^<([^>]+)>;\s*rel="next"/i);
		if (match && match[1].startsWith(expectedPrefix)) {
			return match[1];
		}
	}
	return undefined;
}

export function mapGitLabProjectToModuleEntry(project: GitLabProjectPayload, baseUrl: string): CsmModuleEntry | undefined {
	if (typeof project.id !== 'number' || !Number.isSafeInteger(project.id) || project.id <= 0) {
		return undefined;
	}
	if (project.marked_for_deletion_on || project.marked_for_deletion_at) {
		return undefined;
	}
	const topics = normalizeTopics(project);
	if (!topics.some((topic) => topic.toLowerCase() === MODULE_TOPIC)) {
		return undefined;
	}
	const pathWithNamespace = typeof project.path_with_namespace === 'string' ? project.path_with_namespace.trim().replace(/^\/+|\/+$/g, '') : '';
	const slug = typeof project.path === 'string' && project.path.trim()
		? project.path.trim()
		: pathWithNamespace.split('/').pop() ?? '';
	const namespacePath = project.namespace && typeof project.namespace.full_path === 'string' && project.namespace.full_path.trim()
		? project.namespace.full_path.trim()
		: pathWithNamespace.includes('/')
			? pathWithNamespace.slice(0, pathWithNamespace.lastIndexOf('/'))
			: '';
	if (!slug || !namespacePath) {
		return undefined;
	}
	const defaultBranch = typeof project.default_branch === 'string' && project.default_branch.trim()
		? project.default_branch.trim()
		: 'main';
	const rawVisibility = normalizeVisibility(project.visibility);
	const fullRepoPath = pathWithNamespace || `${namespacePath}/${slug}`;
	const lastActivity = typeof project.last_activity_at === 'string' ? project.last_activity_at : undefined;
	const updatedAt = typeof project.updated_at === 'string' ? project.updated_at : lastActivity;
	return {
		id: project.id,
		projectId: project.id,
		provider: 'gitlab',
		providerBaseUrl: baseUrl,
		owner: namespacePath,
		name: slug,
		description: typeof project.description === 'string' ? project.description : '',
		topics,
		rawVisibility,
		visibility: rawVisibility === 'public' ? 'public' : 'private',
		archived: Boolean(project.archived),
		fork: Boolean(project.forked_from_project),
		pushedAt: lastActivity,
		updatedAt,
		defaultBranch,
		repoUrl: `${baseUrl}/${fullRepoPath}`,
		readmePath: extractGitLabReadmePath(project.readme_url, defaultBranch),
		labviewVersion: extractVersionFromTopics(topics),
	};
}

export class GitLabCatalogService {
	constructor(
		private readonly logger: Logger = getLogger(),
		private readonly requestApi = requestGitLabApi,
	) { }

	public async fetchModules(
		target: GitLabTarget,
		token: string,
		options: { onProgress?: (fetched: number) => void } = {},
	): Promise<CsmModuleEntry[]> {
		const baseUrl = gitLabBaseUrl(target);
		const apiPrefix = `${baseUrl}/api/v4/`;
		const modules: CsmModuleEntry[] = [];
		const seenIds = new Set<number>();
		let nextUrl: string | undefined = `/api/v4/projects?topic=${encodeURIComponent(MODULE_TOPIC)}&per_page=${PER_PAGE}&simple=false&page=1`;

		for (let pageCount = 0; nextUrl && pageCount < MAX_PAGES; pageCount++) {
			const response = await this.requestApi(target, nextUrl, token, {
				maxBytes: MAX_JSON_BYTES,
				timeoutMs: CATALOG_TIMEOUT_MS,
			});
			if (!response.ok) {
				const failure: GitLabFailure = response.failure === 'notFound' ? 'response' : response.failure;
				this.logger.warn(`GitLab catalog request failed: ${failure}`);
				throw new GitLabCatalogError(failure);
			}

			let items: unknown;
			try {
				items = JSON.parse(response.body.toString('utf8'));
			} catch {
				throw new GitLabCatalogError('response');
			}
			if (!Array.isArray(items)) {
				throw new GitLabCatalogError('response');
			}

			for (const rawItem of items) {
				if (rawItem && typeof rawItem === 'object') {
					const mapped = mapGitLabProjectToModuleEntry(rawItem as GitLabProjectPayload, baseUrl);
					if (mapped && !seenIds.has(mapped.id)) {
						seenIds.add(mapped.id);
						modules.push(mapped);
					}
				}
			}
			options.onProgress?.(modules.length);

			const nextPageHeader = response.headers['x-next-page'];
			const nextPageValue = Array.isArray(nextPageHeader) ? nextPageHeader[0] : nextPageHeader;
			const nextPageNum = nextPageValue && /^[1-9]\d*$/.test(nextPageValue.trim())
				? Number(nextPageValue.trim())
				: undefined;
			if (nextPageNum && nextPageNum > pageCount + 1) {
				nextUrl = `/api/v4/projects?topic=${encodeURIComponent(MODULE_TOPIC)}&per_page=${PER_PAGE}&simple=false&page=${nextPageNum}`;
			} else {
				nextUrl = parseNextPageLink(response.headers.link, apiPrefix);
			}
		}

		if (modules.length > 0) {
			const starredIds = await this.fetchStarredProjectIds(target, token, apiPrefix);
			if (starredIds) {
				for (const mod of modules) {
					mod.starred = starredIds.has(mod.id);
				}
			}
		}

		return modules;
	}

	private async fetchStarredProjectIds(
		target: GitLabTarget,
		token: string,
		apiPrefix: string,
	): Promise<Set<number> | undefined> {
		const starredIds = new Set<number>();
		let nextUrl: string | undefined = `/api/v4/projects?starred=true&topic=${encodeURIComponent(MODULE_TOPIC)}&simple=true&per_page=${PER_PAGE}&page=1`;
		for (let page = 0; nextUrl && page < 20; page++) {
			const response = await this.requestApi(target, nextUrl, token, {
				maxBytes: MAX_JSON_BYTES,
				timeoutMs: CATALOG_TIMEOUT_MS,
			});
			if (!response.ok) {
				this.logger.warn(`GitLab starred projects lookup skipped: ${response.failure}`);
				return undefined;
			}
			try {
				const items: unknown = JSON.parse(response.body.toString('utf8'));
				if (!Array.isArray(items)) {
					return undefined;
				}
				for (const item of items) {
					if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'number') {
						starredIds.add(item.id);
					}
				}
			} catch {
				return undefined;
			}
			const nextPageHeader = response.headers['x-next-page'];
			const nextPageValue = Array.isArray(nextPageHeader) ? nextPageHeader[0] : nextPageHeader;
			const nextPageNum = nextPageValue && /^[1-9]\d*$/.test(nextPageValue.trim())
				? Number(nextPageValue.trim())
				: undefined;
			if (nextPageNum && nextPageNum > page + 1) {
				nextUrl = `/api/v4/projects?starred=true&topic=${encodeURIComponent(MODULE_TOPIC)}&simple=true&per_page=${PER_PAGE}&page=${nextPageNum}`;
			} else {
				nextUrl = parseNextPageLink(response.headers.link, apiPrefix);
			}
		}
		return starredIds;
	}

	public async setProjectStarred(
		target: GitLabTarget,
		token: string,
		entry: Pick<CsmModuleEntry, 'projectId' | 'owner' | 'name'>,
		starred: boolean,
	): Promise<void> {
		const projectId = this.resolveProjectIdentifier(entry as CsmModuleEntry);
		const action = starred ? 'star' : 'unstar';
		const response = await this.requestApi(target, `/api/v4/projects/${projectId}/${action}`, token, {
			method: 'POST',
			maxBytes: MAX_JSON_BYTES,
			timeoutMs: CATALOG_TIMEOUT_MS,
		});
		if (!response.ok) {
			const failure: GitLabFailure = response.failure === 'notFound' ? 'response' : response.failure;
			throw new GitLabCatalogError(failure);
		}
	}

	public async fetchBranches(
		target: GitLabTarget,
		token: string,
		owner: string,
		repo: string,
		perPage = 100,
	): Promise<ModuleBranchInfo[]> {
		const projectId = encodeURIComponent(`${owner}/${repo}`);
		const response = await this.requestApi(
			target,
			`/api/v4/projects/${projectId}/repository/branches?per_page=${perPage}`,
			token,
			{ maxBytes: MAX_JSON_BYTES, timeoutMs: CATALOG_TIMEOUT_MS },
		);
		if (!response.ok) {
			throw new GitLabCatalogError(response.failure === 'notFound' ? 'response' : response.failure);
		}
		const items: unknown = JSON.parse(response.body.toString('utf8'));
		if (!Array.isArray(items)) {
			throw new GitLabCatalogError('response');
		}
		const branches: ModuleBranchInfo[] = [];
		for (const item of items) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			const rec = item as { name?: unknown; commit?: { id?: unknown } | null };
			if (typeof rec.name === 'string' && rec.name) {
				branches.push({
					name: rec.name,
					sha: typeof rec.commit?.id === 'string' ? rec.commit.id : '',
				});
			}
		}
		return branches;
	}

	public async fetchTags(
		target: GitLabTarget,
		token: string,
		owner: string,
		repo: string,
		perPage = 20,
	): Promise<ModuleTagInfo[]> {
		const projectId = encodeURIComponent(`${owner}/${repo}`);
		const response = await this.requestApi(
			target,
			`/api/v4/projects/${projectId}/repository/tags?per_page=${perPage}`,
			token,
			{ maxBytes: MAX_JSON_BYTES, timeoutMs: CATALOG_TIMEOUT_MS },
		);
		if (!response.ok) {
			throw new GitLabCatalogError(response.failure === 'notFound' ? 'response' : response.failure);
		}
		const items: unknown = JSON.parse(response.body.toString('utf8'));
		if (!Array.isArray(items)) {
			throw new GitLabCatalogError('response');
		}
		const tags: ModuleTagInfo[] = [];
		for (const item of items) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			const rec = item as { name?: unknown; target?: unknown; commit?: { id?: unknown; committed_date?: unknown } | null };
			if (typeof rec.name === 'string' && rec.name) {
				const sha = typeof rec.commit?.id === 'string'
					? rec.commit.id
					: typeof rec.target === 'string' ? rec.target : '';
				tags.push({
					name: rec.name,
					sha,
					date: typeof rec.commit?.committed_date === 'string' ? rec.commit.committed_date : undefined,
				});
			}
		}
		return tags;
	}

	public async fetchCommits(
		target: GitLabTarget,
		token: string,
		owner: string,
		repo: string,
		branch: string,
		perPage = 20,
	): Promise<ModuleCommitInfo[]> {
		const projectId = encodeURIComponent(`${owner}/${repo}`);
		const response = await this.requestApi(
			target,
			`/api/v4/projects/${projectId}/repository/commits?ref_name=${encodeURIComponent(branch)}&per_page=${perPage}`,
			token,
			{ maxBytes: MAX_JSON_BYTES, timeoutMs: CATALOG_TIMEOUT_MS },
		);
		if (!response.ok) {
			throw new GitLabCatalogError(response.failure === 'notFound' ? 'response' : response.failure);
		}
		const items: unknown = JSON.parse(response.body.toString('utf8'));
		if (!Array.isArray(items)) {
			throw new GitLabCatalogError('response');
		}
		const commits: ModuleCommitInfo[] = [];
		for (const item of items) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			const rec = item as { id?: unknown; title?: unknown; message?: unknown; authored_date?: unknown; committed_date?: unknown };
			if (typeof rec.id === 'string' && rec.id) {
				const rawMsg = typeof rec.title === 'string' && rec.title
					? rec.title
					: typeof rec.message === 'string' ? rec.message.split(/\r?\n/)[0] : '';
				commits.push({
					sha: rec.id,
					message: rawMsg ?? '',
					date: typeof rec.authored_date === 'string'
						? rec.authored_date
						: typeof rec.committed_date === 'string' ? rec.committed_date : undefined,
				});
			}
		}
		return commits;
	}

	public async fetchCommit(
		target: GitLabTarget,
		token: string,
		owner: string,
		repo: string,
		sha: string,
	): Promise<{ commitInfo?: string; date?: string }> {
		const projectId = encodeURIComponent(`${owner}/${repo}`);
		const response = await this.requestApi(
			target,
			`/api/v4/projects/${projectId}/repository/commits/${encodeURIComponent(sha)}`,
			token,
			{ maxBytes: MAX_JSON_BYTES, timeoutMs: CATALOG_TIMEOUT_MS },
		);
		if (!response.ok) {
			throw new GitLabCatalogError(response.failure === 'notFound' ? 'response' : response.failure);
		}
		const rec = JSON.parse(response.body.toString('utf8')) as {
			id?: unknown;
			title?: unknown;
			message?: unknown;
			authored_date?: unknown;
			committed_date?: unknown;
		};
		if (typeof rec?.id !== 'string' || !rec.id) {
			return {};
		}
		const msg = typeof rec.title === 'string' && rec.title
			? rec.title
			: typeof rec.message === 'string' ? rec.message.split(/\r?\n/)[0] : undefined;
		const date = typeof rec.authored_date === 'string'
			? rec.authored_date
			: typeof rec.committed_date === 'string' ? rec.committed_date : undefined;
		return { commitInfo: msg || undefined, date };
	}

	public async fetchReleases(
		target: GitLabTarget,
		token: string,
		owner: string,
		repo: string,
		perPage = 20,
	): Promise<ModuleReleaseInfo[]> {
		const projectId = encodeURIComponent(`${owner}/${repo}`);
		const baseUrl = gitLabBaseUrl(target);
		const response = await this.requestApi(
			target,
			`/api/v4/projects/${projectId}/releases?per_page=${perPage}`,
			token,
			{ maxBytes: MAX_JSON_BYTES, timeoutMs: CATALOG_TIMEOUT_MS },
		);
		if (!response.ok) {
			if (response.failure === 'notFound') {
				return [];
			}
			throw new GitLabCatalogError(response.failure);
		}
		const items: unknown = JSON.parse(response.body.toString('utf8'));
		if (!Array.isArray(items)) {
			throw new GitLabCatalogError('response');
		}
		const releases: ModuleReleaseInfo[] = [];
		for (const item of items) {
			if (!item || typeof item !== 'object') {
				continue;
			}
			const rec = item as {
				name?: unknown;
				tag_name?: unknown;
				released_at?: unknown;
				created_at?: unknown;
				assets?: {
					links?: Array<{ name?: unknown; direct_asset_url?: unknown; url?: unknown }>;
				} | null;
			};
			if (typeof rec.tag_name !== 'string' || !rec.tag_name) {
				continue;
			}
			const links = Array.isArray(rec.assets?.links) ? rec.assets!.links : [];
			const assets: ModuleReleaseAssetInfo[] = [];
			for (const link of links) {
				const linkName = typeof link?.name === 'string' ? link.name.trim() : '';
				const rawUrl = typeof link?.direct_asset_url === 'string' && link.direct_asset_url.trim()
					? link.direct_asset_url.trim()
					: typeof link?.url === 'string' ? link.url.trim() : '';
				if (!linkName || !rawUrl || /source\s*code/i.test(linkName)) {
					continue;
				}
				assets.push({
					name: linkName,
					browserDownloadUrl: rawUrl,
					provider: 'gitlab',
					providerBaseUrl: baseUrl,
				});
			}
			releases.push({
				name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : rec.tag_name,
				tagName: rec.tag_name,
				publishedAt: typeof rec.released_at === 'string'
					? rec.released_at
					: typeof rec.created_at === 'string' ? rec.created_at : undefined,
				assets,
			});
		}
		return releases;
	}

	public async downloadReleaseAsset(
		target: GitLabTarget,
		token: string | undefined,
		asset: ModuleReleaseAssetInfo,
	): Promise<Buffer> {
		return downloadGitLabAssetBuffer(target, asset.browserDownloadUrl, token, {
			assetName: asset.name,
		});
	}

	private resolveProjectIdentifier(entry: CsmModuleEntry): string {
		if (typeof entry.projectId === 'number' && Number.isSafeInteger(entry.projectId) && entry.projectId > 0) {
			return String(entry.projectId);
		}
		return encodeURIComponent(`${entry.owner}/${entry.name}`);
	}

	public async fetchReadme(
		target: GitLabTarget,
		token: string,
		entry: CsmModuleEntry,
	): Promise<{ markdown: string; readmePath: string }> {
		const candidates = Array.from(new Set(
			[entry.readmePath, 'README.md', 'readme.md', 'Readme.md']
				.map((item) => (item ? normalizeRepoRelativePath(item) : undefined))
				.filter((item): item is string => Boolean(item)),
		));
		const projectId = this.resolveProjectIdentifier(entry);
		const ref = entry.defaultBranch || 'HEAD';

		for (const candidate of candidates) {
			const apiPath = `/api/v4/projects/${projectId}/repository/files/${encodeURIComponent(candidate)}/raw?ref=${encodeURIComponent(ref)}`;
			const response = await this.requestApi(target, apiPath, token, {
				accept: 'text/plain, */*',
				maxBytes: MAX_FILE_BYTES,
				timeoutMs: CATALOG_TIMEOUT_MS,
			});
			if (response.ok) {
				return {
					markdown: response.body.toString('utf8'),
					readmePath: candidate,
				};
			}
			if (response.failure === 'notFound') {
				continue;
			}
			throw new GitLabCatalogError(response.failure);
		}

		return { markdown: '', readmePath: 'README.md' };
	}

	public async fetchRepositoryFile(
		target: GitLabTarget,
		token: string,
		entry: CsmModuleEntry,
		repoRelativePath: string,
	): Promise<Buffer | undefined> {
		const normalized = normalizeRepoRelativePath(repoRelativePath);
		if (!normalized) {
			return undefined;
		}
		const projectId = this.resolveProjectIdentifier(entry);
		const ref = entry.defaultBranch || 'HEAD';
		const apiPath = `/api/v4/projects/${projectId}/repository/files/${encodeURIComponent(normalized)}/raw?ref=${encodeURIComponent(ref)}`;
		const response = await this.requestApi(target, apiPath, token, {
			accept: '*/*',
			maxBytes: MAX_FILE_BYTES,
			timeoutMs: CATALOG_TIMEOUT_MS,
		});
		if (!response.ok) {
			this.logger.warn(`GitLab repository asset "${normalized}" could not be loaded: ${response.failure}`);
			return undefined;
		}
		return response.body;
	}

	/**
	 * 通过 GitLab Repository Tree 与 Raw 文件接口检测远程仓库的 LabVIEW 开发版本。
	 *
	 * 检测优先级与 GitHub detectRemoteLabviewVersion 一致：
	 * 1. 仓库根目录的 "DEV ENVIRONMENT*" 标记文件
	 * 2. 仓库中的 .lvproj 文件（读取 LVVersion 属性）
	 * 3. 仓库中的 .lvlib 文件（读取 LVVersion 属性）
	 */
	public async detectRemoteLabviewVersion(
		target: GitLabTarget,
		token: string,
		entry: Pick<CsmModuleEntry, 'projectId' | 'owner' | 'name' | 'defaultBranch'>,
	): Promise<string | undefined> {
		try {
			const projectId = this.resolveProjectIdentifier(entry as CsmModuleEntry);
			const ref = entry.defaultBranch || 'HEAD';
			const apiPrefix = `${gitLabBaseUrl(target)}/api/v4/`;
			const treeItems: Array<{ name: string; path: string; type: string }> = [];
			let nextUrl: string | undefined = `/api/v4/projects/${projectId}/repository/tree?ref=${encodeURIComponent(ref)}&recursive=true&per_page=${PER_PAGE}&page=1`;

			for (let page = 0; nextUrl && page < 10; page++) {
				const response = await this.requestApi(target, nextUrl, token, {
					maxBytes: MAX_JSON_BYTES,
					timeoutMs: CATALOG_TIMEOUT_MS,
				});
				if (!response.ok) {
					return undefined;
				}
				const rawList: unknown = JSON.parse(response.body.toString('utf8'));
				if (!Array.isArray(rawList)) {
					return undefined;
				}
				for (const item of rawList) {
					if (!item || typeof item !== 'object') {
						continue;
					}
					const rec = item as { name?: unknown; path?: unknown; type?: unknown };
					if (typeof rec.name === 'string' && typeof rec.path === 'string' && typeof rec.type === 'string') {
						treeItems.push({ name: rec.name, path: rec.path, type: rec.type });
					}
				}
				const nextPageHeader = response.headers['x-next-page'];
				const nextPageValue = Array.isArray(nextPageHeader) ? nextPageHeader[0] : nextPageHeader;
				const nextPageNum = nextPageValue && /^[1-9]\d*$/.test(nextPageValue.trim())
					? Number(nextPageValue.trim())
					: undefined;
				if (nextPageNum && nextPageNum > page + 1) {
					nextUrl = `/api/v4/projects/${projectId}/repository/tree?ref=${encodeURIComponent(ref)}&recursive=true&per_page=${PER_PAGE}&page=${nextPageNum}`;
				} else {
					nextUrl = parseNextPageLink(response.headers.link, apiPrefix);
				}
			}

			// 步骤 1：根目录 DEV ENVIRONMENT* 标记文件
			for (const item of treeItems) {
				if (item.type === 'blob' && !item.path.includes('/') && item.name.startsWith('DEV ENVIRONMENT')) {
					const display = parseDevEnvironmentFileName(item.name);
					if (display) {
						this.logger.info(`Remote GitLab LV version detected from DEV ENVIRONMENT for ${entry.owner}/${entry.name}: ${display}`);
						return display;
					}
				}
			}

			// 步骤 2：优先检查 .lvproj
			const lvprojEntry = treeItems.find((item) => item.type === 'blob' && /\.lvproj$/i.test(item.path));
			if (lvprojEntry) {
				const buf = await this.fetchRepositoryFile(target, token, entry as CsmModuleEntry, lvprojEntry.path);
				if (buf) {
					const hex = extractLvVersionFromXml(buf.toString('utf8'));
					const display = hex ? getLvVersionDisplay(hex) : undefined;
					if (display) {
						this.logger.info(`Remote GitLab LV version detected from .lvproj for ${entry.owner}/${entry.name}: ${display}`);
						return display;
					}
				}
			}

			// 步骤 3：回退到 .lvlib
			const lvlibEntry = treeItems.find((item) => item.type === 'blob' && /\.lvlib$/i.test(item.path));
			if (lvlibEntry) {
				const buf = await this.fetchRepositoryFile(target, token, entry as CsmModuleEntry, lvlibEntry.path);
				if (buf) {
					const hex = extractLvVersionFromXml(buf.toString('utf8'));
					const display = hex ? getLvVersionDisplay(hex) : undefined;
					if (display) {
						this.logger.info(`Remote GitLab LV version detected from .lvlib for ${entry.owner}/${entry.name}: ${display}`);
						return display;
					}
				}
			}

			return undefined;
		} catch (error) {
			this.logger.warn(`Failed to detect remote GitLab LV version for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
			return undefined;
		}
	}

	/**
	 * 拉取当前 GitLab 账号具备建仓权限（min_access_level=30 Developer 及以上）的群组与多级子群组列表。
	 */
	public async fetchCreatableGroups(
		target: GitLabTarget,
		token: string,
	): Promise<GitLabGroupSummary[]> {
		const apiPrefix = `${gitLabBaseUrl(target)}/api/v4/`;
		const groups: GitLabGroupSummary[] = [];
		const seenIds = new Set<number>();
		let nextUrl: string | undefined = `/api/v4/groups?min_access_level=30&top_level_only=false&per_page=${PER_PAGE}&page=1`;

		for (let page = 0; nextUrl && page < 10; page++) {
			const response = await this.requestApi(target, nextUrl, token, {
				maxBytes: MAX_JSON_BYTES,
				timeoutMs: CATALOG_TIMEOUT_MS,
			});
			if (!response.ok) {
				throw new GitLabCatalogError(response.failure === 'notFound' ? 'response' : response.failure);
			}
			let items: unknown;
			try {
				items = JSON.parse(response.body.toString('utf8'));
			} catch {
				throw new GitLabCatalogError('response');
			}
			if (!Array.isArray(items)) {
				throw new GitLabCatalogError('response');
			}
			for (const item of items) {
				if (!item || typeof item !== 'object') {
					continue;
				}
				const rec = item as { id?: unknown; full_path?: unknown; full_name?: unknown; name?: unknown };
				const fullPath = typeof rec.full_path === 'string' ? rec.full_path.trim().replace(/^\/+|\/+$/g, '') : '';
				if (typeof rec.id === 'number' && Number.isSafeInteger(rec.id) && rec.id > 0 && fullPath && !seenIds.has(rec.id)) {
					seenIds.add(rec.id);
					groups.push({
						id: rec.id,
						fullPath,
						fullName: typeof rec.full_name === 'string' && rec.full_name.trim()
							? rec.full_name.trim()
							: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : undefined,
					});
				}
			}
			const nextPageHeader = response.headers['x-next-page'];
			const nextPageValue = Array.isArray(nextPageHeader) ? nextPageHeader[0] : nextPageHeader;
			const nextPageNum = nextPageValue && /^[1-9]\d*$/.test(nextPageValue.trim())
				? Number(nextPageValue.trim())
				: undefined;
			if (nextPageNum && nextPageNum > page + 1) {
				nextUrl = `/api/v4/groups?min_access_level=30&top_level_only=false&per_page=${PER_PAGE}&page=${nextPageNum}`;
			} else {
				nextUrl = parseNextPageLink(response.headers.link, apiPrefix);
			}
		}

		return groups.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
	}

	/**
	 * 在目标 GitLab 实例创建新项目，并对返回的仓库地址执行同主机端口/子路径对齐。
	 */
	public async createProject(
		target: GitLabTarget,
		token: string,
		options: CreateGitLabProjectOptions,
	): Promise<CreatedGitLabProject> {
		const baseUrl = gitLabBaseUrl(target);
		const trimmedName = options.name.trim();
		const body: Record<string, unknown> = {
			name: trimmedName,
			path: trimmedName,
			description: options.description?.trim() ?? '',
			visibility: options.visibility,
			topics: options.topics,
			initialize_with_readme: false,
		};
		if (typeof options.namespaceId === 'number' && Number.isSafeInteger(options.namespaceId) && options.namespaceId > 0) {
			body.namespace_id = options.namespaceId;
		}

		const response = await this.requestApi(target, '/api/v4/projects', token, {
			method: 'POST',
			jsonBody: body,
			maxBytes: MAX_JSON_BYTES,
			timeoutMs: CATALOG_TIMEOUT_MS,
		});
		if (!response.ok) {
			throw new GitLabCatalogError(response.failure === 'notFound' ? 'response' : response.failure);
		}

		let project: GitLabProjectPayload;
		try {
			project = JSON.parse(response.body.toString('utf8')) as GitLabProjectPayload;
		} catch {
			throw new GitLabCatalogError('response');
		}
		if (typeof project?.id !== 'number' || !Number.isSafeInteger(project.id) || project.id <= 0) {
			throw new GitLabCatalogError('response');
		}

		let resolvedTopics = normalizeTopics(project);
		if (options.topics.length > 0) {
			const lowerResolved = new Set(resolvedTopics.map((item) => item.toLowerCase()));
			const missingTopic = options.topics.some((item) => !lowerResolved.has(item.toLowerCase()));
			if (missingTopic) {
				const putRes = await this.requestApi(target, `/api/v4/projects/${project.id}`, token, {
					method: 'PUT',
					jsonBody: { topics: options.topics, tag_list: options.topics },
					maxBytes: MAX_JSON_BYTES,
					timeoutMs: CATALOG_TIMEOUT_MS,
				});
				if (putRes.ok) {
					try {
						const updated = JSON.parse(putRes.body.toString('utf8')) as GitLabProjectPayload;
						const updatedTopics = normalizeTopics(updated);
						if (updatedTopics.length > 0) {
							resolvedTopics = updatedTopics;
						}
					} catch {
						resolvedTopics = [...options.topics];
					}
				}
			}
		}

		const pathWithNamespace = typeof project.path_with_namespace === 'string'
			? project.path_with_namespace.trim().replace(/^\/+|\/+$/g, '')
			: '';
		const slug = typeof project.path === 'string' && project.path.trim()
			? project.path.trim()
			: pathWithNamespace.split('/').pop() || trimmedName;
		const owner = project.namespace && typeof project.namespace.full_path === 'string' && project.namespace.full_path.trim()
			? project.namespace.full_path.trim().replace(/^\/+|\/+$/g, '')
			: pathWithNamespace.includes('/')
				? pathWithNamespace.slice(0, pathWithNamespace.lastIndexOf('/'))
				: '';
		if (!slug || !owner) {
			throw new GitLabCatalogError('response');
		}
		const fullPath = pathWithNamespace || `${owner}/${slug}`;
		const defaultBranch = typeof project.default_branch === 'string' && project.default_branch.trim()
			? project.default_branch.trim()
			: 'main';
		const rawVisibility = normalizeVisibility(project.visibility ?? options.visibility);
		const description = typeof project.description === 'string' ? project.description : (options.description?.trim() ?? '');
		const repoUrl = `${baseUrl}/${fullPath}`;
		const rawCloneUrl = typeof project.http_url_to_repo === 'string' && project.http_url_to_repo.trim()
			? alignGitLabUrlToTarget(project.http_url_to_repo.trim(), target)
			: `${repoUrl}.git`;
		const httpCloneUrl = rawCloneUrl.startsWith(baseUrl) ? rawCloneUrl : `${repoUrl}.git`;

		const moduleEntry: CsmModuleEntry = {
			id: project.id,
			projectId: project.id,
			provider: 'gitlab',
			providerBaseUrl: baseUrl,
			owner,
			name: slug,
			description,
			topics: resolvedTopics,
			rawVisibility,
			visibility: rawVisibility === 'public' ? 'public' : 'private',
			archived: false,
			fork: false,
			defaultBranch,
			repoUrl,
			labviewVersion: extractVersionFromTopics(resolvedTopics),
		};

		return {
			id: project.id,
			name: typeof project.name === 'string' && project.name.trim() ? project.name.trim() : trimmedName,
			path: slug,
			fullPath,
			owner,
			description,
			rawVisibility,
			defaultBranch,
			repoUrl,
			httpCloneUrl,
			topics: resolvedTopics,
			moduleEntry,
		};
	}
}
