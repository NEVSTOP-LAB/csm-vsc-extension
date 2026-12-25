import * as path from 'path';
import * as vscode from 'vscode';
import { normalizeRepoRelativePath } from './gitlabCatalogService';
import { CsmModuleEntry } from './types';

function sanitizeSegment(value: string): string {
	return value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'default';
}

async function ensureDir(dirUri: vscode.Uri): Promise<void> {
	await vscode.workspace.fs.createDirectory(dirUri);
}

export interface SaveReadmeOptions {
	scopeKey?: string;
	readmePath?: string;
	loadRelativeAsset?: (repoRelativePath: string) => Promise<Buffer | undefined>;
}

export class ReadmeAssetCache {
	constructor(private readonly storageRoot: vscode.Uri) { }

	public get rootUri(): vscode.Uri {
		return vscode.Uri.joinPath(this.storageRoot, 'module-manager-readme');
	}

	private getEntryDir(entry: CsmModuleEntry, scopeKey?: string): vscode.Uri {
		if (entry.provider === 'gitlab') {
			const scopeSegment = sanitizeSegment(scopeKey ?? entry.providerBaseUrl ?? 'gitlab');
			const projectSegment = sanitizeSegment(
				typeof entry.projectId === 'number' && entry.projectId > 0
					? `${entry.projectId}-${entry.name}`
					: `${entry.owner}-${entry.name}`,
			);
			const branchSegment = sanitizeSegment(entry.defaultBranch || 'HEAD');
			return vscode.Uri.joinPath(this.rootUri, 'gitlab', scopeSegment, projectSegment, branchSegment);
		}
		return vscode.Uri.joinPath(this.rootUri, sanitizeSegment(entry.owner), sanitizeSegment(entry.name));
	}

	public getMarkdownUri(entry: CsmModuleEntry, scopeKey?: string): vscode.Uri {
		return vscode.Uri.joinPath(this.getEntryDir(entry, scopeKey), 'README.md');
	}

	private getAssetsDir(entry: CsmModuleEntry, scopeKey?: string): vscode.Uri {
		return vscode.Uri.joinPath(this.getEntryDir(entry, scopeKey), 'assets');
	}

	/**
	 * 生成模块在 GitHub raw 上的基础 URL，用于将相对路径图片重写为绝对路径。
	 */
	private resolveGitHubBaseUrl(entry: CsmModuleEntry): string {
		return `https://raw.githubusercontent.com/${entry.owner}/${entry.name}/${entry.defaultBranch}/`;
	}

