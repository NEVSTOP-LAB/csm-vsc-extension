import * as assert from 'assert';
import * as fs from 'fs';
import { createServer, RequestListener } from 'http';
import * as path from 'path';
import * as vscode from 'vscode';
import { getTempRoot } from '../common/tempPaths';
import { GitLabAuthService } from '../modules/gitlabAuthService';
import { GitLabCatalogError, GitLabCatalogService, normalizeRepoRelativePath } from '../modules/gitlabCatalogService';
import { GitLabTarget } from '../modules/gitlabIdentity';
import { ModuleManagerController } from '../modules/moduleManagerController';
import { renderModuleSidebarHtml } from '../modules/moduleSidebarHtml';
import { ReadmeAssetCache } from '../modules/readmeAssetCache';
import { openBuiltinReadmePreview } from '../modules/readmePreviewService';
import { DEFAULT_MODULE_SORT_STATE } from '../modules/sort';
import { CsmModuleEntry, IModuleViewProvider, LocalModuleConfig } from '../modules/types';
import { getModuleKey } from '../modules/utils';
import { parseRepoCoordinates, WorkspaceModuleService } from '../modules/workspaceModuleService';

type VscodeMock = typeof vscode & {
	__setQuickPickResponse(response: unknown): void;
	__setInputBoxResponses(responses: Array<string | undefined>): void;
	__setWarningMessageResponse(response: string | undefined): void;
	__getLastQuickPick(): { items: unknown[]; options?: unknown } | undefined;
	__getMessageLog(): Array<{ level: string; text: string }>;
	__resetMessageLog(): void;
	__resetUiState(): void;
};

const mocked = vscode as VscodeMock;
const testToken = 'test-only-read-api-token';
const testAccount = { id: 42, username: 'nas-tester' };

function localTarget(baseUrl: string): GitLabTarget {
	return { kind: 'local-http', baseUrl, confirmed: true };
}

class MemoryMemento implements vscode.Memento {
	private readonly store = new Map<string, unknown>();
	keys(): readonly string[] { return [...this.store.keys()]; }
	get<T>(key: string, defaultValue?: T): T {
		return (this.store.has(key) ? this.store.get(key) : defaultValue) as T;
	}
	async update(key: string, value: unknown): Promise<void> {
		if (value === undefined) {
			this.store.delete(key);
		} else {
			this.store.set(key, value);
		}
	}
}

function memorySecrets() {
	const values = new Map<string, string>();
	return {
		values,
		async get(key: string) { return values.get(key); },
		async store(key: string, value: string) { values.set(key, value); },
		async delete(key: string) { values.delete(key); },
	};
}

