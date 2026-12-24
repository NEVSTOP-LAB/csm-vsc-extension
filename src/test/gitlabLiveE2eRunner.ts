import * as assert from 'assert';
import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { GitService } from '../modules/gitService';
import { GitLabAuthService } from '../modules/gitlabAuthService';
import { GitLabCatalogError, GitLabCatalogService } from '../modules/gitlabCatalogService';
import { gitLabBaseUrl, GITLAB_PUBLIC_URL, GitLabTarget, normalizeGitLabLocalUrl, verifyGitLabIdentity } from '../modules/gitlabIdentity';
import { renderModuleSidebarHtml } from '../modules/moduleSidebarHtml';
import { ReadmeAssetCache } from '../modules/readmeAssetCache';
import { openBuiltinReadmePreview } from '../modules/readmePreviewService';
import { DEFAULT_MODULE_SORT_STATE } from '../modules/sort';
import { WorkspaceModuleService } from '../modules/workspaceModuleService';

interface StepRecord {
	step: string;
	status: 'passed' | 'skipped' | 'scope_blocked' | 'failed';
	durationMs: number;
	details?: Record<string, unknown>;
	error?: string;
}

interface E2eReport {
	startedAt: string;
	finishedAt?: string;
	instanceUrl: string;
	account?: string;
	overallSuccess: boolean;
	steps: StepRecord[];
}

function scrubSecret(input: string, secret: string): string {
	if (!secret) {
		return input;
	}
	return input.split(secret).join('[REDACTED_PAT]');
}

function resolveTarget(rawUrl: string): GitLabTarget {
	const trimmed = rawUrl.trim().replace(/\/+$/, '');
	if (trimmed.toLowerCase() === GITLAB_PUBLIC_URL) {
		return { kind: 'public' };
	}
	const normalized = normalizeGitLabLocalUrl(trimmed);
	if (!normalized) {
		throw new Error(`Invalid local GitLab HTTP base URL: ${trimmed}`);
	}
	return { kind: 'local-http', baseUrl: normalized, confirmed: true };
}

function createMemorySecrets(): Pick<vscode.SecretStorage, 'get' | 'store' | 'delete'> {
	const map = new Map<string, string>();
	return {
		get: async (key: string) => map.get(key),
		store: async (key: string, val: string) => { map.set(key, val); },
		delete: async (key: string) => { map.delete(key); },
	};
}

