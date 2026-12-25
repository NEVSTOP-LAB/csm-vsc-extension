import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs/promises';
import { AuthService } from './authService';
import { GitService } from './gitService';
import { GitHubModuleService, GitHubOrganizationProfile, GitHubUserProfile, mapRepoToModuleEntry } from './githubModuleService';
import { getGitLabScopeKey, GitLabAuthService, GitLabSession, GitLabStatus } from './gitlabAuthService';
import { CreatedGitLabProject, GitLabCatalogError, GitLabCatalogService, GitLabGroupSummary } from './gitlabCatalogService';
import { gitLabBaseUrl } from './gitlabIdentity';
import { ModuleCacheStore } from './cacheStore';
import { CsmModuleEntry, GitHubRepoSummary, LocalManagedModuleEntry, LocalModuleConfig, LocalModuleConfigEntry, LocalUnmanagedFolderEntry, ModuleApplyMethod, ModuleAuthSnapshot, ModuleBranchInfo, ModuleCacheSnapshot, ModuleCommitInfo, ModuleProviderKind, ModuleRawVisibility, ModuleReleaseAssetInfo, ModuleReleaseInfo, ModuleTagInfo, ModuleUpdateResult, ModuleVersionCacheEntry, ModuleVersionSelection } from './types';
import { ModuleTreeItem } from './moduleTreeTypes';
import { ModuleSidebarViewProvider } from './moduleSidebarViewProvider';
import { IModuleViewProvider, ModuleSortField, ModuleSortState, SidebarWorkspaceContext } from './types';
import { ReadmeAssetCache } from './readmeAssetCache';
import { inferProviderFromSourceUrl } from './utils';
import { DEFAULT_EXCLUDED_DIRECTORY_NAMES, DEFAULT_LOCAL_MODULE_ROOT, GitIdentity, LEGACY_LOCAL_MODULE_CONFIG_FILE, LOCAL_MODULE_CONFIG_FILE, UpdateModuleOptions, WorkspaceModuleService } from './workspaceModuleService';
import { CONFIG_VERSION, ConfigMigrationOutcome, isLegacyConfigPath, normalizeRootPath, parseLegacyConfig, parseYamlConfig } from './configService';
import { COMMAND_IDS, CONFIG_KEYS, CONFIG_SECTIONS, CONTEXT_KEYS, GITHUB, VIEW_IDS } from './constants';
import { Logger, getLogger, wrapCommand } from './logger';
import { formatRelativeDate, getApplyMethodLabel, getVisibilityLabel, t } from '../i18n';
import { ModuleVersionService, type ModuleVersionGitLabProvider } from './versionService';
import { openBuiltinReadmePreview, type ReadmePreviewServiceDeps } from './readmePreviewService';
import { DEFAULT_MODULE_SORT_STATE, isModuleSortField, normalizeModuleSortState, sortModules } from './sort';
import { getUserFacingErrorMessage } from './userFacingErrors';
import { detectLabviewVersion, extractVersionFromTopics } from './labviewVersionDetector';

const LOCAL_MODULE_CONFIG_GLOB = `**/{${LOCAL_MODULE_CONFIG_FILE},${LEGACY_LOCAL_MODULE_CONFIG_FILE}}`;
const WORKSPACE_INIT_CONTEXT_KEY = CONTEXT_KEYS.canInitializeWorkspace;
const SIGNED_IN_CONTEXT_KEY = CONTEXT_KEYS.signedIn;
const HAS_SELECTION_CONTEXT_KEY = CONTEXT_KEYS.hasSelection;
const HAS_APPLIED_SELECTION_CONTEXT_KEY = CONTEXT_KEYS.selectionHasApplied;
const HAS_UNAPPLIED_SELECTION_CONTEXT_KEY = CONTEXT_KEYS.selectionHasUnapplied;
const LVPROJ_GLOB = '**/*.lvproj';
const DEFAULT_SHARED_MODULE_TOPICS = ['labview-csm', 'csm-modsets'] as const;
const ROOT_NAMESPACE_VALUE = '';
/** 版本来源列表每类最多展示的条数（issue #37） */
const VERSION_LIST_LIMIT = 20;
/** git 变更后自动刷新侧边栏工作区状态的去抖时长（issue #90） */
const GIT_CHANGE_REFRESH_DEBOUNCE_MS = 1500;
/** 手动刷新在线目录时 branch 子模块远端检测的有界并发数（review 修正） */
const REMOTE_CHECK_CONCURRENCY = 5;

function getWorkspaceInitPrompt(rootPath: string): string {
	return t('workspaceInitPrompt', { rootPath });
}

/** 把 `path.relative` 的结果规范化为 posix 相对路径（空串表示就是工作区根目录本身）。 */
function toPosixRelativePath(value: string): string {
	if (!value || value === '.') {
		return '';
	}
	return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
}

/** 规范化配置声明的模块根目录；缺失 / 非法（绝对路径、越出仓库）时返回 undefined。 */
function tryNormalizeRootPath(value: string | undefined): string | undefined {
	if (!value) {
		return undefined;
	}
	try {
		return normalizeRootPath(value);
	} catch {
		return undefined;
	}
}

interface PendingWorkspaceInitialization {
	workspaceFolder: vscode.WorkspaceFolder;
	repoRoot: string;
}

type WebviewModuleContext = {
	moduleKey?: string;
	moduleApplied?: boolean;
	moduleSelected?: boolean;
	moduleStarred?: boolean;
	signedIn?: boolean;
	canLinkRepository?: boolean;
	localLocked?: boolean;
	gitAvailable?: boolean;
	webviewSection?: string;
	workspaceCardKind?: string;
	localItemId?: string;
	localItemPath?: string;
	preventDefaultContextMenuItems?: boolean;
};

type ApplyMethodQuickPickItem = vscode.QuickPickItem & {
	method?: ModuleApplyMethod;
};

type RepositoryRootQuickPickItem = vscode.QuickPickItem & {
	root: LocalUnmanagedFolderEntry;
};

type NamespaceQuickPickItem = vscode.QuickPickItem & {
	namespacePath?: string;
	action?: 'manual';
};

type RepositoryVisibility = 'private' | 'public';

type RepositoryVisibilityQuickPickItem = vscode.QuickPickItem & {
	visibility: RepositoryVisibility;
};

/** 创建仓库时的归属：个人账号（user）或组织（org）。 */
type RepositoryOwner = {
	kind: 'user' | 'org';
	login: string;
};

type RepositoryOwnerQuickPickItem = vscode.QuickPickItem & {
	owner: RepositoryOwner;
};

/** 创建仓库时的归属候选：个人账号 + 有权限创建仓库的组织。 */
interface RepositoryOwnerCandidates {
	user: GitHubUserProfile;
	orgs: GitHubOrganizationProfile[];
}

type RefreshMode = 'online' | 'online-github' | 'online-gitlab' | 'local' | 'sync-submodules';

type RefreshModeQuickPickItem = vscode.QuickPickItem & {
	mode: RefreshMode;
	disabled?: boolean;
};

// ---------------------------------------------------------------------------
// 模块版本选择（issue #37）QuickPick item 类型
// ---------------------------------------------------------------------------

type VersionSourceKind = 'latest' | 'commits' | 'tags' | 'branches';

type VersionSourceQuickPickItem = vscode.QuickPickItem & {
	versionSource: VersionSourceKind;
};

type CommitQuickPickItem = vscode.QuickPickItem & {
	commit: ModuleCommitInfo;
};

type TagQuickPickItem = vscode.QuickPickItem & {
	tag: ModuleTagInfo;
};

type ReleaseQuickPickItem = vscode.QuickPickItem & {
	release: ModuleReleaseInfo;
};

type BranchQuickPickItem = vscode.QuickPickItem & {
	branch: ModuleBranchInfo;
};

/** 版本来源选择所需的模块基本信息（update 与 apply 复用，issue #37） */
interface VersionSelectionContext {
	owner: string;
	name: string;
	source: string;
	branch: string;
	moduleLabel: string;
}

/** 版本来源选择框顶部“使用默认/最新”项的文案 */
interface VersionLatestOption {
	label: string;
	detail: string;
}

type ModuleManagerAuthService = Pick<AuthService, 'getSessionSilently' | 'getSessionInteractively'>
	& Partial<Pick<AuthService, 'signOut' | 'verifyScopes'>>;

type ModuleManagerGithubService = Pick<GitHubModuleService, 'fetchModules' | 'fetchReadme'>
	& Partial<Pick<GitHubModuleService, 'isRepositoryStarred' | 'setRepositoryStarred' | 'createRepository' | 'detectRemoteLabviewVersion' | 'getCurrentUser' | 'getUserOrganizations' | 'getOrganizationMembership'>>;

type ModuleManagerVersionService = Pick<ModuleVersionService, 'listBranches' | 'listTags' | 'listCommits' | 'resolveCommitInfo'>
	& { listReleases: (owner: string, repo: string, token?: string, repoUrl?: string) => Promise<ModuleReleaseInfo[]> };

/**
 * Optional dependencies for {@link ModuleManagerController}.
 *
 * Allowing tests (and future command-handler refactors) to inject mocks of the
 * underlying services replaces the prior pattern of overwriting `private`
 * fields via `as any` (review items 2.1 / 6.1).
 */
type ModuleManagerGitLabAuthService = Pick<GitLabAuthService, 'status' | 'getActiveSession' | 'markTokenRejected'>
	& Partial<Pick<GitLabAuthService, 'onDidChangeStatus'>>;

type ModuleManagerGitLabCatalogService = Pick<GitLabCatalogService, 'fetchModules' | 'fetchReadme' | 'fetchRepositoryFile'>
	& Partial<Pick<GitLabCatalogService, 'setProjectStarred' | 'fetchBranches' | 'fetchTags' | 'fetchCommits' | 'fetchCommit' | 'fetchReleases' | 'downloadReleaseAsset' | 'detectRemoteLabviewVersion' | 'fetchCreatableGroups' | 'createProject'>>;

export interface ModuleManagerControllerDeps {
	authService?: ModuleManagerAuthService;
	githubService?: ModuleManagerGithubService;
	gitlabAuthService?: ModuleManagerGitLabAuthService;
	gitlabCatalogService?: ModuleManagerGitLabCatalogService;
	versionService?: ModuleManagerVersionService;
	workspaceModuleService?: WorkspaceModuleService;
	viewProvider?: IModuleViewProvider;
	logger?: Logger;
}

export class ModuleManagerController {
	private readonly logger: Logger;
	private readonly authService: ModuleManagerAuthService;
	private readonly githubService: ModuleManagerGithubService;
	private readonly gitlabAuthService?: ModuleManagerGitLabAuthService;
	private readonly gitlabCatalogService: ModuleManagerGitLabCatalogService;
	private readonly versionService: ModuleManagerVersionService;
	private readonly cacheStore: ModuleCacheStore;
	private readonly sidebarViewProvider: ModuleSidebarViewProvider = new ModuleSidebarViewProvider({
		onLogin: () => {
			void this.loginCommand();
		},
		onManageAccounts: () => {
			void vscode.commands.executeCommand(COMMAND_IDS.manageAccounts);
		},
		onRefresh: () => {
			void this.refreshCommand();
		},
		onInitializeWorkspace: () => {
			void this.initializeWorkspaceCommand();
		},
		onToggleStar: (entry) => {
			void this.toggleStarCommand(entry);
		},
		onOpenReadme: (entry) => {
			void this.openReadmeCommand(entry);
		},
		onOpenRepository: (entry) => {
			void this.openRepositoryCommand(entry);
		},
		onPreviewReadme: (entry) => {
			void openBuiltinReadmePreview(entry, this.getReadmeServiceDeps());
		},
		onApplySelection: (entry) => {
			void this.applyToWorkspaceCommand(entry);
		},
		onRemoveModule: (entry) => {
			void this.removeModuleCommand(entry);
		},
		onUpdateModule: (entry) => {
			void this.updateModuleCommand(entry);
		},
		onToggleLocalModuleLock: (entry) => {
			void this.toggleLocalModuleLockCommand(entry);
		},
		onSwitchLocalModuleMethod: (entry) => {
			void this.switchLocalModuleMethodCommand(entry);
		},
		onCreateLocalRepository: (entry) => {
			void this.createLocalFolderRepositoryCommand(entry);
		},
		onLinkLocalRepository: (entry) => {
			void this.linkLocalFolderRepositoryCommand(entry);
		},
		onRecordLocalModule: (entry) => {
			void this.recordLocalModuleCommand(entry);
		},
		onRemoveLocalModuleRecord: (entry) => {
			void this.removeLocalModuleRecordCommand(entry);
		},
		onOpenLocalFolder: (entry) => {
			void this.openLocalFolderCommand(entry);
		},
		onSelectionChange: (moduleKeys) => {
			this.setSelectedModuleKeys(moduleKeys);
		},
		onSortChange: (sortState) => {
			this.updateSortState(sortState);
		},
	}, {
		getExtensionUri: () => this.context.extensionUri,
		getLocalResourceRoots: () => [this.readmeAssetCache.rootUri],
	});
	// IModuleViewProvider abstraction (review item 2.2). Tests can swap this out.
	private treeDataProvider: IModuleViewProvider;
	private readonly readmeAssetCache: ReadmeAssetCache;
	private readonly workspaceModuleService: WorkspaceModuleService;
	private readonly readmeCache: Record<string, string>;
	private githubModules: CsmModuleEntry[] = [];
	private gitlabModules: CsmModuleEntry[] = [];
	private availableModules: CsmModuleEntry[] = [];
	private currentGitLabScopeKey: string | undefined;
	private readonly autoFetchedGitLabScopes = new Set<string>();
	private lastGitHubRefreshAt: string | undefined;
	private lastGitLabRefreshAt: string | undefined;
	private currentSortState: ModuleSortState = DEFAULT_MODULE_SORT_STATE;
	private readonly appliedModuleKeys = new Set<string>();
	private readonly selectedModuleKeys = new Set<string>();
	/** 模块当前版本提交信息缓存（key=`owner/name`，issue #37） */
	private versionCache: Record<string, ModuleVersionCacheEntry> = {};
	/** 远端有新提交的检测结果（issue #90）：绑定检测时的 workspace 与本地 ref，避免过期误报 */
	private remoteAheadRefs: { workspaceRoot: string; refs: Map<string, string> } | undefined;
	private currentToken: string | undefined;
	private currentAccountId: string | undefined;
	private currentAccountLabel: string | undefined;
	private lastTokenVerifiedAt = 0;
	private recentNamespaceByWorkspace: Record<string, string>;
	/** 监听仓库 .git 目录变更，提交后自动刷新侧边栏工作区状态（issue #90） */
	private gitWatcher: vscode.FileSystemWatcher | undefined;
	private gitWatcherRoot: string | undefined;
	private gitWatcherDebounce: ReturnType<typeof setTimeout> | undefined;
	/** 会话内用户已拒绝恢复的固定版本模块（key=`owner/name`，issue #96：避免每次刷新重复弹窗） */
	private readonly skippedFixedVersionRestoreKeys = new Set<string>();
	/** 一致性检查 → 弹窗 → 执行期间的并发锁（issue #96：启动 / git watcher / 手动刷新重叠时只弹一次窗） */
	private fixedVersionSyncInFlight = false;
	private static readonly TOKEN_VERIFY_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

	constructor(private readonly context: vscode.ExtensionContext, deps: ModuleManagerControllerDeps = {}) {
		this.logger = deps.logger ?? getLogger();
		this.authService = deps.authService ?? new AuthService(this.logger);
		this.githubService = deps.githubService ?? new GitHubModuleService(this.logger);
		this.gitlabAuthService = deps.gitlabAuthService ?? (context.secrets ? new GitLabAuthService(context.secrets, this.logger) : undefined);
		this.gitlabCatalogService = deps.gitlabCatalogService ?? new GitLabCatalogService(this.logger);
		const sharedGitRunner = new GitService(this.logger, () => this.getGitLabBaseUrl());
		this.versionService = deps.versionService ?? new ModuleVersionService(
			this.githubService as unknown as ConstructorParameters<typeof ModuleVersionService>[0],
			sharedGitRunner,
			this.logger,
			this.createGitLabVersionProvider(),
		);
		this.workspaceModuleService = deps.workspaceModuleService ?? new WorkspaceModuleService(sharedGitRunner, {
			getGitLabBaseUrl: () => this.getGitLabBaseUrl(),
			downloadGitLabReleaseAsset: (asset, token) => this.downloadGitLabReleaseAsset(asset, token),
		});
		this.treeDataProvider = deps.viewProvider ?? this.sidebarViewProvider;
		this.cacheStore = new ModuleCacheStore(context.globalState);
		this.readmeAssetCache = new ReadmeAssetCache(context.globalStorageUri);
		this.currentSortState = this.cacheStore.getModuleSortState();
		this.recentNamespaceByWorkspace = this.cacheStore.getRecentNamespaceByWorkspace();
		this.versionCache = this.cacheStore.getModuleVersionCache();
		// Pull any legacy in-memory copy from GlobalState (for backward compat),
		// but do NOT persist new entries there going forward — the filesystem
		// asset cache is the single source of truth (review item 3.5).
		this.readmeCache = this.cacheStore.getReadmeCache();
		void this.cacheStore.clearReadmeCache();
	}

	private createGitLabVersionProvider(): ModuleVersionGitLabProvider {
		const isGitLabRepository = (repoUrl?: string): boolean => {
			if (!repoUrl) {
				return false;
			}
			return inferProviderFromSourceUrl(repoUrl, this.getGitLabBaseUrl()) === 'gitlab';
		};
		const withTarget = async <T>(fn: (session: GitLabSession) => Promise<T>): Promise<T> => {
			const session = await this.gitlabAuthService?.getActiveSession();
			if (!session) {
				throw new GitLabCatalogError('token');
			}
			return fn(session);
		};
		return {
			isGitLabRepository,
			listBranches: (owner, repo, token) => withTarget((s) => {
				if (typeof this.gitlabCatalogService.fetchBranches !== 'function') {
					throw new GitLabCatalogError('response');
				}
				return this.gitlabCatalogService.fetchBranches(s.target, token ?? s.token, owner, repo);
			}),
			listTags: (owner, repo, token) => withTarget((s) => {
				if (typeof this.gitlabCatalogService.fetchTags !== 'function') {
					throw new GitLabCatalogError('response');
				}
				return this.gitlabCatalogService.fetchTags(s.target, token ?? s.token, owner, repo);
			}),
			listReleases: (owner, repo, token) => withTarget((s) => {
				if (typeof this.gitlabCatalogService.fetchReleases !== 'function') {
					return Promise.resolve([]);
				}
				return this.gitlabCatalogService.fetchReleases(s.target, token ?? s.token, owner, repo);
			}),
			listCommits: (owner, repo, branch, token) => withTarget((s) => {
				if (typeof this.gitlabCatalogService.fetchCommits !== 'function') {
					throw new GitLabCatalogError('response');
				}
				return this.gitlabCatalogService.fetchCommits(s.target, token ?? s.token, owner, repo, branch);
			}),
			resolveCommitInfo: (owner, repo, sha, token) => withTarget((s) => {
				if (typeof this.gitlabCatalogService.fetchCommit !== 'function') {
					return Promise.resolve({});
				}
				return this.gitlabCatalogService.fetchCommit(s.target, token ?? s.token, owner, repo, sha);
			}),
		};
	}

	private async downloadGitLabReleaseAsset(asset: ModuleReleaseAssetInfo, token?: string): Promise<Buffer> {
		const session = await this.gitlabAuthService?.getActiveSession();
		if (!session) {
			throw new Error(`Failed to download release asset ${asset.name}: HTTP 401`);
		}
		if (asset.providerBaseUrl && gitLabBaseUrl(session.target).toLowerCase() !== asset.providerBaseUrl.toLowerCase()) {
			throw new Error(`Failed to download release asset ${asset.name}: HTTP 403`);
		}
		if (typeof this.gitlabCatalogService.downloadReleaseAsset !== 'function') {
			throw new Error(`Failed to download release asset ${asset.name}: HTTP 501`);
		}
		return this.gitlabCatalogService.downloadReleaseAsset(session.target, token ?? session.token, asset);
	}

	private resolveEntryProvider(entry: { provider?: ModuleProviderKind; repoUrl?: string; source?: string }): ModuleProviderKind {
		if (entry.provider) {
			return entry.provider;
		}
		return inferProviderFromSourceUrl(entry.repoUrl ?? entry.source, this.getGitLabBaseUrl()) ?? 'github';
	}

	private async resolveAuthTokenForEntry(
		entry: { provider?: ModuleProviderKind; repoUrl?: string; source?: string },
		interactiveGitHub: boolean,
	): Promise<string | undefined> {
		if (this.resolveEntryProvider(entry) === 'gitlab') {
			const session = await this.gitlabAuthService?.getActiveSession();
			if (!session) {
				return undefined;
			}
			const url = (entry.repoUrl ?? entry.source ?? '').trim();
			const baseUrl = gitLabBaseUrl(session.target);
			if (url && !url.toLowerCase().startsWith(baseUrl.toLowerCase())) {
				return undefined;
			}
			return session.token;
		}
		return this.ensureToken(interactiveGitHub);
	}

	private promptManageAccountsToast(message: string): void {
		const manageLabel = t('manageAccounts');
		void vscode.window.showWarningMessage(message, manageLabel).then((chosen) => {
			if (chosen === manageLabel) {
				void vscode.commands.executeCommand(COMMAND_IDS.manageAccounts);
			}
		});
	}

	private getReadmeServiceDeps(): ReadmePreviewServiceDeps {
		return {
			readmeCache: this.readmeCache,
			readmeAssetCache: this.readmeAssetCache,
			githubService: this.githubService,
			gitlabCatalogService: this.gitlabCatalogService,
			getGitLabSession: async () => this.gitlabAuthService?.getActiveSession(),
			onGitLabTokenRejected: (session: GitLabSession) => {
				this.gitlabAuthService?.markTokenRejected(session.target, session.identity.id);
			},
			logger: this.logger,
			ensureToken: (interactive) => this.ensureToken(interactive),
		};
	}

	private registerCommand<T extends unknown[]>(
		subscriptions: vscode.Disposable[],
		commandId: string,
		handler: (...args: T) => Promise<void> | void,
	): void {
		subscriptions.push(
			vscode.commands.registerCommand(commandId, wrapCommand(commandId, handler, this.logger)),
		);
	}

	public register(subscriptions: vscode.Disposable[]): void {
		subscriptions.push(vscode.window.registerWebviewViewProvider(VIEW_IDS.moduleSidebar, this.sidebarViewProvider, {
			webviewOptions: { retainContextWhenHidden: true },
		}));
		// 扩展停用时清理 git watcher 与待执行的去抖刷新（issue #90）
		subscriptions.push(new vscode.Disposable(() => this.disposeGitWatcher()));
		if (typeof this.gitlabAuthService?.onDidChangeStatus === 'function') {
			subscriptions.push(this.gitlabAuthService.onDidChangeStatus((status) => {
				void this.handleGitLabStatusChange(status);
			}));
		}

		this.registerCommand(subscriptions, COMMAND_IDS.login, () => this.loginCommand());
		this.registerCommand(subscriptions, COMMAND_IDS.logout, () => this.logoutCommand());
		this.registerCommand(subscriptions, COMMAND_IDS.refresh, () => this.refreshCommand());
		this.registerCommand(subscriptions, COMMAND_IDS.initializeWorkspace, () => this.initializeWorkspaceCommand());
		this.registerCommand(subscriptions, COMMAND_IDS.openReadme, (entry?: CsmModuleEntry | ModuleTreeItem) => this.openReadmeCommand(entry));
		this.registerCommand(subscriptions, COMMAND_IDS.applyToWorkspace, (entry?: CsmModuleEntry | ModuleTreeItem) => this.applyToWorkspaceCommand(entry));
		this.registerCommand(subscriptions, COMMAND_IDS.removeModule, (entry?: CsmModuleEntry | ModuleTreeItem) => this.removeModuleCommand(entry));
		this.registerCommand(subscriptions, COMMAND_IDS.updateModule, (entry?: CsmModuleEntry | ModuleTreeItem) => this.updateModuleCommand(entry));
		this.registerCommand(subscriptions, COMMAND_IDS.contextApplyModule, (context?: WebviewModuleContext) => this.contextApplyModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextOpenReadme, (context?: WebviewModuleContext) => this.contextOpenReadmeCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextRemoveModule, (context?: WebviewModuleContext) => this.contextRemoveModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextUpdateModule, (context?: WebviewModuleContext) => this.contextUpdateModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextSelectModule, (context?: WebviewModuleContext) => this.contextSelectModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextClearModuleSelection, (context?: WebviewModuleContext) => this.contextClearModuleSelectionCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextOpenFolder, (context?: WebviewModuleContext) => this.contextOpenFolderCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextOpenRepository, (context?: WebviewModuleContext) => this.contextOpenRepositoryCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextOpenGitLabRepository, (context?: WebviewModuleContext) => this.contextOpenRepositoryCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextStarModule, (context?: WebviewModuleContext) => this.contextStarModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextUnstarModule, (context?: WebviewModuleContext) => this.contextUnstarModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextLockLocalModule, (context?: WebviewModuleContext) => this.contextLockLocalModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextUnlockLocalModule, (context?: WebviewModuleContext) => this.contextUnlockLocalModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextSwitchLocalModuleMethod, (context?: WebviewModuleContext) => this.contextSwitchLocalModuleMethodCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextLinkLocalRepository, (context?: WebviewModuleContext) => this.contextLinkLocalRepositoryCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextCreateLocalRepository, (context?: WebviewModuleContext) => this.contextCreateLocalRepositoryCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextRecordLocalModule, (context?: WebviewModuleContext) => this.contextRecordLocalModuleCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.contextRemoveLocalModuleRecord, (context?: WebviewModuleContext) => this.contextRemoveLocalModuleRecordCommand(context));
		this.registerCommand(subscriptions, COMMAND_IDS.setSortOrder, (field?: ModuleSortField) => this.setSortOrderCommand(field));

		// 延迟读取缓存快照，让 Webview 先渲染骨架屏，提升启动感知速度
		// 使用微任务而非 setTimeout，确保测试中 await Promise.resolve() 能 flush
		void Promise.resolve().then(() => {
			const cached = this.cacheStore.getModuleSnapshot();
			this.restoreCachedAuthentication(this.cacheStore.getAuthSnapshot());
			if (this.gitlabAuthService && 'account' in this.gitlabAuthService.status) {
				void this.handleGitLabStatusChange(this.gitlabAuthService.status);
			}
			if (typeof this.treeDataProvider.setOfflineMode === 'function') {
				this.treeDataProvider.setOfflineMode(true);
			}
			this.lastGitHubRefreshAt = cached?.lastRefreshAt;
			this.updateLastRefreshDescription(cached);
			if (cached) {
				this.applyCachedModules(cached);
			} else if (this.gitlabModules.length > 0) {
				this.publishCombinedModules();
			} else {
				this.githubModules = [];
				this.availableModules = [];
				this.setSelectedModuleKeys([]);
				this.treeDataProvider.setError(t('noCachedModulesBody'));
			}
			if (typeof this.treeDataProvider.setSortOrder === 'function') {
				this.treeDataProvider.setSortOrder(this.currentSortState);
			}
			// 立即用缓存的工作区状态渲染本地区域，避免首次打开视图时慢一拍；
			// 后台 refreshSidebarWorkspaceState 完成后会用最新结果覆盖。
			const cachedWorkspace = this.cacheStore.getWorkspaceContextCache();
			if (cachedWorkspace && typeof this.treeDataProvider.setWorkspaceContext === 'function') {
				this.treeDataProvider.setWorkspaceContext(cachedWorkspace);
			}
		});
		void this.setSelectionContexts();
		// 后台刷新时在侧边栏标题显示同步状态
		if (typeof this.treeDataProvider.setViewDescription === 'function') {
			this.treeDataProvider.setViewDescription(t('loadingModules'));
		}
		const sidebarWorkspaceRefresh = this.refreshSidebarWorkspaceState();
		void sidebarWorkspaceRefresh.catch((error) => {
			const message = getUserFacingErrorMessage(error, 'config');
			this.logger.error(`Failed to refresh local workspace lock state during registration: ${message}`);
			void vscode.window.showErrorMessage(t('commandErrorPrefix', { message }));
		});

		const initRefresh = this.refreshWorkspaceInitializationState({ prompt: true });
		void initRefresh.catch((error) => {
			this.logger.error(`Failed to refresh workspace initialization state during registration: ${error instanceof Error ? error.message : String(error)}`);
		});
	}

	public async applyToWorkspaceCommand(entry?: CsmModuleEntry | ModuleTreeItem, useOnlyEntry = false): Promise<void> {
		const resolvedEntry = this.resolveModuleEntry(entry);
		const selectedEntries = useOnlyEntry
			? (resolvedEntry ? [resolvedEntry] : [])
			: this.getSelectedModules(resolvedEntry);
		if (selectedEntries.length === 0) {
			void vscode.window.showWarningMessage(t('selectModuleToApply'));
			return;
		}

		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeApply'));
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot: applyRoot } = ctx;

		const githubEntries = selectedEntries.filter((e) => this.resolveEntryProvider(e) === 'github');
		const gitlabEntries = selectedEntries.filter((e) => this.resolveEntryProvider(e) === 'gitlab');

		let githubToken = githubEntries.length > 0 ? await this.ensureToken(false) : undefined;
		if (!githubToken && githubEntries.some((moduleEntry) => moduleEntry.visibility === 'private')) {
			githubToken = await this.ensureToken(true);
			if (!githubToken) {
				void vscode.window.showWarningMessage(t('signInRequiredForPrivate'));
				return;
			}
		}

		let gitlabToken: string | undefined;
		if (gitlabEntries.length > 0) {
			const glSession = await this.gitlabAuthService?.getActiveSession();
			const baseUrl = glSession ? gitLabBaseUrl(glSession.target).toLowerCase() : '';
			const allMatch = Boolean(glSession) && gitlabEntries.every((e) => e.repoUrl.toLowerCase().startsWith(baseUrl));
			if (allMatch && glSession) {
				gitlabToken = glSession.token;
			} else if (gitlabEntries.some((e) => e.visibility === 'private')) {
				this.promptManageAccountsToast(t('gitlabSignInRequiredForPrivate'));
				return;
			}
		}
		const tokenForModule = (moduleEntry: CsmModuleEntry): string | undefined =>
			this.resolveEntryProvider(moduleEntry) === 'gitlab' ? gitlabToken : githubToken;