	/**
	 * 将 GitHub markdown 中的相对路径图片 URL 重写为 GitHub raw 绝对路径。
	 */
	private rewriteGitHubImageUrls(entry: CsmModuleEntry, markdown: string): string {
		const baseUrl = this.resolveGitHubBaseUrl(entry);

		let result = markdown.replace(
			/!\[([^\]]*)\]\(([^)]+)\)/g,
			(_match: string, alt: string, url: string) => {
				const trimmed = url.trim();
				if (/^https?:\/\//i.test(trimmed)) {
					return `![${alt}](${trimmed})`;
				}
				try {
					const resolved = new URL(trimmed, baseUrl).toString();
					return `![${alt}](${resolved})`;
				} catch {
					return `![${alt}](${trimmed})`;
				}
			},
		);

		result = result.replace(
			/<img\b([^>]*?)src\s*=\s*("([^"]*)"|'([^']*)')([^>]*)>/gi,
			(_match: string, before: string, _quoted: string, doubleSrc?: string, singleSrc?: string, after?: string) => {
				const src = (doubleSrc ?? singleSrc ?? '').trim();
				if (/^https?:\/\//i.test(src)) {
					return `<img${before}src="${src}"${after ?? ''}>`;
				}
				try {
					const resolved = new URL(src, baseUrl).toString();
					return `<img${before}src="${resolved}"${after ?? ''}>`;
				} catch {
					return `<img${before}src="${src}"${after ?? ''}>`;
				}
			},
		);

		return result;
	}

	/**
	 * 解析 GitLab README 中的仓库内相对图片，通过受控 API 下载到本地 assets/ 目录，
	 * 并将 Markdown 内的图片路径重写为本地相对路径，避免无鉴权裂图且绝不外泄 PAT。
	 */
	private async localizeGitLabImages(
		entry: CsmModuleEntry,
		markdown: string,
		options: SaveReadmeOptions,
	): Promise<string> {
		if (!options.loadRelativeAsset) {
			return markdown;
		}
		const readmeDir = options.readmePath && options.readmePath.includes('/')
			? path.posix.dirname(options.readmePath)
			: '';
		const rawTargets = new Set<string>();
		const mdImageRe = /!\[[^\]]*\]\(([^)]+)\)/g;
		let match: RegExpExecArray | null;
		while ((match = mdImageRe.exec(markdown)) !== null) {
			const rawTarget = match[1].trim().split(/\s+["']/)[0].trim();
			if (rawTarget && !/^(?:https?:|data:|mailto:|#)/i.test(rawTarget)) {
				rawTargets.add(rawTarget);
			}
		}
		const htmlImgRe = /<img\b[^>]*?src\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi;
		while ((match = htmlImgRe.exec(markdown)) !== null) {
			const rawTarget = (match[1] ?? match[2] ?? '').trim();
			if (rawTarget && !/^(?:https?:|data:|mailto:|#)/i.test(rawTarget)) {
				rawTargets.add(rawTarget);
			}
		}
		if (rawTargets.size === 0) {
			return markdown;
		}

		const assetsDir = this.getAssetsDir(entry, options.scopeKey);
		const localizedMap = new Map<string, string>();
		let index = 0;
		for (const rawTarget of rawTargets) {
			const repoPath = normalizeRepoRelativePath(rawTarget, readmeDir);
			if (!repoPath) {
				continue;
			}
			const bytes = await options.loadRelativeAsset(repoPath);
			if (!bytes) {
				continue;
			}
			await ensureDir(assetsDir);
			index += 1;
			const ext = path.posix.extname(repoPath);
			const base = sanitizeSegment(path.posix.basename(repoPath, ext));
			const localFileName = `${index}-${base}${ext}`;
			await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(assetsDir, localFileName), bytes);
			localizedMap.set(rawTarget, `./assets/${localFileName}`);
		}
		if (localizedMap.size === 0) {
			return markdown;
		}

		let rewritten = markdown.replace(
			/!\[([^\]]*)\]\(([^)]+)\)/g,
			(fullMatch: string, alt: string, urlPart: string) => {
				const rawTarget = urlPart.trim().split(/\s+["']/)[0].trim();
				const mapped = localizedMap.get(rawTarget);
				return mapped ? `![${alt}](${mapped})` : fullMatch;
			},
		);
		rewritten = rewritten.replace(
			/<img\b([^>]*?)src\s*=\s*("([^"]*)"|'([^']*)')([^>]*)>/gi,
			(fullMatch: string, before: string, _quoted: string, doubleSrc?: string, singleSrc?: string, after?: string) => {
				const rawTarget = (doubleSrc ?? singleSrc ?? '').trim();
				const mapped = localizedMap.get(rawTarget);
				return mapped ? `<img${before}src="${mapped}"${after ?? ''}>` : fullMatch;
			},
		);
		return rewritten;
	}

	public async saveMarkdown(entry: CsmModuleEntry, markdown: string, options: SaveReadmeOptions = {}): Promise<void> {
		const rewritten = entry.provider === 'gitlab'
			? await this.localizeGitLabImages(entry, markdown, options)
			: this.rewriteGitHubImageUrls(entry, markdown);
		const markdownUri = this.getMarkdownUri(entry, options.scopeKey);
		await ensureDir(this.getEntryDir(entry, options.scopeKey));
		await vscode.workspace.fs.writeFile(markdownUri, Buffer.from(rewritten, 'utf8'));
	}

	public async readMarkdown(entry: CsmModuleEntry, scopeKey?: string): Promise<string | undefined> {
		try {
			const bytes = await vscode.workspace.fs.readFile(this.getMarkdownUri(entry, scopeKey));
			return Buffer.from(bytes).toString('utf8');
		} catch {
			return undefined;
		}
	}

	public async clearGitLabCache(scopeKey?: string): Promise<void> {
		const targetUri = scopeKey
			? vscode.Uri.joinPath(this.rootUri, 'gitlab', sanitizeSegment(scopeKey))
			: vscode.Uri.joinPath(this.rootUri, 'gitlab');
		try {
			await vscode.workspace.fs.delete(targetUri, { recursive: true, useTrash: false });
		} catch {
			// 目录不存在或已清理时静默忽略。
		}
	}

}