async function withServer(handler: RequestListener, run: (baseUrl: string) => Promise<void>): Promise<void> {
	const server = createServer(handler);
	try {
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		const addr = server.address();
		assert.ok(addr && typeof addr !== 'string');
		await run(`http://127.0.0.1:${addr.port}`);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

suite('GitLabCatalogService and Phase 02 Integration', () => {
	teardown(() => {
		mocked.__resetMessageLog();
		mocked.__resetUiState();
	});

	test('fetchModules paginates via x-next-page, preserves nested subgroups, maps internal visibility, and uses confirmed baseUrl', async () => {
		await withServer((req, res) => {
			if (req.headers['private-token'] !== testToken) {
				res.writeHead(401).end();
				return;
			}
			const url = new URL(req.url ?? '/', 'http://127.0.0.1');
			if (url.searchParams.get('starred') === 'true') {
				res.writeHead(200, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify([{ id: 101 }]));
				return;
			}
			const page = url.searchParams.get('page');
			if (page === '1') {
				res.writeHead(200, { 'Content-Type': 'application/json', 'x-next-page': '2' });
				res.end(JSON.stringify([
					{
						id: 101,
						name: 'Sensor Driver',
						path: 'sensor-driver',
						path_with_namespace: 'hw-team/devices/sensors/sensor-driver',
						namespace: { full_path: 'hw-team/devices/sensors' },
						description: 'PXI sensor module',
						visibility: 'internal',
						default_branch: 'main',
						topics: ['csm-modsets', 'lv2020', 'daq'],
						// 模拟 NAS 容器未配置外层端口的 web_url 与 readme_url
						web_url: 'http://internal-container/hw-team/devices/sensors/sensor-driver',
						readme_url: 'http://internal-container/hw-team/devices/sensors/sensor-driver/-/blob/main/docs/README.md',
					},
					{
						id: 102,
						name: 'Unrelated Repo',
						path: 'unrelated',
						path_with_namespace: 'hw-team/unrelated',
						visibility: 'private',
						topics: ['other-topic'],
					},
				]));
				return;
			}
			res.writeHead(200, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify([
				{
					id: 103,
					name: 'Legacy Tag Repo',
					path: 'legacy-bus',
					path_with_namespace: 'hw-team/legacy-bus',
					visibility: 'private',
					default_branch: 'develop',
					tag_list: ['CSM-MODSETS', 'visa'],
				},
				{
					id: 104,
					name: 'Pending Delete',
					path: 'pending-delete',
					path_with_namespace: 'hw-team/pending-delete',
					visibility: 'private',
					topics: ['csm-modsets'],
					marked_for_deletion_on: '2026-12-31',
				},
			]));
		}, async (baseUrl) => {
			const service = new GitLabCatalogService();
			const modules = await service.fetchModules(localTarget(baseUrl), testToken);
			assert.strictEqual(modules.length, 2);

			const first = modules[0];
			assert.strictEqual(first.provider, 'gitlab');
			assert.strictEqual(first.owner, 'hw-team/devices/sensors');
			assert.strictEqual(first.name, 'sensor-driver');
			assert.strictEqual(first.rawVisibility, 'internal');
			assert.strictEqual(first.visibility, 'private');
			assert.strictEqual(first.labviewVersion, 'lv2020');
			assert.strictEqual(first.repoUrl, `${baseUrl}/hw-team/devices/sensors/sensor-driver`);
			assert.strictEqual(first.readmePath, 'docs/README.md');
			assert.strictEqual(first.starred, true);

			const second = modules[1];
			assert.strictEqual(second.name, 'legacy-bus');
			assert.strictEqual(second.rawVisibility, 'private');
			assert.strictEqual(second.starred, false);
		});
	});

	test('README preview caches relative images locally without leaking token and blocks path traversal', async () => {
		assert.strictEqual(normalizeRepoRelativePath('../../secret.png', 'docs'), undefined);
		assert.strictEqual(normalizeRepoRelativePath('../root.png', 'docs'), 'root.png');
		assert.strictEqual(normalizeRepoRelativePath('./wiring.png', 'docs'), 'docs/wiring.png');

		const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
		const requestedPaths: string[] = [];
		await withServer((req, res) => {
			if (req.headers['private-token'] !== testToken) {
				res.writeHead(401).end();
				return;
			}
			requestedPaths.push(req.url ?? '');
			if (req.url === '/api/v4/projects/101/repository/files/docs%2FREADME.md/raw?ref=main') {
				res.writeHead(200, { 'Content-Type': 'text/plain' });
				res.end('# Sensor\n\n![wiring](./wiring.png)\n\n![ext](https://example.com/logo.png)');
				return;
			}
			if (req.url === '/api/v4/projects/101/repository/files/docs%2Fwiring.png/raw?ref=main') {
				res.writeHead(200, { 'Content-Type': 'image/png' });
				res.end(pngBytes);
				return;
			}
			res.writeHead(404).end();
		}, async (baseUrl) => {
			const tempStorage = fs.mkdtempSync(path.join(getTempRoot(), 'csm-gl-readme-'));
			try {
				const assetCache = new ReadmeAssetCache(vscode.Uri.file(tempStorage));
				const catalogService = new GitLabCatalogService();
				const entry: CsmModuleEntry = {
					id: 101,
					projectId: 101,
					provider: 'gitlab',
					providerBaseUrl: baseUrl,
					owner: 'hw-team/sensors',
					name: 'sensor-driver',
					description: '',
					topics: ['csm-modsets'],
					visibility: 'private',
					rawVisibility: 'private',
					defaultBranch: 'main',
					repoUrl: `${baseUrl}/hw-team/sensors/sensor-driver`,
					readmePath: 'docs/README.md',
				};
				let previewOpenedUri: vscode.Uri | undefined;
				const disp = vscode.commands.registerCommand('markdown.showPreview', (uri: vscode.Uri) => {
					previewOpenedUri = uri;
				});
				try {
					await openBuiltinReadmePreview(entry, {
						readmeCache: {},
						readmeAssetCache: assetCache,
						githubService: { fetchReadme: async () => assert.fail('must not call GitHub') },
						gitlabCatalogService: catalogService,
						getGitLabSession: async () => ({
							target: localTarget(baseUrl),
							identity: testAccount,
							token: testToken,
						}),
						logger: { info: () => undefined, warn: () => undefined, error: () => undefined } as any,
						ensureToken: async () => undefined,
					});
				} finally {
					disp.dispose();
				}

				assert.ok(previewOpenedUri, 'should open markdown.showPreview');
				const savedMd = fs.readFileSync(previewOpenedUri!.fsPath, 'utf8');
				assert.ok(savedMd.includes('![wiring](./assets/1-wiring.png)'), 'relative image rewritten to local cached asset');
				assert.ok(savedMd.includes('![ext](https://example.com/logo.png)'), 'external image left untouched');
				assert.ok(!savedMd.includes(testToken), 'PAT never written into markdown');
				const cachedImg = path.join(path.dirname(previewOpenedUri!.fsPath), 'assets', '1-wiring.png');
				assert.deepStrictEqual(fs.readFileSync(cachedImg), pngBytes);
				assert.strictEqual(requestedPaths.length, 2);
			} finally {
				fs.rmSync(tempStorage, { recursive: true, force: true });
			}
		});
	});

	test('distinguishes 403 read_api permission errors from 401 token rejection', async () => {
		let statusCode = 403;
		await withServer((_req, res) => {
			res.writeHead(statusCode).end('{"error":"insufficient_scope"}');
		}, async (baseUrl) => {
			const service = new GitLabCatalogService();
			await assert.rejects(
				() => service.fetchModules(localTarget(baseUrl), testToken),
				(err: unknown) => err instanceof GitLabCatalogError && err.failure === 'permissions',
			);
			statusCode = 401;
			await assert.rejects(
				() => service.fetchModules(localTarget(baseUrl), testToken),
				(err: unknown) => err instanceof GitLabCatalogError && err.failure === 'token',
			);
		});
	});

	test('refresh menu enforces login gating across states, merges both catalogs, and clears only GitLab on sign-out', async () => {
		const secrets = memorySecrets();
		const glAuth = new GitLabAuthService(secrets, undefined, async () => ({ identity: testAccount }));
		let ghSignedIn = false;
		let latestModules: CsmModuleEntry[] = [];
		const viewProvider: IModuleViewProvider = {
			setAuthenticated: () => undefined,
			setLoading: () => undefined,
			setError: () => undefined,
			setModules: (mods) => { latestModules = mods; },
			setSelection: () => undefined,
			setWorkspaceContext: () => undefined,
			setCanInitializeWorkspace: () => undefined,
		};
		const tempStorage = fs.mkdtempSync(path.join(getTempRoot(), 'csm-gl-ctrl-'));
		try {
			const controller = new ModuleManagerController({
				globalState: new MemoryMemento(),
				globalStorageUri: vscode.Uri.file(tempStorage),
			} as unknown as vscode.ExtensionContext, {
				authService: {
					getSessionSilently: async () => ghSignedIn ? ({
						id: 'gh-1',
						accessToken: 'gh-token',
						account: { id: 'gh-user', label: 'gh-user' },
						scopes: [],
					}) : undefined,
					getSessionInteractively: async () => undefined,
				},
				githubService: {
					fetchModules: async () => ({
						modules: [{
							id: 1,
							owner: 'shared',
							name: 'driver',
							description: 'GitHub driver',
							topics: ['csm-modsets'],
							visibility: 'public',
							defaultBranch: 'main',
							repoUrl: 'https://github.com/shared/driver',
						}],
					}),
					fetchReadme: async () => '',
				},
				gitlabAuthService: glAuth,
				gitlabCatalogService: {
					fetchModules: async () => [{
						id: 99,
						projectId: 99,
						provider: 'gitlab',
						providerBaseUrl: 'http://127.0.0.1:34387',
						owner: 'shared',
						name: 'driver',
						description: 'GitLab private driver',
						topics: ['csm-modsets'],
						visibility: 'private',
						rawVisibility: 'internal',
						defaultBranch: 'main',
						repoUrl: 'http://127.0.0.1:34387/shared/driver',
					}],
					fetchReadme: async () => ({ markdown: '', readmePath: 'README.md' }),
					fetchRepositoryFile: async () => undefined,
				},
				viewProvider,
			});
			controller.register([]);

			// 1. 仅登录 GitLab：全部刷新与 GitLab 刷新启用，GitHub 刷新禁用
			await glAuth.save(localTarget('http://127.0.0.1:34387'), testAccount, testToken);
			mocked.__setQuickPickResponse({ mode: 'online' });
			await controller.refreshCommand();
			const pickOnlyGl = mocked.__getLastQuickPick()?.items as Array<{ mode: string; disabled?: boolean }>;
			assert.deepStrictEqual(pickOnlyGl.slice(0, 3).map((i) => i.disabled), [false, true, false]);
			assert.strictEqual(latestModules.length, 1);
			assert.strictEqual(latestModules[0].provider, 'gitlab');

			// 2. 双登录并执行「刷新全部在线模块目录」：双源同名仓库共存且唯一键不冲突
			ghSignedIn = true;
			mocked.__setQuickPickResponse({ mode: 'online' });
			await controller.refreshCommand();
			const pickBoth = mocked.__getLastQuickPick()?.items as Array<{ mode: string; disabled?: boolean }>;
			assert.deepStrictEqual(pickBoth.slice(0, 3).map((i) => i.disabled), [false, false, false]);
			assert.strictEqual(latestModules.length, 2);
			assert.notStrictEqual(getModuleKey(latestModules[0]), getModuleKey(latestModules[1]));

			// 3. 退出 GitLab：仅移除 GitLab 模块，GitHub 模块完整保留
			await glAuth.signOut();
			await new Promise((resolve) => setImmediate(resolve));
			assert.strictEqual(latestModules.length, 1);
			assert.strictEqual(latestModules[0].repoUrl, 'https://github.com/shared/driver');
		} finally {
			fs.rmSync(tempStorage, { recursive: true, force: true });
		}
	});

	test('sidebar HTML renders 4 scope pills, source icons on catalog and managed cards, internal badge, and active GitLab selection/star slots', () => {
		const ghEntry: CsmModuleEntry = {
			id: 1,
			owner: 'org',
			name: 'gh-mod',
			description: 'gh',
			topics: ['csm-modsets'],
			visibility: 'public',
			defaultBranch: 'main',
			repoUrl: 'https://github.com/org/gh-mod',
		};
		const glEntry: CsmModuleEntry = {
			id: 2,
			projectId: 2,
			provider: 'gitlab',
			providerBaseUrl: 'http://127.0.0.1:34387',
			owner: 'hw-team/sub',
			name: 'gl-mod',
			description: 'gl',
			topics: ['csm-modsets'],
			visibility: 'private',
			rawVisibility: 'internal',
			defaultBranch: 'main',
			repoUrl: 'http://127.0.0.1:34387/hw-team/sub/gl-mod',
		};
		const baseState = {
			signedIn: true,
			gitlabSignedIn: true,
			gitlabBaseUrl: 'http://127.0.0.1:34387',
			providerIconUris: {
				github: 'vscode-webview-resource://ext/images/providers/github.png',
				gitlab: 'vscode-webview-resource://ext/images/providers/gitlab.png',
			},
			canInitializeWorkspace: false,
			managedModules: [{
				id: 'm1',
				kind: 'managed' as const,
				owner: 'org',
				name: 'managed-gh',
				path: 'csm/managed-gh',
				source: 'https://github.com/org/managed-gh',
				method: 'submodule' as const,
				branch: 'main',
				ref: 'abc1234',
				repoUrl: 'https://github.com/org/managed-gh',
				provider: 'github' as const,
				description: '',
				visibility: 'public' as const,
				topics: [],
				moduleEntry: ghEntry,
				stale: false,
			}],
			unmanagedFolders: [],
			workspaceLabel: 'ws',
			moduleRoot: 'csm',
			gitAvailable: true,
			filterQuery: '',
			includeAppliedModules: true,
			scope: 'all' as const,
			modules: [ghEntry, glEntry],
			state: 'ready' as const,
			message: '',
			selectedModuleKeys: new Set<string>(),
			appliedModuleKeys: new Set<string>(),
			introTipVisible: false,
			offlineMode: false,
			sortState: DEFAULT_MODULE_SORT_STATE,
			staleModuleKeys: new Set<string>(),
			renderLimit: 100,
			initialRenderLimit: 100,
		};

		const allHtml = renderModuleSidebarHtml(baseState);
		assert.ok(allHtml.includes('data-scope="github"'));
		assert.ok(allHtml.includes('data-scope="gitlab"'));
		assert.ok(allHtml.includes('body.vscode-dark img.provider-icon.github'));
		assert.ok(allHtml.includes('data-provider-icon="github"'));
		assert.ok(allHtml.includes('data-provider-icon="gitlab"'));
		assert.ok(allHtml.includes('>Internal<') || allHtml.includes('>内部<'));
		assert.ok(!allHtml.includes('select-toolbar-item disabled'), 'Phase 03 enables GitLab selection slot');
		assert.ok(allHtml.includes('data-action="toggleStar" data-module-key="gitlab:http:&#47;&#47;127.0.0.1:34387:2"'));
		assert.ok(allHtml.includes('1 GitHub · 1 GitLab'));

		const onlyGlHtml = renderModuleSidebarHtml({ ...baseState, scope: 'gitlab' });
		assert.ok(onlyGlHtml.includes('gl-mod'));
		assert.ok(!onlyGlHtml.includes('gh-mod'));
		assert.ok(!onlyGlHtml.includes('managed-gh'));
	});

	test('parseRepoCoordinates handles GitLab base subpath, nested subgroups, SSH, and preserves GitHub two-segment owners', () => {
		assert.deepStrictEqual(
			parseRepoCoordinates('https://github.com/NEVSTOP-LAB/Communicable-State-Machine.git', 'fallback'),
			{ owner: 'NEVSTOP-LAB', name: 'Communicable-State-Machine' },
		);
		assert.deepStrictEqual(
			parseRepoCoordinates('http://dx4600-dfb2.local:34387/hw-team/devices/sensors/sensor-driver.git', 'fallback', 'http://dx4600-dfb2.local:34387'),
			{ owner: 'hw-team/devices/sensors', name: 'sensor-driver' },
		);
		assert.deepStrictEqual(
			parseRepoCoordinates('http://192.168.1.50:8929/gitlab/hw-team/sub/dmm.git', 'fallback', 'http://192.168.1.50:8929/gitlab'),
			{ owner: 'hw-team/sub', name: 'dmm' },
		);
		assert.deepStrictEqual(
			parseRepoCoordinates('git@192.168.1.50:gitlab/hw-team/sub/dmm.git', 'fallback', 'http://192.168.1.50:8929/gitlab'),
			{ owner: 'hw-team/sub', name: 'dmm' },
		);
	});

	test('Phase 03 APIs: star toggle (201/304), branches/tags/commits/releases, and port-aligned redirect-safe asset download', async () => {
		let starCount = 0;
		const seenObjectStoreTokens: Array<string | string[] | undefined> = [];

		await withServer((objReq, objRes) => {
			seenObjectStoreTokens.push(objReq.headers['private-token']);
			objRes.writeHead(200, { 'Content-Type': 'application/octet-stream' });
			objRes.end(Buffer.from('ZIP_PAYLOAD_OK', 'utf8'));
		}, async (objectStoreUrl) => {
			await withServer((req, res) => {
				if (req.headers['private-token'] !== testToken) {
					res.writeHead(401).end();
					return;
				}
				const url = req.url ?? '';
				if (req.method === 'POST' && url === '/api/v4/projects/101/star') {
					starCount += 1;
					res.writeHead(starCount === 1 ? 201 : 304).end('{}');
					return;
				}
				if (url.startsWith('/api/v4/projects/hw-team%2Fsensors%2Fsensor-driver/repository/branches')) {
					res.writeHead(200).end(JSON.stringify([{ name: 'main', commit: { id: 'a'.repeat(40) } }]));
					return;
				}
				if (url.startsWith('/api/v4/projects/hw-team%2Fsensors%2Fsensor-driver/repository/tags')) {
					res.writeHead(200).end(JSON.stringify([{ name: 'v1.4.0', commit: { id: 'b'.repeat(40), committed_date: '2026-12-20T00:00:00Z' } }]));
					return;
				}
				if (url.startsWith('/api/v4/projects/hw-team%2Fsensors%2Fsensor-driver/repository/commits?')) {
					res.writeHead(200).end(JSON.stringify([{ id: 'c'.repeat(40), title: 'feat: pxi', authored_date: '2026-12-21T00:00:00Z' }]));
					return;
				}
				if (url.startsWith('/api/v4/projects/hw-team%2Fsensors%2Fsensor-driver/releases')) {
					res.writeHead(200).end(JSON.stringify([{
						name: 'DAQ Driver v1.4.0',
						tag_name: 'v1.4.0',
						released_at: '2026-12-21T08:00:00Z',
						assets: {
							// 模拟 NAS 容器返回缺少外层端口的 direct_asset_url 以及自动源码包过滤
							links: [
								{ name: 'sensor-driver.zip', direct_asset_url: 'http://127.0.0.1/-/releases/v1.4.0/downloads/sensor-driver.zip' },
								{ name: 'Source code (zip)', url: 'http://127.0.0.1/source.zip' },
							],
						},
					}]));
					return;
				}
				if (url === '/-/releases/v1.4.0/downloads/sensor-driver.zip') {
					// 第 1 跳：同实例内部重定向（应继续携带 PRIVATE-TOKEN）
					res.writeHead(302, { Location: 'http://127.0.0.1/uploads/pkg/sensor-driver.zip' }).end();
					return;
				}
				if (url === '/uploads/pkg/sensor-driver.zip') {
					// 第 2 跳：重定向至异源端口对象存储（应自动剥离 PRIVATE-TOKEN）
					res.writeHead(302, { Location: `${objectStoreUrl}/bucket/sensor-driver.zip` }).end();
					return;
				}
				res.writeHead(404).end();
			}, async (glBaseUrl) => {
				const service = new GitLabCatalogService();
				const target = localTarget(glBaseUrl);
				const entry = { projectId: 101, owner: 'hw-team/sensors', name: 'sensor-driver' };

				await service.setProjectStarred(target, testToken, entry, true);
				await service.setProjectStarred(target, testToken, entry, true);
				assert.strictEqual(starCount, 2, 'handles both 201 Created and 304 Not Modified');

				const branches = await service.fetchBranches(target, testToken, entry.owner, entry.name);
				assert.deepStrictEqual(branches, [{ name: 'main', sha: 'a'.repeat(40) }]);

				const tags = await service.fetchTags(target, testToken, entry.owner, entry.name);
				assert.strictEqual(tags[0]?.name, 'v1.4.0');

				const commits = await service.fetchCommits(target, testToken, entry.owner, entry.name, 'main');
				assert.strictEqual(commits[0]?.message, 'feat: pxi');

				const releases = await service.fetchReleases(target, testToken, entry.owner, entry.name);
				assert.strictEqual(releases.length, 1);
				assert.strictEqual(releases[0]?.assets?.length, 1, 'excludes Source code archive');

				const assetBuf = await service.downloadReleaseAsset(target, testToken, releases[0].assets![0]);
				assert.strictEqual(assetBuf.toString('utf8'), 'ZIP_PAYLOAD_OK');
				assert.deepStrictEqual(seenObjectStoreTokens, [undefined], 'strips PRIVATE-TOKEN on cross-origin redirect');
			});
		});
	});

	test('Phase 04 APIs: detectRemoteLabviewVersion (DEV ENVIRONMENT / .lvproj / .lvlib), fetchCreatableGroups, and port-aligned createProject with topics fallback', async () => {
		let putTopicsBody: unknown;
		let forceCreate403 = false;

		await withServer((req, res) => {
			if (req.headers['private-token'] !== testToken) {
				res.writeHead(401).end();
				return;
			}
			const url = req.url ?? '';

			// 1. Project 201: root DEV ENVIRONMENT marker
			if (url.startsWith('/api/v4/projects/201/repository/tree')) {
				res.writeHead(200).end(JSON.stringify([
					{ name: 'DEV ENVIRONMENT LabVIEW 2022(64bit)', path: 'DEV ENVIRONMENT LabVIEW 2022(64bit)', type: 'blob' },
				]));
				return;
			}

			// 2. Project 202: .lvlib XML fallback (like NAS csm-modsets-daqmx)
			if (url.startsWith('/api/v4/projects/202/repository/tree')) {
				res.writeHead(200).end(JSON.stringify([
					{ name: 'README.md', path: 'README.md', type: 'blob' },
					{ name: 'ModSets-DAQmx.lvlib', path: 'src/ModSets-DAQmx.lvlib', type: 'blob' },
				]));
				return;
			}
			if (url.startsWith('/api/v4/projects/202/repository/files/src%2FModSets-DAQmx.lvlib/raw')) {
				res.writeHead(200, { 'Content-Type': 'text/plain' }).end('<?xml version="1.0"?><Library LVVersion="20008000"></Library>');
				return;
			}

			// 3. Groups list (min_access_level=30)
			if (url.startsWith('/api/v4/groups?min_access_level=30')) {
				res.writeHead(200).end(JSON.stringify([
					{ id: 88, full_path: 'adgccs/daq-bench', full_name: 'ADG / DAQ Bench' },
					{ id: 12, full_path: 'adgccs', full_name: 'ADG CCS' },
				]));
				return;
			}

			// 4. Create project (POST /api/v4/projects) + legacy PUT topics fallback
			if (req.method === 'POST' && url === '/api/v4/projects') {
				if (forceCreate403) {
					res.writeHead(403).end('{"error":"insufficient_scope"}');
					return;
				}
				const chunks: Buffer[] = [];
				req.on('data', (c: Buffer) => chunks.push(c));
				req.on('end', () => {
					const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
					res.writeHead(201).end(JSON.stringify({
						id: 305,
						name: parsed.name,
						path: parsed.path,
						path_with_namespace: `adgccs/daq-bench/${String(parsed.path)}`,
						// 模拟 NAS 容器返回缺少外层端口的 http_url_to_repo，且旧版实例未在 POST 响应回显 topics
						http_url_to_repo: `http://127.0.0.1/adgccs/daq-bench/${String(parsed.path)}.git`,
						visibility: parsed.visibility,
						default_branch: 'main',
						topics: [],
						namespace: { full_path: 'adgccs/daq-bench' },
					}));
				});
				return;
			}

			if (req.method === 'PUT' && url === '/api/v4/projects/305') {
				const chunks: Buffer[] = [];
				req.on('data', (c: Buffer) => chunks.push(c));
				req.on('end', () => {
					putTopicsBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
					res.writeHead(200).end(JSON.stringify({
						id: 305,
						topics: ['labview-csm', 'csm-modsets'],
					}));
				});
				return;
			}

			res.writeHead(404).end();
		}, async (glBaseUrl) => {
			const service = new GitLabCatalogService();
			const target = localTarget(glBaseUrl);

			const v201 = await service.detectRemoteLabviewVersion(target, testToken, {
				projectId: 201, owner: 'adgccs', name: 'mod-env', defaultBranch: 'main',
			});
			assert.strictEqual(v201, 'lv2022(64bit)');

			const v202 = await service.detectRemoteLabviewVersion(target, testToken, {
				projectId: 202, owner: 'adgccs', name: 'csm-modsets-daqmx', defaultBranch: 'main',
			});
			assert.strictEqual(v202, 'lv2020');

			const groups = await service.fetchCreatableGroups(target, testToken);
			assert.deepStrictEqual(groups.map((g) => g.fullPath), ['adgccs', 'adgccs/daq-bench']);

			const created = await service.createProject(target, testToken, {
				name: 'custom-fixture-io',
				namespaceId: 88,
				description: 'Fixture IO module',
				visibility: 'internal',
				topics: ['labview-csm', 'csm-modsets'],
			});
			assert.strictEqual(created.fullPath, 'adgccs/daq-bench/custom-fixture-io');
			assert.strictEqual(created.owner, 'adgccs/daq-bench');
			assert.strictEqual(created.rawVisibility, 'internal');
			assert.strictEqual(created.httpCloneUrl, `${glBaseUrl}/adgccs/daq-bench/custom-fixture-io.git`);
			assert.deepStrictEqual((putTopicsBody as { topics?: string[] })?.topics, ['labview-csm', 'csm-modsets']);

			forceCreate403 = true;
			await assert.rejects(
				() => service.createProject(target, testToken, {
					name: 'denied-mod',
					visibility: 'private',
					topics: ['csm-modsets'],
				}),
				(err: unknown) => err instanceof GitLabCatalogError && err.failure === 'permissions',
			);
		});
	});

	test('Phase 04 controller & UI: GitLab-only create button, subgroup publish -> submodule upgrade, 403 scope toast, and background LV version detection', async () => {
		const workspaceRoot = fs.mkdtempSync(path.join(getTempRoot(), 'csm-gl-pub-'));
		fs.mkdirSync(path.join(workspaceRoot, 'csm', 'custom-io'), { recursive: true });
		const tempStorage = fs.mkdtempSync(path.join(getTempRoot(), 'csm-gl-pub-store-'));
		const origShowQuickPick = vscode.window.showQuickPick;

		try {
			// 1. UI: 仅登录 GitLab（未登录 GitHub）时，未管理与 local 卡片均渲染 Create Online Repo 且不显示未登录提示
			const onlyGlLocalHtml = renderModuleSidebarHtml({
				signedIn: false,
				gitlabSignedIn: true,
				gitlabBaseUrl: 'http://127.0.0.1:34387',
				canInitializeWorkspace: false,
				managedModules: [{
					id: 'local-mod',
					kind: 'local',
					owner: '',
					name: 'local-mod',
					path: 'csm/local-mod',
					source: '',
					method: 'local',
					branch: '',
					ref: '',
					repoUrl: '',
					description: '',
					visibility: 'public',
					topics: [],
					moduleEntry: {
						id: 0, owner: '', name: 'local-mod', description: '', topics: [],
						visibility: 'public', defaultBranch: 'main', repoUrl: '',
					},
					stale: false,
				}],
				unmanagedFolders: [{
					id: 'csm/custom-io',
					kind: 'unmanaged',
					name: 'custom-io',
					path: 'csm/custom-io',
				}],
				workspaceLabel: 'ws',
				moduleRoot: 'csm',
				gitAvailable: true,
				filterQuery: '',
				includeAppliedModules: true,
				scope: 'workspace',
				modules: [],
				state: 'empty',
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
			assert.ok(onlyGlLocalHtml.includes('data-action="createLocalRepository"'));
			assert.ok(onlyGlLocalHtml.includes('&quot;canCreateRepository&quot;:true'));
			assert.ok(!onlyGlLocalHtml.includes('Sign in to GitHub or GitLab to create an online repository'));

			// 2. Controller: 后台远程 LV 版本探测 + 仅登录 GitLab 创建子群组 internal 仓库并升级为 submodule + 403 权限拦截
			const secrets = memorySecrets();
			const glAuth = new GitLabAuthService(secrets, undefined, async () => ({ identity: testAccount }));
			await glAuth.save(localTarget('http://127.0.0.1:34387'), testAccount, testToken);

			let latestModules: CsmModuleEntry[] = [];
			let writtenConfig: LocalModuleConfig | undefined;
			let shouldRejectCreate403 = false;
			let publishedRemoteUrl = '';

			const controller = new ModuleManagerController({
				globalState: new MemoryMemento(),
				globalStorageUri: vscode.Uri.file(tempStorage),
			} as unknown as vscode.ExtensionContext, {
				authService: {
					getSessionSilently: async () => undefined,
					getSessionInteractively: async () => undefined,
				},
				githubService: {
					fetchModules: async () => ({ modules: [] }),
					fetchReadme: async () => '',
				},
				gitlabAuthService: glAuth,
				gitlabCatalogService: {
					fetchModules: async () => [{
						id: 202,
						projectId: 202,
						provider: 'gitlab',
						providerBaseUrl: 'http://127.0.0.1:34387',
						owner: 'adgccs',
						name: 'csm-modsets-daqmx',
						description: 'DAQmx',
						topics: ['csm-modsets'],
						visibility: 'private',
						rawVisibility: 'private',
						defaultBranch: 'main',
						repoUrl: 'http://127.0.0.1:34387/adgccs/csm-modsets-daqmx',
					}],
					fetchReadme: async () => ({ markdown: '', readmePath: 'README.md' }),
					fetchRepositoryFile: async () => undefined,
					detectRemoteLabviewVersion: async () => 'lv2020',
					fetchCreatableGroups: async () => [
						{ id: 88, fullPath: 'adgccs/daq-bench', fullName: 'ADG / DAQ Bench' },
					],
					createProject: async (_target, _token, opts) => {
						if (shouldRejectCreate403) {
							throw new GitLabCatalogError('permissions');
						}
						const fullPath = `adgccs/daq-bench/${opts.name}`;
						const repoUrl = `http://127.0.0.1:34387/${fullPath}`;
						return {
							id: 305,
							name: opts.name,
							path: opts.name,
							fullPath,
							owner: 'adgccs/daq-bench',
							description: opts.description ?? '',
							rawVisibility: opts.visibility,
							defaultBranch: 'main',
							repoUrl,
							httpCloneUrl: `${repoUrl}.git`,
							topics: opts.topics,
							moduleEntry: {
								id: 305,
								projectId: 305,
								provider: 'gitlab',
								providerBaseUrl: 'http://127.0.0.1:34387',
								owner: 'adgccs/daq-bench',
								name: opts.name,
								description: opts.description ?? '',
								topics: opts.topics,
								visibility: 'private',
								rawVisibility: opts.visibility,
								defaultBranch: 'main',
								repoUrl,
							},
						};
					},
				},
				workspaceModuleService: {
					resolveGitRepositoryRoot: async () => workspaceRoot,
					getGitIdentity: async () => ({ name: 'Kiven', email: 'kiven@example.com' }),
					publishLocalFolder: async (opts: { remoteUrl: string; defaultBranch?: string }) => {
						publishedRemoteUrl = opts.remoteUrl;
						return {
							branch: opts.defaultBranch ?? 'main',
							remoteName: 'origin',
							remoteUrl: opts.remoteUrl,
							headRef: '9'.repeat(40),
							createdCommit: true,
						};
					},
					convertPublishedFolderToSubmodule: async (opts: { branch?: string }) => ({
						branch: opts.branch ?? 'main',
						headRef: '8'.repeat(40),
					}),
					normalizeRootPath: (v: string) => v.replace(/\\/g, '/'),
					getModuleKey: (e: CsmModuleEntry) => `${e.owner.replace(/\//g, '_')}__${e.name}`,
					setModuleLocked: async (_root: string, entry: LocalModuleConfig['modules'][string], locked: boolean) => ({ ...entry, locked }),
					withoutModule: (cfg: LocalModuleConfig, key: string) => {
						const next = { ...cfg.modules };
						delete next[key];
						return { ...cfg, modules: next };
					},
					withAppliedModule: (cfg: LocalModuleConfig, entry: LocalModuleConfig['modules'][string]) => ({
						...cfg,
						modules: { ...cfg.modules, [entry.key]: entry },
					}),
					writeConfig: async (cfg: LocalModuleConfig) => { writtenConfig = cfg; },
				} as unknown as WorkspaceModuleService,
				viewProvider: {
					setAuthenticated: () => undefined,
					setLoading: () => undefined,
					setError: () => undefined,
					setModules: (mods) => { latestModules = mods; },
					setSelection: () => undefined,
					setWorkspaceContext: () => undefined,
					setCanInitializeWorkspace: () => undefined,
				},
			});
			controller.register([]);
			(controller as any).resolveWorkspaceFolder = async () => ({ name: 'ws', uri: vscode.Uri.file(workspaceRoot) });
			(controller as any).tryLoadSidebarLocalModuleConfig = async () => ({
				version: '3',
				root: 'csm',
				configPath: path.join(workspaceRoot, 'csm', 'csm-modules.yaml'),
				modules: {},
			});
			(controller as any).refreshSidebarWorkspaceState = async () => undefined;

			// 触发 GitLab 刷新并等待后台 LV 版本探测完成
			mocked.__setQuickPickResponse({ mode: 'online-gitlab' });
			await controller.refreshCommand();
			await new Promise((r) => setTimeout(r, 30));
			assert.strictEqual(latestModules[0]?.labviewVersion, 'lv2020', '后台探测自动补齐 GitLab 模块 lv2020 标签');

			// 测试 403 缺 api 权限拦截
			mocked.__resetMessageLog();
			shouldRejectCreate403 = true;
			let qpCall = 0;
			(vscode.window as any).showQuickPick = async (items: any[]) => {
				qpCall += 1;
				return qpCall === 1
					? items.find((i) => i.ownerPath === 'adgccs/daq-bench')
					: items.find((i) => i.visibility === 'internal');
			};
			mocked.__setInputBoxResponses(['custom-io', 'Bench fixture', 'csm-modsets, lv2020']);
			mocked.__setWarningMessageResponse('Create Repository');

			await controller.createLocalFolderRepositoryCommand({
				id: 'csm/custom-io',
				kind: 'unmanaged',
				name: 'custom-io',
				path: 'csm/custom-io',
			});
			const warn403 = mocked.__getMessageLog().find((m) => m.text.includes('403') && m.text.includes('api'));
			assert.ok(warn403, '403 建仓失败精准提示需要 api 权限');
			assert.strictEqual(glAuth.status.phase, 'signedIn', '403 权限不足不清除当前 GitLab 会话');

			// 测试正常建仓并升级为 submodule
			shouldRejectCreate403 = false;
			qpCall = 0;
			mocked.__setInputBoxResponses(['custom-io', 'Bench fixture', 'csm-modsets, lv2020']);
			mocked.__setWarningMessageResponse('Create Repository');

			await controller.createLocalFolderRepositoryCommand({
				id: 'csm/custom-io',
				kind: 'unmanaged',
				name: 'custom-io',
				path: 'csm/custom-io',
			});
			assert.strictEqual(publishedRemoteUrl, 'http://127.0.0.1:34387/adgccs/daq-bench/custom-io.git');
			const savedEntry = writtenConfig?.modules['adgccs_daq-bench__custom-io'];
			assert.ok(savedEntry, '写入多级群组子模块配置记录');
			assert.strictEqual(savedEntry?.method, 'submodule');
			assert.strictEqual(savedEntry?.owner, 'adgccs/daq-bench');
			assert.strictEqual(savedEntry?.source, 'http://127.0.0.1:34387/adgccs/daq-bench/custom-io');
			assert.strictEqual(savedEntry?.locked, true);
		} finally {
			(vscode.window as any).showQuickPick = origShowQuickPick;
			mocked.__resetUiState();
			fs.rmSync(workspaceRoot, { recursive: true, force: true });
			fs.rmSync(tempStorage, { recursive: true, force: true });
		}
	});
});