		const initialConfig = await this.resolveLocalModuleConfig(workspaceFolder, applyRoot);
		if (!initialConfig) {
			return;
		}
		let config: LocalModuleConfig = initialConfig;
		await this.refreshWorkspaceInitializationState({ prompt: false });

		const singleProvider: ModuleProviderKind = selectedEntries.length === 1
			? this.resolveEntryProvider(selectedEntries[0])
			: 'github';
		const applyMethod = await this.promptApplyMethod(selectedEntries.length, {
			gitAvailable: !!repoRoot,
			provider: singleProvider,
		});
		if (!applyMethod) {
			return;
		}

		const targetNamespace = await this.promptApplyTargetNamespace(workspaceFolder, applyRoot, config);
		if (typeof targetNamespace === 'undefined') {
			return;
		}
		// 版本来源 / Release 选择（issue #37）：
		// - release 引入方式（仅单选）：弹 release 列表选具体 release 后下载附件
		// - submodule / copy 单选：版本来源选择（置顶“使用默认分支”，不再包含 release）
		// - 多选：不提供版本选择，沿用默认分支（现状）
		let versionSelection: ModuleVersionSelection | undefined;
		if (applyMethod === 'release') {
			const singleEntry = selectedEntries[0];
			versionSelection = await this.promptReleaseSelection(singleEntry, tokenForModule(singleEntry));
			if (!versionSelection) {
				return;
			}
		} else if (selectedEntries.length === 1) {
			const singleEntry = selectedEntries[0];
			const defaultBranch = singleEntry.defaultBranch || 'main';
			versionSelection = await this.promptVersionSelection(
				{
					owner: singleEntry.owner,
					name: singleEntry.name,
					source: singleEntry.repoUrl,
					branch: defaultBranch,
					moduleLabel: `${singleEntry.owner}/${singleEntry.name}`,
				},
				tokenForModule(singleEntry),
				{
					label: t('applyUseDefaultBranchOption', { branch: defaultBranch }),
					detail: t('applyUseDefaultBranchDetail', { branch: defaultBranch }),
				},
			);
			// 取消版本选择：保持现状，使用默认分支继续应用
		}
		const explicitTargetPathsByModuleKey = new Map<string, string>();
		for (const moduleEntry of selectedEntries) {
			explicitTargetPathsByModuleKey.set(
				this.getModuleKey(moduleEntry),
				this.workspaceModuleService.getTargetRelativePath(config, moduleEntry, targetNamespace),
			);
		}

		const duplicateTargets = this.findDuplicateTargetPaths(config, selectedEntries, explicitTargetPathsByModuleKey);
		if (duplicateTargets.length > 0) {
			void vscode.window.showErrorMessage(t('duplicateTargetPaths', { paths: duplicateTargets.join(', ') }));
			return;
		}

		const occupiedTargets = await this.findOccupiedTargetPaths(applyRoot, config, selectedEntries, explicitTargetPathsByModuleKey);
		if (occupiedTargets.length > 0) {
			const prefix = applyMethod === 'copy' ? t('copyTargetExists') : t('targetPathExists');
			void vscode.window.showWarningMessage(`${prefix}: ${occupiedTargets.join(', ')}`);
			return;
		}
		const applyMethodLabel = getApplyMethodLabel(applyMethod, singleProvider);

		// 单选且选择了具体版本时，确认框展示目标版本（issue #37）
		const versionLabel = versionSelection && versionSelection.kind !== 'latest'
			? versionSelection.label
			: undefined;
		const confirmation = await vscode.window.showWarningMessage(
			versionLabel
				? t('applyConfirmationWithVersion', {
					count: selectedEntries.length,
					repository: path.basename(applyRoot),
					method: applyMethodLabel,
					root: config.root,
					version: versionLabel,
				})
				: t('applyConfirmation', {
					count: selectedEntries.length,
					repository: path.basename(applyRoot),
					method: applyMethodLabel,
					root: config.root,
				}),
			{ modal: true },
			t('applyAction'),
		);
		if (confirmation !== t('applyAction')) {
			return;
		}

		let appliedCount = 0;
		const appliedEntriesForAutoStar: CsmModuleEntry[] = [];
		const writeConfigSafely = async (latest: LocalModuleConfig): Promise<void> => {
			await this.workspaceModuleService.writeConfig(latest);
		};