export async function run(): Promise<void> {
	const rawUrl = (process.env.CSM_E2E_GITLAB_URL ?? '').trim();
	const token = (process.env.CSM_E2E_GITLAB_PAT ?? '').trim();
	const reportPath = (process.env.CSM_E2E_REPORT_PATH ?? '').trim();
	const allowStarTest = process.env.CSM_E2E_TEST_STAR !== '0';
	const allowCreateRepo = process.env.CSM_E2E_ALLOW_CREATE_REPO === '1';

	if (!rawUrl || !token) {
		throw new Error('Missing CSM_E2E_GITLAB_URL or CSM_E2E_GITLAB_PAT in .tmp/gitlab-e2e.env');
	}

	const target = resolveTarget(rawUrl);
	const baseUrl = gitLabBaseUrl(target);
	const report: E2eReport = {
		startedAt: new Date().toISOString(),
		instanceUrl: baseUrl,
		overallSuccess: false,
		steps: [],
	};

	const runStep = async <T>(
		step: string,
		fn: () => Promise<{ status?: StepRecord['status']; details?: Record<string, unknown>; value?: T }>,
	): Promise<T | undefined> => {
		const t0 = Date.now();
		try {
			const res = await fn();
			report.steps.push({
				step,
				status: res.status ?? 'passed',
				durationMs: Date.now() - t0,
				details: res.details,
			});
			return res.value;
		} catch (err) {
			const msg = scrubSecret(err instanceof Error ? err.message : String(err), token);
			report.steps.push({
				step,
				status: 'failed',
				durationMs: Date.now() - t0,
				error: msg,
			});
			throw new Error(`[${step}] ${msg}`);
		}
	};

	const writeReport = () => {
		if (!reportPath) {
			return;
		}
		report.finishedAt = new Date().toISOString();
		fs.mkdirSync(path.dirname(reportPath), { recursive: true });
		const serialized = scrubSecret(JSON.stringify(report, null, 2), token);
		fs.writeFileSync(reportPath, serialized, 'utf8');
	};

	try {
		// Step 1: Activate real extension in VS Code Extension Host and check registered commands
		await runStep('1. 激活真实扩展与校验命令注册', async () => {
			const ext = vscode.extensions.getExtension('nevstop-lab.csm-vsc-support');
			assert.ok(ext, 'Extension nevstop-lab.csm-vsc-support not found in Extension Host');
			await ext.activate();
			const commands = await vscode.commands.getCommands(true);
			const requiredCommands = [
				'csmModules.manageAccounts',
				'csmModules.refresh',
				'csmModules.applyToWorkspace',
				'csmModules.contextOpenGitLabRepository',
				'csmModules.contextCreateLocalRepository',
			];
			for (const cmd of requiredCommands) {
				assert.ok(commands.includes(cmd), `Missing registered command: ${cmd}`);
			}
			return { details: { verifiedCommands: requiredCommands } };
		});

		// Step 2: Verify live NAS GitLab identity & session silent restore
		const identity = await runStep('2. NAS GitLab 身份验证与跨会话静默恢复', async () => {
			const ver = await verifyGitLabIdentity(target, token);
			if ('failure' in ver) {
				throw new Error(`Identity verification failed: ${ver.failure}`);
			}
			const secrets = createMemorySecrets();
			const auth1 = new GitLabAuthService(secrets);
			const saved = await auth1.save(target, ver.identity, token);
			assert.strictEqual(saved, true);

			const auth2 = new GitLabAuthService(secrets);
			await auth2.restore();
			assert.strictEqual(auth2.status.phase, 'signedIn');
			report.account = `@${ver.identity.username} (id=${ver.identity.id})`;
			return {
				value: ver.identity,
				details: { username: ver.identity.username, userId: ver.identity.id, phaseAfterRestore: auth2.status.phase },
			};
		});

		const catalogService = new GitLabCatalogService();

		// Step 3: Fetch live GitLab catalog modules with csm-modsets topic
		const modules = await runStep('3. 拉取 NAS GitLab 在线模块目录 (topic=csm-modsets)', async () => {
			const list = await catalogService.fetchModules(target, token);
			assert.ok(list.length > 0, 'Expected at least 1 module with topic csm-modsets on NAS GitLab');
			return {
				value: list,
				details: {
					count: list.length,
					modules: list.map((m) => ({
						key: `${m.owner}/${m.name}`,
						visibility: m.rawVisibility ?? m.visibility,
						defaultBranch: m.defaultBranch,
						starred: m.starred,
						topicLvVersion: m.labviewVersion ?? null,
					})),
				},
			};
		});

		const primaryModule = modules![0];

		// Step 4: Phase 04 Remote LabVIEW Version Detection + Sidebar HTML Rendering
		await runStep('4. 远程 LabVIEW 版本探测与侧边栏双源卡片 HTML 核验', async () => {
			const detectedVersions: Record<string, string | null> = {};
			for (const mod of modules!) {
				const ver = mod.labviewVersion ?? await catalogService.detectRemoteLabviewVersion(target, token, mod);
				if (ver) {
					mod.labviewVersion = ver;
				}
				detectedVersions[`${mod.owner}/${mod.name}`] = ver ?? null;
			}
			const html = renderModuleSidebarHtml({
				signedIn: false,
				gitlabSignedIn: true,
				gitlabBaseUrl: baseUrl,
				canInitializeWorkspace: false,
				managedModules: [],
				unmanagedFolders: [{
					id: 'csm/unmanaged-e2e-mod',
					kind: 'unmanaged',
					name: 'unmanaged-e2e-mod',
					path: 'csm/unmanaged-e2e-mod',
				}],
				workspaceLabel: 'e2e-workspace',
				moduleRoot: 'csm',
				gitAvailable: true,
				filterQuery: '',
				includeAppliedModules: true,
				scope: 'all',
				modules: modules!,
				state: 'ready',
				message: '',
				selectedModuleKeys: new Set<string>(),
				appliedModuleKeys: new Set<string>(),
				introTipVisible: false,
				offlineMode: false,
				sortState: DEFAULT_MODULE_SORT_STATE,
				staleModuleKeys: new Set<string>(),
				renderLimit: 100,
				initialRenderLimit: 100,
			});
			assert.ok(html.includes('&quot;moduleProvider&quot;:&quot;gitlab&quot;'), 'Online GitLab card missing moduleProvider=gitlab');
			assert.ok(html.includes('&quot;canCreateRepository&quot;:true'), 'Unmanaged card should enable Create Online Repo when signed into GitLab');
			const anyLvDetected = Object.values(detectedVersions).some(Boolean);
			if (anyLvDetected) {
				assert.ok(html.includes('badge lv-version'), 'Rendered HTML should include lv-version badge');
			}
			return { details: { detectedVersions, renderedLvBadge: anyLvDetected } };
		});

		// Step 5: Live README fetch & VS Code built-in Markdown preview
		await runStep('5. 私有模块 README 拉取与内置 Markdown 预览打开', async () => {
			const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			assert.ok(workspaceRoot, 'Expected E2E workspace folder to be open');
			const assetStorage = path.join(workspaceRoot, '.e2e-readme-cache');
			const assetCache = new ReadmeAssetCache(vscode.Uri.file(assetStorage));
			await openBuiltinReadmePreview(primaryModule, {
				readmeCache: {},
				readmeAssetCache: assetCache,
				githubService: { fetchReadme: async () => '' },
				gitlabCatalogService: catalogService,
				getGitLabSession: async () => ({ target, identity: identity!, token }),
				logger: { info: () => undefined, warn: () => undefined, error: () => undefined } as never,
				ensureToken: async () => undefined,
			});
			await fsPromises.rm(assetStorage, { recursive: true, force: true });
			return { details: { module: `${primaryModule.owner}/${primaryModule.name}` } };
		});

		// Step 6: Live branches / commits / tags / releases API queries
		const headSha = await runStep('6. 实时查询分支 / 提交记录 / 标签 / Release 接口', async () => {
			const branches = await catalogService.fetchBranches(target, token, primaryModule.owner, primaryModule.name);
			const commits = await catalogService.fetchCommits(target, token, primaryModule.owner, primaryModule.name, primaryModule.defaultBranch, 5);
			const tags = await catalogService.fetchTags(target, token, primaryModule.owner, primaryModule.name, 5);
			const releases = await catalogService.fetchReleases(target, token, primaryModule.owner, primaryModule.name, 5);
			assert.ok(branches.length > 0, 'Expected at least 1 branch');
			assert.ok(commits.length > 0 && /^[0-9a-f]{40}$/i.test(commits[0].sha), 'Expected valid 40-char commit SHA');
			return {
				value: commits[0].sha,
				details: {
					branchCount: branches.length,
					latestCommit: `${commits[0].sha.slice(0, 7)} · ${commits[0].message}`,
					tagCount: tags.length,
					releaseCount: releases.length,
				},
			};
		});

		// Step 7 & 8: Real Git CLI (`askpass.cmd` oauth2:<PAT>) copy & submodule apply + remove in real workspace
		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		assert.ok(workspaceRoot, 'No open workspace folder');
		const gitRunner = new GitService(undefined, () => baseUrl);
		const wsService = new WorkspaceModuleService(gitRunner, { getGitLabBaseUrl: () => baseUrl });
		let localConfig = await wsService.initializeConfig(workspaceRoot, 'csm');

		await runStep('7. 真实 Git CLI「复制 (copy)」模式克隆落地、只读加锁与移除清理', async () => {
			try {
				const cfgEntry = await wsService.applyModule(
					workspaceRoot,
					localConfig,
					primaryModule,
					'copy',
					token,
				);
				localConfig = wsService.withAppliedModule(localConfig, cfgEntry);
				await wsService.writeConfig(localConfig);
				assert.strictEqual(cfgEntry.method, 'copy');
				assert.strictEqual(cfgEntry.ref, headSha);
				const targetDir = path.join(workspaceRoot, cfgEntry.path);
				assert.strictEqual(fs.existsSync(targetDir), true, 'Copied module directory must exist');

				await wsService.removeModule(workspaceRoot, cfgEntry, workspaceRoot);
				localConfig = wsService.withoutModule(localConfig, cfgEntry.key);
				await wsService.writeConfig(localConfig);
				assert.strictEqual(fs.existsSync(targetDir), false, 'Removed copy directory must be deleted');
				return { details: { module: `${primaryModule.owner}/${primaryModule.name}`, clonedRef: cfgEntry.ref } };
			} catch (err) {
				const msg = scrubSecret(err instanceof Error ? err.message : String(err), token);
				if (/authentication failed|access denied|403|not allowed to download code/i.test(msg)) {
					return {
						status: 'scope_blocked',
						details: { reason: '当前 PAT 缺少 read_repository（或 api）权限，Git HTTP 克隆被服务端 403/401 拒绝', rawError: msg },
					};
				}
				throw err;
			}
		});

		await runStep('8. 真实 Git CLI「子模块 (submodule)」模式引入、.gitmodules 校验与卸载清理', async () => {
			try {
				const cfgEntry = await wsService.applyModule(
					workspaceRoot,
					localConfig,
					primaryModule,
					'submodule',
					token,
				);
				localConfig = wsService.withAppliedModule(localConfig, cfgEntry);
				await wsService.writeConfig(localConfig);
				assert.strictEqual(cfgEntry.method, 'submodule');
				const gitmodulesPath = path.join(workspaceRoot, '.gitmodules');
				assert.strictEqual(fs.existsSync(gitmodulesPath), true, '.gitmodules must be created');
				const gitmodulesContent = fs.readFileSync(gitmodulesPath, 'utf8');
				assert.ok(gitmodulesContent.includes(primaryModule.repoUrl), '.gitmodules must reference NAS GitLab repoUrl');

				await wsService.removeModule(workspaceRoot, cfgEntry, workspaceRoot);
				localConfig = wsService.withoutModule(localConfig, cfgEntry.key);
				await wsService.writeConfig(localConfig);
				assert.strictEqual(fs.existsSync(path.join(workspaceRoot, cfgEntry.path)), false, 'Submodule directory must be removed');
				return { details: { module: `${primaryModule.owner}/${primaryModule.name}`, submoduleRef: cfgEntry.ref } };
			} catch (err) {
				const msg = scrubSecret(err instanceof Error ? err.message : String(err), token);
				if (/authentication failed|access denied|403|not allowed to download code/i.test(msg)) {
					return {
						status: 'scope_blocked',
						details: { reason: '当前 PAT 缺少 read_repository（或 api）权限，Git 子模块克隆被拒绝', rawError: msg },
					};
				}
				throw err;
			}
		});

		// Step 9: Creatable groups query + Star toggle/restore + Optional personal repo creation & publish
		await runStep('9. 可建仓群组查询、Star 收藏切换还原与可选建仓发布', async () => {
			const groups = await catalogService.fetchCreatableGroups(target, token);
			const summary: Record<string, unknown> = {
				creatableGroups: groups.map((g) => g.fullPath),
			};

			if (allowStarTest) {
				const origStar = primaryModule.starred === true;
				try {
					await catalogService.setProjectStarred(target, token, primaryModule, !origStar);
					await catalogService.setProjectStarred(target, token, primaryModule, origStar);
					summary.starRoundTrip = `passed (toggled ${origStar} -> ${!origStar} -> ${origStar})`;
				} catch (err) {
					if (err instanceof GitLabCatalogError && err.failure === 'permissions') {
						summary.starRoundTrip = 'scope_blocked (403: 当前 PAT 缺少 api 权限，符合权限拦截预期)';
					} else {
						throw err;
					}
				}
			} else {
				summary.starRoundTrip = 'skipped (CSM_E2E_TEST_STAR=0)';
			}

			if (allowCreateRepo) {
				const tempRepoName = `csm-e2e-tmp-${Date.now().toString(36)}`;
				const localFolderAbs = path.join(workspaceRoot, 'csm', 'unmanaged-e2e-mod');
				try {
					const created = await catalogService.createProject(target, token, {
						name: tempRepoName,
						description: 'Automated E2E verification temporary module (safe to delete)',
						visibility: 'private',
						topics: ['csm-modsets', 'lv2020'],
					});
					const published = await wsService.publishLocalFolder({
						folderPath: localFolderAbs,
						remoteUrl: created.httpCloneUrl,
						authToken: token,
						defaultBranch: created.defaultBranch,
						commitMessage: 'Initial E2E publish',
						authorName: 'CSM E2E Runner',
						authorEmail: 'e2e@local.invalid',
					});
					const converted = await wsService.convertPublishedFolderToSubmodule({
						repoRoot: workspaceRoot,
						targetRelativePath: 'csm/unmanaged-e2e-mod',
						remoteUrl: created.httpCloneUrl,
						branch: published.branch,
						authToken: token,
					});
					summary.createAndPublish = {
						status: 'passed',
						createdRepoUrl: created.repoUrl,
						pushedHeadRef: converted.headRef,
					};
				} catch (err) {
					if (err instanceof GitLabCatalogError && err.failure === 'permissions') {
						summary.createAndPublish = 'scope_blocked (403: 当前 PAT 缺少 api 权限)';
					} else {
						throw err;
					}
				}
			} else {
				summary.createAndPublish = 'skipped (CSM_E2E_ALLOW_CREATE_REPO=0)';
			}

			return { details: summary };
		});

		report.overallSuccess = true;
		writeReport();
	} catch (err) {
		writeReport();
		throw err;
	}
}
