import { t } from '../i18n';

/**
 * Centralized constants for the Module Manager feature.
 *
 * Keeping command IDs, view IDs, configuration keys, cache keys, and
 * VS Code context keys in one place makes them easier to discover and refactor.
 */

export const VIEW_IDS = {
	moduleSidebar: 'csmModules.view',
} as const;

export const COMMAND_IDS = {
	login: 'csmModules.login',
	logout: 'csmModules.logout',
	manageAccounts: 'csmModules.manageAccounts',
	refresh: 'csmModules.refresh',
	initializeWorkspace: 'csmModules.initializeWorkspace',
	openReadme: 'csmModules.openReadme',
	applyToWorkspace: 'csmModules.applyToWorkspace',
	removeModule: 'csmModules.removeModule',
	updateModule: 'csmModules.updateModule',
	contextApplyModule: 'csmModules.contextApplyModule',
	contextOpenReadme: 'csmModules.contextOpenReadme',
	contextRemoveModule: 'csmModules.contextRemoveModule',
	contextUpdateModule: 'csmModules.contextUpdateModule',
	contextSelectModule: 'csmModules.contextSelectModule',
	contextClearModuleSelection: 'csmModules.contextClearModuleSelection',
	contextOpenFolder: 'csmModules.contextOpenFolder',
	contextOpenRepository: 'csmModules.contextOpenRepository',
	contextOpenGitLabRepository: 'csmModules.contextOpenGitLabRepository',
	contextStarModule: 'csmModules.contextStarModule',
	contextUnstarModule: 'csmModules.contextUnstarModule',
	contextLockLocalModule: 'csmModules.contextLockLocalModule',
	contextUnlockLocalModule: 'csmModules.contextUnlockLocalModule',
	contextSwitchLocalModuleMethod: 'csmModules.contextSwitchLocalModuleMethod',
	contextLinkLocalRepository: 'csmModules.contextLinkLocalRepository',
	contextCreateLocalRepository: 'csmModules.contextCreateLocalRepository',
	contextRecordLocalModule: 'csmModules.contextRecordLocalModule',
	contextRemoveLocalModuleRecord: 'csmModules.contextRemoveLocalModuleRecord',
	setSortOrder: 'csmModules.setSortOrder',
} as const;

export const CONFIG_SECTIONS = {
	moduleManager: 'csmModules',
} as const;

export const CONFIG_KEYS = {
	defaultModuleRoot: 'defaultModuleRoot',
	moduleScanMaxDepth: 'moduleScanMaxDepth',
	moduleScanIncludeReadmeWeakSignal: 'moduleScanIncludeReadmeWeakSignal', moduleScanExcludedDirectories: 'moduleScanExcludedDirectories', hiddenTopics: 'hiddenTopics',
	autoStarCsmCore: 'autoStarCsmCore',
	autoStarModuleRepo: 'autoStarModuleRepo',
	hideArchivedRepos: 'hideArchivedRepos',
	forkedReposHandling: 'forkedReposHandling',
	hiddenOwners: 'hiddenOwners',
	filterTopics: 'filterTopics',
} as const;

export const STORAGE_KEYS = {
	moduleCache: 'csmModules.cache.modules',
	readmeCache: 'csmModules.cache.readme',
	moduleEtag: 'csmModules.cache.modulesEtag',
	moduleAuth: 'csmModules.auth.lastKnown',
	moduleSortState: 'csmModules.sort.state',
	moduleLvVersion: 'csmModules.cache.lvVersions',
	recentNamespaceByWorkspace: 'csmModules.cache.recentNamespaceByWorkspace',
	moduleVersionCache: 'csmModules.cache.moduleVersions',
	workspaceContextCache: 'csmModules.cache.workspaceContext',
	gitlabModuleCacheMap: 'csmModules.cache.gitlabModulesByScope',
} as const;

export const CONTEXT_KEYS = {
	canInitializeWorkspace: 'csmModules.canInitializeWorkspace',
	signedIn: 'csmModules.signedIn',
	hasSelection: 'csmModules.hasSelection',
	selectionHasApplied: 'csmModules.selectionHasApplied',
	selectionHasUnapplied: 'csmModules.selectionHasUnapplied',
} as const;

export const OUTPUT_CHANNEL_NAME = t('outputChannelName');

export const GITHUB = {
	apiBase: 'https://api.github.com',
	moduleTopic: 'csm-modsets',
	perPage: 100,
	userAgent: 'csm-vsc-support',
	requiredScopes: ['read:user', 'repo'] as const,
	providerId: 'github',
	/** CSM Core 框架仓库 */
	csmCoreRepo: {
		owner: 'NEVSTOP-LAB',
		name: 'Communicable-State-Machine',
	},
} as const;