		try {
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('progressApplying', { count: selectedEntries.length, method: applyMethodLabel }),
					cancellable: false,
				},
				async (progress) => {
					if (applyMethod === 'copy') {
						// Copy mode is independent per-module; run in parallel and collect results,
						// then atomically merge into config in one write (review item 2.4).
						const settled = await Promise.allSettled(
							selectedEntries.map(async (moduleEntry) => {
								const explicitTargetPath = explicitTargetPathsByModuleKey.get(this.getModuleKey(moduleEntry));
								try {
									const applied = await this.workspaceModuleService.applyModule(
										applyRoot,
										config,
										moduleEntry,
										applyMethod,
										tokenForModule(moduleEntry),
										(msg) => progress.report({ message: msg }),
										explicitTargetPath,
										versionSelection && versionSelection.kind !== 'latest' ? versionSelection : undefined,
									);
									return applied;
								} finally {
									progress.report({
										increment: 100 / selectedEntries.length,
										message: `${moduleEntry.owner}/${moduleEntry.name}`,
									});
								}
							}),
						);
						const successes: LocalModuleConfigEntry[] = [];
						const failures: string[] = [];
						for (let i = 0; i < settled.length; i += 1) {
							const result = settled[i];
							const moduleEntry = selectedEntries[i];
							if (result.status === 'fulfilled') {
								successes.push(result.value);
								appliedEntriesForAutoStar.push(moduleEntry);
							} else {
								failures.push(`${moduleEntry.owner}/${moduleEntry.name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`);
							}
						}
						for (const applied of successes) {
							config = this.workspaceModuleService.withAppliedModule(config, applied);
						}
						appliedCount = successes.length;
						if (successes.length > 0) {
							await writeConfigSafely(config);
						}
						if (failures.length > 0) {
							throw new Error(failures.join('; '));
						}
					} else {
						// Submodule mode must run serially because git submodule add can race.
						for (const moduleEntry of selectedEntries) {
							const explicitTargetPath = explicitTargetPathsByModuleKey.get(this.getModuleKey(moduleEntry));
							const applied = await this.workspaceModuleService.applyModule(
								applyRoot,
								config,
								moduleEntry,
								applyMethod,
								tokenForModule(moduleEntry),
								(msg) => progress.report({ message: msg }),
								explicitTargetPath,
								versionSelection && versionSelection.kind !== 'latest' ? versionSelection : undefined,
							);
							config = this.workspaceModuleService.withAppliedModule(config, applied);
							await writeConfigSafely(config);
							appliedCount += 1;
							appliedEntriesForAutoStar.push(moduleEntry);
							progress.report({
								increment: 100 / selectedEntries.length,
								message: `${moduleEntry.owner}/${moduleEntry.name}`,
							});
						}
					}
				},
			);
		} catch (error) {
			await this.autoStarImportedModules(appliedEntriesForAutoStar);
			const message = getUserFacingErrorMessage(error, 'apply');
			const prefix = appliedCount > 0
				? t('applyPartialFailure', { appliedCount, selectedCount: selectedEntries.length })
				: t('applyFailed');
			this.logger.error(`${prefix}: ${message}`);
			void vscode.window.showErrorMessage(`${prefix}: ${message}`);
			return;
		}

		await this.autoStarImportedModules(appliedEntriesForAutoStar);

		// 单选指定版本时，应用成功后缓存提交信息，便于侧边栏展示当前版本（issue #37）
		if (versionSelection && versionSelection.kind !== 'latest' && appliedCount > 0) {
			const singleEntry = selectedEntries[0];
			const appliedEntry = this.findAppliedEntryFor(config, singleEntry);
			if (appliedEntry) {
				await this.cacheModuleVersionInfo(appliedEntry, singleEntry, versionSelection, tokenForModule(singleEntry));
			}
		}

		void vscode.window.showInformationMessage(
			t('applySuccess', {
				count: selectedEntries.length,
				method: applyMethodLabel,
				configPath: path.relative(applyRoot, config.configPath).replace(/\\/g, '/'),
			}),
		);
		// 应用成功后清除勾选状态：残留选择会让已应用模块仍显示为选中，
		// 且会连带影响下一次批量应用（把已应用模块再次纳入目标集合）。
		this.setSelectedModuleKeys([]);
		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	public async removeModuleCommand(entry?: CsmModuleEntry | ModuleTreeItem): Promise<void> {
		const resolvedEntry = this.resolveModuleEntry(entry);
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeRemove'));
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot } = ctx;
		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			void vscode.window.showWarningMessage(t('noWorkspaceConfig'));
			return;
		}
		let currentConfig = config;
		const targets = this.getRemovalTargets(currentConfig, resolvedEntry);
		if (targets.length === 0) {
			void vscode.window.showWarningMessage(resolvedEntry ? t('selectedModuleNotApplied') : t('selectModuleToRemove'));
			return;
		}
		if (targets.some((removable) => removable.method === 'submodule') && !repoRoot) {
			void vscode.window.showErrorMessage(t('workspaceNotGitRepo'));
			return;
		}
		const target = targets[0];
		const targetLabel = `${target.owner}/${target.name}`;
		const repository = path.basename(workspaceRoot) || workspaceFolder.name;
		const confirmationMessage = targets.length === 1
			? t('removeConfirmation', {
				module: targetLabel,
				repository,
				targetPath: target.path,
			})
			: t('removeSelectionConfirmation', {
				count: targets.length,
				repository,
			});
		const confirmation = await vscode.window.showWarningMessage(
			confirmationMessage,
			{ modal: true },
			t('removeAction'),
		);
		if (confirmation !== t('removeAction')) {
			return;
		}
		try {
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: targets.length === 1
						? t('progressRemoving', { module: targetLabel })
						: t('progressRemovingSelection', { count: targets.length }),
					cancellable: false,
				},
				async (progress) => {
					for (const removable of targets) {
						await this.workspaceModuleService.removeModule(workspaceRoot, removable, repoRoot);
						currentConfig = this.workspaceModuleService.withoutModule(currentConfig, removable.key);
						await this.workspaceModuleService.writeConfig(currentConfig);
						progress.report({
							increment: 100 / targets.length,
							message: `${removable.owner}/${removable.name}`,
						});
					}
				},
			);
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'remove');
			if (targets.length === 1) {
				this.logger.error(`Failed to remove module ${target.owner}/${target.name}: ${message}`);
			} else {
				this.logger.error(`Failed to remove ${targets.length} selected modules: ${message}`);
			}
			void vscode.window.showErrorMessage(t('removeFailed', { message }));
			return;
		}
		void vscode.window.showInformationMessage(
			targets.length === 1
				? t('removeSuccess', { module: targetLabel })
				: t('removeSelectionSuccess', { count: targets.length }),
		);
		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	public async updateModuleCommand(entry?: CsmModuleEntry | ModuleTreeItem): Promise<void> {
		const resolvedEntry = this.resolveModuleEntry(entry);
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeUpdate'));
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot } = ctx;
		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			void vscode.window.showWarningMessage(t('noWorkspaceConfig'));
			return;
		}
		const target = this.findAppliedEntryFor(config, resolvedEntry);
		if (!target) {
			void vscode.window.showWarningMessage(t('selectedModuleNotApplied'));
			return;
		}
		if (target.method === 'submodule' && !repoRoot) {
			void vscode.window.showErrorMessage(t('workspaceNotGitRepo'));
			return;
		}
		const moduleEntry = this.findAvailableModuleForConfigEntry(target) ?? this.synthesizeModuleEntry(target);
		const targetProvider = this.resolveEntryProvider({ provider: moduleEntry.provider, source: target.source });
		const authToken = await this.resolveAuthTokenForEntry(
			{ provider: targetProvider, repoUrl: moduleEntry.repoUrl, source: target.source },
			targetProvider === 'github' && moduleEntry.visibility === 'private',
		);
		if (!authToken && targetProvider === 'gitlab' && moduleEntry.visibility === 'private') {
			this.promptManageAccountsToast(t('gitlabSignInRequiredForPrivate'));
			return;
		}
		const targetLabel = `${target.owner}/${target.name}`;
		try {
			// 第一步：选择版本来源
			// 第一步：选择版本来源 / Release（issue #37）
			// - release 引入方式：弹 release 列表选具体 release
			// - submodule / copy：版本来源选择（不再包含 release）
			let selection: ModuleVersionSelection | undefined;
			if (target.method === 'release') {
				selection = await this.promptReleaseSelection(moduleEntry, authToken);
			} else {
				const branch = target.branch || moduleEntry.defaultBranch || 'main';
				selection = await this.promptVersionSelection(
					{
						owner: target.owner,
						name: target.name,
						source: target.source,
						branch,
						moduleLabel: `${target.owner}/${target.name}`,
					},
					authToken,
					{
						label: t('updateToLatestOption', { branch }),
						detail: t('updateToLatestDetail', { branch }),
					},
				);
			}
			if (!selection) {
				return;
			}

			// 更新到最新：解析分支 HEAD 并复用原有"已是最新"提示
			let backupDirectory: string | undefined;
			if (selection.kind === 'latest') {
				if (target.method === 'copy') {
					const preview = await this.workspaceModuleService.previewCopyModuleUpdate(workspaceRoot, target, moduleEntry, authToken);
					if (!preview.needsUpdate) {
						void vscode.window.showInformationMessage(t('moduleAlreadyUpToDate', {
							module: targetLabel,
							branch: preview.branch,
							ref: this.formatShortRef(preview.latestRef),
						}));
						return;
					}
					selection.ref = preview.latestRef;
					selection.label = `${this.formatShortSha(preview.latestRef)} · ${t('latestRef')}`;
					backupDirectory = preview.backupDirectory;
				} else {
					const latestRef = await this.workspaceModuleService.resolveRemoteBranchRef(workspaceRoot, target.source, selection.branch, authToken);
					selection.ref = latestRef;
					selection.label = `${this.formatShortSha(latestRef)} · ${t('latestRef')}`;
				}
			}

			// 确认对话框：当前版本 → 目标版本 + 备份提示
			const confirmed = await this.confirmVersionUpdate(target, selection, targetLabel, backupDirectory);
			if (!confirmed) {
				return;
			}

			let updateResult: ModuleUpdateResult | undefined;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('progressUpdating', { module: targetLabel }),
					cancellable: false,
				},
				async () => {
					const options: UpdateModuleOptions = { authToken, repoRoot, selection };
					updateResult = await this.workspaceModuleService.updateModule(
						workspaceRoot,
						target,
						moduleEntry,
						options,
					);
					config = this.workspaceModuleService.withAppliedModule(config!, updateResult.entry);
					await this.workspaceModuleService.writeConfig(config);
					await this.cacheModuleVersionInfo(updateResult.entry, moduleEntry, selection, authToken);
				},
			);
			const versionLabel = this.formatTargetVersionLabel(updateResult!.entry, selection);
			void vscode.window.showInformationMessage(
				updateResult!.backupPath
					? t('updateSuccessVersionWithBackup', {
						module: targetLabel,
						version: versionLabel,
						backupPath: updateResult!.backupPath,
					})
					: t('updateSuccessVersion', {
						module: targetLabel,
						version: versionLabel,
					}),
			);
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'update');
			this.logger.error(`Failed to update module ${target.owner}/${target.name}: ${message}`);
			void vscode.window.showErrorMessage(t('updateFailed', { message }));
			return;
		}
		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	// ----------------------------------------------------------------------
	// 模块版本选择（issue #37）
	// ----------------------------------------------------------------------

	/**
	 * 第一步：选择版本来源（最新/使用默认分支 / 提交记录 / 标签 / 分支）。
	 * release 已作为独立引入方式，不再出现在版本来源中。
	 * 选择具体来源后进入第二步选择具体版本；分支来源会再进入该分支的提交列表。
	 */
	private async promptVersionSelection(
		context: VersionSelectionContext,
		authToken: string | undefined,
		latestOption: VersionLatestOption,
	): Promise<ModuleVersionSelection | undefined> {
		const { owner, name, branch, moduleLabel } = context;
		const repoUrl = context.source;
		const sourceItems: VersionSourceQuickPickItem[] = [
			{
				label: latestOption.label,
				detail: latestOption.detail,
				versionSource: 'latest',
				alwaysShow: true,
			},
			{
				label: t('versionSourceCommits'),
				detail: t('versionSourceCommitsDetail', { count: VERSION_LIST_LIMIT, branch }),
				versionSource: 'commits',
			},
			{
				label: t('versionSourceTags'),
				detail: t('versionSourceTagsDetail', { count: VERSION_LIST_LIMIT }),
				versionSource: 'tags',
			},
			{
				label: t('versionSourceBranches'),
				detail: t('versionSourceBranchesDetail'),
				versionSource: 'branches',
			},
		];
		const pickedSource = await vscode.window.showQuickPick(sourceItems, {
			placeHolder: t('versionSourcePlaceholder', { module: moduleLabel }),
			ignoreFocusOut: true,
		});
		if (!pickedSource) {
			return undefined;
		}

		switch (pickedSource.versionSource) {
			case 'latest':
				return { kind: 'latest', branch, label: latestOption.label };
			case 'commits': {
				const commits = await this.versionService.listCommits(owner, name, branch, repoUrl, authToken);
				return this.pickCommit(commits, branch);
			}
			case 'tags': {
				const tags = await this.versionService.listTags(owner, name, repoUrl, authToken);
				return this.pickTag(tags, branch);
			}
			case 'branches': {
				const branches = await this.versionService.listBranches(owner, name, repoUrl, authToken);
				const pickedBranch = await this.pickBranch(branches);
				if (!pickedBranch) {
					return undefined;
				}
				const commits = await this.versionService.listCommits(owner, name, pickedBranch.name, repoUrl, authToken);
				return this.pickCommit(commits, pickedBranch.name);
			}
			default:
				return undefined;
		}
	}

	private async pickCommit(commits: ModuleCommitInfo[], branch: string): Promise<ModuleVersionSelection | undefined> {
		if (commits.length === 0) {
			void vscode.window.showInformationMessage(t('versionListEmpty', { kind: t('versionKindCommits') }));
			return undefined;
		}
		const items: CommitQuickPickItem[] = commits.map((commit) => ({
			label: this.formatCommitItemLabel(commit),
			description: commit.sha,
			commit,
		}));
		const picked = await vscode.window.showQuickPick(items, {
			placeHolder: t('versionCommitsPlaceholder'),
			ignoreFocusOut: true,
		});
		if (!picked) {
			return undefined;
		}
		return {
			kind: 'commit',
			versionRef: picked.commit.sha,
			ref: picked.commit.sha,
			branch,
			label: picked.label,
			commitInfo: picked.commit.message,
			commitDate: picked.commit.date,
		};
	}

	private async pickTag(tags: ModuleTagInfo[], branch: string): Promise<ModuleVersionSelection | undefined> {
		if (tags.length === 0) {
			void vscode.window.showInformationMessage(t('versionListEmpty', { kind: t('versionKindTags') }));
			return undefined;
		}
		const items: TagQuickPickItem[] = tags.map((tag) => ({
			label: `${tag.name} · ${this.formatShortSha(tag.sha)}${tag.date ? ` · ${formatRelativeDate(tag.date)}` : ''}`,
			description: tag.sha,
			tag,
		}));
		const picked = await vscode.window.showQuickPick(items, {
			placeHolder: t('versionTagsPlaceholder'),
			ignoreFocusOut: true,
		});
		if (!picked) {
			return undefined;
		}
		return {
			kind: 'tag',
			versionRef: picked.tag.name,
			// 注解标签的 sha 可能是 tag 对象 SHA；更新时 git 会按 tag 名解析，无需保证为提交 SHA
			ref: picked.tag.sha,
			branch,
			label: picked.label,
		};
	}

	/**
	 * release 引入方式：弹 release 列表选具体一个（含当前/最新），再下载其附件。
	 */
	private async promptReleaseSelection(
		moduleEntry: CsmModuleEntry,
		authToken: string | undefined,
	): Promise<ModuleVersionSelection | undefined> {
		const releases = await this.versionService.listReleases(
			moduleEntry.owner,
			moduleEntry.name,
			authToken,
			moduleEntry.repoUrl,
		);
		const branch = moduleEntry.defaultBranch || 'main';
		return this.pickRelease(releases, branch);
	}

	private async pickRelease(releases: ModuleReleaseInfo[], branch: string): Promise<ModuleVersionSelection | undefined> {
		if (releases.length === 0) {
			void vscode.window.showInformationMessage(t('versionListEmpty', { kind: t('versionKindReleases') }));
			return undefined;
		}
		const items: ReleaseQuickPickItem[] = releases.map((release) => ({
			label: `${release.name} · ${release.tagName}${release.publishedAt ? ` · ${formatRelativeDate(release.publishedAt)}` : ''}`,
			description: release.tagName,
			release,
		}));
		const picked = await vscode.window.showQuickPick(items, {
			placeHolder: t('versionReleasesPlaceholder'),
			ignoreFocusOut: true,
		});
		if (!picked) {
			return undefined;
		}
		const assets = picked.release.assets ?? [];
		if (assets.length === 0) {
			void vscode.window.showWarningMessage(t('releaseHasNoAssets', { release: picked.release.name }));
			return undefined;
		}
		return {
			kind: 'release',
			versionRef: picked.release.tagName,
			releaseName: picked.release.name,
			releaseAssets: assets,
			branch,
			// 确认框/成功提示/侧边栏显示 tag 名（issue #37）；列表本身仍显示「标题 · tag · 时间」
			label: picked.release.tagName,
		};
	}

	private async pickBranch(branches: ModuleBranchInfo[]): Promise<ModuleBranchInfo | undefined> {
		if (branches.length === 0) {
			void vscode.window.showInformationMessage(t('versionListEmpty', { kind: t('versionKindBranches') }));
			return undefined;
		}
		const items: BranchQuickPickItem[] = branches.map((branch) => ({
			label: branch.name,
			description: this.formatShortSha(branch.sha),
			branch,
		}));
		const picked = await vscode.window.showQuickPick(items, {
			placeHolder: t('versionBranchesPlaceholder'),
			ignoreFocusOut: true,
		});
		return picked?.branch;
	}

	/**
	 * 更新确认对话框：显示 当前版本 → 目标版本 + 备份提示（issue #37）。
	 */
	private async confirmVersionUpdate(
		target: LocalModuleConfigEntry,
		selection: ModuleVersionSelection,
		targetLabel: string,
		backupDirectory?: string,
	): Promise<boolean> {
		const current = this.formatCurrentVersionLabel(target);
		const message = target.method === 'submodule'
			? t('versionUpdateSubmoduleConfirmation', { module: targetLabel, current, target: selection.label })
			: backupDirectory
				? t('versionUpdateConfirmationWithBackup', { module: targetLabel, current, target: selection.label, backupDirectory })
				: t('versionUpdateConfirmationWithoutBackup', { module: targetLabel, current, target: selection.label });
		const confirmation = await vscode.window.showWarningMessage(
			message,
			{ modal: true },
			t('updateAction'),
		);
		return confirmation === t('updateAction');
	}

	/**
	 * 生成更新成功提示中的目标版本标签：
	 * tag / release 优先显示来源名称，否则显示 短SHA · 提交信息 · 相对日期。
	 */
	private formatTargetVersionLabel(entry: LocalModuleConfigEntry, selection: ModuleVersionSelection): string {
		if (entry.versionKind === 'release') {
			// 显示 release 的 tag 名（不用标题）
			return entry.versionRef || selection.label || entry.releaseName || t('versionUnknown');
		}
		if (entry.versionKind === 'tag') {
			return entry.versionRef || selection.label || this.formatShortSha(entry.ref) || t('versionUnknown');
		}
		const relative = formatRelativeDate(selection.commitDate);
		const parts = [this.formatShortSha(entry.ref) || t('versionUnknown')];
		if (selection.commitInfo) {
			parts.push(this.truncateCommitMessage(selection.commitInfo));
		}
		if (relative) {
			parts.push(relative);
		}
		return parts.join(' · ');
	}

	/**
	 * 构建当前版本展示文本（确认对话框与侧边栏共用）：
	 * tag / release 优先显示来源名称；branch 显示 分支名 · 短SHA · 提交信息 · 相对日期
	 * （跟随本地实际 HEAD，issue #90）；其余读本地缓存显示 短SHA · 提交信息 · 相对日期。
	 */
	private formatCurrentVersionLabel(target: LocalModuleConfigEntry): string {
		if (target.versionKind === 'release') {
			// 显示 release 的 tag 名（不用标题）
			return target.versionRef || target.releaseName || t('versionUnknown');
		}
		if (target.versionKind === 'tag' && target.versionRef) {
			return target.versionRef;
		}
		if (target.versionKind === 'branch') {
			// branch 类型跟随本地实际 HEAD 展示（issue #90）：
			// ref 与提交信息由 syncTrackedSubmoduleVersions 在刷新时同步
			const parts = [target.versionRef || target.branch || t('versionUnknown')];
			if (target.ref) {
				parts.push(this.formatShortSha(target.ref));
			}
			const cacheEntry = this.versionCache[`${target.owner}/${target.name}`];
			if (cacheEntry && cacheEntry.ref === target.ref && cacheEntry.commitInfo) {
				parts.push(this.truncateCommitMessage(cacheEntry.commitInfo));
				const relative = formatRelativeDate(cacheEntry.date);
				if (relative) {
					parts.push(relative);
				}
			}
			return parts.join(' · ');
		}
		const cacheEntry = this.versionCache[`${target.owner}/${target.name}`];
		const ref = this.formatShortSha(target.ref);
		if (cacheEntry && cacheEntry.ref === target.ref && cacheEntry.commitInfo) {
			const parts = [ref, this.truncateCommitMessage(cacheEntry.commitInfo)];
			const relative = formatRelativeDate(cacheEntry.date);
			if (relative) {
				parts.push(relative);
			}
			return parts.join(' · ');
		}
		return ref || t('versionUnknown');
	}

	/**
	 * 更新成功后把目标版本提交信息写入本地缓存（key=`owner/name`，issue #37），
	 * 供侧边栏展示当前版本时读取，避免每次在线查询。
	 */
	private async cacheModuleVersionInfo(
		updatedEntry: LocalModuleConfigEntry,
		moduleEntry: CsmModuleEntry,
		selection: ModuleVersionSelection,
		authToken: string | undefined,
	): Promise<void> {
		try {
			// Release 附件方式没有对应的提交 SHA，跳过提交信息缓存（侧边栏用 releaseName 展示）
			if (selection.kind === 'release') {
				return;
			}
			const cacheKey = `${updatedEntry.owner}/${updatedEntry.name}`;
			let commitInfo = selection.commitInfo;
			let date = selection.commitDate;
			// 最新 / 标签 / Release 来源在列表阶段没有提交信息，更新后尽力解析一次
			if (!commitInfo) {
				const resolved = await this.versionService.resolveCommitInfo(
					updatedEntry.owner,
					updatedEntry.name,
					updatedEntry.ref,
					updatedEntry.source,
					selection.branch || moduleEntry.defaultBranch || 'main',
					authToken,
				);
				commitInfo = resolved.commitInfo;
				date = resolved.date ?? date;
			}
			this.versionCache = {
				...this.versionCache,
				[cacheKey]: {
					ref: updatedEntry.ref,
					commitInfo,
					date,
				},
			};
			await this.cacheStore.setModuleVersionCache(this.versionCache);
		} catch (error) {
			this.logger.warn(`Failed to cache module version info for ${updatedEntry.owner}/${updatedEntry.name}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	private formatCommitItemLabel(commit: ModuleCommitInfo): string {
		const relative = formatRelativeDate(commit.date);
		const parts = [this.formatShortSha(commit.sha), this.truncateCommitMessage(commit.message)];
		if (relative) {
			parts.push(relative);
		}
		return parts.join(' · ');
	}

	private truncateCommitMessage(message: string): string {
		const singleLine = message.split(/\r?\n/)[0]?.trim() ?? '';
		if (singleLine.length <= 60) {
			return singleLine;
		}
		return `${singleLine.slice(0, 57)}...`;
	}

	private formatShortSha(sha: string | undefined): string {
		if (!sha) {
			return '';
		}
		return sha.length > 10 ? sha.slice(0, 7) : sha;
	}

	public async switchLocalModuleMethodCommand(entry: LocalManagedModuleEntry): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeSwitchMethod'));
			return;
		}
		// 本地模块（method: local）无 GitHub 源，不支持切换引入方式
		if (entry.method === 'local') {
			return;
		}
		const { workspaceFolder, repoRoot } = ctx;
		if (!repoRoot) {
			void vscode.window.showWarningMessage(t('switchMethodRequiresGitRepo'));
			return;
		}

		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, repoRoot);
		if (!config) {
			void vscode.window.showWarningMessage(t('noWorkspaceConfig'));
			return;
		}

		const target = this.findAppliedLocalManagedEntry(config, entry);
		if (!target) {
			void vscode.window.showWarningMessage(t('selectedModuleNotApplied'));
			return;
		}

		const targetProvider = this.resolveEntryProvider({ provider: entry.provider, source: target.source });
		// 三选一选择器：submodule / copy / GitHub(GitLab) Release（当前方式标识）
		const nextMethod = await this.promptSwitchMethod(target.method, targetProvider);
		if (!nextMethod || nextMethod === target.method) {
			return;
		}

		let authToken = await this.resolveAuthTokenForEntry(
			{ provider: targetProvider, repoUrl: entry.repoUrl, source: target.source },
			false,
		);
		let releaseSelection: ModuleVersionSelection | undefined;
		if (nextMethod === 'release') {
			// 切到 release：弹 release 列表选具体一个
			if (!authToken && entry.visibility === 'private') {
				if (targetProvider === 'gitlab') {
					this.promptManageAccountsToast(t('gitlabSignInRequiredForPrivate'));
					return;
				}
				authToken = await this.ensureToken(true);
			}
			releaseSelection = await this.promptReleaseSelection(entry.moduleEntry, authToken);
			if (!releaseSelection) {
				return;
			}
		} else if (!authToken && entry.visibility === 'private') {
			if (targetProvider === 'gitlab') {
				this.promptManageAccountsToast(t('gitlabSignInRequiredForPrivate'));
				return;
			}
			if (nextMethod === 'submodule') {
				authToken = await this.ensureToken(true);
				if (!authToken) {
					void vscode.window.showWarningMessage(t('signInRequiredToSwitchPrivateModule'));
					return;
				}
			}
		}

		const repository = path.basename(repoRoot) || workspaceFolder.name;
		const moduleLabel = `${target.owner}/${target.name}`;
		const currentMethodLabel = getApplyMethodLabel(target.method, targetProvider);
		const nextMethodLabel = getApplyMethodLabel(nextMethod, targetProvider);

		// 从 copy/submodule 切到 release 会整体替换目录（无 zip 备份提示）；copy → submodule 保留 zip 备份提示
		const isCopyToSubmodule = target.method === 'copy' && nextMethod === 'submodule';
		const backupDir = isCopyToSubmodule ? path.join(repoRoot, '.csm-module-backups') : '';
		const confirmationMessage = isCopyToSubmodule
			? t('switchMethodConfirmationWithBackup', {
				module: moduleLabel,
				repository,
				currentMethod: currentMethodLabel,
				targetMethod: nextMethodLabel,
				targetPath: target.path,
				backupDirectory: backupDir,
			})
			: t('switchMethodConfirmation', {
				module: moduleLabel,
				repository,
				currentMethod: currentMethodLabel,
				targetMethod: nextMethodLabel,
				targetPath: target.path,
			});

		const confirmation = await vscode.window.showWarningMessage(
			confirmationMessage,
			{ modal: true },
			t('switchMethodAction'),
		);
		if (confirmation !== t('switchMethodAction')) {
			return;
		}

		try {
			let switchResult: ModuleUpdateResult | undefined;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('progressSwitchingMethod', { module: moduleLabel, method: nextMethodLabel }),
					cancellable: false,
				},
				async () => {
					switchResult = await this.workspaceModuleService.switchModuleMethod(
						repoRoot,
						target,
						nextMethod,
						authToken,
						repoRoot,
						releaseSelection,
					);
					config = this.workspaceModuleService.withAppliedModule(config!, switchResult.entry);
					await this.workspaceModuleService.writeConfig(config);
				},
			);

			if (switchResult?.backupPath) {
				void vscode.window.showInformationMessage(t('switchMethodSuccessWithBackup', {
					module: moduleLabel,
					method: nextMethodLabel,
					backupPath: switchResult.backupPath,
				}));
			} else {
				void vscode.window.showInformationMessage(t('switchMethodSuccess', { module: moduleLabel, method: nextMethodLabel }));
			}
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'update');
			this.logger.error(`Failed to switch module ${target.owner}/${target.name} to ${nextMethod}: ${message}`);
			void vscode.window.showErrorMessage(t('switchMethodFailed', { message }));
			return;
		}

		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	private async promptSwitchMethod(
		current: ModuleApplyMethod,
		provider: ModuleProviderKind = 'github',
	): Promise<ModuleApplyMethod | undefined> {
		const isGitLab = provider === 'gitlab';
		const options: Array<{ method: ModuleApplyMethod; label: string; description: string }> = [
			{ method: 'submodule', label: t('applyMethodSubmoduleLabel'), description: t('applyMethodSubmoduleDescription') },
			{ method: 'copy', label: t('applyMethodCopyLabel'), description: t('applyMethodCopyDescription') },
			{
				method: 'release',
				label: isGitLab ? t('applyMethodGitLabReleaseLabel') : t('applyMethodReleaseLabel'),
				description: isGitLab ? t('applyMethodGitLabReleaseDescription') : t('applyMethodReleaseDescription'),
			},
		];
		const items: Array<ApplyMethodQuickPickItem & { picked?: boolean }> = options.map((option) => ({
			label: option.label,
			description: option.description,
			method: option.method,
			picked: option.method === current,
		}));
		const pick = await vscode.window.showQuickPick(items, {
			placeHolder: t('switchMethodPlaceholder'),
		});
		return pick?.method;
	}

	public async toggleLocalModuleLockCommand(entry: LocalManagedModuleEntry): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeToggleLock'));
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot } = ctx;
		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			void vscode.window.showWarningMessage(t('noWorkspaceConfig'));
			return;
		}

		const target = this.findAppliedLocalManagedEntry(config, entry);
		if (!target) {
			void vscode.window.showWarningMessage(t('selectedModuleNotApplied'));
			return;
		}

		const nextLocked = !this.isLocalModuleLocked(target);
		const moduleLabel = target.owner ? `${target.owner}/${target.name}` : target.name;
		if (!nextLocked) {
			const repository = path.basename(workspaceRoot) || workspaceFolder.name;
			const confirmation = await vscode.window.showWarningMessage(
				t('unlockConfirmation', {
					module: moduleLabel,
					repository,
					targetPath: target.path,
				}),
				{ modal: true },
				t('unlockAction'),
			);
			if (confirmation !== t('unlockAction')) {
				return;
			}
		}

		try {
			let updatedEntry: LocalModuleConfigEntry | undefined;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('progressChangingLock', { module: moduleLabel }),
					cancellable: false,
				},
				async () => {
					updatedEntry = await this.setLocalModuleLockState(workspaceRoot, target, nextLocked);
					config = this.workspaceModuleService.withAppliedModule(config!, updatedEntry);
					await this.workspaceModuleService.writeConfig(config);
				},
			);
			void vscode.window.showInformationMessage(nextLocked
				? t('lockSuccess', { module: moduleLabel })
				: t('unlockSuccess', { module: moduleLabel }));
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'config');
			this.logger.error(`Failed to change lock state for ${target.owner}/${target.name}: ${message}`);
			void vscode.window.showErrorMessage(t('toggleLockFailed', { message }));
			return;
		}

		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	/**
	 * 把未管理文件夹记录为「本地模块」（method: local，无 GitHub 源）。
	 * 仅在配置中登记路径，不改变目录内容；记录后该目录不再作为未管理文件夹展示。
	 * 深层目录（如 csm/patha/pathb/module）会先选择以哪一级目录作为模块目录。
	 */
	public async recordLocalModuleCommand(folder: LocalUnmanagedFolderEntry): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeRecordLocalModule'));
			return;
		}
		const { workspaceFolder, workspaceRoot } = ctx;

		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			const initialized = await this.initializeLocalModuleConfig(workspaceRoot, t('recordLocalModuleNeedsInit'));
			if (!initialized) {
				return;
			}
			config = initialized;
		}

		// 深层目录时先询问以哪一级目录作为模块目录（当前模块 vs 各级祖先目录）
		const targetFolder = await this.promptLocalModuleDirectorySelection(
			folder,
			config.root,
			config,
			workspaceRoot,
		);
		if (!targetFolder) {
			return;
		}
		if (config && this.containsManagedModuleUnder(config, targetFolder.path)) {
			void vscode.window.showWarningMessage(t('recordLocalModuleContainsManagedModules', { folder: targetFolder.path }));
			return;
		}

		const folderAbsolutePath = path.resolve(workspaceRoot, targetFolder.path);
		try {
			const stat = await fs.stat(folderAbsolutePath);
			if (!stat.isDirectory()) {
				void vscode.window.showWarningMessage(t('localFolderMissing', { folder: targetFolder.path }));
				return;
			}
		} catch {
			void vscode.window.showWarningMessage(t('localFolderMissing', { folder: targetFolder.path }));
			return;
		}

		// 检查目标路径是否已被记录（无论已管理还是本地模块）
		const targetPath = this.workspaceModuleService.normalizeRootPath(targetFolder.path);
		const existingEntry = Object.values(config.modules).find(
			(entry) => this.workspaceModuleService.normalizeRootPath(entry.path) === targetPath,
		);
		if (existingEntry) {
			void vscode.window.showWarningMessage(t('recordLocalModuleConflict', { path: targetFolder.path }));
			return;
		}

		const key = targetFolder.name;
		if (config.modules[key]) {
			void vscode.window.showWarningMessage(t('recordLocalModuleConflict', { path: targetFolder.path }));
			return;
		}

		const entry: LocalModuleConfigEntry = {
			key,
			name: targetFolder.name,
			owner: '',
			source: '',
			method: 'local',
			path: targetPath,
			ref: '',
			branch: '',
			locked: false,
		};
		try {
			config = this.workspaceModuleService.withAppliedModule(config, entry);
			await this.workspaceModuleService.writeConfig(config);
			void vscode.window.showInformationMessage(t('recordLocalModuleSuccess', { name: targetFolder.name }));
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'config');
			this.logger.error(`Failed to record local module ${targetFolder.path}: ${message}`);
			void vscode.window.showErrorMessage(t('recordLocalModuleFailed', { message }));
			return;
		}

		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	/**
	 * 移除本地模块的记录（method: local）。仅删除配置记录，目录内容保留，
	 * 移除后该目录恢复为未管理文件夹。
	 */
	public async removeLocalModuleRecordCommand(entry: LocalManagedModuleEntry): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeRemoveLocalModuleRecord'));
			return;
		}
		const { workspaceFolder, workspaceRoot } = ctx;
		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			void vscode.window.showWarningMessage(t('noWorkspaceConfig'));
			return;
		}

		const target = this.findAppliedLocalManagedEntry(config, entry);
		if (!target || target.method !== 'local') {
			void vscode.window.showWarningMessage(t('selectedModuleNotApplied'));
			return;
		}

		const confirmation = await vscode.window.showWarningMessage(
			t('removeLocalModuleRecordConfirmation', { name: target.name }),
			{ modal: true },
			t('removeLocalModuleRecord'),
		);
		if (confirmation !== t('removeLocalModuleRecord')) {
			return;
		}

		try {
			config = this.workspaceModuleService.withoutModule(config, target.key);
			await this.workspaceModuleService.writeConfig(config);
			void vscode.window.showInformationMessage(t('removeLocalModuleRecordSuccess', { name: target.name }));
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'config');
			this.logger.error(`Failed to remove local module record ${target.path}: ${message}`);
			void vscode.window.showErrorMessage(t('removeLocalModuleRecordFailed', { message }));
			return;
		}

		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	public async createLocalFolderRepositoryCommand(folder: LocalUnmanagedFolderEntry): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeCreateRepository'));
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot } = ctx;

		// 深层目录时先询问以哪一级目录作为新 GitHub 仓库的根（当前模块 vs 各级祖先目录）
		const sidebarConfig = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		const moduleRoot = sidebarConfig?.root ?? this.getConfiguredDefaultModuleRoot();
		const targetFolder = await this.promptRepositoryRootSelection(folder, moduleRoot, sidebarConfig, workspaceRoot);
		if (!targetFolder) {
			return;
		}
		if (sidebarConfig && this.containsManagedModuleUnder(sidebarConfig, targetFolder.path)) {
			void vscode.window.showWarningMessage(t('createRepositoryRootContainsManagedModules', { folder: targetFolder.path }));
			return;
		}

		const folderAbsolutePath = path.resolve(workspaceRoot, targetFolder.path);
		try {
			const stat = await fs.stat(folderAbsolutePath);
			if (!stat.isDirectory()) {
				void vscode.window.showWarningMessage(t('localFolderMissing', { folder: targetFolder.path }));
				return;
			}
		} catch {
			void vscode.window.showWarningMessage(t('localFolderMissing', { folder: targetFolder.path }));
			return;
		}

		const ghSession = await this.authService.getSessionSilently();
		const glSession = await this.gitlabAuthService?.getActiveSession();
		const canUseGitLab = Boolean(glSession) && typeof this.gitlabCatalogService.createProject === 'function';

		let targetProvider: ModuleProviderKind = 'github';
		if (ghSession && canUseGitLab && glSession) {
			const pickedProvider = await this.promptCreateRepositoryProvider(targetFolder.path, ghSession.account.label, glSession);
			if (!pickedProvider) {
				return;
			}
			targetProvider = pickedProvider;
		} else if (!ghSession && canUseGitLab) {
			targetProvider = 'gitlab';
		}

		if (targetProvider === 'gitlab' && glSession) {
			await this.createAndPublishGitLabRepository(workspaceFolder, workspaceRoot, repoRoot, targetFolder, folderAbsolutePath, glSession);
			return;
		}

		const token = ghSession?.accessToken ?? await this.ensureToken(true);
		if (!token || typeof this.githubService.createRepository !== 'function') {
			if (this.gitlabAuthService) {
				this.promptManageAccountsToast(t('signInRequiredForCreateOnlineRepository'));
			} else {
				void vscode.window.showWarningMessage(t('signInRequiredForCreateRepository'));
			}
			return;
		}

		// 查询创建仓库的归属候选（个人账号 + 有权限的组织）；获取失败时中断创建流程
		let ownerCandidates: RepositoryOwnerCandidates;
		try {
			ownerCandidates = await this.fetchRepositoryOwnerCandidates(token);
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'createRepo');
			this.logger.error(`Failed to fetch repository owner candidates: ${message}`);
			void vscode.window.showErrorMessage(t('createRepositoryOwnerFetchFailed', { message }));
			return;
		}

		const repositoryConfig = await this.promptRepositoryCreation(targetFolder.name, ownerCandidates);
		if (!repositoryConfig) {
			return;
		}

		const confirmation = await vscode.window.showWarningMessage(
			t('createRepositoryConfirmation', {
				visibility: repositoryConfig.visibility === 'private' ? t('createRepositoryPrivateLabel') : t('createRepositoryPublicLabel'),
				owner: repositoryConfig.owner.login,
				name: repositoryConfig.name,
				folder: targetFolder.path,
				topics: repositoryConfig.topics.join(', '),
			}),
			{ modal: true },
			t('createRepositoryAction'),
		);
		if (confirmation !== t('createRepositoryAction')) {
			return;
		}

		const gitIdentity = await this.promptPublishGitIdentity(folderAbsolutePath);
		if (!gitIdentity) {
			return;
		}

		let repositoryCreated = false;
		try {
			let repositoryName: string | undefined;
			let createdRepository: GitHubRepoSummary | undefined;
			let publishedHeadRef: string | undefined;
			let publishedBranch: string | undefined;
			let localStateSyncFailed = false;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('createRepositoryProgress', { name: repositoryConfig.name }),
					cancellable: false,
				},
				async () => {
					const repository = await this.githubService.createRepository!(token, {
						owner: repositoryConfig.owner.kind === 'org' ? repositoryConfig.owner.login : undefined,
						name: repositoryConfig.name,
						description: repositoryConfig.description,
						private: repositoryConfig.visibility === 'private',
						topics: repositoryConfig.topics,
					});
					createdRepository = repository;
					repositoryName = repository.full_name || repository.name;
					repositoryCreated = true;
					const publishedFolder = await this.workspaceModuleService.publishLocalFolder({
						folderPath: folderAbsolutePath,
						remoteUrl: this.toGitRemoteUrl(repository.html_url),
						authToken: token,
						defaultBranch: repository.default_branch || 'main',
						commitMessage: t('publishInitialCommitMessage', { folder: targetFolder.name }),
						authorName: gitIdentity.name,
						authorEmail: gitIdentity.email,
					});
					publishedHeadRef = publishedFolder.headRef;
					publishedBranch = publishedFolder.branch;
				},
			);
			if (createdRepository && publishedHeadRef) {
				try {
					await this.syncPublishedLocalFolderState(workspaceFolder, workspaceRoot, repoRoot, targetFolder, createdRepository, publishedHeadRef, publishedBranch, token);
					await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
				} catch (error) {
					localStateSyncFailed = true;
					const message = getUserFacingErrorMessage(error, 'config');
					const repositoryLabel = repositoryName ?? repositoryConfig.name;
					this.logger.error(`Created and published GitHub repository ${repositoryLabel}, but failed to sync local workspace state for ${targetFolder.path}: ${message}`);
					void vscode.window.showWarningMessage(t('createRepositoryLocalStateSyncFailed', {
						repository: repositoryLabel,
						folder: targetFolder.path,
						message,
					}));
				}
			}
			if (!localStateSyncFailed) {
				void vscode.window.showInformationMessage(t('createRepositoryPublishSuccess', { repository: repositoryName ?? repositoryConfig.name }));
			}
			await this.loadModules({
				interactiveAuth: false,
				showSuccessMessage: false,
				showErrorMessage: false,
				preserveVisibleModules: true,
			});
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'createRepo');
			this.logger.error(`Failed to create or publish GitHub repository for ${targetFolder.path}: ${message}`);
			void vscode.window.showErrorMessage(
				repositoryCreated
					? t('createRepositoryPublishFailed', { folder: targetFolder.path, message })
					: t('createRepositoryFailed', { message }),
			);
		}
	}

	public async linkLocalFolderRepositoryCommand(folder: LocalUnmanagedFolderEntry): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeLinkRepository'));
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot } = ctx;
		const folderAbsolutePath = path.resolve(workspaceRoot, folder.path);
		try {
			const stat = await fs.stat(folderAbsolutePath);
			if (!stat.isDirectory()) {
				void vscode.window.showWarningMessage(t('localFolderMissing', { folder: folder.path }));
				return;
			}
		} catch {
			void vscode.window.showWarningMessage(t('localFolderMissing', { folder: folder.path }));
			return;
		}

		if (this.availableModules.length === 0) {
			const glSession = await this.gitlabAuthService?.getActiveSession();
			const ghSession = await this.authService.getSessionSilently();
			if (ghSession || !glSession) {
				await this.loadModules({
					interactiveAuth: false,
					showSuccessMessage: false,
					showErrorMessage: true,
					preserveVisibleModules: true,
				});
			}
			if (glSession && this.gitlabModules.length === 0) {
				await this.loadGitLabModules(glSession, {
					showSuccessMessage: false,
					showErrorMessage: true,
				});
			}
		}
		if (this.availableModules.length === 0) {
			void vscode.window.showWarningMessage(t('noRepositoriesAvailableToLink'));
			return;
		}

		const selection = await this.promptRepositoryLink(folder);
		if (!selection) {
			return;
		}

		const selectionProvider = this.resolveEntryProvider(selection);
		let authToken = await this.resolveAuthTokenForEntry(selection, false);
		if (!authToken && selection.visibility === 'private') {
			if (selectionProvider === 'gitlab') {
				this.promptManageAccountsToast(t('gitlabSignInRequiredForPrivate'));
				return;
			}
			authToken = await this.ensureToken(true);
			if (!authToken) {
				void vscode.window.showWarningMessage(t('signInRequiredToLinkPrivateModule'));
				return;
			}
		}

		const repositoryLabel = path.basename(workspaceRoot) || workspaceFolder.name;
		const moduleLabel = `${selection.owner}/${selection.name}`;
		const confirmation = await vscode.window.showWarningMessage(
			t('linkRepositoryConfirmation', {
				folder: folder.path,
				module: moduleLabel,
				repository: repositoryLabel,
			}),
			{ modal: true },
			t('linkRepositoryAction'),
		);
		if (confirmation !== t('linkRepositoryAction')) {
			return;
		}

		try {
			let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot)
				?? await this.initializePublishedFolderConfig(workspaceRoot, folder);
			const targetPath = this.workspaceModuleService.normalizeRootPath(folder.path);
			const existingEntryAtPath = Object.values(config.modules).find(
				(entry) => this.workspaceModuleService.normalizeRootPath(entry.path) === targetPath,
			);
			const moduleKey = this.workspaceModuleService.getModuleKey(selection);
			const existing = config.modules[moduleKey];
			if (existing && this.workspaceModuleService.normalizeRootPath(existing.path) !== targetPath) {
				void vscode.window.showWarningMessage(t('linkRepositoryAlreadyManagedAt', {
					module: moduleLabel,
					path: existing.path,
				}));
				return;
			}

			const branch = selection.defaultBranch || 'main';
			let linkedEntry: LocalModuleConfigEntry | undefined;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('linkRepositoryProgress', { folder: folder.path, module: moduleLabel }),
					cancellable: false,
				},
				async () => {
					const existingGitModule = repoRoot
						? await this.workspaceModuleService.getExistingSubmoduleConfigEntry(repoRoot, targetPath)
						: undefined;
					const resolvedBranch = existingGitModule?.branch || branch;
					const ref = existingGitModule?.ref
						?? await this.resolveBranchHeadRefForLink(workspaceRoot, selection, resolvedBranch, authToken);
					const linkedMethod: ModuleApplyMethod = existingGitModule?.method ?? 'copy';
					const locked = existingEntryAtPath ? this.isLocalModuleLocked(existingEntryAtPath) : true;
					if (existingEntryAtPath && existingEntryAtPath.key !== moduleKey) {
						config = this.workspaceModuleService.withoutModule(config, existingEntryAtPath.key);
					}
					linkedEntry = await this.setLocalModuleLockState(workspaceRoot, {
						key: moduleKey,
						name: selection.name,
						owner: selection.owner,
						source: existingGitModule?.source ?? selection.repoUrl,
						method: linkedMethod,
						path: targetPath,
						ref,
						branch: resolvedBranch,
						locked,
					}, locked);
					config = this.workspaceModuleService.withAppliedModule(config, linkedEntry);
					await this.workspaceModuleService.writeConfig(config);
				},
			);
			void vscode.window.showInformationMessage(t('linkRepositorySuccess', { folder: folder.path, module: moduleLabel }));
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'config');
			this.logger.error(`Failed to link local folder ${folder.path} to an online repository: ${message}`);
			void vscode.window.showErrorMessage(t('linkRepositoryFailed', { message }));
			return;
		}

		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
	}

	private async resolveBranchHeadRefForLink(
		workspaceRoot: string,
		selection: CsmModuleEntry,
		branch: string,
		authToken?: string,
	): Promise<string> {
		if (this.resolveEntryProvider(selection) === 'gitlab') {
			const glSession = await this.gitlabAuthService?.getActiveSession();
			const baseUrl = glSession ? gitLabBaseUrl(glSession.target).toLowerCase() : '';
			if (glSession && selection.repoUrl.toLowerCase().startsWith(baseUrl)) {
				try {
					const commits = await this.gitlabCatalogService.fetchCommits?.(
						glSession.target,
						glSession.token,
						selection.owner,
						selection.name,
						branch,
						1,
					);
					if (commits?.[0]?.sha && /^[0-9a-f]{40,64}$/i.test(commits[0].sha)) {
						return commits[0].sha;
					}
				} catch {
					// REST API 未取到时回退 Git CLI ls-remote
				}
			}
		}
		return this.workspaceModuleService.resolveRemoteBranchRef(workspaceRoot, selection.repoUrl, branch, authToken);
	}

	private async createAndPublishGitLabRepository(
		workspaceFolder: vscode.WorkspaceFolder,
		workspaceRoot: string,
		repoRoot: string | undefined,
		targetFolder: LocalUnmanagedFolderEntry,
		folderAbsolutePath: string,
		glSession: GitLabSession,
	): Promise<void> {
		if (typeof this.gitlabCatalogService.createProject !== 'function') {
			this.promptManageAccountsToast(t('signInRequiredForCreateOnlineRepository'));
			return;
		}

		let groups: GitLabGroupSummary[] = [];
		if (typeof this.gitlabCatalogService.fetchCreatableGroups === 'function') {
			try {
				groups = await this.gitlabCatalogService.fetchCreatableGroups(glSession.target, glSession.token);
			} catch (error) {
				if (error instanceof GitLabCatalogError) {
					if (error.failure === 'token') {
						this.gitlabAuthService?.markTokenRejected(glSession.target, glSession.identity.id);
					}
					const msg = this.formatGitLabCatalogFailure(error, glSession);
					this.promptManageAccountsToast(t('createGitLabRepositoryOwnerFetchFailed', { message: msg }));
					return;
				}
				const message = getUserFacingErrorMessage(error, 'createRepo');
				void vscode.window.showErrorMessage(t('createGitLabRepositoryOwnerFetchFailed', { message }));
				return;
			}
		}

		const projectConfig = await this.promptGitLabRepositoryCreation(targetFolder.name, glSession, groups);
		if (!projectConfig) {
			return;
		}

		const baseUrl = gitLabBaseUrl(glSession.target);
		const visibilityLabel = projectConfig.visibility === 'public'
			? t('createRepositoryPublicLabel')
			: projectConfig.visibility === 'internal'
				? t('createGitLabRepositoryInternalLabel')
				: t('createRepositoryPrivateLabel');
		const confirmation = await vscode.window.showWarningMessage(
			t('createGitLabRepositoryConfirmation', {
				visibility: visibilityLabel,
				owner: projectConfig.ownerPath,
				name: projectConfig.name,
				baseUrl,
				folder: targetFolder.path,
				topics: projectConfig.topics.join(', '),
			}),
			{ modal: true },
			t('createRepositoryAction'),
		);
		if (confirmation !== t('createRepositoryAction')) {
			return;
		}

		const gitIdentity = await this.promptPublishGitIdentity(folderAbsolutePath);
		if (!gitIdentity) {
			return;
		}

		let projectCreated = false;
		let createdProject: CreatedGitLabProject | undefined;
		try {
			let publishedHeadRef: string | undefined;
			let publishedBranch: string | undefined;
			let localStateSyncFailed = false;

			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: t('createGitLabRepositoryProgress', { name: projectConfig.name }),
					cancellable: false,
				},
				async () => {
					const created = await this.gitlabCatalogService.createProject!(glSession.target, glSession.token, {
						name: projectConfig.name,
						namespaceId: projectConfig.namespaceId,
						description: projectConfig.description,
						visibility: projectConfig.visibility,
						topics: projectConfig.topics,
					});
					createdProject = created;
					projectCreated = true;

					const publishedFolder = await this.workspaceModuleService.publishLocalFolder({
						folderPath: folderAbsolutePath,
						remoteUrl: created.httpCloneUrl,
						authToken: glSession.token,
						defaultBranch: created.defaultBranch || 'main',
						commitMessage: t('publishInitialCommitMessage', { folder: targetFolder.name }),
						authorName: gitIdentity.name,
						authorEmail: gitIdentity.email,
					});
					publishedHeadRef = publishedFolder.headRef;
					publishedBranch = publishedFolder.branch;
				},
			);

			if (createdProject && publishedHeadRef) {
				try {
					await this.syncPublishedModuleEntryState(
						workspaceFolder,
						workspaceRoot,
						repoRoot,
						targetFolder,
						createdProject.moduleEntry,
						createdProject.httpCloneUrl,
						publishedHeadRef,
						publishedBranch,
						glSession.token,
					);
					await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
				} catch (error) {
					localStateSyncFailed = true;
					const message = getUserFacingErrorMessage(error, 'config');
					this.logger.error(`Created and published GitLab project ${createdProject.fullPath}, but failed to sync local state for ${targetFolder.path}: ${message}`);
					void vscode.window.showWarningMessage(t('createGitLabRepositoryLocalStateSyncFailed', {
						repository: createdProject.fullPath,
						folder: targetFolder.path,
						message,
					}));
				}
			}

			if (!localStateSyncFailed && createdProject) {
				void vscode.window.showInformationMessage(t('createGitLabRepositoryPublishSuccess', { repository: createdProject.fullPath }));
			}
			await this.loadGitLabModules(glSession, {
				showSuccessMessage: false,
				showErrorMessage: false,
			});
		} catch (error) {
			if (!projectCreated && error instanceof GitLabCatalogError) {
				if (error.failure === 'permissions') {
					this.promptManageAccountsToast(t('gitlabCreateRepoScopeRequired'));
					return;
				}
				if (error.failure === 'token') {
					this.gitlabAuthService?.markTokenRejected(glSession.target, glSession.identity.id);
					this.promptManageAccountsToast(this.formatGitLabCatalogFailure(error, glSession));
					return;
				}
				const msg = this.formatGitLabCatalogFailure(error, glSession);
				void vscode.window.showErrorMessage(t('createGitLabRepositoryFailed', { message: msg }));
				return;
			}

			const rawText = error instanceof Error ? error.message : String(error);
			if (projectCreated && createdProject && /authentication failed|access denied|403|401|not allowed to push|you are not allowed/i.test(rawText)) {
				this.promptManageAccountsToast(t('gitlabPushScopeRequired', { repository: createdProject.fullPath }));
				return;
			}

			const message = getUserFacingErrorMessage(error, 'createRepo');
			this.logger.error(`Failed to create or publish GitLab project for ${targetFolder.path}: ${message}`);
			void vscode.window.showErrorMessage(
				projectCreated && createdProject
					? t('createGitLabRepositoryPublishFailed', { repository: createdProject.fullPath, folder: targetFolder.path, message })
					: t('createGitLabRepositoryFailed', { message }),
			);
		}
	}

	private async syncPublishedLocalFolderState(
		workspaceFolder: vscode.WorkspaceFolder,
		workspaceRoot: string,
		repoRoot: string | undefined,
		folder: LocalUnmanagedFolderEntry,
		repository: GitHubRepoSummary,
		headRef: string,
		branch: string | undefined,
		authToken: string,
	): Promise<void> {
		const moduleEntry = mapRepoToModuleEntry(repository);
		await this.syncPublishedModuleEntryState(
			workspaceFolder,
			workspaceRoot,
			repoRoot,
			folder,
			moduleEntry,
			this.toGitRemoteUrl(repository.html_url),
			headRef,
			branch,
			authToken,
		);
	}

	private async syncPublishedModuleEntryState(
		workspaceFolder: vscode.WorkspaceFolder,
		workspaceRoot: string,
		repoRoot: string | undefined,
		folder: LocalUnmanagedFolderEntry,
		moduleEntry: CsmModuleEntry,
		remoteUrl: string,
		headRef: string,
		branch: string | undefined,
		authToken: string,
	): Promise<void> {
		const config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot)
			?? await this.initializePublishedFolderConfig(workspaceRoot, folder);
		const targetPath = this.workspaceModuleService.normalizeRootPath(folder.path);
		let nextMethod: ModuleApplyMethod = 'copy';
		let nextRef = headRef;
		let nextBranch = branch || moduleEntry.defaultBranch || 'main';
		if (repoRoot) {
			const converted = await this.workspaceModuleService.convertPublishedFolderToSubmodule({
				repoRoot,
				targetRelativePath: targetPath,
				remoteUrl,
				branch: nextBranch,
				authToken,
			});
			nextMethod = 'submodule';
			nextRef = converted.headRef;
			nextBranch = converted.branch;
		}
		const nextEntry: LocalModuleConfigEntry = {
			key: this.workspaceModuleService.getModuleKey(moduleEntry),
			name: moduleEntry.name,
			owner: moduleEntry.owner,
			source: moduleEntry.repoUrl,
			method: nextMethod,
			path: targetPath,
			ref: nextRef,
			branch: nextBranch,
			locked: true,
		};
		const lockedEntry = await this.setLocalModuleLockState(workspaceRoot, nextEntry, true);
		// 本地模块（method: local）创建在线仓库成功后升级为已管理：先移除原 local 记录
		const existingLocalAtPath = Object.values(config.modules).find(
			(entry) => entry.method === 'local' && this.workspaceModuleService.normalizeRootPath(entry.path) === targetPath,
		);
		let nextConfig = config;
		if (existingLocalAtPath) {
			nextConfig = this.workspaceModuleService.withoutModule(nextConfig, existingLocalAtPath.key);
		}
		nextConfig = this.workspaceModuleService.withAppliedModule(nextConfig, lockedEntry);
		await this.workspaceModuleService.writeConfig(nextConfig);
	}

	private async initializePublishedFolderConfig(
		workspaceRoot: string,
		folder: LocalUnmanagedFolderEntry,
	): Promise<LocalModuleConfig> {
		const defaultRoot = this.getConfiguredDefaultModuleRoot();
		const normalizedFolderPath = this.workspaceModuleService.normalizeRootPath(folder.path);
		const inferredRoot = path.posix.dirname(normalizedFolderPath);
		const configRoot = inferredRoot && inferredRoot !== '.' && inferredRoot !== '/'
			? this.workspaceModuleService.normalizeRootPath(inferredRoot)
			: this.workspaceModuleService.normalizeRootPath(defaultRoot);
		const config = await this.workspaceModuleService.initializeConfig(workspaceRoot, configRoot);
		await this.setWorkspaceInitializationContext(false);
		return config;
	}

	public setSortOrderCommand(field?: ModuleSortField): void {
		const nextField = isModuleSortField(field) ? field : DEFAULT_MODULE_SORT_STATE.field;
		this.updateSortState({ field: nextField });
	}

	private applyModuleSort(): void {
		this.availableModules = sortModules(this.availableModules, this.currentSortState, {
			appliedModuleKeys: this.appliedModuleKeys,
		});
	}

	private updateSortState(nextSortState: Partial<ModuleSortState>, persist = true): void {
		this.currentSortState = normalizeModuleSortState({
			...this.currentSortState,
			...nextSortState,
		});
		if (persist) {
			void this.cacheStore.setModuleSortState(this.currentSortState);
		}
		this.applyModuleSort();
		if (typeof this.treeDataProvider.setSortOrder === 'function') {
			this.treeDataProvider.setSortOrder(this.currentSortState);
		}
		this.treeDataProvider.setModules(this.availableModules);
	}

	private findAppliedEntryFor(config: LocalModuleConfig, entry: CsmModuleEntry | undefined): LocalModuleConfigEntry | undefined {
		const candidates = Object.values(config.modules);
		if (!entry) {
			return candidates.length === 1 ? candidates[0] : undefined;
		}
		if (entry.repoUrl) {
			const normalizedEntrySource = this.normalizeModuleSource(entry.repoUrl);
			const exactSourceMatch = candidates.find((m) => Boolean(m.source) && this.normalizeModuleSource(m.source) === normalizedEntrySource);
			if (exactSourceMatch) {
				return exactSourceMatch;
			}
			if (this.resolveEntryProvider(entry) === 'gitlab') {
				return candidates.find((m) =>
					this.resolveEntryProvider({ source: m.source }) === 'gitlab'
					&& m.owner === entry.owner
					&& m.name === entry.name,
				);
			}
		}
		return candidates.find((m) => this.resolveEntryProvider({ source: m.source }) !== 'gitlab' && m.owner === entry.owner && m.name === entry.name)
			?? candidates.find((m) => m.owner === entry.owner && m.name === entry.name);
	}

	private findAvailableModuleForConfigEntry(configEntry: LocalModuleConfigEntry): CsmModuleEntry | undefined {
		if (configEntry.source) {
			const normalized = this.normalizeModuleSource(configEntry.source);
			const bySource = this.availableModules.find((m) => this.normalizeModuleSource(m.repoUrl) === normalized);
			if (bySource) {
				return bySource;
			}
		}
		if (this.resolveEntryProvider({ source: configEntry.source }) === 'gitlab') {
			return this.availableModules.find((m) => m.provider === 'gitlab' && m.owner === configEntry.owner && m.name === configEntry.name);
		}
		return this.findAvailableModule(configEntry.owner, configEntry.name)
			?? this.findAvailableModuleByRepoName(configEntry.name);
	}

	private findAppliedLocalManagedEntry(config: LocalModuleConfig, entry: LocalManagedModuleEntry): LocalModuleConfigEntry | undefined {
		return config.modules[entry.id]
			?? Object.values(config.modules).find((module) => module.key === entry.id)
			?? Object.values(config.modules).find((module) => module.owner === entry.owner && module.name === entry.name && module.path === entry.path);
	}

	private isLocalModuleLocked(entry: Pick<LocalManagedModuleEntry | LocalModuleConfigEntry, 'locked'>): boolean {
		return entry.locked !== false;
	}

	private async setLocalModuleLockState(
		workspaceRoot: string,
		entry: LocalModuleConfigEntry,
		locked: boolean,
	): Promise<LocalModuleConfigEntry> {
		return this.workspaceModuleService.setModuleLocked(workspaceRoot, entry, locked);
	}

	private async syncWorkspaceModuleLockStates(workspaceRoot: string, config: LocalModuleConfig | undefined): Promise<void> {
		if (!config) {
			return;
		}
		await this.workspaceModuleService.syncModuleLockStates(workspaceRoot, Object.values(config.modules));
	}

	private getRemovalTargets(config: LocalModuleConfig, entry?: CsmModuleEntry): LocalModuleConfigEntry[] {
		if (entry) {
			const target = this.findAppliedEntryFor(config, entry);
			return target ? [target] : [];
		}

		const selectedEntries = this.getSelectedModules();
		if (selectedEntries.length > 0) {
			const removableEntries: LocalModuleConfigEntry[] = [];
			const seenKeys = new Set<string>();
			for (const selectedEntry of selectedEntries) {
				const target = this.findAppliedEntryFor(config, selectedEntry);
				if (target && !seenKeys.has(target.key)) {
					seenKeys.add(target.key);
					removableEntries.push(target);
				}
			}
			return removableEntries;
		}

		const fallback = this.findAppliedEntryFor(config, undefined);
		return fallback ? [fallback] : [];
	}

	private findAvailableModule(owner: string, name: string): CsmModuleEntry | undefined {
		return this.availableModules.find((m) => (m.provider ?? 'github') === 'github' && m.owner === owner && m.name === name);
	}

	private synthesizeModuleEntry(entry: LocalModuleConfigEntry): CsmModuleEntry {
		const provider = inferProviderFromSourceUrl(entry.source, this.getGitLabBaseUrl());
		return {
			id: 0,
			provider,
			owner: entry.owner,
			name: entry.name,
			description: '',
			topics: [],
			visibility: 'public',
			defaultBranch: entry.branch || 'main',
			repoUrl: entry.source,
		};
	}

	public async initializeWorkspaceCommand(workspaceFolder?: vscode.WorkspaceFolder): Promise<void> {
		const targetFolder = workspaceFolder ?? await this.resolveWorkspaceFolder();
		if (!targetFolder) {
			void vscode.window.showWarningMessage(t('openWorkspaceBeforeInitialize'));
			return;
		}

		const repoRoot = await this.workspaceModuleService.resolveGitRepositoryRoot(targetFolder.uri.fsPath);
		if (!repoRoot) {
			void vscode.window.showErrorMessage(t('workspaceNotGitRepo'));
			return;
		}

		const existingConfigs = await this.findLocalModuleConfigFiles(targetFolder);
		if (existingConfigs.length > 0) {
			await this.setWorkspaceInitializationContext(false);
			const existingConfig = await this.resolveLocalModuleConfig(targetFolder, repoRoot);
			if (existingConfig) {
				void vscode.window.showInformationMessage(
					t('configAlreadyExists', { configPath: path.relative(repoRoot, existingConfig.configPath).replace(/\\/g, '/') }),
				);
			}
			await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
			return;
		}

		const defaultRoot = this.getConfiguredDefaultModuleRoot();
		const recoveredConfig = await this.workspaceModuleService.recoverConfigFromExistingSubmodules(repoRoot, defaultRoot);
		if (recoveredConfig) {
			void vscode.window.showInformationMessage(
				t('configInitializedFromSubmodules', { configPath: path.relative(repoRoot, recoveredConfig.configPath).replace(/\\/g, '/') }),
			);
			await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
			await this.refreshWorkspaceInitializationState({ prompt: false });
			return;
		}

		await this.initializeLocalModuleConfig(repoRoot, getWorkspaceInitPrompt(defaultRoot));
		await this.refreshSidebarWorkspaceState({ forceFixedVersionCheck: true });
		await this.refreshWorkspaceInitializationState({ prompt: false });
	}

	public async getGitHubAccountLabel(): Promise<string | undefined> {
		return (await this.authService.getSessionSilently())?.account.label;
	}

	public async loginCommand(): Promise<void> {
		const session = await this.authService.getSessionInteractively();
		if (!session) {
			void vscode.window.showWarningMessage(t('signInCancelled'));
			return;
		}
		await this.storeAuthenticatedSession(session);
		void vscode.window.showInformationMessage(t('signedInAs', { account: session.account.label }));
		// Best-effort scope verification, logged when missing scopes are detected (7.5).
		if (typeof this.authService.verifyScopes === 'function') {
			void this.authService.verifyScopes(session.accessToken);
		}
		this.applyCachedModules(this.cacheStore.getModuleSnapshot());
		await this.loadModules({
			interactiveAuth: false,
			showSuccessMessage: false,
			showErrorMessage: true,
			preserveVisibleModules: this.availableModules.length > 0,
		});
	}

	public async logoutCommand(): Promise<void> {
		const cachedAuth = this.cacheStore.getAuthSnapshot();
		const accountLabel = this.currentAccountLabel ?? cachedAuth?.accountLabel;
		if (!accountLabel) {
			await this.clearAuthenticatedSession();
			await this.applyPublicCachedModules();
			return;
		}

		if (typeof this.authService.signOut !== 'function') {
			this.logger.error('Failed to sign out of GitHub: sign-out handler is unavailable.');
			void vscode.window.showErrorMessage(t('signOutFailed', { message: t('signOutUnavailable') }));
			return;
		}

		try {
			await this.authService.signOut(accountLabel);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.logger.error(`Failed to sign out of GitHub: ${message}`);
			void vscode.window.showErrorMessage(t('signOutFailed', { message }));
			return;
		}

		const session = await this.authService.getSessionSilently();
		if (session?.account.label === accountLabel) {
			await this.storeAuthenticatedSession(session);
			void vscode.window.showWarningMessage(t('signOutCancelled'));
			return;
		}

		if (session) {
			await this.storeAuthenticatedSession(session);
			void vscode.window.showInformationMessage(t('signedInAs', { account: session.account.label }));
		} else {
			await this.clearAuthenticatedSession();
			void vscode.window.showInformationMessage(t('signedOut'));
		}

		if (this.currentAccountId) {
			this.applyCachedModules(this.cacheStore.getModuleSnapshot());
			return;
		}
		await this.applyPublicCachedModules();
	}

	private async ensureToken(interactive: boolean): Promise<string | undefined> {
		if (this.currentToken && this.currentAccountId && this.isCachedTokenFresh()) {
			return this.currentToken;
		}
		// Re-validate cached token via a fresh silent session (which the editor will
		// invalidate if the underlying credentials were revoked).
		const silentSession = await this.authService.getSessionSilently();
		if (silentSession) {
			await this.storeAuthenticatedSession(silentSession);
			return this.currentToken;
		}
		await this.clearAuthenticatedSession();
		if (!interactive) {
			return undefined;
		}
		const session = await this.authService.getSessionInteractively();
		if (!session) {
			return undefined;
		}
		await this.storeAuthenticatedSession(session);
		return this.currentToken;
	}

	private isCachedTokenFresh(): boolean {
		return this.lastTokenVerifiedAt > 0
			&& Date.now() - this.lastTokenVerifiedAt < ModuleManagerController.TOKEN_VERIFY_INTERVAL_MS;
	}

	/**
	 * 刷新入口：展示 5 项菜单（全部在线 / GitHub / GitLab / 重新搜索本地 / 根据本地 submodule 更新配置），
	 * 在线刷新项的启用与禁用状态严格对齐对应平台的登录状态。
	 */
	public async refreshCommand(): Promise<void> {
		const ghSession = await this.authService.getSessionSilently();
		if (ghSession) {
			await this.storeAuthenticatedSession(ghSession);
		} else if (this.currentAccountId) {
			await this.clearAuthenticatedSession();
			await this.applyPublicCachedModules();
		}
		const glSession = await this.gitlabAuthService?.getActiveSession();
		const ghSignedIn = Boolean(ghSession);
		const glSignedIn = Boolean(glSession);
		const anyOnlineSignedIn = ghSignedIn || glSignedIn;

		const allOnlineDetail = ghSignedIn && glSignedIn
			? t('refreshAllOnlineCatalogsBothDetail')
			: anyOnlineSignedIn
				? t('refreshAllOnlineCatalogsSingleDetail', { source: ghSignedIn ? t('accountGitHub') : t('accountGitLab') })
				: t('refreshAllOnlineCatalogsDisabledDetail');

		const items: RefreshModeQuickPickItem[] = [
			{
				label: anyOnlineSignedIn ? t('refreshAllOnlineCatalogsLabel') : t('refreshAllOnlineCatalogsDisabledLabel'),
				detail: allOnlineDetail,
				mode: 'online',
				disabled: !anyOnlineSignedIn,
			},
			{
				label: ghSignedIn ? t('refreshGitHubCatalogLabel') : t('refreshGitHubCatalogDisabledLabel'),
				detail: ghSignedIn
					? t('refreshGitHubCatalogSignedInDetail', { account: ghSession!.account.label })
					: t('refreshGitHubCatalogDisabledDetail'),
				mode: 'online-github',
				disabled: !ghSignedIn,
			},
			{
				label: glSignedIn ? t('refreshGitLabCatalogLabel') : t('refreshGitLabCatalogDisabledLabel'),
				detail: glSignedIn
					? t('refreshGitLabCatalogSignedInDetail', {
						account: glSession!.identity.username,
						address: gitLabBaseUrl(glSession!.target),
					})
					: t('refreshGitLabCatalogDisabledDetail'),
				mode: 'online-gitlab',
				disabled: !glSignedIn,
			},
			{
				label: t('refreshLocalModulesLabel'),
				detail: t('refreshLocalModulesDetail'),
				mode: 'local',
			},
			{
				label: t('refreshSyncSubmodulesLabel'),
				detail: t('refreshSyncSubmodulesDetail'),
				mode: 'sync-submodules',
			},
		];

		const pick = await vscode.window.showQuickPick<RefreshModeQuickPickItem>(
			items,
			{ placeHolder: t('refreshModePickPlaceholder') },
		);
		if (!pick) {
			return;
		}
		if (pick.mode === 'local') {
			await this.refreshLocalModulesWithFeedback();
			return;
		}
		if (pick.mode === 'sync-submodules') {
			await this.syncConfigFromLocalSubmodules();
			return;
		}

		const isDisabledPick = Boolean(pick.disabled)
			|| (pick.mode === 'online' && !anyOnlineSignedIn)
			|| (pick.mode === 'online-github' && !ghSignedIn)
			|| (pick.mode === 'online-gitlab' && !glSignedIn);
		if (isDisabledPick) {
			const promptText = pick.mode === 'online-github'
				? t('refreshDisabledSignInPrompt', { provider: t('accountGitHub') })
				: pick.mode === 'online-gitlab'
					? t('refreshDisabledSignInPrompt', { provider: t('accountGitLab') })
					: t('refreshAllDisabledSignInPrompt');
			const manageAction = t('manageAccounts');
			const selectedAction = await vscode.window.showWarningMessage(promptText, manageAction);
			if (selectedAction === manageAction) {
				await vscode.commands.executeCommand(COMMAND_IDS.manageAccounts);
			}
			return;
		}

		if (pick.mode === 'online-github') {
			await this.refreshOnlineCatalog();
			return;
		}
		if (pick.mode === 'online-gitlab') {
			await this.refreshGitLabCatalog(glSession!);
			return;
		}
		await this.refreshAllSignedInOnlineCatalogs({ ghSignedIn, glSession });
	}

	/**
	 * 根据本地 submodule 情况更新配置文件（issue #96，纯本地不联网，以本地为准）：
	 * 1. 把未跟踪的 submodule 加入配置（复用 syncSubmoduleEntriesToConfig）；
	 * 2. branch 条目同步本地实际 HEAD（syncTrackedSubmoduleVersions）；
	 * 3. 固定版本条目若 HEAD 与配置 ref 不一致，全部切换为 branch 跟踪（跟随本地）。
	 * 完成后反馈新增/跟随数量并刷新侧边栏。
	 */
	private async syncConfigFromLocalSubmodules(): Promise<void> {
		try {
			const workspaceFolder = this.getPreferredWorkspaceFolder();
			if (!workspaceFolder) {
				void vscode.window.showWarningMessage(t('openWorkspaceBeforeApply'));
				return;
			}
			const repoRoot = await this.workspaceModuleService.resolveGitRepositoryRoot(workspaceFolder.uri.fsPath);
			const workspaceRoot = repoRoot ?? workspaceFolder.uri.fsPath;
			let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
			if (!config) {
				void vscode.window.showWarningMessage(t('noWorkspaceConfig'));
				return;
			}
			let addedCount = 0;
			if (repoRoot) {
				const synced = await this.workspaceModuleService.syncSubmoduleEntriesToConfig(repoRoot, config);
				config = synced.config;
				addedCount = synced.addedCount;
				// branch 条目跟随本地实际 HEAD（写回配置 + 填充缓存；含本地分支名同步，issue #96）
				const tracked = await this.syncTrackedSubmoduleVersions(workspaceRoot, config);
				// 全部 submodule 条目以本地为准检查匹配（issue #96）：
				// - branch 条目：本地所在分支与配置 versionRef/branch 不一致（HEAD 可能恰好与 ref 相同）；
				// - 固定版本（commit/tag/release）条目：HEAD 与配置 ref 不一致。
				// 不一致的均切换为 branch 跟踪并写回配置。
				const mismatches: Array<{ entry: LocalModuleConfigEntry; head: string; recommendFollow: boolean }> = [];
				for (const entry of Object.values(config.modules)) {
					if (entry.method !== 'submodule' || !entry.ref) {
						continue;
					}
					try {
						const targetPath = path.resolve(workspaceRoot, entry.path);
						const headInfo = await this.workspaceModuleService.resolveSubmoduleHead(targetPath);
						if (!headInfo?.head) {
							continue;
						}
						const isFixedVersion = (entry.versionKind ?? 'commit') !== 'branch';
						if (isFixedVersion) {
							if (headInfo.head !== entry.ref) {
								mismatches.push({ entry, head: headInfo.head, recommendFollow: true });
							}
							continue;
						}
						// branch 条目：本地分支名与配置不一致，或 HEAD 与配置 ref 不一致（detached 等）
						const localBranch = await this.workspaceModuleService.resolveSubmoduleLocalBranch?.(targetPath);
						const configBranch = entry.versionRef || entry.branch;
						if ((localBranch && configBranch && localBranch !== configBranch) || headInfo.head !== entry.ref) {
							mismatches.push({ entry, head: headInfo.head, recommendFollow: true });
						}
					} catch (error) {
						this.logger.warn(`Failed to inspect submodule state for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
					}
				}
				if (mismatches.length > 0) {
					await this.followLocalForSubmodules(workspaceRoot, config, mismatches, { showFeedback: false });
				}
				void vscode.window.showInformationMessage(t('refreshSyncSubmodulesDone', {
					added: String(addedCount),
					followed: String(mismatches.length + tracked.updated),
				}));
			}
			await this.refreshSidebarWorkspaceState();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.logger.error(`Failed to sync config from local submodules: ${message}`);
			void vscode.window.showErrorMessage(t('refreshSyncSubmodulesFailed', { message }));
		}
	}

	/**
	 * 从 GitHub 刷新在线模块目录并更新本地缓存，随后重算本地工作区状态。
	 */
	private async refreshOnlineCatalog(): Promise<void> {
		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: t('outputChannelName') },
			async (progress) => {
				progress.report({ message: t('fetchingCatalog') });
				try {
					await this.loadModules({ interactiveAuth: false, showSuccessMessage: true, showErrorMessage: true });
				} finally {
					await this.refreshLocalModulesOnly();
				}
			},
		);
	}

	private async refreshGitLabCatalog(session: GitLabSession): Promise<void> {
		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: t('outputChannelName') },
			async (progress) => {
				progress.report({ message: t('fetchingGitLabCatalog') });
				try {
					await this.loadGitLabModules(session, { showSuccessMessage: true, showErrorMessage: true });
				} finally {
					await this.refreshLocalModulesOnly();
				}
			},
		);
	}

	private async refreshAllSignedInOnlineCatalogs(options: { ghSignedIn: boolean; glSession?: GitLabSession }): Promise<void> {
		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: t('outputChannelName') },
			async (progress) => {
				progress.report({ message: options.ghSignedIn ? t('fetchingCatalog') : t('fetchingGitLabCatalog') });
				try {
					const tasks: Array<Promise<void>> = [];
					if (options.ghSignedIn) {
						tasks.push(this.loadModules({ interactiveAuth: false, showSuccessMessage: true, showErrorMessage: true }));
					}
					if (options.glSession) {
						tasks.push(this.loadGitLabModules(options.glSession, { showSuccessMessage: true, showErrorMessage: true }));
					}
					await Promise.all(tasks);
				} finally {
					await this.refreshLocalModulesOnly();
				}
			},
		);
	}

	/**
	 * 用户主动选择"重新搜索本地模块"：显示进度提示，并在完成后反馈扫描结果。
	 */
	private async refreshLocalModulesWithFeedback(): Promise<void> {
		const unmanagedCount = await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: t('outputChannelName') },
			async (progress) => {
				progress.report({ message: t('rescanningLocalModules') });
				return this.refreshLocalModulesOnly();
			},
		);
		const message = unmanagedCount > 0
			? t('localModulesRescanned', { count: String(unmanagedCount) })
			: t('localModulesRescannedNone');
		void vscode.window.showInformationMessage(message);
	}

	/**
	 * 重新搜索本地模块目录（更新未管理模块列表），并重算工作区初始化提示。
	 * 返回当前发现的未管理模块数量；作为在线刷新完成后的静默补充步骤时不产生任何 UI 提示。
	 */
	private async refreshLocalModulesOnly(): Promise<number> {
		let unmanagedCount = 0;
		try {
			unmanagedCount = await this.refreshSidebarWorkspaceState();
		} catch (error) {
			this.logger.warn(`Failed to refresh sidebar workspace state after module refresh: ${error instanceof Error ? error.message : String(error)}`);
		}
		try {
			await this.refreshWorkspaceInitializationState({ prompt: false });
		} catch (error) {
			this.logger.warn(`Failed to refresh workspace initialization state after module refresh: ${error instanceof Error ? error.message : String(error)}`);
		}
		return unmanagedCount;
	}

	private async toggleStarCommand(entry: CsmModuleEntry): Promise<void> {
		if (typeof entry.starred !== 'boolean') {
			return;
		}
		const moduleLabel = `${entry.owner}/${entry.name}`;
		const nextStarred = !entry.starred;
		if (!nextStarred) {
			const confirmation = await vscode.window.showWarningMessage(
				t('unstarConfirmation', { name: moduleLabel }),
				{ modal: true },
				t('unstarAction'),
			);
			if (confirmation !== t('unstarAction')) {
				return;
			}
		}

		if (this.resolveEntryProvider(entry) === 'gitlab') {
			const session = await this.gitlabAuthService?.getActiveSession();
			if (!session || typeof this.gitlabCatalogService.setProjectStarred !== 'function') {
				this.promptManageAccountsToast(t('gitlabSignInRequiredForPrivate'));
				return;
			}
			try {
				await this.gitlabCatalogService.setProjectStarred(session.target, session.token, entry, nextStarred);
				this.updateAvailableModuleStarStates(new Map([[this.getModuleKey(entry), nextStarred]]));
				await this.persistGitLabStarCache(session);
			} catch (error) {
				if (error instanceof GitLabCatalogError && error.failure === 'permissions') {
					this.promptManageAccountsToast(t('gitlabStarScopeRequired'));
					return;
				}
				if (error instanceof GitLabCatalogError && error.failure === 'token') {
					this.gitlabAuthService?.markTokenRejected(session.target, session.identity.id);
					this.promptManageAccountsToast(t('gitlabBadToken'));
					return;
				}
				const message = error instanceof Error ? error.message : String(error);
				this.logger.error(`Failed to update GitLab star for ${moduleLabel}: ${message}`);
				void vscode.window.showErrorMessage(t('starUpdateFailed', { name: moduleLabel, message: t('gitlabNetwork') }));
			}
			return;
		}

		const token = await this.ensureToken(true);
		if (!token || typeof this.githubService.setRepositoryStarred !== 'function') {
			return;
		}
		try {
			await this.githubService.setRepositoryStarred(entry.owner, entry.name, token, nextStarred);
			this.updateAvailableModuleStarStates(new Map([[this.getModuleKey(entry), nextStarred]]));
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'refresh');
			this.logger.error(`Failed to update star for ${moduleLabel}: ${message}`);
			void vscode.window.showErrorMessage(t('starUpdateFailed', { name: moduleLabel, message }));
		}
	}

	private async persistGitLabStarCache(session: GitLabSession): Promise<void> {
		const scopeKey = getGitLabScopeKey(session);
		const existing = this.cacheStore.getGitLabModuleSnapshot(scopeKey);
		if (!existing) {
			return;
		}
		const byKey = new Map(this.gitlabModules.map((m) => [this.getModuleKey(m), m.starred]));
		const nextModules = existing.modules.map((m) => {
			const star = byKey.get(this.getModuleKey(m));
			return typeof star === 'boolean' ? { ...m, starred: star } : m;
		});
		await this.cacheStore.setGitLabModuleSnapshot(scopeKey, nextModules, {
			lastRefreshAt: existing.lastRefreshAt,
			refreshAccountId: existing.refreshAccountId,
			refreshAccountLabel: existing.refreshAccountLabel,
		});
	}

	private async autoStarImportedModules(entries: CsmModuleEntry[]): Promise<void> {
		const config = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager);
		const autoStarModuleRepo = config.get<boolean>(CONFIG_KEYS.autoStarModuleRepo, true);
		const autoStarCsmCore = config.get<boolean>(CONFIG_KEYS.autoStarCsmCore, true);

		if (!autoStarModuleRepo && !autoStarCsmCore) {
			return;
		}

		const githubEntries = entries.filter((e) => this.resolveEntryProvider(e) === 'github');
		const gitlabEntries = entries.filter((e) => this.resolveEntryProvider(e) === 'gitlab');

		// 1. GitLab 模块最佳努力自动 Star（不触发跨平台 GitHub autoStarCsmCore）
		if (autoStarModuleRepo && gitlabEntries.length > 0 && typeof this.gitlabCatalogService.setProjectStarred === 'function') {
			const glSession = await this.gitlabAuthService?.getActiveSession();
			if (glSession) {
				const glUpdates = new Map<string, boolean>();
				const seenGl = new Set<string>();
				for (const entry of gitlabEntries) {
					const key = this.getModuleKey(entry);
					if (seenGl.has(key) || entry.starred === true) {
						continue;
					}
					seenGl.add(key);
					try {
						await this.gitlabCatalogService.setProjectStarred(glSession.target, glSession.token, entry, true);
						glUpdates.set(key, true);
					} catch (error) {
						this.logger.warn(`Failed to auto-star GitLab project ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
					}
				}
				if (glUpdates.size > 0) {
					this.updateAvailableModuleStarStates(glUpdates);
					await this.persistGitLabStarCache(glSession);
				}
			}
		}

		// 仅当本次应用包含 GitHub 模块（或未传入任何模块条目）时，才执行 GitHub 自动 Star 与 CSM Core Star
		if (entries.length > 0 && githubEntries.length === 0) {
			return;
		}
		if (typeof this.githubService.setRepositoryStarred !== 'function') {
			return;
		}

		const token = await this.ensureToken(false);
		if (!token) {
			return;
		}

		// Star 已应用的 GitHub 模块仓库
		if (autoStarModuleRepo && githubEntries.length > 0) {
			const updates = new Map<string, boolean>();
			const seen = new Set<string>();
			for (const entry of githubEntries) {
				const key = this.getModuleKey(entry);
				if (seen.has(key) || entry.starred === true) {
					continue;
				}
				seen.add(key);
				try {
					await this.githubService.setRepositoryStarred(entry.owner, entry.name, token, true);
					updates.set(key, true);
				} catch (error) {
					this.logger.warn(`Failed to auto-star ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}
			this.updateAvailableModuleStarStates(updates);
		}

		// Star CSM Core 框架仓库
		if (autoStarCsmCore) {
			const { owner, name } = GITHUB.csmCoreRepo;
			try {
				const alreadyStarred = typeof this.githubService.isRepositoryStarred === 'function'
					? await this.githubService.isRepositoryStarred(owner, name, token)
					: false;
				if (!alreadyStarred) {
					await this.githubService.setRepositoryStarred(owner, name, token, true);
				}
			} catch (error) {
				this.logger.warn(`Failed to auto-star CSM Core (${owner}/${name}): ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}

	private async hydrateStarStates(modules: CsmModuleEntry[], token: string | undefined, onProgress?: (done: number, total: number) => void): Promise<CsmModuleEntry[]> {
		if (modules.length === 0 || !token || typeof this.githubService.isRepositoryStarred !== 'function') {
			onProgress?.(modules.length, modules.length);
			return modules;
		}
		const starStates = await this.fetchStarStatesParallel(modules, token, 8, onProgress);
		return modules.map((moduleEntry) => ({
			...moduleEntry,
			starred: starStates.get(this.getModuleKey(moduleEntry)),
		}));
	}

	private async fetchStarStatesParallel(
		modules: CsmModuleEntry[],
		token: string,
		concurrency: number,
		onProgress?: (done: number, total: number) => void,
	): Promise<Map<string, boolean>> {
		const starredStates = new Map<string, boolean>();
		const isRepositoryStarred = this.githubService.isRepositoryStarred?.bind(this.githubService);
		if (!isRepositoryStarred) {
			return starredStates;
		}
		let cursor = 0;
		let completed = 0;
		const total = modules.length;
		const worker = async (): Promise<void> => {
			while (cursor < modules.length) {
				const index = cursor;
				cursor += 1;
				const moduleEntry = modules[index];
				if (!moduleEntry) {
					continue;
				}
				try {
					const starred = await isRepositoryStarred(moduleEntry.owner, moduleEntry.name, token);
					starredStates.set(this.getModuleKey(moduleEntry), starred);
				} catch (error) {
					this.logger.warn(`Failed to fetch star state for ${moduleEntry.owner}/${moduleEntry.name}: ${error instanceof Error ? error.message : String(error)}`);
				}
				completed += 1;
				onProgress?.(completed, total);
			}
		};
		const workerCount = Math.max(1, Math.min(concurrency, modules.length));
		await Promise.all(Array.from({ length: workerCount }, () => worker()));
		return starredStates;
	}

	private updateAvailableModuleStarStates(updates: ReadonlyMap<string, boolean>): void {
		if (updates.size === 0) {
			return;
		}
		let changed = false;
		const applyUpdates = (list: CsmModuleEntry[]): CsmModuleEntry[] => list.map((moduleEntry) => {
			const nextStarred = updates.get(this.getModuleKey(moduleEntry));
			if (typeof nextStarred !== 'boolean' || moduleEntry.starred === nextStarred) {
				return moduleEntry;
			}
			changed = true;
			return {
				...moduleEntry,
				starred: nextStarred,
			};
		});
		this.githubModules = applyUpdates(this.githubModules);
		this.gitlabModules = applyUpdates(this.gitlabModules);
		this.availableModules = applyUpdates(this.availableModules);
		if (!changed) {
			return;
		}
		this.applyModuleSort();
		this.treeDataProvider.setModules(this.availableModules);
	}

	private async loadModules(options: {
		interactiveAuth: boolean;
		showSuccessMessage: boolean;
		showErrorMessage: boolean;
		preserveVisibleModules?: boolean;
	}): Promise<void> {
		// 阶段 1：显示骨架屏，让用户立刻感知到刷新正在进行
		if (!options.preserveVisibleModules) {
			this.treeDataProvider.setLoading(t('fetchingCatalog'), true);
		}

		const token = await this.ensureToken(options.interactiveAuth);
		if (typeof this.treeDataProvider.setOfflineMode === 'function') {
			this.treeDataProvider.setOfflineMode(false);
		}

		// 阶段 2：检查 GitHub 更新
		if (!options.preserveVisibleModules) {
			this.treeDataProvider.setLoading(t('checkingUpdates'));
		}

		try {
			const cachedSnapshot = this.cacheStore.getModuleSnapshot();
			const previousEtag = this.cacheStore.getModuleEtag();
			const fetchResult = await this.githubService.fetchModules(token, {
				etag: previousEtag,
				onProgress: (fetched, total) => {
					if (!options.preserveVisibleModules) {
						this.treeDataProvider.setLoading(t('fetchingCatalogProgress', { fetched, total }));
					}
				},
			});

			if (fetchResult.notModified) {
				// 304 Not Modified：使用缓存数据，仅在必要时补充 star 状态
				this.logger.info('Module list unchanged since last fetch (304 Not Modified).');
				const cachedModules = cachedSnapshot?.modules ?? this.availableModules;

				// 检查缓存中是否已有足够的 star 状态
				const cachedStarCount = cachedModules.filter(m => typeof m.starred === 'boolean').length;
				const needsStarHydration = !!token && cachedStarCount < cachedModules.length;

				if (needsStarHydration && !options.preserveVisibleModules) {
					this.treeDataProvider.setLoading(t('loadingStarStatus'));
				}

				const modulesWithStarState = needsStarHydration
					? await this.hydrateStarStates(cachedModules, token)
					: cachedModules;

				const nextSnapshot = await this.cacheStore.setModuleSnapshot(modulesWithStarState, {
					refreshAccountId: token ? this.currentAccountId : undefined,
					refreshAccountLabel: token ? this.currentAccountLabel : undefined,
				});
				this.applyCachedModules(nextSnapshot);
				await this.refreshSidebarWorkspaceState();
				// 后台补全已应用模块的版本提交信息（写入缓存，避免之后每次在线查询）
				void this.backfillAppliedModuleVersionInfos(token);
				if (fetchResult.etag) {
					await this.cacheStore.setModuleEtag(fetchResult.etag);
				}
				if (options.showSuccessMessage) {
					void vscode.window.showInformationMessage(t('modulesUpToDate'));
				}
				return;
			}

			// 新数据到达：立即预览渲染模块卡片，让用户看到内容
			const modules = fetchResult.modules;
			if (!options.preserveVisibleModules && typeof this.treeDataProvider.setModulesPreview === 'function') {
				this.treeDataProvider.setModulesPreview([...this.filterModules(modules), ...this.gitlabModules]);
			}

			// 阶段 3：并行补充 star 状态和 README 预加载
			if (!options.preserveVisibleModules) {
				this.treeDataProvider.setLoading(t('loadingDetailsProgress', { done: 0, total: modules.length * 2 }));
			}

			const detailProgress = { stars: 0, readmes: 0 };
			const updateDetailProgress = () => {
				if (!options.preserveVisibleModules) {
					this.treeDataProvider.setLoading(
						t('loadingDetailsProgress', { done: detailProgress.stars + detailProgress.readmes, total: modules.length * 2 }),
					);
				}
			};

			const [modulesWithStarState, refreshedReadme] = await Promise.all([
				this.hydrateStarStates(modules, token, (done) => {
					detailProgress.stars = done;
					updateDetailProgress();
				}),
				this.fetchReadmesParallel(modules, token, 5, (done) => {
					detailProgress.readmes = done;
					updateDetailProgress();
				}),
			]);
			this.githubModules = modulesWithStarState;
			// Parallelized README prefetch with bounded concurrency to avoid blocking on large lists.
			Object.assign(this.readmeCache, refreshedReadme);
			const nextSnapshot = await this.cacheStore.setModuleSnapshot(modulesWithStarState, {
				refreshAccountId: token ? this.currentAccountId : undefined,
				refreshAccountLabel: token ? this.currentAccountLabel : undefined,
			});
			// README content is persisted via the filesystem asset cache only (3.5).
			if (fetchResult.etag) {
				await this.cacheStore.setModuleEtag(fetchResult.etag);
			}
			this.applyCachedModules(nextSnapshot);
			await this.refreshSidebarWorkspaceState();
			if (options.showSuccessMessage) {
				void vscode.window.showInformationMessage(t('modulesRefreshed', { count: modules.length }));
			}
			// 后台检测未应用到本地的模块的远程 LabVIEW 版本
			void this.detectRemoteVersionsBackground(token);
			// 后台补全已应用模块的版本提交信息（写入缓存，避免之后每次在线查询）
			void this.backfillAppliedModuleVersionInfos(token);
		} catch (error) {
			const message = getUserFacingErrorMessage(error, 'refresh');
			this.logger.error(`Failed to refresh modules: ${message}`);
			this.treeDataProvider.setError(message);
			if (options.showErrorMessage) {
				void vscode.window.showErrorMessage(t('refreshFailed', { message }));
			}
		}
	}

	/**
	 * 后台检测远程仓库的 LabVIEW 开发版本，优先处理未应用到本地的模块。
	 * 检测结果缓存至 cacheStore，检测完成后刷新侧边栏。
	 */
	private async detectRemoteVersionsBackground(token: string | undefined): Promise<void> {
		const lvCache = this.cacheStore.getLvVersionCache();
		// 筛选需要检测的 GitHub 模块：不在本地已应用列表中，且缓存中尚无版本
		const needsDetection = this.githubModules.filter((m) => {
			const moduleKey = this.getModuleKey(m);
			return !this.appliedModuleKeys.has(moduleKey) && !lvCache[moduleKey] && !m.labviewVersion;
		});

		if (needsDetection.length === 0) {
			return;
		}

		// 限流：每次最多检测 10 个模块，避免大量 API 请求
		const detectLimit = 10;
		const toDetect = needsDetection.slice(0, detectLimit);

		let cacheChanged = false;
		const detectRemote = this.githubService.detectRemoteLabviewVersion?.bind(this.githubService);
		if (!detectRemote) {
			return;
		}

		await Promise.all(
			toDetect.map(async (entry) => {
				const version = await detectRemote(
					entry.owner,
					entry.name,
					entry.defaultBranch,
					token,
				);
				if (version) {
					const moduleKey = this.getModuleKey(entry);
					lvCache[moduleKey] = version;
					cacheChanged = true;
				}
			}),
		);

		if (cacheChanged) {
			await this.cacheStore.setLvVersionCache(lvCache);
			// 重新合并远程版本到 githubModules 并刷新合并后的 UI
			this.githubModules = this.githubModules.map((m) => {
				const moduleKey = this.getModuleKey(m);
				const cachedVersion = lvCache[moduleKey];
				if (!m.labviewVersion && cachedVersion) {
					return { ...m, labviewVersion: cachedVersion };
				}
				return m;
			});
			this.publishCombinedModules();
		}
	}

	/**
	 * 后台检测 GitLab 远程仓库的 LabVIEW 开发版本（仅需 read_api 权限），
	 * 单批最多检测 10 个未缓存且未应用的模块，完成后写回持久化缓存并刷新侧边栏。
	 */
	private async detectGitLabRemoteVersionsBackground(session: GitLabSession): Promise<void> {
		const detectRemote = this.gitlabCatalogService.detectRemoteLabviewVersion?.bind(this.gitlabCatalogService);
		if (!detectRemote) {
			return;
		}
		const scopeKey = getGitLabScopeKey(session);
		const lvCache = this.cacheStore.getLvVersionCache();
		const needsDetection = this.gitlabModules.filter((m) => {
			const moduleKey = this.getModuleKey(m);
			return !this.appliedModuleKeys.has(moduleKey) && !lvCache[moduleKey] && !m.labviewVersion;
		});
		if (needsDetection.length === 0) {
			return;
		}

		const toDetect = needsDetection.slice(0, 10);
		let cacheChanged = false;
		await Promise.all(
			toDetect.map(async (entry) => {
				const version = await detectRemote(session.target, session.token, entry);
				if (version) {
					lvCache[this.getModuleKey(entry)] = version;
					cacheChanged = true;
				}
			}),
		);

		if (!cacheChanged) {
			return;
		}
		await this.cacheStore.setLvVersionCache(lvCache);
		if (this.currentGitLabScopeKey !== scopeKey) {
			return;
		}
		this.gitlabModules = this.mergeCachedLvVersions(this.gitlabModules);
		this.publishCombinedModules();
	}

	/**
	 * 后台补全本地已应用模块的版本提交信息（commitInfo/date）并写入缓存（issue #37），
	 * 同时为 branch 类型的 submodule 检测远端分支是否有新提交（issue #90）。
	 * 仅在用户主动刷新在线目录时触发（避免启动时联网）；限流防止大量 API 请求。
	 * 完成后重算本地工作区状态，让卡片展示完整版本信息与「远端有新提交」提示。
	 */
	private async backfillAppliedModuleVersionInfos(token: string | undefined): Promise<void> {
		const workspaceFolder = this.getPreferredWorkspaceFolder();
		if (!workspaceFolder) {
			return;
		}
		const repoRoot = await this.workspaceModuleService.resolveGitRepositoryRoot(workspaceFolder.uri.fsPath);
		const workspaceRoot = repoRoot ?? workspaceFolder.uri.fsPath;
		const config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			return;
		}

		// 需要补全的模块：versionCache 中缺少与当前 ref 匹配的提交信息。
		// release / tag 直接展示名称；branch 的提交信息由本地 HEAD 同步（issue #90），无需在线补全。
		const needsBackfill = Object.values(config.modules).filter((entry) => {
			if (entry.versionKind === 'release') {
				return false;
			}
			if (entry.versionKind === 'tag' && entry.versionRef) {
				return false;
			}
			if (entry.versionKind === 'branch') {
				return false;
			}
			const cacheEntry = this.versionCache[`${entry.owner}/${entry.name}`];
			return !(cacheEntry && cacheEntry.ref === entry.ref && cacheEntry.commitInfo);
		});

		// branch 类型 submodule：比较远端分支 HEAD 与本地实际 HEAD，标记「远端有新提交」（issue #90）
		const branchEntries = Object.values(config.modules).filter(
			(entry) => entry.method === 'submodule' && (entry.versionKind ?? 'commit') === 'branch',
		);

		if (needsBackfill.length === 0 && branchEntries.length === 0) {
			return;
		}

		// 限流：每次最多补全 5 个模块，避免大量 API 请求
		const toBackfill = needsBackfill.slice(0, 5);
		let cacheChanged = false;
		// key=`owner/name`，value=检测时的本地 ref（透传时校验，避免过期误报）
		const nextRemoteAhead = new Map<string, string>();

		const glSession = await this.gitlabAuthService?.getActiveSession();
		const tokenForConfig = (entry: LocalModuleConfigEntry): string | undefined =>
			this.resolveEntryProvider({ source: entry.source }) === 'gitlab' ? glSession?.token : token;

		await Promise.all([
			...toBackfill.map(async (entry) => {
				try {
					const moduleEntry = this.findAvailableModuleForConfigEntry(entry)
						?? this.synthesizeModuleEntry(entry);
					const resolved = await this.versionService.resolveCommitInfo(
						entry.owner,
						entry.name,
						entry.ref,
						entry.source,
						entry.branch || moduleEntry.defaultBranch || 'main',
						tokenForConfig(entry),
					);
					if (resolved.commitInfo || resolved.date) {
						this.versionCache = {
							...this.versionCache,
							[`${entry.owner}/${entry.name}`]: {
								ref: entry.ref,
								commitInfo: resolved.commitInfo,
								date: resolved.date,
							},
						};
						cacheChanged = true;
					}
				} catch (error) {
					this.logger.warn(`Failed to backfill version info for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}),
			// 远端检测同样使用有界并发（review 修正），避免同时启动大量 ls-remote 进程
			this.mapWithConcurrency(branchEntries, REMOTE_CHECK_CONCURRENCY, async (entry) => {
				try {
					const branch = entry.branch || 'main';
					const remoteRef = await this.workspaceModuleService.resolveRemoteBranchRef(
						workspaceRoot,
						entry.source,
						branch,
						tokenForConfig(entry),
					);
					if (!remoteRef) {
						return;
					}
					const targetPath = path.resolve(workspaceRoot, entry.path);
					// SHA 不同 ≠ 远端有新提交（可能只是本地未推送提交），做本地领先排除后再标记（review 修正）
					if (await this.workspaceModuleService.isRemoteAheadOfLocal(targetPath, branch, entry.ref, remoteRef)) {
						nextRemoteAhead.set(`${entry.owner}/${entry.name}`, entry.ref);
					}
				} catch (error) {
					this.logger.warn(`Failed to check remote branch for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}),
		]);

		const remoteAheadChanged = this.remoteAheadStateDiffer(workspaceRoot, nextRemoteAhead);
		if (!cacheChanged && !remoteAheadChanged) {
			return;
		}
		if (cacheChanged) {
			await this.cacheStore.setModuleVersionCache(this.versionCache);
		}
		if (remoteAheadChanged) {
			this.remoteAheadRefs = {
				workspaceRoot: this.normalizeWorkspacePath(workspaceRoot),
				refs: nextRemoteAhead,
			};
		}
		// 重新计算本地工作区状态，让已应用卡片读取到新的提交信息与远端提示
		await this.refreshSidebarWorkspaceState();
	}

	/** 有界并发执行异步任务（review 修正：branch 远端检测限流用）。 */
	private mapWithConcurrency<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
		const results: R[] = new Array<R>(items.length);
		let nextIndex = 0;
		const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
			while (nextIndex < items.length) {
				const index = nextIndex;
				nextIndex += 1;
				results[index] = await task(items[index]);
			}
		});
		return Promise.all(workers).then(() => results);
	}

	private normalizeWorkspacePath(value: string): string {
		// 不用 path.resolve（平台相关：Linux 下会把测试里的 d:/... 假路径解析到 cwd 下），
		// 只做路径规范化 + 斜杠/大小写统一，保证跨平台一致
		return path.normalize(value).replace(/\\/g, '/').toLowerCase();
	}

	/** 远端新提交检测结果是否有变化（比较 workspace 与逐模块 ref）。 */
	private remoteAheadStateDiffer(workspaceRoot: string, next: Map<string, string>): boolean {
		const normalizedRoot = this.normalizeWorkspacePath(workspaceRoot);
		const current = this.remoteAheadRefs;
		if (!current || current.workspaceRoot !== normalizedRoot || current.refs.size !== next.size) {
			return true;
		}
		for (const [key, ref] of next) {
			if (current.refs.get(key) !== ref) {
				return true;
			}
		}
		return false;
	}

	/** 检测结果仅在与检测时的 workspace 和本地 ref 仍匹配时透传（review 修正，避免过期徽章）。 */
	private isRemoteAheadMarked(workspaceRoot: string, entry: LocalModuleConfigEntry): boolean {
		const state = this.remoteAheadRefs;
		if (!state || state.workspaceRoot !== this.normalizeWorkspacePath(workspaceRoot)) {
			return false;
		}
		return state.refs.get(`${entry.owner}/${entry.name}`) === entry.ref;
	}

	/**
	 * Fetch READMEs in parallel with a bounded concurrency limit to keep
	 * GitHub API usage reasonable while avoiding O(N) serial latency.
	 */
	private async fetchReadmesParallel(
		modules: CsmModuleEntry[],
		token: string | undefined,
		concurrency: number,
		onProgress?: (done: number, total: number) => void,
	): Promise<Record<string, string>> {
		const refreshed: Record<string, string> = {};
		let cursor = 0;
		let completed = 0;
		const total = modules.length;
		const worker = async (): Promise<void> => {
			while (cursor < modules.length) {
				const index = cursor;
				cursor += 1;
				const moduleEntry = modules[index];
				if (!moduleEntry) {
					continue;
				}
				const key = `${moduleEntry.owner}/${moduleEntry.name}`;
				try {
					const markdown = await this.githubService.fetchReadme(moduleEntry.owner, moduleEntry.name, token);
					refreshed[key] = markdown;
					await this.readmeAssetCache.saveMarkdown(moduleEntry, markdown);
				} catch (error) {
					this.logger.warn(`Failed to fetch README for ${moduleEntry.owner}/${moduleEntry.name}: ${error instanceof Error ? error.message : String(error)}`);
					refreshed[key] = '';
				}
				completed += 1;
				onProgress?.(completed, total);
			}
		};
		const workerCount = Math.max(1, Math.min(concurrency, modules.length));
		await Promise.all(Array.from({ length: workerCount }, () => worker()));
		return refreshed;
	}

	public async openReadmeCommand(entry?: CsmModuleEntry | ModuleTreeItem): Promise<void> {
		const resolvedEntry = this.resolveModuleEntry(entry);
		if (!resolvedEntry) {
			return;
		}
		await openBuiltinReadmePreview(resolvedEntry, this.getReadmeServiceDeps());
	}

	public async openRepositoryCommand(entry?: CsmModuleEntry | ModuleTreeItem): Promise<void> {
		const resolvedEntry = this.resolveModuleEntry(entry);
		if (!resolvedEntry?.repoUrl) {
			return;
		}

		await vscode.env.openExternal(vscode.Uri.parse(resolvedEntry.repoUrl));
	}

	public async contextApplyModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.applyToWorkspaceCommand(entry, true);
	}

	public async contextOpenReadmeCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.openReadmeCommand(entry);
	}

	public async contextRemoveModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.removeModuleCommand(entry);
	}

	public async contextUpdateModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.updateModuleCommand(entry);
	}

	public contextSelectModuleCommand(context?: WebviewModuleContext): void {
		this.setContextModuleSelection(context, true);
	}

	public contextClearModuleSelectionCommand(context?: WebviewModuleContext): void {
		this.setContextModuleSelection(context, false);
	}

	public async contextOpenFolderCommand(context?: WebviewModuleContext): Promise<void> {
		if (!context?.localItemPath && !context?.localItemId) {
			return;
		}
		await this.openLocalFolderByPath(context.localItemPath ?? context.localItemId!);
	}

	public async contextOpenRepositoryCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.openRepositoryCommand(entry);
	}

	public async contextStarModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.toggleStarCommand(entry);
	}

	public async contextUnstarModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = this.resolveContextModuleEntry(context);
		if (!entry) {
			return;
		}
		await this.toggleStarCommand(entry);
	}

	public async contextLockLocalModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = await this.resolveContextLocalManagedEntry(context);
		if (!entry) {
			return;
		}
		await this.toggleLocalModuleLockCommand(entry);
	}

	public async contextUnlockLocalModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = await this.resolveContextLocalManagedEntry(context);
		if (!entry) {
			return;
		}
		await this.toggleLocalModuleLockCommand(entry);
	}

	public async contextSwitchLocalModuleMethodCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = await this.resolveContextLocalManagedEntry(context);
		if (!entry) {
			return;
		}
		await this.switchLocalModuleMethodCommand(entry);
	}

	public async contextLinkLocalRepositoryCommand(context?: WebviewModuleContext): Promise<void> {
		const folder = await this.resolveContextLocalUnmanagedEntry(context);
		if (!folder) {
			return;
		}
		await this.linkLocalFolderRepositoryCommand(folder);
	}

	public async contextCreateLocalRepositoryCommand(context?: WebviewModuleContext): Promise<void> {
		const folder = await this.resolveContextLocalUnmanagedEntry(context);
		if (!folder) {
			return;
		}
		await this.createLocalFolderRepositoryCommand(folder);
	}

	public async contextRecordLocalModuleCommand(context?: WebviewModuleContext): Promise<void> {
		const folder = await this.resolveContextLocalUnmanagedEntry(context);
		if (!folder) {
			return;
		}
		await this.recordLocalModuleCommand(folder);
	}

	public async contextRemoveLocalModuleRecordCommand(context?: WebviewModuleContext): Promise<void> {
		const entry = await this.resolveContextLocalManagedEntry(context);
		if (!entry) {
			return;
		}
		await this.removeLocalModuleRecordCommand(entry);
	}

	public async openLocalFolderCommand(entry: LocalManagedModuleEntry | LocalUnmanagedFolderEntry): Promise<void> {
		await this.openLocalFolderByPath(entry.path);
	}

	private async openLocalFolderByPath(relativePath: string): Promise<void> {
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			return;
		}
		const { workspaceFolder, repoRoot, workspaceRoot } = ctx;
		const folderPath = path.join(workspaceRoot, relativePath);
		const folderUri = vscode.Uri.file(folderPath);
		await vscode.commands.executeCommand('revealFileInOS', folderUri);
	}

	private resolveContextModuleEntry(context?: WebviewModuleContext): CsmModuleEntry | undefined {
		if (!context?.moduleKey) {
			return undefined;
		}
		return this.findAvailableModuleByKey(context.moduleKey);
	}

	/**
	 * 从右键菜单的 data-vscode-context 解析本地已管理模块条目。
	 * 通过 localItemId 匹配配置项，并复用在线模块数据构造完整条目。
	 */
	private async resolveContextLocalManagedEntry(context?: WebviewModuleContext): Promise<LocalManagedModuleEntry | undefined> {
		if (!context?.localItemId) {
			return undefined;
		}
		const ctx = await this.resolveWorkspaceContext();
		if (!ctx) {
			return undefined;
		}
		const { workspaceFolder, workspaceRoot } = ctx;
		const config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (!config) {
			return undefined;
		}
		const configEntry = config.modules[context.localItemId]
			?? Object.values(config.modules).find((module) => module.key === context.localItemId);
		if (!configEntry) {
			return undefined;
		}
		// 本地模块（method: local）：无 GitHub 源，直接构造 kind:'local' 条目
		if (configEntry.method === 'local') {
			return {
				id: configEntry.key,
				kind: 'local',
				owner: '',
				name: configEntry.name,
				path: configEntry.path,
				source: '',
				method: 'local',
				branch: '',
				ref: '',
				locked: configEntry.locked !== false,
				repoUrl: '',
				description: '',
				visibility: 'public',
				topics: [],
				moduleEntry: this.synthesizeModuleEntry(configEntry),
				stale: false,
				labviewVersion: configEntry.labviewVersion,
			};
		}
		const moduleEntry = this.findAvailableModule(configEntry.owner, configEntry.name)
			?? this.synthesizeModuleEntry(configEntry);
		return {
			id: configEntry.key,
			kind: 'managed',
			owner: configEntry.owner,
			name: configEntry.name,
			path: configEntry.path,
			source: configEntry.source,
			method: configEntry.method,
			branch: configEntry.branch,
			ref: configEntry.ref,
			versionKind: configEntry.versionKind,
			versionRef: configEntry.versionRef,
			releaseName: configEntry.releaseName,
			locked: configEntry.locked !== false,
			repoUrl: moduleEntry.repoUrl,
			description: moduleEntry.description,
			visibility: moduleEntry.visibility,
			topics: moduleEntry.topics,
			moduleEntry,
			moduleKey: this.getModuleKey(moduleEntry),
			stale: false,
		};
	}

	/**
	 * 从右键菜单的 data-vscode-context 解析本地未管理文件夹条目。
	 * 名称由路径最后一段推导，供创建/关联仓库流程展示使用。
	 */
	private async resolveContextLocalUnmanagedEntry(context?: WebviewModuleContext): Promise<LocalUnmanagedFolderEntry | undefined> {
		const folderPath = context?.localItemPath ?? context?.localItemId;
		if (!folderPath || !context) {
			return undefined;
		}
		return {
			id: context.localItemId ?? folderPath,
			kind: 'unmanaged',
			name: folderPath.split('/').pop() ?? folderPath,
			path: folderPath,
		};
	}

	private setContextModuleSelection(context: WebviewModuleContext | undefined, selected: boolean): void {
		if (!context?.moduleKey) {
			return;
		}
		const nextSelection = new Set(this.selectedModuleKeys);
		if (selected) {
			nextSelection.add(context.moduleKey);
		} else {
			nextSelection.delete(context.moduleKey);
		}
		this.setSelectedModuleKeys([...nextSelection]);
	}

	private getSelectedModules(entry?: CsmModuleEntry): CsmModuleEntry[] {
		const selectedEntries = this.availableModules.filter((moduleEntry) => this.selectedModuleKeys.has(this.getModuleKey(moduleEntry)));
		if (entry) {
			const includesEntry = selectedEntries.some((selectedEntry) => this.sameModule(selectedEntry, entry));
			return includesEntry ? selectedEntries : [entry];
		}
		return selectedEntries;
	}

	private setSelectedModuleKeys(moduleKeys: string[]): void {
		const allowedKeys = new Set(this.availableModules.map((moduleEntry) => this.getModuleKey(moduleEntry)));
		this.selectedModuleKeys.clear();
		for (const moduleKey of moduleKeys) {
			if (allowedKeys.has(moduleKey)) {
				this.selectedModuleKeys.add(moduleKey);
			}
		}
		if (typeof this.treeDataProvider.setSelection === 'function') {
			this.treeDataProvider.setSelection([...this.selectedModuleKeys]);
		}
		void this.setSelectionContexts();
	}

	private restoreCachedAuthentication(snapshot: ModuleAuthSnapshot | undefined): void {
		this.currentToken = undefined;
		this.currentAccountId = snapshot?.accountId;
		this.currentAccountLabel = snapshot?.accountLabel;
		this.lastTokenVerifiedAt = 0;
		void this.setAuthenticationState(!!snapshot, snapshot?.accountLabel);
	}

	private async storeAuthenticatedSession(session: Pick<vscode.AuthenticationSession, 'accessToken' | 'account'>): Promise<void> {
		this.currentToken = session.accessToken;
		this.currentAccountId = session.account.id;
		this.currentAccountLabel = session.account.label;
		this.lastTokenVerifiedAt = Date.now();
		await this.cacheStore.setAuthSnapshot({
			accountId: session.account.id,
			accountLabel: session.account.label,
		});
		await this.setAuthenticationState(true, session.account.label);
	}

	private async clearAuthenticatedSession(): Promise<void> {
		this.currentToken = undefined;
		this.currentAccountId = undefined;
		this.currentAccountLabel = undefined;
		this.lastTokenVerifiedAt = 0;
		await this.cacheStore.clearAuthSnapshot();
		await this.setAuthenticationState(false);
	}

	private shouldRevealPrivateCache(snapshot: ModuleCacheSnapshot | undefined): boolean {
		if (!snapshot?.refreshAccountId) {
			return false;
		}
		const knownAccountId = this.currentAccountId ?? this.cacheStore.getAuthSnapshot()?.accountId;
		return typeof knownAccountId === 'string' && knownAccountId === snapshot.refreshAccountId;
	}

	/**
	 * 根据 csmModules.hiddenOwners 配置排除指定 owner 的仓库。
	 * 配置默认值为空数组（不排除任何 owner），大小写不敏感匹配。
	 */
	private filterByOwners(modules: CsmModuleEntry[]): CsmModuleEntry[] {
		const hiddenOwners = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager)
			.get<readonly string[]>(CONFIG_KEYS.hiddenOwners, []);
		if (hiddenOwners.length === 0) {
			return modules;
		}
		const owners = new Set(hiddenOwners.map((o) => o.trim().toLowerCase()).filter(Boolean));
		if (owners.size === 0) {
			return modules;
		}
		return modules.filter((m) => !owners.has(m.owner.toLowerCase()));
	}

	/**
	 * 根据 csmModules.filterTopics 配置排除含有指定 topic 的仓库。
	 * 配置默认值为空数组（不排除任何 topic），大小写不敏感匹配。
	 */
	private filterByTopics(modules: CsmModuleEntry[]): CsmModuleEntry[] {
		const filterTopics = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager)
			.get<readonly string[]>(CONFIG_KEYS.filterTopics, []);
		if (filterTopics.length === 0) {
			return modules;
		}
		const topics = new Set(filterTopics.map((t) => t.trim().toLowerCase()).filter(Boolean));
		if (topics.size === 0) {
			return modules;
		}
		return modules.filter((m) => !(m.topics ?? []).some((t) => topics.has(t.toLowerCase())));
	}

	/**
	 * 统一的模块过滤流水线。各过滤器独立且皆为纯排除/去重，顺序不影响结果。
	 * - filterByOwners：排除指定 owner
	 * - filterByTopics：排除含有指定 topic 的仓库
	 * - handleForkedModules：处理 fork 仓库
	 * - filterArchivedModules：隐藏已归档仓库
	 */
	private filterModules(modules: CsmModuleEntry[]): CsmModuleEntry[] {
		return this.filterArchivedModules(
			this.handleForkedModules(
				this.filterByTopics(
					this.filterByOwners(modules),
				),
			),
		);
	}

	/**
	 * 根据 csmModules.hideArchivedRepos 配置过滤已归档模块。
	 * 配置默认值为 true（隐藏已归档仓库），用户可关闭以显示全部。
	 */
	private filterArchivedModules(modules: CsmModuleEntry[]): CsmModuleEntry[] {
		const hideArchived = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager).get<boolean>(CONFIG_KEYS.hideArchivedRepos, true);
		return hideArchived ? modules.filter((m) => !m.archived) : modules;
	}

	/**
	 * 根据 csmModules.forkedReposHandling 配置处理 fork 仓库。
	 * - 'exclude'：隐藏所有 fork（默认）
	 * - 'latest'：同名仓库仅保留 pushedAt 最新的版本
	 * - 'include'：全部显示
	 */
	private handleForkedModules(modules: CsmModuleEntry[]): CsmModuleEntry[] {
		const handling = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager)
			.get<string>(CONFIG_KEYS.forkedReposHandling, 'exclude');
		switch (handling) {
			case 'exclude':
				return modules.filter((m) => !m.fork);
			case 'latest': {
				// 按 name 分组，每组取 pushedAt 最新者（undefined 视为最早）
				const byName = new Map<string, CsmModuleEntry[]>();
				for (const m of modules) {
					const group = byName.get(m.name) ?? [];
					group.push(m);
					byName.set(m.name, group);
				}
				return [...byName.values()].map((group) =>
					group.reduce((best, current) => {
						const bestTime = best.pushedAt ? Date.parse(best.pushedAt) : 0;
						const curTime = current.pushedAt ? Date.parse(current.pushedAt) : 0;
						return curTime > bestTime ? current : best;
					})
				);
			}
			case 'include':
			default:
				return modules;
		}
	}

	private getVisibleModulesFromSnapshot(snapshot: ModuleCacheSnapshot | undefined): CsmModuleEntry[] {
		const modules = snapshot?.modules ?? [];
		const result = !modules.some((module) => module.visibility === 'private')
			? modules
			: this.shouldRevealPrivateCache(snapshot)
				? modules
				: modules.filter((module) => module.visibility === 'public');
		const visibleModules = this.filterModules(result);
		return this.mergeCachedLvVersions(visibleModules);
	}

	private mergeCachedLvVersions(modules: CsmModuleEntry[]): CsmModuleEntry[] {
		const lvCache = this.cacheStore.getLvVersionCache();
		return modules.map((m) => {
			const moduleKey = this.getModuleKey(m);
			const cachedVersion = lvCache[moduleKey];
			// 优先使用仓库 topics 提取的版本，回退到远程缓存
			let labviewVersion: string | undefined;
			if (m.labviewVersion) {
				labviewVersion = m.labviewVersion;
			} else if (cachedVersion) {
				labviewVersion = cachedVersion;
			} else if (m.topics?.length > 0) {
				labviewVersion = extractVersionFromTopics(m.topics);
			}
			if (labviewVersion === m.labviewVersion) {
				return m;
			}
			return { ...m, labviewVersion };
		});
	}

	private publishCombinedModules(): void {
		this.availableModules = [...this.githubModules, ...this.gitlabModules];
		this.applyModuleSort();
		this.setSelectedModuleKeys([...this.selectedModuleKeys]);
		this.treeDataProvider.setModules(this.availableModules);
	}

	private clearGitLabMemoryReadmeCache(scopePrefix = 'gitlab:'): void {
		for (const key of Object.keys(this.readmeCache)) {
			if (key.startsWith(scopePrefix)) {
				delete this.readmeCache[key];
			}
		}
	}

	private getGitLabBaseUrl(): string | undefined {
		const status = this.gitlabAuthService?.status;
		return status && 'account' in status ? gitLabBaseUrl(status.account.target) : undefined;
	}

	private async handleGitLabStatusChange(status: GitLabStatus): Promise<void> {
		if (!('account' in status) || status.phase === 'needsLogin') {
			const targetScope = 'account' in status ? getGitLabScopeKey(status.account) : this.currentGitLabScopeKey;
			const previousScope = this.currentGitLabScopeKey;
			this.currentGitLabScopeKey = undefined;
			this.lastGitLabRefreshAt = undefined;
			if (targetScope) {
				this.autoFetchedGitLabScopes.delete(targetScope);
			}
			if (previousScope) {
				this.autoFetchedGitLabScopes.delete(previousScope);
			}
			this.clearGitLabMemoryReadmeCache(targetScope ? `${targetScope}:` : 'gitlab:');
			const scopesToClear = new Set<string | undefined>([targetScope]);
			if (previousScope && previousScope !== targetScope) {
				scopesToClear.add(previousScope);
			}
			await Promise.all([...scopesToClear].flatMap((scope) => [
				this.cacheStore.clearNonPublicGitLabCaches(scope),
				this.readmeAssetCache.clearGitLabCache(scope),
			]));
			const hadGitLabModules = this.gitlabModules.length > 0;
			this.gitlabModules = [];
			this.treeDataProvider.setGitLabContext?.({ signedIn: false });
			if (hadGitLabModules) {
				this.publishCombinedModules();
			}
			return;
		}

		const scopeKey = getGitLabScopeKey(status.account);
		if (this.currentGitLabScopeKey && this.currentGitLabScopeKey !== scopeKey) {
			const oldScope = this.currentGitLabScopeKey;
			this.autoFetchedGitLabScopes.delete(oldScope);
			this.clearGitLabMemoryReadmeCache(`${oldScope}:`);
			await Promise.all([
				this.cacheStore.clearNonPublicGitLabCaches(oldScope),
				this.readmeAssetCache.clearGitLabCache(oldScope),
			]);
		}
		this.currentGitLabScopeKey = scopeKey;
		const glSnapshot = this.cacheStore.getGitLabModuleSnapshot(scopeKey);
		this.lastGitLabRefreshAt = glSnapshot?.lastRefreshAt;
		this.gitlabModules = this.mergeCachedLvVersions(this.filterModules(glSnapshot?.modules ?? []));
		this.treeDataProvider.setGitLabContext?.({
			signedIn: true,
			accountLabel: status.account.identity.username,
			baseUrl: gitLabBaseUrl(status.account.target),
			lastRefreshAt: this.lastGitLabRefreshAt,
		});
		if (glSnapshot || this.gitlabModules.length > 0 || this.githubModules.length > 0) {
			this.updateLatestRefreshDescription();
			this.publishCombinedModules();
		}
		if (status.phase === 'signedIn') {
			const activeSession = await this.gitlabAuthService?.getActiveSession();
			if (activeSession && getGitLabScopeKey(activeSession) === scopeKey) {
				if (!glSnapshot && !this.autoFetchedGitLabScopes.has(scopeKey)) {
					this.autoFetchedGitLabScopes.add(scopeKey);
					void this.loadGitLabModules(activeSession, {
						showSuccessMessage: false,
						showErrorMessage: false,
					});
				} else if (this.gitlabModules.length > 0) {
					void this.detectGitLabRemoteVersionsBackground(activeSession);
				}
			}
		}
	}

	private async loadGitLabModules(
		session: GitLabSession,
		options: { showSuccessMessage: boolean; showErrorMessage: boolean },
	): Promise<void> {
		const scopeKey = getGitLabScopeKey(session);
		this.autoFetchedGitLabScopes.add(scopeKey);
		const preserveExisting = this.githubModules.length > 0 || this.gitlabModules.length > 0;
		if (!preserveExisting) {
			this.treeDataProvider.setLoading(t('fetchingGitLabCatalog'), true);
		}
		if (typeof this.treeDataProvider.setOfflineMode === 'function') {
			this.treeDataProvider.setOfflineMode(false);
		}

		try {
			const modules = await this.gitlabCatalogService.fetchModules(session.target, session.token, {
				onProgress: (fetched) => {
					if (!preserveExisting) {
						this.treeDataProvider.setLoading(t('fetchingGitLabCatalogProgress', { fetched }));
					}
				},
			});
			const currentSession = await this.gitlabAuthService?.getActiveSession();
			if (!currentSession || getGitLabScopeKey(currentSession) !== scopeKey) {
				// 切换实例/账号或退出后的迟到响应直接丢弃
				return;
			}
			this.clearGitLabMemoryReadmeCache(`${scopeKey}:`);
			await this.readmeAssetCache.clearGitLabCache(scopeKey);
			const snapshot = await this.cacheStore.setGitLabModuleSnapshot(scopeKey, modules, {
				refreshAccountId: String(session.identity.id),
				refreshAccountLabel: session.identity.username,
			});
			this.currentGitLabScopeKey = scopeKey;
			this.lastGitLabRefreshAt = snapshot.lastRefreshAt;
			this.gitlabModules = this.mergeCachedLvVersions(this.filterModules(snapshot.modules));
			this.treeDataProvider.setGitLabContext?.({
				signedIn: true,
				accountLabel: session.identity.username,
				baseUrl: gitLabBaseUrl(session.target),
				lastRefreshAt: this.lastGitLabRefreshAt,
			});
			this.updateLatestRefreshDescription();
			this.publishCombinedModules();
			if (options.showSuccessMessage) {
				void vscode.window.showInformationMessage(t('gitlabModulesLoaded', { count: this.gitlabModules.length }));
			}
			// 刷新 GitLab 在线目录后，异步探测未缓存模块的 LabVIEW 版本，并回填本地模块版本与新提交提示
			void this.detectGitLabRemoteVersionsBackground(session);
			void this.backfillAppliedModuleVersionInfos(this.currentToken);
		} catch (error) {
			const message = error instanceof GitLabCatalogError
				? this.formatGitLabCatalogFailure(error, session)
				: t('gitlabNetwork');
			this.logger.error(`Failed to refresh GitLab modules: ${message}`);
			this.treeDataProvider.setError(message);
			if (options.showErrorMessage) {
				if (error instanceof GitLabCatalogError && (error.failure === 'token' || error.failure === 'permissions')) {
					const manageAction = t('manageAccounts');
					void vscode.window.showErrorMessage(t('gitlabCatalogRefreshFailed', { message }), manageAction)
						.then((chosen) => {
							if (chosen === manageAction) {
								void vscode.commands.executeCommand(COMMAND_IDS.manageAccounts);
							}
						});
				} else {
					void vscode.window.showErrorMessage(t('gitlabCatalogRefreshFailed', { message }));
				}
			}
		}
	}

	private formatGitLabCatalogFailure(error: GitLabCatalogError, session: GitLabSession): string {
		switch (error.failure) {
			case 'token':
				this.gitlabAuthService?.markTokenRejected(session.target, session.identity.id);
				return t('gitlabBadToken');
			case 'permissions':
				return t('gitlabReadApiRequired');
			case 'localOnly':
				return t('gitlabLocalOnly');
			case 'redirect':
				return t('gitlabRedirect');
			case 'response':
				return t('gitlabInvalidResponse');
			case 'network':
				return t('gitlabNetwork');
		}
	}

	private updateLatestRefreshDescription(): void {
		const ghTime = this.lastGitHubRefreshAt ? Date.parse(this.lastGitHubRefreshAt) : NaN;
		const glTime = this.lastGitLabRefreshAt ? Date.parse(this.lastGitLabRefreshAt) : NaN;
		let latestIso: string | undefined;
		if (!Number.isNaN(ghTime) && !Number.isNaN(glTime)) {
			latestIso = ghTime >= glTime ? this.lastGitHubRefreshAt : this.lastGitLabRefreshAt;
		} else if (!Number.isNaN(ghTime)) {
			latestIso = this.lastGitHubRefreshAt;
		} else if (!Number.isNaN(glTime)) {
			latestIso = this.lastGitLabRefreshAt;
		}
		if (typeof this.treeDataProvider.setViewDescription === 'function') {
			this.treeDataProvider.setViewDescription(this.getLastRefreshDescription(latestIso));
		}
	}

	private applyCachedModules(snapshot: ModuleCacheSnapshot | undefined): void {
		this.lastGitHubRefreshAt = snapshot?.lastRefreshAt;
		this.updateLatestRefreshDescription();
		this.githubModules = this.getVisibleModulesFromSnapshot(snapshot);
		this.publishCombinedModules();
	}

	private async applyPublicCachedModules(): Promise<void> {
		const snapshot = this.cacheStore.getModuleSnapshot();
		if (!snapshot) {
			if (typeof this.treeDataProvider.setOfflineMode === 'function') {
				this.treeDataProvider.setOfflineMode(true);
			}
			this.githubModules = [];
			this.lastGitHubRefreshAt = undefined;
			this.updateLatestRefreshDescription();
			if (this.gitlabModules.length > 0) {
				this.publishCombinedModules();
				return;
			}
			this.availableModules = [];
			this.setSelectedModuleKeys([]);
			this.treeDataProvider.setError(t('noCachedModulesBody'));
			return;
		}
		const publicModules = snapshot.modules.filter((module) => module.visibility === 'public');
		const nextSnapshot = await this.cacheStore.setModuleSnapshot(publicModules, {
			lastRefreshAt: snapshot.lastRefreshAt,
		});
		await this.cacheStore.setModuleEtag(undefined);
		if (typeof this.treeDataProvider.setOfflineMode === 'function') {
			this.treeDataProvider.setOfflineMode(true);
		}
		this.applyCachedModules(nextSnapshot);
	}

	private updateLastRefreshDescription(snapshot: ModuleCacheSnapshot | undefined): void {
		if (typeof this.treeDataProvider.setViewDescription !== 'function') {
			return;
		}
		this.treeDataProvider.setViewDescription(this.getLastRefreshDescription(snapshot?.lastRefreshAt));
	}

	private getLastRefreshDescription(lastRefreshAt: string | undefined): string {
		if (!lastRefreshAt) {
			return t('lastRefreshNever');
		}
		const timestamp = Date.parse(lastRefreshAt);
		if (Number.isNaN(timestamp)) {
			return t('lastRefreshNever');
		}
		return t('lastRefreshDescription', {
			relative: this.formatRelativeTime(timestamp),
		});
	}

	private formatRelativeTime(timestamp: number): string {
		const diffMs = timestamp - Date.now();
		const absoluteMs = Math.abs(diffMs);
		const locale = vscode.env?.language && vscode.env.language.trim().length > 0 ? vscode.env.language : 'en';
		const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
		if (absoluteMs < 60 * 1000) {
			return formatter.format(0, 'minute');
		}
		if (absoluteMs < 60 * 60 * 1000) {
			return formatter.format(Math.round(diffMs / (60 * 1000)), 'minute');
		}
		if (absoluteMs < 24 * 60 * 60 * 1000) {
			return formatter.format(Math.round(diffMs / (60 * 60 * 1000)), 'hour');
		}
		return formatter.format(Math.round(diffMs / (24 * 60 * 60 * 1000)), 'day');
	}

	private async setAuthenticationState(signedIn: boolean, accountLabel?: string): Promise<void> {
		if (!signedIn) {
			this.currentAccountLabel = undefined;
		} else if (accountLabel) {
			this.currentAccountLabel = accountLabel;
		}
		this.treeDataProvider.setAuthenticated(signedIn, this.currentAccountLabel);
		await vscode.commands.executeCommand('setContext', SIGNED_IN_CONTEXT_KEY, signedIn);
	}

	private async setSelectionContexts(): Promise<void> {
		const hasSelection = this.selectedModuleKeys.size > 0;
		let hasAppliedSelection = false;
		let hasUnappliedSelection = false;

		for (const moduleKey of this.selectedModuleKeys) {
			if (this.appliedModuleKeys.has(moduleKey)) {
				hasAppliedSelection = true;
			} else {
				hasUnappliedSelection = true;
			}
			if (hasAppliedSelection && hasUnappliedSelection) {
				break;
			}
		}

		await Promise.all([
			vscode.commands.executeCommand('setContext', HAS_SELECTION_CONTEXT_KEY, hasSelection),
			vscode.commands.executeCommand('setContext', HAS_APPLIED_SELECTION_CONTEXT_KEY, hasAppliedSelection),
			vscode.commands.executeCommand('setContext', HAS_UNAPPLIED_SELECTION_CONTEXT_KEY, hasUnappliedSelection),
		]);
	}

	private resolveModuleEntry(entry?: CsmModuleEntry | ModuleTreeItem): CsmModuleEntry | undefined {
		if (!entry) {
			return undefined;
		}
		if (entry instanceof ModuleTreeItem) {
			return entry.moduleEntry;
		}
		if (this.isModuleTreeItemLike(entry)) {
			return entry.moduleEntry;
		}
		return entry;
	}

	private isModuleTreeItemLike(entry: CsmModuleEntry | ModuleTreeItem): entry is ModuleTreeItem {
		return typeof entry === 'object' && entry !== null && 'moduleEntry' in entry;
	}

	private sameModule(left: CsmModuleEntry, right: CsmModuleEntry): boolean {
		return this.getModuleKey(left) === this.getModuleKey(right);
	}

	private findAvailableModuleByKey(moduleKey: string): CsmModuleEntry | undefined {
		return this.availableModules.find((entry) => this.getModuleKey(entry) === moduleKey);
	}

	private getModuleKey(entry: CsmModuleEntry): string {
		return ModuleSidebarViewProvider.getModuleKey(entry);
	}

	private formatShortRef(ref: string | undefined): string {
		if (!ref) {
			return t('latestRef');
		}
		return ref.length > 10 ? ref.slice(0, 7) : ref;
	}

	/**
	 * 重算侧边栏本地工作区状态，并返回当前发现的未管理模块数量。
	 */
	private async refreshSidebarWorkspaceState(options: { forceFixedVersionCheck?: boolean } = {}): Promise<number> {
		const setContext = (context: SidebarWorkspaceContext): void => {
			this.appliedModuleKeys.clear();
			for (const moduleKey of context.appliedModuleKeys) {
				this.appliedModuleKeys.add(moduleKey);
			}
			if (this.currentSortState.field === 'applied') {
				this.applyModuleSort();
				this.treeDataProvider.setModules(this.availableModules);
			}
			if (typeof this.treeDataProvider.setWorkspaceContext === 'function') {
				this.treeDataProvider.setWorkspaceContext(context);
			}
			// 仅缓存完整刷新结果（含 workspaceLabel），供下次打开视图立即渲染
			if (context.workspaceLabel) {
				void this.cacheStore.setWorkspaceContextCache(context);
			}
			void this.setSelectionContexts();
		};
		const workspaceFolder = this.getPreferredWorkspaceFolder();
		if (!workspaceFolder) {
			setContext({ appliedModuleKeys: [] });
			return 0;
		}

		const repoRoot = await this.workspaceModuleService.resolveGitRepositoryRoot(workspaceFolder.uri.fsPath);
		const workspaceRoot = repoRoot ?? workspaceFolder.uri.fsPath;
		// 确保 .git watcher 存在：本地提交后自动刷新侧边栏工作区状态（issue #90）
		await this.ensureGitWatcher(repoRoot);

		let config = await this.tryLoadSidebarLocalModuleConfig(workspaceFolder, workspaceRoot);
		if (config && repoRoot) {
			try {
				const { config: syncedConfig, addedCount } = await this.workspaceModuleService.syncSubmoduleEntriesToConfig(repoRoot, config);
				if (addedCount > 0) {
					config = syncedConfig;
					void vscode.window.showInformationMessage(
						t('submodulesAutoSyncedToConfig', {
							count: String(addedCount),
							configPath: path.relative(repoRoot, syncedConfig.configPath).replace(/\\/g, '/'),
						}),
					);
				}
			} catch (error) {
				this.logger.warn(`Failed to auto-sync submodule entries to config: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		if (config) {
			try {
				await this.syncWorkspaceModuleLockStates(workspaceRoot, config);
			} catch (error) {
				this.logger.warn(`Failed to synchronize local module lock states: ${error instanceof Error ? error.message : String(error)}`);
			}
			if (repoRoot) {
				try {
					// 同步 branch 模式 submodule 的实际 HEAD 到配置与版本缓存（issue #90）
					await this.syncTrackedSubmoduleVersions(workspaceRoot, config);
				} catch (error) {
					this.logger.warn(`Failed to sync tracked submodule versions: ${error instanceof Error ? error.message : String(error)}`);
				}
				try {
					// 校验固定版本（commit/tag/release）子模块与配置一致，不一致时询问用户（issue #96）
					await this.syncFixedVersionSubmodules(workspaceRoot, config, options.forceFixedVersionCheck);
				} catch (error) {
					this.logger.warn(`Failed to sync fixed-version submodules: ${error instanceof Error ? error.message : String(error)}`);
				}
			}
		}
		const moduleRoot = await this.resolveSidebarModuleRoot(workspaceRoot, config);
		const staleModuleKeys = await this.computeStaleModuleKeys(workspaceRoot, config);
		const { entries: managedModules, configChanged } = await this.mapManagedModules(config, staleModuleKeys, workspaceRoot);

		// 检测工作区根目录的 LabVIEW 版本
		const workspaceVersionResult = await detectLabviewVersion(workspaceRoot);

		// 如果版本检测有变化，写回配置持久化
		if (configChanged && config) {
			try {
				await this.workspaceModuleService.writeConfig(config);
			} catch (error) {
				this.logger.warn(`Failed to persist LabVIEW version changes: ${error instanceof Error ? error.message : String(error)}`);
			}
		}

		const unmanagedFolders = moduleRoot ? await this.mapUnmanagedFolders(workspaceRoot, moduleRoot, config) : [];
		setContext({
			workspaceLabel: path.basename(workspaceRoot) || workspaceFolder.name,
			moduleRoot,
			gitAvailable: !!repoRoot,
			appliedModuleKeys: this.mapAppliedModuleKeys(config),
			staleModuleKeys,
			managedModules,
			unmanagedFolders,
			workspaceLabviewVersion: workspaceVersionResult?.display,
		});
		return unmanagedFolders.length;
	}

	private async resolveSidebarModuleRoot(workspaceRoot: string, config: LocalModuleConfig | undefined): Promise<string | undefined> {
		if (config?.root) {
			return config.root;
		}
		const defaultRoot = this.getConfiguredDefaultModuleRoot();
		return await this.hasLocalModuleRoot(workspaceRoot, defaultRoot) ? defaultRoot : undefined;
	}

	private async mapManagedModules(config: LocalModuleConfig | undefined, staleModuleKeys: string[], workspaceRoot: string): Promise<{ entries: LocalManagedModuleEntry[]; configChanged: boolean }> {
		if (!config) {
			return { entries: [], configChanged: false };
		}

		const staleSet = new Set(staleModuleKeys);
		const availableModulesBySource = new Map<string, CsmModuleEntry>();
		for (const moduleEntry of this.availableModules) {
			availableModulesBySource.set(this.normalizeModuleSource(moduleEntry.repoUrl), moduleEntry);
		}

		const entries: LocalManagedModuleEntry[] = Object.values(config.modules)
			.sort((left, right) => left.path.localeCompare(right.path))
			.map((configEntry) => {
				// 本地模块（method: local）：无 GitHub 源，不查在线目录
				if (configEntry.method === 'local') {
					const result: LocalManagedModuleEntry = {
						id: configEntry.key,
						kind: 'local',
						owner: '',
						name: configEntry.name,
						path: configEntry.path,
						source: '',
						method: 'local',
						branch: '',
						ref: '',
						locked: this.isLocalModuleLocked(configEntry),
						repoUrl: '',
						description: '',
						visibility: 'public',
						topics: [],
						moduleEntry: this.synthesizeModuleEntry(configEntry),
						stale: staleSet.has(configEntry.path),
						labviewVersion: configEntry.labviewVersion,
					};
					return result;
				}
				const inferredProvider = inferProviderFromSourceUrl(configEntry.source, this.getGitLabBaseUrl());
				const exactSourceMatch = availableModulesBySource.get(this.normalizeModuleSource(configEntry.source));
				const availableModule = exactSourceMatch
					?? (inferredProvider !== 'gitlab'
						? (this.findAvailableModule(configEntry.owner, configEntry.name)
							// GitHub 仓库转移：config 保留转移前旧 owner/source，仓库名相同即视为同一仓库
							?? this.findAvailableModuleByRepoName(configEntry.name))
						: undefined);
				const moduleEntry = availableModule ?? this.synthesizeModuleEntry(configEntry);
				const versionCacheEntry = this.versionCache[`${configEntry.owner}/${configEntry.name}`];
				const cacheMatchesRef = Boolean(versionCacheEntry && versionCacheEntry.ref === configEntry.ref);
				const result: LocalManagedModuleEntry = {
					id: configEntry.key,
					kind: 'managed',
					owner: configEntry.owner,
					name: configEntry.name,
					path: configEntry.path,
					source: configEntry.source,
					method: configEntry.method,
					branch: configEntry.branch,
					ref: configEntry.ref,
					// 版本来源信息（issue #37），旧配置缺省视为 commit
					versionKind: configEntry.versionKind,
					versionRef: configEntry.versionRef,
					releaseName: configEntry.releaseName,
					commitInfo: cacheMatchesRef ? versionCacheEntry.commitInfo : undefined,
					commitDate: cacheMatchesRef ? versionCacheEntry.date : undefined,
					// 远端分支有新提交（issue #90，仅在手动刷新在线目录时检测；透传前校验 workspace 与 ref）
					remoteAhead: this.isRemoteAheadMarked(workspaceRoot, configEntry),
					locked: this.isLocalModuleLocked(configEntry),
					repoUrl: moduleEntry.repoUrl,
					provider: availableModule?.provider ?? inferredProvider ?? 'github',
					rawVisibility: availableModule?.rawVisibility,
					description: moduleEntry.description,
					visibility: moduleEntry.visibility,
					topics: moduleEntry.topics,
					moduleEntry,
					moduleKey: availableModule ? this.getModuleKey(availableModule) : undefined,
					stale: staleSet.has(`${configEntry.owner}/${configEntry.name}`),
					// 优先使用已保存的版本
					labviewVersion: configEntry.labviewVersion,
				};
				return result;
			});

		// 刷新时重新检测所有模块的 LabVIEW 版本，并写回配置
		let configChanged = false;
		await Promise.all(
			entries.map(async (entry) => {
				const absPath = path.resolve(workspaceRoot, entry.path);
				const versionResult = await detectLabviewVersion(absPath);
				const newVersion = versionResult?.display;
				if (newVersion !== entry.labviewVersion) {
					entry.labviewVersion = newVersion;
					const configEntry = config.modules[entry.id];
					if (configEntry) {
						configEntry.labviewVersion = newVersion;
						configChanged = true;
					}
				}
			}),
		);

		return { entries, configChanged };
	}

	private async mapUnmanagedFolders(
		workspaceRoot: string,
		moduleRoot: string,
		config: LocalModuleConfig | undefined,
	): Promise<LocalUnmanagedFolderEntry[]> {
		const managedEntries = Object.values(config?.modules ?? {});
		const managedPaths = new Set(
			managedEntries.map((entry) => entry.path.replace(/\\/g, '/').toLowerCase()),
		);
		const directories = await this.listModuleDirectoriesForNamespaceScan(workspaceRoot, moduleRoot, {
			...this.getModuleDirectoryScanOptions(),
			excludedRelativePaths: this.toManagedRelativePaths(managedEntries, moduleRoot),
		});
		const entries: LocalUnmanagedFolderEntry[] = directories
			.map((relativePathFromRoot) => {
				const relativePath = path.posix.join(moduleRoot, relativePathFromRoot);
				const normalizedRelativePathFromRoot = this.normalizeNamespacePathValue(relativePathFromRoot);
				const folderName = path.posix.basename(normalizedRelativePathFromRoot || relativePathFromRoot);
				const result: LocalUnmanagedFolderEntry = {
					id: relativePath,
					kind: 'unmanaged',
					name: folderName,
					path: relativePath,
				};
				return result;
			})
			.filter((entry) => !managedPaths.has(entry.path.toLowerCase()));

		// 并行检测各未管理文件夹的 LabVIEW 版本
		await Promise.all(
			entries.map(async (entry) => {
				const absPath = path.resolve(workspaceRoot, entry.path);
				const versionResult = await detectLabviewVersion(absPath);
				if (versionResult) {
					entry.labviewVersion = versionResult.display;
				}
			}),
		);

		return entries;
	}

	/**
	 * 同步 branch 模式 submodule 的实际 HEAD 到配置与版本缓存（issue #90）。
	 *
	 * 子模块通过扩展之外的 git 操作（子模块内提交 / pull / checkout / submodule update --remote）
	 * 更新后，其 HEAD 前进，但配置 ref 与版本缓存仍记录旧提交，导致卡片展示过期。
	 * 这里读取子模块实际 HEAD：
	 * - 与配置 ref 一致：跳过；
	 * - 不一致：更新 config.ref（写回 YAML），并用本地 git log 解析提交信息写入版本缓存
	 *   （信息来自本地仓库，未推送的提交也能展示，不依赖网络）。
	 *
	 * 仅处理 method === 'submodule' 且 versionKind === 'branch'（追踪分支）的条目；
	 * commit / tag / release 是固定版本，不随本地提交漂移。
	 */
	private async syncTrackedSubmoduleVersions(
		workspaceRoot: string,
		config: LocalModuleConfig,
	): Promise<{ updated: number }> {
		let updated = 0;
		let cacheChanged = false;
		const entries = Object.values(config.modules).filter(
			(entry) => entry.method === 'submodule' && (entry.versionKind ?? 'commit') === 'branch',
		);
		for (const entry of entries) {
			try {
				const targetPath = path.resolve(workspaceRoot, entry.path);
				const headInfo = await this.workspaceModuleService.resolveSubmoduleHead(targetPath);
				if (!headInfo?.head) {
					continue;
				}
				const cacheKey = `${entry.owner}/${entry.name}`;
				const cacheEntry = this.versionCache[cacheKey];
				const cacheMatches = Boolean(cacheEntry && cacheEntry.ref === headInfo.head && cacheEntry.commitInfo);
				// 分支名同步（issue #96）：本地 submodule 所在分支与配置记录的 versionRef/branch 不一致时
				// 写回配置（branch 语义 = 跟随本地）；detached HEAD 时保持原配置分支。
				const localBranch = await this.workspaceModuleService.resolveSubmoduleLocalBranch?.(targetPath);
				if (localBranch && entry.versionRef !== localBranch) {
					entry.versionRef = localBranch;
					entry.branch = localBranch;
					updated += 1;
				}
				// 配置 ref 与缓存分别判断（review 修正）：
				// - HEAD 与配置不一致：写回配置 ref；
				// - 缓存缺失 / 与 HEAD 不匹配：无论 HEAD 是否变化都填充缓存（旧配置首次加载时
				//   在线补全已排除 branch 条目，这里必须把提交信息补上）。
				if (headInfo.head !== entry.ref) {
					entry.ref = headInfo.head;
					updated += 1;
				} else if (cacheMatches && (!localBranch || localBranch === entry.versionRef)) {
					continue;
				}
				this.versionCache = {
					...this.versionCache,
					[cacheKey]: {
						ref: headInfo.head,
						commitInfo: headInfo.commitInfo,
						date: headInfo.date,
					},
				};
				cacheChanged = true;
			} catch (error) {
				this.logger.warn(`Failed to sync submodule HEAD for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		if (updated > 0) {
			await this.workspaceModuleService.writeConfig(config);
		}
		if (cacheChanged) {
			await this.cacheStore.setModuleVersionCache(this.versionCache);
		}
		return { updated };
	}

	/**
	 * 校验固定版本（commit / tag / release）子模块的本地 HEAD 与配置 ref 是否一致（issue #96）：
	 * 不一致时合并弹窗（modal）给出三个选项——
	 * 1. 跟随本地配置文件：保持固定版本，恢复本地 submodule 到配置记录的提交（fetch + checkout，可能联网）；
	 * 2. 跟随 git submodule 版本：以本地为准，更新配置记录并切换为 branch 跟踪（纯本地）；
	 * 3. 取消：本会话内不再询问（forceCheck 时本次仍会检查，取消后跳过集合照常生效）。
	 * branch 版本来源由 syncTrackedSubmoduleVersions 反向同步（跟随本地 HEAD），不在此处理；
	 * copy / release 附件方式无 git HEAD 概念，跳过。
	 * @param forceCheck 手动配置变更后的检查时机：本次检查忽略会话内跳过集合（用户在操作，可即时决策）
	 */
	private async syncFixedVersionSubmodules(
		workspaceRoot: string,
		config: LocalModuleConfig,
		forceCheck = false,
	): Promise<void> {
		const candidates = Object.values(config.modules).filter(
			(entry) => entry.method === 'submodule'
				&& (entry.versionKind ?? 'commit') !== 'branch'
				&& Boolean(entry.ref)
				&& (forceCheck || !this.skippedFixedVersionRestoreKeys.has(`${entry.owner}/${entry.name}`)),
		);
		if (candidates.length === 0) {
			return;
		}
		// 并发锁：已有检查/弹窗/执行流程在跑时跳过本轮（启动 / git watcher / 手动刷新可能重叠）
		if (this.fixedVersionSyncInFlight) {
			return;
		}
		this.fixedVersionSyncInFlight = true;
		try {
			// 逐个读取本地 HEAD（只读、不联网）
			const mismatches: Array<{ entry: LocalModuleConfigEntry; head: string }> = [];
			for (const entry of candidates) {
				try {
					const targetPath = path.resolve(workspaceRoot, entry.path);
					const headInfo = await this.workspaceModuleService.resolveSubmoduleHead(targetPath);
					if (headInfo?.head && headInfo.head !== entry.ref) {
						mismatches.push({ entry, head: headInfo.head });
					}
				} catch (error) {
					this.logger.warn(`Failed to inspect submodule HEAD for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
				}
			}
			if (mismatches.length === 0) {
				return;
			}

			// 本地只读分析每个模块的分歧类型，得出推荐（issue #96）：
			// 配置 commit 是本地 HEAD 的祖先 → 疑似本地 git 操作更新 → 推荐跟随 submodule；否则保守推荐跟随配置文件
			const analyzed: Array<{ entry: LocalModuleConfigEntry; head: string; recommendFollow: boolean }> = [];
			for (const mismatch of mismatches) {
				let recommendFollow = false;
				try {
					const targetPath = path.resolve(workspaceRoot, mismatch.entry.path);
					const analysis = await this.workspaceModuleService.analyzeSubmoduleDivergence(targetPath, mismatch.entry.ref);
					recommendFollow = analysis?.configIsAncestorOfHead === true;
				} catch (error) {
					this.logger.warn(`Failed to analyze submodule divergence for ${mismatch.entry.owner}/${mismatch.entry.name}: ${error instanceof Error ? error.message : String(error)}`);
				}
				analyzed.push({ ...mismatch, recommendFollow });
			}

			// 合并确认弹窗：三个选项 + 每个模块的推荐标注（用户根据推荐自行判断）
			const details = analyzed
				.map(({ entry, head, recommendFollow }) => {
					const recommendation = recommendFollow
						? `（${t('recommendationFollowLocal')}）`
						: `（${t('recommendationRestore')}）`;
					return `- ${entry.name}: ${this.formatShortSha(head)} → ${this.formatShortSha(entry.ref)}${recommendation}`;
				})
				.join('\n');
			const followConfigLabel = t('followConfigVersion');
			const followSubmoduleLabel = t('followSubmoduleVersion');
			const cancelLabel = t('cancelAction');
			const choice = await vscode.window.showWarningMessage(
				t('fixedVersionDivergencePrompt', { count: String(analyzed.length), details }),
				{ modal: true },
				followConfigLabel,
				followSubmoduleLabel,
				cancelLabel,
			);
			if (choice === followSubmoduleLabel) {
				await this.followLocalForSubmodules(workspaceRoot, config, analyzed);
				return;
			}
			if (choice !== followConfigLabel) {
				// 取消：本会话不再询问这些模块
				for (const { entry } of analyzed) {
					this.skippedFixedVersionRestoreKeys.add(`${entry.owner}/${entry.name}`);
				}
				return;
			}

			// 跟随本地配置文件：确认后逐个恢复（fetch 可能联网；私库按各自平台取 token）
			const ghToken = await this.ensureToken(false);
			const glSession = await this.gitlabAuthService?.getActiveSession();
			let restored = 0;
			for (const { entry } of analyzed) {
				try {
					const entryToken = this.resolveEntryProvider({ source: entry.source }) === 'gitlab'
						? glSession?.token
						: ghToken;
					await this.workspaceModuleService.restoreSubmoduleToRef(workspaceRoot, entry, entryToken);
					restored += 1;
				} catch (error) {
					this.logger.warn(`Failed to restore submodule ${entry.owner}/${entry.name} to ${entry.ref}: ${error instanceof Error ? error.message : String(error)}`);
					void vscode.window.showWarningMessage(t('restoreFixedVersionFailed', {
						name: entry.name,
						message: error instanceof Error ? error.message : String(error),
					}));
				}
			}
			if (restored > 0) {
				void vscode.window.showInformationMessage(t('restoreFixedVersionSuccess', { count: String(restored) }));
			}
		} finally {
			this.fixedVersionSyncInFlight = false;
		}
	}

	/**
	 * 跟随本地：将不一致的固定版本模块切换为 branch 跟踪语义（issue #96）——
	 * 配置条目（versionKind / versionRef / branch / ref）以本地实际 HEAD 为准原地更新并写回，
	 * 版本缓存同步填充本地提交信息；之后这些模块由 syncTrackedSubmoduleVersions 自动跟随本地，
	 * 不再触发一致性检查。config 原地更新，本轮回流（mapManagedModules）即可渲染最新状态。
	 */
	private async followLocalForSubmodules(
		workspaceRoot: string,
		config: LocalModuleConfig,
		analyzed: Array<{ entry: LocalModuleConfigEntry; head: string; recommendFollow: boolean }>,
		options: { showFeedback?: boolean } = {},
	): Promise<void> {
		const showFeedback = options.showFeedback ?? true;
		let followed = 0;
		let cacheChanged = false;
		for (const { entry } of analyzed) {
			try {
				const targetPath = path.resolve(workspaceRoot, entry.path);
				const { nextEntry, head, commitInfo, date } = await this.workspaceModuleService.followSubmoduleLocalHead(targetPath, entry);
				config.modules[entry.key] = nextEntry;
				const cacheKey = `${entry.owner}/${entry.name}`;
				this.versionCache = {
					...this.versionCache,
					[cacheKey]: { ref: head, commitInfo: commitInfo ?? '', date },
				};
				cacheChanged = true;
				followed += 1;
			} catch (error) {
				this.logger.warn(`Failed to follow local HEAD for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
				void vscode.window.showWarningMessage(t('followLocalFailed', {
					name: entry.name,
					message: error instanceof Error ? error.message : String(error),
				}));
			}
		}
		if (followed > 0) {
			try {
				await this.workspaceModuleService.writeConfig(config);
			} catch (error) {
				this.logger.warn(`Failed to persist followed local versions: ${error instanceof Error ? error.message : String(error)}`);
			}
			if (showFeedback) {
				void vscode.window.showInformationMessage(t('followLocalSuccess', { count: String(followed) }));
			}
		}
		if (cacheChanged) {
			await this.cacheStore.setModuleVersionCache(this.versionCache);
		}
	}

	/**
	 * 确保存在监听仓库真实 git 目录的 watcher（issue #90）：
	 * 用户在父仓库或子模块中提交 / pull / checkout 会改变 .git 下的 refs/index 等文件，
	 * 去抖后自动重算侧边栏工作区状态；刷新时会同步 branch 模式 submodule 的实际 HEAD
	 * 到配置与版本缓存，让卡片版本信息随其他 git 操作自动更新。
	 * linked worktree / 子模块场景 `.git` 是指向真实 gitdir 的文件（review 修正），
	 * 先经 `git rev-parse --absolute-git-dir` 解析真实 git 目录再创建 watcher。
	 * repoRoot 变化时 dispose 旧 watcher 并重建；无 git 仓库时清理。
	 */
	private async ensureGitWatcher(repoRoot: string | undefined): Promise<void> {
		if (!repoRoot) {
			this.disposeGitWatcher();
			return;
		}
		if (typeof vscode.workspace.createFileSystemWatcher !== 'function') {
			return;
		}
		try {
			const gitDir = await this.workspaceModuleService.resolveGitDir(repoRoot);
			if (!gitDir) {
				this.disposeGitWatcher();
				return;
			}
			const normalizedGitDir = this.normalizeWorkspacePath(gitDir);
			if (this.gitWatcher && this.gitWatcherRoot === normalizedGitDir) {
				return;
			}
			this.disposeGitWatcher();
			const watcher = vscode.workspace.createFileSystemWatcher(
				new vscode.RelativePattern(vscode.Uri.file(gitDir), '**'),
			);
			watcher.onDidChange(() => this.scheduleGitWatcherRefresh());
			watcher.onDidCreate(() => this.scheduleGitWatcherRefresh());
			watcher.onDidDelete(() => this.scheduleGitWatcherRefresh());
			this.gitWatcher = watcher;
			this.gitWatcherRoot = normalizedGitDir;
		} catch (error) {
			this.logger.warn(`Failed to watch git directory for ${repoRoot}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	private disposeGitWatcher(): void {
		if (this.gitWatcherDebounce !== undefined) {
			clearTimeout(this.gitWatcherDebounce);
			this.gitWatcherDebounce = undefined;
		}
		if (this.gitWatcher) {
			this.gitWatcher.dispose();
			this.gitWatcher = undefined;
		}
		this.gitWatcherRoot = undefined;
	}

	/** git 变更后去抖触发侧边栏工作区状态重算（issue #90）。 */
	private scheduleGitWatcherRefresh(): void {
		if (this.gitWatcherDebounce !== undefined) {
			clearTimeout(this.gitWatcherDebounce);
		}
		this.gitWatcherDebounce = setTimeout(() => {
			this.gitWatcherDebounce = undefined;
			void this.refreshSidebarWorkspaceState().catch((error) => {
				this.logger.warn(`Failed to refresh sidebar workspace state after git change: ${error instanceof Error ? error.message : String(error)}`);
			});
		}, GIT_CHANGE_REFRESH_DEBOUNCE_MS);
	}

	/**
	 * Identify modules whose configured filesystem path is missing on disk
	 * (e.g. someone deleted the directory after applying the module). The UI
	 * surfaces these as "stale" so users know their config drifted (review item 7.6).
	 */
	private async computeStaleModuleKeys(repoRoot: string, config: LocalModuleConfig | undefined): Promise<string[]> {
		if (!config) {
			return [];
		}
		const stale: string[] = [];
		await Promise.all(Object.values(config.modules).map(async (module) => {
			const target = path.resolve(repoRoot, module.path);
			try {
				await fs.access(target);
			} catch {
				// 本地模块（method: local）无 owner/name，按路径判定 stale
				stale.push(module.method === 'local' ? module.path : `${module.owner}/${module.name}`);
			}
		}));
		return stale;
	}

	private getPreferredWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			return undefined;
		}
		if (folders.length === 1) {
			return folders[0];
		}

		const activeEditor = vscode.window.activeTextEditor;
		if (activeEditor) {
			const activeFolder = vscode.workspace.getWorkspaceFolder(activeEditor.document.uri);
			if (activeFolder) {
				return activeFolder;
			}
		}

		return folders[0];
	}

	private async resolveWorkspaceFolder(): Promise<vscode.WorkspaceFolder | undefined> {
		const folders = vscode.workspace.workspaceFolders;
		if (!folders || folders.length === 0) {
			return undefined;
		}
		if (folders.length === 1) {
			return folders[0];
		}

		const activeEditor = vscode.window.activeTextEditor;
		if (activeEditor) {
			const activeFolder = vscode.workspace.getWorkspaceFolder(activeEditor.document.uri);
			if (activeFolder) {
				return activeFolder;
			}
		}

		const pick = await vscode.window.showQuickPick(
			folders.map((folder) => ({
				label: folder.name,
				description: folder.uri.fsPath,
				folder,
			})),
			{ placeHolder: t('selectRepositoryPlaceholder') },
		);
		return pick?.folder;
	}

	private async resolveWorkspaceContext(): Promise<{
		workspaceFolder: vscode.WorkspaceFolder;
		repoRoot: string | undefined;
		workspaceRoot: string;
	} | undefined> {
		const workspaceFolder = await this.resolveWorkspaceFolder();
		if (!workspaceFolder) { return undefined; }
		const repoRoot = await this.workspaceModuleService.resolveGitRepositoryRoot(workspaceFolder.uri.fsPath);
		return { workspaceFolder, repoRoot, workspaceRoot: repoRoot ?? workspaceFolder.uri.fsPath };
	}

	/**
	 * 加载本地模块配置，并处理迁移 / 重建的上报（issue #94）：
	 * 向前兼容的迁移仅记录日志；不兼容重建时记录警告并弹轻量提示。
	 */
	private async loadLocalModuleConfig(repoRoot: string, configPath: string): Promise<LocalModuleConfig> {
		return this.workspaceModuleService.loadConfig(repoRoot, configPath, (outcome: ConfigMigrationOutcome) => {
			if (outcome.rebuilt) {
				this.logger.warn(`Local CSM module config at ${configPath} is incompatible and was rebuilt; previous config backed up to ${outcome.backupPath ?? '(unknown)'}`);
				void vscode.window.showInformationMessage(
					t('configRebuiltFromIncompatible', { backupPath: outcome.backupPath ?? '(unknown)' }),
				);
			} else if (outcome.migrated) {
				this.logger.info(`Local CSM module config at ${configPath} migrated to schema version ${CONFIG_VERSION} (old: ${outcome.oldVersion ?? '(missing)'}; steps: ${outcome.executedSteps.join(', ') || 'none'})`);
			}
		});
	}

	private async resolveLocalModuleConfig(
		workspaceFolder: vscode.WorkspaceFolder,
		repoRoot: string,
	): Promise<LocalModuleConfig | undefined> {
		const matches = await this.findLocalModuleConfigFiles(workspaceFolder);

		if (matches.length === 0) {
			const recoveredConfig = await this.workspaceModuleService.recoverConfigFromExistingSubmodules(repoRoot, this.getConfiguredDefaultModuleRoot());
			if (recoveredConfig) {
				await this.setWorkspaceInitializationContext(false);
				void vscode.window.showInformationMessage(
					t('configRecoveredFromSubmodules', { configPath: path.relative(repoRoot, recoveredConfig.configPath).replace(/\\/g, '/') }),
				);
				return recoveredConfig;
			}
			return this.initializeLocalModuleConfig(repoRoot);
		}

		const sortedMatches = this.sortLocalModuleConfigMatches(matches);

		if (
			sortedMatches.length === 2
			&& path.dirname(sortedMatches[0].fsPath) === path.dirname(sortedMatches[1].fsPath)
			&& path.basename(sortedMatches[0].fsPath).toLowerCase() === LOCAL_MODULE_CONFIG_FILE.toLowerCase()
			&& path.basename(sortedMatches[1].fsPath).toLowerCase() === LEGACY_LOCAL_MODULE_CONFIG_FILE.toLowerCase()
		) {
			return this.loadLocalModuleConfig(repoRoot, sortedMatches[0].fsPath);
		}

		let configUri = sortedMatches[0];
		if (sortedMatches.length > 1) {
			const choice = await vscode.window.showQuickPick(
				sortedMatches.map((uri) => ({
					label: path.relative(repoRoot, uri.fsPath).replace(/\\/g, '/'),
					uri,
				})),
				{ placeHolder: t('selectConfigToUpdatePlaceholder') },
			);
			if (!choice?.uri) {
				return undefined;
			}
			configUri = choice.uri;
		}

		await this.setWorkspaceInitializationContext(false);
		return this.loadLocalModuleConfig(repoRoot, configUri.fsPath);
	}

	private async tryLoadSidebarLocalModuleConfig(
		workspaceFolder: vscode.WorkspaceFolder,
		repoRoot: string,
	): Promise<LocalModuleConfig | undefined> {
		const matches = this.sortLocalModuleConfigMatches(await this.findLocalModuleConfigFiles(workspaceFolder));
		if (matches.length === 0) {
			return undefined;
		}

		try {
			return await this.loadLocalModuleConfig(repoRoot, matches[0].fsPath);
		} catch (error) {
			this.logger.warn(`Failed to load local module config at ${matches[0].fsPath}: ${error instanceof Error ? error.message : String(error)}`);
			return undefined;
		}
	}

	private async initializeLocalModuleConfig(
		repoRoot: string,
		message = t('noLocalConfigFoundPrompt'),
	): Promise<LocalModuleConfig | undefined> {
		const defaultRoot = this.getConfiguredDefaultModuleRoot();
		const useDefaultRootLabel = t('useDefaultRoot', { root: defaultRoot });
		const chooseDirectoryLabel = t('chooseDirectory');
		const laterLabel = t('later');
		const choice = await vscode.window.showInformationMessage(
			message,
			{ modal: true },
			useDefaultRootLabel,
			chooseDirectoryLabel,
			laterLabel,
		);

		if (!choice || choice === laterLabel) {
			return undefined;
		}

		let rootPath = defaultRoot;
		if (choice === chooseDirectoryLabel) {
			const input = await vscode.window.showInputBox({
				prompt: t('directoryPrompt'),
				value: defaultRoot,
				validateInput: (value) => {
					try {
						this.workspaceModuleService.normalizeRootPath(value);
						return undefined;
					} catch (error) {
						return error instanceof Error ? getUserFacingErrorMessage(error, 'config') : t('invalidDirectory');
					}
				},
			});
			if (!input) {
				return undefined;
			}
			rootPath = this.workspaceModuleService.normalizeRootPath(input);
		}

		const recoveredConfig = await this.workspaceModuleService.recoverConfigFromExistingSubmodules(repoRoot, rootPath);
		if (recoveredConfig) {
			await this.setWorkspaceInitializationContext(false);
			void vscode.window.showInformationMessage(
				t('configInitializedFromSubmodules', { configPath: path.relative(repoRoot, recoveredConfig.configPath).replace(/\\/g, '/') }),
			);
			return recoveredConfig;
		}

		const config = await this.workspaceModuleService.initializeConfig(repoRoot, rootPath);
		await this.setWorkspaceInitializationContext(false);
		void vscode.window.showInformationMessage(t('configInitializedAt', {
			configPath: path.relative(repoRoot, config.configPath).replace(/\\/g, '/'),
		}));
		return config;
	}

	private async refreshWorkspaceInitializationState(options: { prompt: boolean }): Promise<void> {
		const pending = await this.findPendingWorkspaceInitialization();
		await this.setWorkspaceInitializationContext(!!pending);

		if (!options.prompt || !pending) {
			return;
		}

		const choice = await vscode.window.showInformationMessage(
			getWorkspaceInitPrompt(this.getConfiguredDefaultModuleRoot()),
			t('initializeAction'),
			t('later'),
		);
		if (choice === t('initializeAction')) {
			await this.initializeWorkspaceCommand(pending.workspaceFolder);
		}
	}

	private async findPendingWorkspaceInitialization(): Promise<PendingWorkspaceInitialization | undefined> {
		const folders = vscode.workspace.workspaceFolders ?? [];
		for (const workspaceFolder of folders) {
			const repoRoot = await this.workspaceModuleService.resolveGitRepositoryRoot(workspaceFolder.uri.fsPath);
			if (!repoRoot) {
				continue;
			}

			const configMatches = await this.findLocalModuleConfigFiles(workspaceFolder);
			if (configMatches.length > 0) {
				continue;
			}

			if (!await this.hasLocalModuleRoot(repoRoot, this.getConfiguredDefaultModuleRoot())) {
				continue;
			}

			if (!await this.hasLvprojFile(workspaceFolder)) {
				continue;
			}

			return { workspaceFolder, repoRoot };
		}

		return undefined;
	}

	private async findLocalModuleConfigFiles(workspaceFolder: vscode.WorkspaceFolder): Promise<vscode.Uri[]> {
		const matches = await vscode.workspace.findFiles(
			new vscode.RelativePattern(workspaceFolder, LOCAL_MODULE_CONFIG_GLOB),
			'**/{.git,node_modules,out,dist,.vscode-test}/**',
			20,
		);
		return this.filterWorkspaceOwnedConfigFiles(workspaceFolder, matches);
	}

	/**
	 * 只保留属于当前工作区自身的本地模块配置文件（issue #99）。
	 *
	 * 搜索是从工作区根目录递归进行的，所以会连带找到工作区里更深层子目录 / 子仓库自己的配置
	 * （典型场景：把「包含多个仓库的父目录」作为工作区打开，子仓库里已有 `csm/csm-modules.yaml`）。
	 * 这类文件不属于当前工作区：采用它会让扩展把当前工作区当作「已初始化」，并把写回落到
	 * 工作区里另一个原本不存在的路径上，于是打开侧边栏就凭空生成了 `csm/csm-modules.yaml`。
	 * 正确语义是把当前工作区视为未初始化（配置文件只在首次 Apply 等显式操作时创建）。
	 *
	 * 判定规则：配置文件所在目录（相对工作区根）必须与配置声明的 `root` 一致；
	 * 未声明 `root` 的旧 / 手写配置按所在目录推断，天然一致；
	 * 配置直接放在工作区根目录时同样视为当前工作区的配置。
	 * 文件读取 / 解析失败时保持原有行为（交由后续加载流程报错），不在这里吞掉错误。
	 */
	private async filterWorkspaceOwnedConfigFiles(
		workspaceFolder: vscode.WorkspaceFolder,
		matches: vscode.Uri[],
	): Promise<vscode.Uri[]> {
		if (matches.length === 0) {
			return matches;
		}
		const workspacePath = path.resolve(workspaceFolder.uri.fsPath);
		const owned: vscode.Uri[] = [];
		for (const match of matches) {
			let parsed: { root?: string };
			try {
				const raw = await fs.readFile(match.fsPath, 'utf8');
				parsed = isLegacyConfigPath(match.fsPath) ? parseLegacyConfig(raw) : parseYamlConfig(raw);
			} catch (error) {
				// 读取 / 解析失败：保持原有行为，交由后续加载流程报错
				this.logger.warn(`Failed to inspect local CSM module config at ${match.fsPath}: ${error instanceof Error ? error.message : String(error)}`);
				owned.push(match);
				continue;
			}
			const relativeDirectory = toPosixRelativePath(path.relative(workspacePath, path.dirname(match.fsPath)));
			const declaredRoot = tryNormalizeRootPath(parsed.root);
			if (!declaredRoot || !relativeDirectory || declaredRoot.toLowerCase() === relativeDirectory.toLowerCase()) {
				owned.push(match);
				continue;
			}
			this.logger.info(
				`Ignoring local CSM module config at ${match.fsPath}: declared root "${declaredRoot}" does not match its location "${relativeDirectory}" under the workspace root.`,
			);
		}
		return owned;
	}

	private sortLocalModuleConfigMatches(matches: vscode.Uri[]): vscode.Uri[] {
		return [...matches].sort((left, right) => {
			const leftIsYaml = path.basename(left.fsPath).toLowerCase() === LOCAL_MODULE_CONFIG_FILE.toLowerCase();
			const rightIsYaml = path.basename(right.fsPath).toLowerCase() === LOCAL_MODULE_CONFIG_FILE.toLowerCase();
			if (leftIsYaml !== rightIsYaml) {
				return leftIsYaml ? -1 : 1;
			}
			return left.fsPath.localeCompare(right.fsPath);
		});
	}

	private mapAppliedModuleKeys(config: LocalModuleConfig | undefined): string[] {
		if (!config) {
			return [];
		}

		const availableGitHubModulesByName = new Map<string, string>();
		const availableModulesBySource = new Map<string, string>();
		for (const moduleEntry of this.availableModules) {
			const moduleKey = this.getModuleKey(moduleEntry);
			if ((moduleEntry.provider ?? 'github') === 'github') {
				availableGitHubModulesByName.set(`${moduleEntry.owner.toLowerCase()}/${moduleEntry.name.toLowerCase()}`, moduleKey);
			}
			availableModulesBySource.set(this.normalizeModuleSource(moduleEntry.repoUrl), moduleKey);
		}

		const appliedModuleKeys = new Set<string>();
		for (const configEntry of Object.values(config.modules)) {
			// 本地模块（method: local）无远端源，不属于在线模块
			if (configEntry.method === 'local') {
				continue;
			}
			const sourceMatch = availableModulesBySource.get(this.normalizeModuleSource(configEntry.source));
			if (sourceMatch) {
				appliedModuleKeys.add(sourceMatch);
				continue;
			}

			const inferredProvider = inferProviderFromSourceUrl(configEntry.source, this.getGitLabBaseUrl());
			if (inferredProvider === 'gitlab') {
				continue;
			}

			const directMatch = availableGitHubModulesByName.get(`${configEntry.owner.toLowerCase()}/${configEntry.name.toLowerCase()}`);
			if (directMatch) {
				appliedModuleKeys.add(directMatch);
				continue;
			}

			// GitHub 仓库转移：config 保留转移前旧 owner/source，仓库名相同即视为同一仓库
			// （要求在线列表中该名称唯一，避免同名仓库误配）
			const transferredMatch = this.findAvailableModuleByRepoName(configEntry.name);
			if (transferredMatch) {
				appliedModuleKeys.add(this.getModuleKey(transferredMatch));
			}
		}

		return [...appliedModuleKeys];
	}

	private normalizeModuleSource(source: string): string {
		const trimmed = source.trim().replace(/\.git$/i, '').replace(/\/+$/g, '');
		// SSH 格式（git@github.com:owner/name）规范化为 https 形式，与在线模块 repoUrl 可比
		const sshMatch = trimmed.match(/^git@([^:]+):(.+)$/);
		return (sshMatch ? `https://${sshMatch[1]}/${sshMatch[2]}` : trimmed).toLowerCase();
	}

	/**
	 * 按仓库名查找在线模块（大小写不敏感）。GitHub 仓库转移只改 owner、不改仓库名，
	 * 用于匹配本地 config 中保留的转移前旧地址；仅当该名称在在线列表中唯一时返回，
	 * 避免同名仓库误配。
	 */
	private findAvailableModuleByRepoName(name: string): CsmModuleEntry | undefined {
		const normalized = name.toLowerCase();
		const matches = this.availableModules.filter((m) => (m.provider ?? 'github') === 'github' && m.name.toLowerCase() === normalized);
		return matches.length === 1 ? matches[0] : undefined;
	}

	private async promptPublishGitIdentity(folderAbsolutePath: string): Promise<Required<GitIdentity> | undefined> {
		const currentIdentity = await this.workspaceModuleService.getGitIdentity(folderAbsolutePath);
		const currentName = currentIdentity.name?.trim();
		const currentEmail = currentIdentity.email?.trim();
		const name = currentName || await vscode.window.showInputBox({
			prompt: t('publishCommitAuthorNamePrompt'),
			ignoreFocusOut: true,
			validateInput: (value) => value.trim().length > 0 ? undefined : t('publishCommitAuthorNameRequired'),
		});
		if (typeof name === 'undefined') {
			return undefined;
		}

		const email = currentEmail || await vscode.window.showInputBox({
			prompt: t('publishCommitAuthorEmailPrompt'),
			ignoreFocusOut: true,
			validateInput: (value) => this.validateGitUserEmail(value),
		});
		if (typeof email === 'undefined') {
			return undefined;
		}

		return {
			name: name.trim(),
			email: email.trim(),
		};
	}

	private validateGitUserEmail(value: string): string | undefined {
		const trimmed = value.trim();
		if (!trimmed) {
			return t('publishCommitAuthorEmailRequired');
		}
		return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
			? undefined
			: t('publishCommitAuthorEmailInvalid');
	}

	private toGitRemoteUrl(repositoryUrl: string): string {
		const trimmed = repositoryUrl.trim().replace(/\.git$/i, '').replace(/\/+$/g, '');
		return `${trimmed}.git`;
	}

	/**
	 * 当未管理模块位于 moduleRoot 更深层级时（如 csm/DMM/NI），先询问用户以哪一级
	 * 目录作为目标目录：当前模块自身，或其各级祖先目录（如 DMM）。模块直接位于
	 * moduleRoot 下时无需询问。创建 GitHub 仓库与记录本地模块两处复用。
	 */
	private async promptDirectoryLevelSelection(
		folder: LocalUnmanagedFolderEntry,
		moduleRoot: string,
		config: LocalModuleConfig | undefined,
		workspaceRoot: string,
		labels: {
			placeholder: string;
			currentModuleDetail: string;
			ancestorDetail: (count: string) => string;
		},
	): Promise<LocalUnmanagedFolderEntry | undefined> {
		const normalizedModuleRoot = this.workspaceModuleService.normalizeRootPath(moduleRoot);
		const normalizedFolderPath = this.workspaceModuleService.normalizeRootPath(folder.path);
		const rootPrefix = `${normalizedModuleRoot}/`;
		if (!(normalizedFolderPath === normalizedModuleRoot || normalizedFolderPath.startsWith(rootPrefix))) {
			return folder;
		}
		const relativeToModuleRoot = normalizedFolderPath === normalizedModuleRoot
			? ''
			: normalizedFolderPath.slice(rootPrefix.length);
		const segments = relativeToModuleRoot.split('/').filter((segment) => segment.length > 0);
		if (segments.length <= 1) {
			// 模块直接位于 moduleRoot 下，无需询问
			return folder;
		}

		const managedEntries = Object.values(config?.modules ?? {});
		const scanOptions = this.getModuleDirectoryScanOptions();
		const items: RepositoryRootQuickPickItem[] = [
			{
				label: folder.name,
				description: folder.path,
				detail: labels.currentModuleDetail,
				picked: true,
				root: folder,
			},
		];

		// 祖先目录候选：从深到浅（csm/DMM/Group/NI → Group、DMM）
		for (let depth = segments.length - 1; depth >= 1; depth -= 1) {
			const ancestorSegments = segments.slice(0, depth);
			const ancestorPath = path.posix.join(normalizedModuleRoot, ...ancestorSegments);
			let childModuleCount = 0;
			try {
				const discovered = await this.listModuleDirectoriesForNamespaceScan(
					workspaceRoot,
					ancestorPath,
					{
						...scanOptions,
						excludedRelativePaths: this.toManagedRelativePaths(managedEntries, ancestorPath),
					},
				);
				childModuleCount = discovered.length;
			} catch (error) {
				this.logger.warn(
					`Failed to count module folders under ${ancestorPath} for directory level selection: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
			items.push({
				label: ancestorSegments[ancestorSegments.length - 1],
				description: ancestorPath,
				detail: labels.ancestorDetail(String(childModuleCount)),
				root: {
					id: ancestorPath,
					kind: 'unmanaged',
					name: ancestorSegments[ancestorSegments.length - 1],
					path: ancestorPath,
				},
			});
		}

		const pick = await vscode.window.showQuickPick(items, {
			placeHolder: labels.placeholder,
		});
		return pick?.root;
	}

	/** 创建 GitHub 仓库时的目录层级选择（文案为建仓场景）。 */
	private async promptRepositoryRootSelection(
		folder: LocalUnmanagedFolderEntry,
		moduleRoot: string,
		config: LocalModuleConfig | undefined,
		workspaceRoot: string,
	): Promise<LocalUnmanagedFolderEntry | undefined> {
		return this.promptDirectoryLevelSelection(folder, moduleRoot, config, workspaceRoot, {
			placeholder: t('createRepositoryRootSelectionPlaceholder'),
			currentModuleDetail: t('createRepositoryRootCurrentModuleDetail'),
			ancestorDetail: (count) => t('createRepositoryRootAncestorDetail', { count }),
		});
	}

	/** 记录本地模块时的目录层级选择（文案为记录场景）。 */
	private async promptLocalModuleDirectorySelection(
		folder: LocalUnmanagedFolderEntry,
		moduleRoot: string,
		config: LocalModuleConfig | undefined,
		workspaceRoot: string,
	): Promise<LocalUnmanagedFolderEntry | undefined> {
		return this.promptDirectoryLevelSelection(folder, moduleRoot, config, workspaceRoot, {
			placeholder: t('recordLocalModuleDirectorySelectionPlaceholder'),
			currentModuleDetail: t('recordLocalModuleCurrentModuleDetail'),
			ancestorDetail: (count) => t('recordLocalModuleAncestorDetail', { count }),
		});
	}

	/** 判断目标根目录（严格子路径）下是否包含已管理的 CSM 模块。 */
	private containsManagedModuleUnder(config: LocalModuleConfig, rootPath: string): boolean {
		const normalizedRoot = this.workspaceModuleService.normalizeRootPath(rootPath);
		const rootPrefix = `${normalizedRoot}/`;
		return Object.values(config.modules).some((entry) => {
			const normalizedEntryPath = this.workspaceModuleService.normalizeRootPath(entry.path);
			return normalizedEntryPath.startsWith(rootPrefix);
		});
	}

	private async promptRepositoryCreation(
		folderName: string,
		ownerCandidates: RepositoryOwnerCandidates,
	): Promise<{
		owner: RepositoryOwner;
		name: string;
		description: string;
		visibility: RepositoryVisibility;
		topics: string[];
	} | undefined> {
		// 第一步：选择创建仓库的归属（个人账号 / 有权限的组织）；无组织候选时默认个人账号
		let owner: RepositoryOwner = { kind: 'user', login: ownerCandidates.user.login };
		if (ownerCandidates.orgs.length > 0) {
			const ownerPick = await this.promptRepositoryOwner(ownerCandidates);
			if (!ownerPick) {
				return undefined;
			}
			owner = ownerPick.owner;
		}

		const name = await vscode.window.showInputBox({
			prompt: t('createRepositoryNamePrompt', { folder: folderName }),
			value: folderName,
			ignoreFocusOut: true,
			validateInput: (value) => this.validateRepositoryName(value),
		});
		if (typeof name === 'undefined') {
			return undefined;
		}

		const description = await vscode.window.showInputBox({
			prompt: t('createRepositoryDescriptionPrompt'),
			value: '',
			ignoreFocusOut: true,
		});
		if (typeof description === 'undefined') {
			return undefined;
		}

		const visibilityPick = await vscode.window.showQuickPick<RepositoryVisibilityQuickPickItem>([
			{
				label: t('createRepositoryPrivateLabel'),
				description: t('createRepositoryPrivateDescription'),
				picked: true,
				visibility: 'private',
			},
			{
				label: t('createRepositoryPublicLabel'),
				description: t('createRepositoryPublicDescription'),
				visibility: 'public',
			},
		], {
			placeHolder: t('createRepositoryVisibilityPlaceholder'),
		});
		if (!visibilityPick) {
			return undefined;
		}

		const topicsInput = await vscode.window.showInputBox({
			prompt: t('createRepositoryTopicsPrompt'),
			value: DEFAULT_SHARED_MODULE_TOPICS.join(', '),
			ignoreFocusOut: true,
		});
		if (typeof topicsInput === 'undefined') {
			return undefined;
		}

		return {
			owner,
			name: name.trim(),
			description: description.trim(),
			visibility: visibilityPick.visibility,
			topics: this.normalizeRepositoryTopics(topicsInput),
		};
	}

	private async promptCreateRepositoryProvider(
		folderPath: string,
		githubAccountLabel: string,
		glSession: GitLabSession,
	): Promise<ModuleProviderKind | undefined> {
		const baseUrl = gitLabBaseUrl(glSession.target);
		const items: Array<vscode.QuickPickItem & { provider: ModuleProviderKind }> = [
			{
				label: t('accountGitHub'),
				description: t('createRepositoryProviderGitHubDesc', { account: githubAccountLabel }),
				detail: t('createRepositoryProviderGitHubDetail'),
				provider: 'github',
			},
			{
				label: t('accountGitLab'),
				description: t('createRepositoryProviderGitLabDesc', {
					account: glSession.identity.username.replace(/^@+/, ''),
					baseUrl,
				}),
				detail: t('createRepositoryProviderGitLabDetail'),
				provider: 'gitlab',
			},
		];
		const picked = await vscode.window.showQuickPick(items, {
			placeHolder: t('selectCreateRepositoryProviderPlaceholder', { folder: folderPath }),
			ignoreFocusOut: true,
		});
		return picked?.provider;
	}

	private async promptGitLabRepositoryCreation(
		folderName: string,
		glSession: GitLabSession,
		groups: GitLabGroupSummary[],
	): Promise<{
		namespaceId?: number;
		ownerPath: string;
		name: string;
		description: string;
		visibility: ModuleRawVisibility;
		topics: string[];
	} | undefined> {
		const username = glSession.identity.username.replace(/^@+/, '');
		const baseUrl = gitLabBaseUrl(glSession.target);
		let namespaceId: number | undefined;
		let ownerPath = username;

		if (groups.length > 0) {
			const ownerItems: Array<vscode.QuickPickItem & { namespaceId?: number; ownerPath: string }> = [
				{
					label: `@${username}`,
					description: t('createGitLabRepositoryOwnerUserDescription'),
					detail: `${baseUrl}/${username}`,
					picked: true,
					ownerPath: username,
				},
				...groups.map((group) => {
					const kindDesc = group.fullPath.includes('/')
						? t('createGitLabRepositoryOwnerSubgroupDescription')
						: t('createGitLabRepositoryOwnerGroupDescription');
					return {
						label: group.fullPath,
						description: group.fullName ? `${group.fullName} · ${kindDesc}` : kindDesc,
						detail: `${baseUrl}/${group.fullPath}`,
						namespaceId: group.id,
						ownerPath: group.fullPath,
					};
				}),
			];
			const ownerPick = await vscode.window.showQuickPick(ownerItems, {
				placeHolder: t('createGitLabRepositoryOwnerPlaceholder'),
				ignoreFocusOut: true,
			});
			if (!ownerPick) {
				return undefined;
			}
			namespaceId = ownerPick.namespaceId;
			ownerPath = ownerPick.ownerPath;
		}

		const name = await vscode.window.showInputBox({
			prompt: t('createGitLabRepositoryNamePrompt', { folder: folderName }),
			value: folderName,
			ignoreFocusOut: true,
			validateInput: (value) => this.validateRepositoryName(value),
		});
		if (typeof name === 'undefined') {
			return undefined;
		}

		const description = await vscode.window.showInputBox({
			prompt: t('createGitLabRepositoryDescriptionPrompt'),
			value: '',
			ignoreFocusOut: true,
		});
		if (typeof description === 'undefined') {
			return undefined;
		}

		const visibilityItems: Array<vscode.QuickPickItem & { visibility: ModuleRawVisibility }> = [
			{
				label: t('createRepositoryPrivateLabel'),
				description: t('createRepositoryPrivateDescription'),
				picked: true,
				visibility: 'private',
			},
			...(glSession.target.kind === 'local-http'
				? [{
					label: t('createGitLabRepositoryInternalLabel'),
					description: t('createGitLabRepositoryInternalDescription'),
					visibility: 'internal' as const,
				}]
				: []),
			{
				label: t('createRepositoryPublicLabel'),
				description: t('createRepositoryPublicDescription'),
				visibility: 'public',
			},
		];
		const visibilityPick = await vscode.window.showQuickPick(visibilityItems, {
			placeHolder: t('createGitLabRepositoryVisibilityPlaceholder'),
			ignoreFocusOut: true,
		});
		if (!visibilityPick) {
			return undefined;
		}

		const topicsInput = await vscode.window.showInputBox({
			prompt: t('createRepositoryTopicsPrompt'),
			value: DEFAULT_SHARED_MODULE_TOPICS.join(', '),
			ignoreFocusOut: true,
		});
		if (typeof topicsInput === 'undefined') {
			return undefined;
		}

		return {
			namespaceId,
			ownerPath,
			name: name.trim(),
			description: description.trim(),
			visibility: visibilityPick.visibility,
			topics: this.normalizeRepositoryTopics(topicsInput),
		};
	}

	/** 选择创建仓库的归属：单个 QuickPick 同时列出个人账号与所有有权限的组织。 */
	private async promptRepositoryOwner(candidates: RepositoryOwnerCandidates): Promise<RepositoryOwnerQuickPickItem | undefined> {
		const items: RepositoryOwnerQuickPickItem[] = [
			{
				label: `@${candidates.user.login}`,
				description: t('createRepositoryOwnerUserDescription'),
				picked: true,
				owner: { kind: 'user', login: candidates.user.login },
			},
			...candidates.orgs.map((org): RepositoryOwnerQuickPickItem => ({
				label: org.login,
				description: org.name ? `${org.name} · ${t('createRepositoryOwnerOrgDescription')}` : t('createRepositoryOwnerOrgDescription'),
				owner: { kind: 'org', login: org.login },
			})),
		];
		return vscode.window.showQuickPick(items, {
			placeHolder: t('createRepositoryOwnerPlaceholder'),
		});
	}

	/**
	 * 获取创建仓库的归属候选：个人账号 + 有权限创建仓库的组织。
	 *
	 * 组织的判定：逐个查询用户在组织中的成员关系，仅 `state=active`（含 admin 与 member）
	 * 的组织视为可选；单个组织查询失败只记录日志并跳过，不影响其余组织。
	 * 用户信息或组织列表获取失败时向上抛错，由调用方中断创建流程。
	 */
	private async fetchRepositoryOwnerCandidates(token: string): Promise<RepositoryOwnerCandidates> {
		const user = await this.githubService.getCurrentUser!(token);
		const organizations = await this.githubService.getUserOrganizations!(token);
		const orgs: GitHubOrganizationProfile[] = [];
		for (const org of organizations) {
			try {
				const membership = await this.githubService.getOrganizationMembership!(token, org.login, user.login);
				if (membership?.state === 'active') {
					orgs.push(org);
				}
			} catch (error) {
				this.logger.warn(
					`Failed to check membership for organization ${org.login}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
		}
		return { user, orgs };
	}

	private async promptRepositoryLink(folder: LocalUnmanagedFolderEntry): Promise<CsmModuleEntry | undefined> {
		const folderName = folder.name.trim().toLowerCase();
		const items = [...this.availableModules]
			.sort((left, right) => {
				const leftPreferred = left.name.trim().toLowerCase() === folderName ? 0 : 1;
				const rightPreferred = right.name.trim().toLowerCase() === folderName ? 0 : 1;
				if (leftPreferred !== rightPreferred) {
					return leftPreferred - rightPreferred;
				}
				return `${left.owner}/${left.name}`.localeCompare(`${right.owner}/${right.name}`);
			})
			.map((moduleEntry) => {
				const providerName = this.resolveEntryProvider(moduleEntry) === 'gitlab' ? t('accountGitLab') : t('accountGitHub');
				const visLabel = getVisibilityLabel(moduleEntry.rawVisibility ?? moduleEntry.visibility);
				return {
					label: `${moduleEntry.owner}/${moduleEntry.name}`,
					description: t('linkRepoProviderVisibility', { provider: providerName, visibility: visLabel }),
					detail: moduleEntry.description?.trim() || moduleEntry.repoUrl,
					moduleEntry,
				};
			});
		const pick = await vscode.window.showQuickPick(items, {
			placeHolder: t('selectRepositoryToLinkPlaceholder', { folder: folder.path }),
			matchOnDescription: true,
			matchOnDetail: true,
		});
		return pick?.moduleEntry;
	}

	private normalizeRepositoryTopics(value: string): string[] {
		const normalized = value
			.split(/[\s,]+/)
			.map((segment) => segment.trim().toLowerCase())
			.filter((segment) => segment.length > 0);
		const topics = normalized.length > 0 ? normalized : [...DEFAULT_SHARED_MODULE_TOPICS];
		const deduped: string[] = [];
		const seen = new Set<string>();
		for (const topic of topics) {
			if (seen.has(topic)) {
				continue;
			}
			seen.add(topic);
			deduped.push(topic);
		}
		return deduped;
	}

	private validateRepositoryName(value: string): string | undefined {
		const trimmed = value.trim();
		if (!trimmed) {
			return t('createRepositoryNameRequired');
		}
		if (trimmed.length > 100) {
			return t('createRepositoryNameTooLong');
		}
		if (!/^[A-Za-z0-9._-]+$/.test(trimmed)) {
			return t('createRepositoryNameInvalid');
		}
		return undefined;
	}

	private async hasLocalModuleRoot(repoRoot: string, rootRelativePath: string): Promise<boolean> {
		try {
			await vscode.workspace.fs.stat(vscode.Uri.file(path.join(repoRoot, ...rootRelativePath.split('/'))));
			return true;
		} catch {
			return false;
		}
	}

	private getConfiguredDefaultModuleRoot(): string {
		const configuredRoot = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager).get<string>(
			CONFIG_KEYS.defaultModuleRoot,
			DEFAULT_LOCAL_MODULE_ROOT,
		);
		if (typeof configuredRoot !== 'string') {
			return DEFAULT_LOCAL_MODULE_ROOT;
		}
		try {
			return this.workspaceModuleService.normalizeRootPath(configuredRoot);
		} catch (error) {
			this.logger.warn(
				`Invalid csmModules.defaultModuleRoot setting (${configuredRoot}): ${error instanceof Error ? error.message : String(error)}`,
			);
			return DEFAULT_LOCAL_MODULE_ROOT;
		}
	}

	private normalizeNamespacePathValue(value: string): string {
		const service = this.workspaceModuleService as WorkspaceModuleService & { normalizeNamespacePath?: (value: string) => string };
		if (typeof service.normalizeNamespacePath === 'function') {
			return service.normalizeNamespacePath(value);
		}
		const trimmed = value.trim();
		if (!trimmed) {
			return '';
		}
		const slashNormalized = trimmed.replace(/\\/g, '/');
		const normalized = slashNormalized.replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
		return normalized === '.' ? '' : normalized;
	}

	private async listModuleDirectoriesForNamespaceScan(
		workspaceRoot: string,
		moduleRoot: string,
		options: { maxDepth?: number; includeReadmeWeakSignal?: boolean; excludedDirectoryNames?: string[]; excludedRelativePaths?: string[] } = {},
	): Promise<string[]> {
		const service = this.workspaceModuleService as WorkspaceModuleService & { listModuleDirectories?: (repoRoot: string, rootRelativePath: string, scanOptions?: { maxDepth?: number; includeReadmeWeakSignal?: boolean; excludedDirectoryNames?: string[]; excludedRelativePaths?: string[] }) => Promise<string[]> };
		if (typeof service.listModuleDirectories === 'function') {
			return service.listModuleDirectories(workspaceRoot, moduleRoot, options);
		}
		return [];
	}

	private getModuleDirectoryScanOptions(): { maxDepth: number; includeReadmeWeakSignal: boolean; excludedDirectoryNames: string[] } {
		const configuration = vscode.workspace.getConfiguration(CONFIG_SECTIONS.moduleManager);
		const configuredDepth = configuration.get<number>(CONFIG_KEYS.moduleScanMaxDepth, 3);
		const maxDepth = Math.max(1, Math.floor(Number.isFinite(configuredDepth) ? configuredDepth : 3));
		const includeReadmeWeakSignal = configuration.get<boolean>(CONFIG_KEYS.moduleScanIncludeReadmeWeakSignal, true);
		const configuredExcluded = configuration.get<string[]>(CONFIG_KEYS.moduleScanExcludedDirectories, DEFAULT_EXCLUDED_DIRECTORY_NAMES);
		const excludedDirectoryNames = Array.isArray(configuredExcluded)
			? configuredExcluded.map((name) => String(name).trim()).filter((name) => name.length > 0)
			: [];
		return {
			maxDepth,
			includeReadmeWeakSignal,
			excludedDirectoryNames,
		};
	}

	private toManagedRelativePaths(entries: Array<{ path: string }>, moduleRoot: string): string[] {
		const rootPrefix = `${moduleRoot}/`;
		const relativePaths: string[] = [];
		for (const entry of entries) {
			const normalized = entry.path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
			if (normalized === moduleRoot) {
				continue;
			}
			if (!normalized.startsWith(rootPrefix)) {
				continue;
			}
			relativePaths.push(normalized.slice(rootPrefix.length));
		}
		return relativePaths;
	}

	private getWorkspaceRecentNamespaceKey(workspaceFolder: vscode.WorkspaceFolder): string {
		return workspaceFolder.uri.fsPath.toLowerCase();
	}

	private getRecentNamespaceForWorkspace(workspaceFolder: vscode.WorkspaceFolder): string {
		const key = this.getWorkspaceRecentNamespaceKey(workspaceFolder);
		const stored = this.recentNamespaceByWorkspace[key];
		if (!stored) {
			return ROOT_NAMESPACE_VALUE;
		}
		try {
			return this.normalizeNamespacePathValue(stored);
		} catch {
			return ROOT_NAMESPACE_VALUE;
		}
	}

	private async setRecentNamespaceForWorkspace(workspaceFolder: vscode.WorkspaceFolder, namespacePath: string): Promise<void> {
		const key = this.getWorkspaceRecentNamespaceKey(workspaceFolder);
		this.recentNamespaceByWorkspace = {
			...this.recentNamespaceByWorkspace,
			[key]: namespacePath,
		};
		await this.cacheStore.setRecentNamespaceByWorkspace(this.recentNamespaceByWorkspace);
	}

	private collectNamespaceCandidates(config: LocalModuleConfig): string[] {
		const namespaceSet = new Set<string>();
		namespaceSet.add(ROOT_NAMESPACE_VALUE);

		const collectFromPath = (fullPath: string): void => {
			let normalized: string;
			try {
				normalized = this.workspaceModuleService.normalizeRootPath(fullPath);
			} catch {
				return;
			}
			if (!(normalized === config.root || normalized.startsWith(`${config.root}/`))) {
				return;
			}
			const relativeToRoot = normalized === config.root ? '' : normalized.slice(config.root.length + 1);
			if (!relativeToRoot) {
				return;
			}
			const segments = relativeToRoot.split('/').filter((segment) => segment.length > 0);
			for (let depth = 1; depth < segments.length; depth += 1) {
				namespaceSet.add(segments.slice(0, depth).join('/'));
			}
		};

		for (const managed of Object.values(config.modules)) {
			collectFromPath(managed.path);
		}

		return [...namespaceSet].sort((left, right) => left.localeCompare(right));
	}

	private async promptApplyTargetNamespace(
		workspaceFolder: vscode.WorkspaceFolder,
		workspaceRoot: string,
		config: LocalModuleConfig,
	): Promise<string | undefined> {
		const managedAndUnmanagedNamespace = new Set(this.collectNamespaceCandidates(config));
		const managedEntries = Object.values(config.modules);
		const managedPaths = new Set(
			managedEntries.map((entry) => entry.path.replace(/\\/g, '/').toLowerCase()),
		);
		const scanCandidates = await this.listModuleDirectoriesForNamespaceScan(
			workspaceRoot,
			config.root,
			{
				...this.getModuleDirectoryScanOptions(),
				excludedRelativePaths: this.toManagedRelativePaths(managedEntries, config.root),
			},
		);
		for (const relativePathFromRoot of scanCandidates) {
			const fullPath = path.posix.join(config.root, relativePathFromRoot);
			if (managedPaths.has(fullPath.toLowerCase())) {
				continue;
			}
			const relativeToRoot = relativePathFromRoot;
			if (!relativeToRoot) {
				continue;
			}
			const segments = relativeToRoot.split('/').filter((segment) => segment.length > 0);
			for (let depth = 1; depth < segments.length; depth += 1) {
				managedAndUnmanagedNamespace.add(segments.slice(0, depth).join('/'));
			}
		}

		const sortedNamespaces = [...managedAndUnmanagedNamespace].sort((left, right) => left.localeCompare(right));
		const recentNamespace = this.getRecentNamespaceForWorkspace(workspaceFolder);
		const nonRootNamespaces = sortedNamespaces.filter((namespacePath) => namespacePath.length > 0);
		if (nonRootNamespaces.length === 0 && recentNamespace === ROOT_NAMESPACE_VALUE) {
			return ROOT_NAMESPACE_VALUE;
		}
		const rootOptionLabel = t('applyNamespaceRootOption', { root: config.root });
		const items: NamespaceQuickPickItem[] = [
			{
				label: rootOptionLabel,
				detail: t('applyNamespaceRootDetail', { root: config.root }),
				namespacePath: ROOT_NAMESPACE_VALUE,
				picked: recentNamespace === ROOT_NAMESPACE_VALUE,
			},
			...sortedNamespaces
				.filter((namespacePath) => namespacePath.length > 0)
				.map((namespacePath) => ({
					label: namespacePath,
					detail: t('applyNamespacePathDetail', { path: path.posix.join(config.root, namespacePath) }),
					namespacePath,
					picked: recentNamespace === namespacePath,
				})),
			{
				label: t('applyNamespaceManualInput'),
				detail: t('applyNamespaceManualInputDetail'),
				action: 'manual',
			},
		];

		const picked = await vscode.window.showQuickPick(items, {
			placeHolder: t('applyNamespacePlaceholder'),
			matchOnDetail: true,
		});
		if (!picked) {
			return undefined;
		}

		let chosenNamespace = picked.namespacePath ?? ROOT_NAMESPACE_VALUE;
		if (picked.action === 'manual') {
			const input = await vscode.window.showInputBox({
				prompt: t('applyNamespaceInputPrompt', { root: config.root }),
				placeHolder: t('applyNamespaceInputPlaceholder'),
				validateInput: (value) => {
					try {
						this.normalizeNamespacePathValue(value);
						return undefined;
					} catch (error) {
						return error instanceof Error ? getUserFacingErrorMessage(error, 'apply') : t('invalidDirectory');
					}
				},
			});
			if (typeof input === 'undefined') {
				return undefined;
			}
			chosenNamespace = this.normalizeNamespacePathValue(input);

			const targetDirectory = chosenNamespace
				? path.posix.join(config.root, chosenNamespace)
				: config.root;
			const exists = await this.workspaceModuleService.targetExists(workspaceRoot, targetDirectory);
			if (!exists) {
				const confirmation = await vscode.window.showWarningMessage(
					t('applyNamespaceCreateConfirm', { path: targetDirectory }),
					{ modal: true },
					t('applyNamespaceCreateAction'),
				);
				if (confirmation !== t('applyNamespaceCreateAction')) {
					return undefined;
				}
				await fs.mkdir(path.join(workspaceRoot, ...targetDirectory.split('/')), { recursive: true });
				void vscode.window.showInformationMessage(t('applyNamespaceTip', { path: targetDirectory }));
			}
		}

		await this.setRecentNamespaceForWorkspace(workspaceFolder, chosenNamespace);
		return chosenNamespace;
	}

	private async hasLvprojFile(workspaceFolder: vscode.WorkspaceFolder): Promise<boolean> {
		const matches = await vscode.workspace.findFiles(
			new vscode.RelativePattern(workspaceFolder, LVPROJ_GLOB),
			'**/{.git,node_modules,out,dist,.vscode-test}/**',
			1,
		);
		return matches.length > 0;
	}

	private async setWorkspaceInitializationContext(canInitializeWorkspace: boolean): Promise<void> {
		if (typeof this.treeDataProvider.setCanInitializeWorkspace === 'function') {
			this.treeDataProvider.setCanInitializeWorkspace(canInitializeWorkspace);
		}
		await vscode.commands.executeCommand('setContext', WORKSPACE_INIT_CONTEXT_KEY, canInitializeWorkspace);
	}

	private async promptApplyMethod(
		moduleCount: number,
		options: { gitAvailable: boolean; provider?: ModuleProviderKind },
	): Promise<ModuleApplyMethod | undefined> {
		// release 引入方式仅在单选时提供（多选批量应用暂不支持每个模块分别选 release）
		const allowRelease = moduleCount === 1;
		const isGitLab = options.provider === 'gitlab';
		const releaseItem: ApplyMethodQuickPickItem = {
			label: isGitLab ? t('applyMethodGitLabReleaseLabel') : t('applyMethodReleaseLabel'),
			description: isGitLab ? t('applyMethodGitLabReleaseDescription') : t('applyMethodReleaseDescription'),
			detail: isGitLab ? t('applyMethodGitLabReleaseDetail') : t('applyMethodReleaseDetail'),
			method: 'release',
		};
		const items: ApplyMethodQuickPickItem[] = options.gitAvailable
			? [
				{
					label: t('applyMethodSubmoduleLabel'),
					description: t('applyMethodSubmoduleDescription'),
					detail: t('applyMethodSubmoduleDetail', { count: moduleCount }),
					method: 'submodule',
				},
				{
					label: t('applyMethodCopyLabel'),
					description: t('applyMethodCopyDescription'),
					detail: t('applyMethodCopyDetail', { count: moduleCount }),
					method: 'copy',
				},
				...(allowRelease ? [releaseItem] : []),
			]
			: [
				{
					label: t('applyMethodSubmoduleUnavailableLabel'),
					kind: vscode.QuickPickItemKind.Separator,
				},
				{
					label: t('applyMethodCopyLabel'),
					description: t('applyMethodCopyDescription'),
					detail: t('applyMethodCopyDetail', { count: moduleCount }),
					method: 'copy',
				},
				...(allowRelease ? [releaseItem] : []),
			];

		const pick = await vscode.window.showQuickPick(
			items,
			{
				placeHolder: t('chooseApplyMethodPlaceholder'),
				prompt: options.gitAvailable ? undefined : t('applyMethodSubmoduleUnavailablePrompt'),
			},
		);
		return pick?.method;
	}

	private findDuplicateTargetPaths(
		config: LocalModuleConfig,
		entries: CsmModuleEntry[],
		explicitTargetPathsByModuleKey?: Map<string, string>,
	): string[] {
		const seen = new Set<string>();
		const duplicates = new Set<string>();
		for (const entry of entries) {
			const targetPath = explicitTargetPathsByModuleKey?.get(this.getModuleKey(entry))
				?? this.workspaceModuleService.getTargetRelativePath(config, entry);
			if (seen.has(targetPath)) {
				duplicates.add(targetPath);
				continue;
			}
			seen.add(targetPath);
		}
		return [...duplicates].sort((left, right) => left.localeCompare(right));
	}

	private async findOccupiedTargetPaths(
		repoRoot: string,
		config: LocalModuleConfig,
		entries: CsmModuleEntry[],
		explicitTargetPathsByModuleKey?: Map<string, string>,
	): Promise<string[]> {
		const occupied: string[] = [];
		for (const entry of entries) {
			const targetPath = explicitTargetPathsByModuleKey?.get(this.getModuleKey(entry))
				?? this.workspaceModuleService.getTargetRelativePath(config, entry);
			if (await this.workspaceModuleService.targetExists(repoRoot, targetPath)) {
				occupied.push(targetPath);
			}
		}
		return occupied.sort((left, right) => left.localeCompare(right));
	}
}
