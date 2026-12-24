import type { ModuleApplyMethod } from '../modules/types';
import { getHtmlLang as getHtmlLangValue, localizeBundle } from './core';

const messages = {
	outputChannelName: {
		en: 'CSM Modules',
		zh: 'CSM 模块',
	},
	commandErrorPrefix: {
		en: 'CSM Module Manager: {message}',
		zh: 'CSM 模块管理器：{message}',
	},
	unexpectedError: {
		en: 'Unexpected error',
		zh: '发生未知错误',
	},
	workspaceInitPrompt: {
		en: 'Detected {rootPath}/ and .lvproj files but no local CSM module config. Initialize CSM module management for this repository?',
		zh: '检测到 {rootPath}/ 目录和 .lvproj 文件，但尚未找到本地 CSM 模块配置。要为此仓库初始化 CSM 模块管理吗？',
	},
	signInToLoadModules: {
		en: 'Sign in to GitHub to include private modules.',
		zh: '登录 GitHub 以纳入私有模块。',
	},
	selectModuleToApply: {
		en: 'Select at least one module to apply to the current repository.',
		zh: '请至少选择一个要应用到当前仓库的模块。',
	},
	openWorkspaceBeforeApply: {
		en: 'Open the target repository as a workspace folder before applying modules.',
		zh: '应用模块前，请先将目标仓库作为工作区文件夹打开。',
	},
	workspaceNotGitRepo: {
		en: 'The current workspace folder is not a Git repository.',
		zh: '当前工作区文件夹不是 Git 仓库。',
	},
	signInRequiredForPrivate: {
		en: 'GitHub sign-in is required to apply private modules.',
		zh: '应用私有模块前需要登录 GitHub。',
	},
	duplicateTargetPaths: {
		en: 'Selected modules would map to the same target path: {paths}',
		zh: '所选模块会映射到相同的目标路径：{paths}',
	},
	copyTargetExists: {
		en: 'Copy target already exists',
		zh: '复制目标已存在',
	},
	targetPathExists: {
		en: 'Target path already exists',
		zh: '目标路径已存在',
	},
	applyConfirmation: {
		en: 'Apply {count} module(s) to {repository} using {method} under {root}/?',
		zh: '要在 {repository} 的 {root}/ 下以 {method} 方式应用 {count} 个模块吗？',
	},
	applyConfirmationWithVersion: {
		en: 'Apply {count} module(s) to {repository} using {method} under {root}/, at version {version}?',
		zh: '要以 {method} 方式将 {count} 个模块应用到 {repository} 的 {root}/ 下，目标版本 {version} 吗？',
	},
	applyAction: {
		en: 'Apply',
		zh: '应用',
	},
	progressApplying: {
		en: 'Applying {count} module(s) via {method}...',
		zh: '正在通过 {method} 应用 {count} 个模块...',
	},
	applyPartialFailure: {
		en: 'Applied {appliedCount}/{selectedCount} module(s) before failure',
		zh: '失败前已应用 {appliedCount}/{selectedCount} 个模块',
	},
	applyFailed: {
		en: 'Failed to apply CSM modules',
		zh: '应用 CSM 模块失败',
	},
	applySuccess: {
		en: 'Applied {count} module(s) via {method}. Config: {configPath}',
		zh: '已通过 {method} 应用 {count} 个模块。配置文件：{configPath}',
	},
	openWorkspaceBeforeRemove: {
		en: 'Open the target repository as a workspace folder before removing modules.',
		zh: '移除模块前，请先将目标仓库作为工作区文件夹打开。',
	},
	selectModuleToRemove: {
		en: 'Select at least one applied module to remove from the current repository.',
		zh: '请至少选择一个已应用到当前仓库的模块再移除。',
	},
	noWorkspaceConfig: {
		en: 'No CSM module configuration found in this workspace.',
		zh: '当前工作区中未找到 CSM 模块配置。',
	},
	selectedModuleNotApplied: {
		en: 'Selected module is not currently applied to this workspace.',
		zh: '所选模块当前尚未应用到此工作区。',
	},
	removeConfirmation: {
		en: 'Remove module {module} from {repository}? This deletes {targetPath}.',
		zh: '要从 {repository} 移除模块 {module} 吗？这将删除 {targetPath}。',
	},
	removeSelectionConfirmation: {
		en: 'Remove {count} module(s) from {repository}? This deletes their local directories.',
		zh: '要从 {repository} 移除 {count} 个模块吗？这将删除它们的本地目录。',
	},
	removeAction: {
		en: 'Remove',
		zh: '移除',
	},
	progressRemoving: {
		en: 'Removing {module}...',
		zh: '正在移除 {module}...',
	},
	progressRemovingSelection: {
		en: 'Removing {count} module(s)...',
		zh: '正在移除 {count} 个模块...',
	},
	removeFailed: {
		en: 'Failed to remove module: {message}',
		zh: '移除模块失败：{message}',
	},
	removeSuccess: {
		en: 'Removed module {module}.',
		zh: '已移除模块 {module}。',
	},
	removeSelectionSuccess: {
		en: 'Removed {count} module(s).',
		zh: '已移除 {count} 个模块。',
	},
	openWorkspaceBeforeUpdate: {
		en: 'Open the target repository as a workspace folder before updating modules.',
		zh: '更新模块前，请先将目标仓库作为工作区文件夹打开。',
	},
	openWorkspaceBeforeSwitchMethod: {
		en: 'Open the target repository as a workspace folder before switching a local module between copy and submodule mode.',
		zh: '在 copy 和 submodule 模式之间切换本地模块前，请先将目标仓库作为工作区文件夹打开。',
	},
	openWorkspaceBeforeToggleLock: {
		en: 'Open the target repository as a workspace folder before changing a local module lock state.',
		zh: '修改本地模块锁定状态前，请先将目标仓库作为工作区文件夹打开。',
	},
	progressUpdating: {
		en: 'Updating {module}...',
		zh: '正在更新 {module}...',
	},
	updateAction: {
		en: 'Update',
		zh: '更新',
	},
	lockLocalFiles: {
		en: 'Lock local files',
		zh: '锁定本地文件',
	},
	unlockLocalFiles: {
		en: 'Unlock local files',
		zh: '解锁本地文件',
	},
	unlockAction: {
		en: 'Unlock',
		zh: '解锁',
	},
	unlockConfirmation: {
		en: 'Unlock local files for {module} in {repository}? The files under {targetPath} will become writable.',
		zh: '要在 {repository} 中解锁模块 {module} 的本地文件吗？{targetPath} 下的文件将恢复为可写。',
	},
	progressChangingLock: {
		en: 'Updating local lock state for {module}...',
		zh: '正在更新 {module} 的本地锁定状态...',
	},
	lockSuccess: {
		en: 'Locked local files for {module}.',
		zh: '已锁定 {module} 的本地文件。',
	},
	unlockSuccess: {
		en: 'Unlocked local files for {module}.',
		zh: '已解锁 {module} 的本地文件。',
	},
	toggleLockFailed: {
		en: 'Failed to change local lock state: {message}',
		zh: '修改本地锁定状态失败：{message}',
	},
	latestRef: {
		en: 'latest',
		zh: '最新版本',
	},
	moduleAlreadyUpToDate: {
		en: 'Module {module} is already up to date on {branch} ({ref}).',
		zh: '模块 {module} 在分支 {branch} 上已经是最新版本（{ref}）。',
	},
	updateFailed: {
		en: 'Failed to update module: {message}',
		zh: '更新模块失败：{message}',
	},
	// ------------------------------------------------------------------
	// 模块版本选择（issue #37）
	// ------------------------------------------------------------------
	updateToLatestOption: {
		en: 'Update to latest ({branch})',
		zh: '更新到最新（{branch}）',
	},
	updateToLatestDetail: {
		en: 'Update the module to the latest commit on branch {branch}.',
		zh: '将模块更新到分支 {branch} 的最新提交。',
	},
	applyUseDefaultBranchOption: {
		en: 'Use default branch ({branch})',
		zh: '使用默认分支（{branch}）',
	},
	applyUseDefaultBranchDetail: {
		en: 'Apply the module at the latest commit of branch {branch}.',
		zh: '使用分支 {branch} 的最新提交应用该模块。',
	},
	versionSourceCommits: {
		en: 'Commit history',
		zh: '提交记录',
	},
	versionSourceCommitsDetail: {
		en: 'Recent {count} commits on branch {branch}.',
		zh: '分支 {branch} 上最近的 {count} 条提交。',
	},
	versionSourceTags: {
		en: 'Tags',
		zh: '标签',
	},
	versionSourceTagsDetail: {
		en: 'Recent {count} git tags.',
		zh: '仓库最近的 {count} 个 git 标签。',
	},
	versionSourceReleases: {
		en: 'Releases',
		zh: 'Release',
	},
	versionSourceReleasesDetail: {
		en: 'Recent {count} GitHub releases.',
		zh: '仓库最近的 {count} 个 GitHub Release。',
	},
	versionSourceBranches: {
		en: 'Branches',
		zh: '分支',
	},
	versionSourceBranchesDetail: {
		en: 'All branches; pick a commit from the chosen branch afterwards.',
		zh: '仓库全部分支；选择分支后可进一步选择该分支的提交。',
	},
	versionSourcePlaceholder: {
		en: 'Choose a version source for {module}',
		zh: '请为 {module} 选择版本来源',
	},
	versionCommitsPlaceholder: {
		en: 'Choose a commit to update to',
		zh: '请选择要更新到的提交',
	},
	versionTagsPlaceholder: {
		en: 'Choose a tag to update to',
		zh: '请选择要更新到的标签',
	},
	versionReleasesPlaceholder: {
		en: 'Choose a release to update to',
		zh: '请选择要更新到的 Release',
	},
	versionBranchesPlaceholder: {
		en: 'Choose a branch',
		zh: '请选择分支',
	},
	versionListEmpty: {
		en: 'No {kind} found for this module.',
		zh: '该模块没有可用的{kind}。',
	},
	versionKindCommits: {
		en: 'commits',
		zh: '提交',
	},
	versionKindTags: {
		en: 'tags',
		zh: '标签',
	},
	versionKindReleases: {
		en: 'releases',
		zh: 'Release',
	},
	versionKindBranches: {
		en: 'branches',
		zh: '分支',
	},
	versionUpdateConfirmationWithBackup: {
		en: 'Update {module} from {current} to {target}? The current folder will be replaced, and a zip backup will be saved to {backupDirectory}.',
		zh: '要将模块 {module} 从 {current} 更新到 {target} 吗？当前模块目录将被整体替换，并在 {backupDirectory} 中保存一个 zip 备份。',
	},
	versionUpdateConfirmationWithoutBackup: {
		en: 'Update {module} from {current} to {target}? The current folder will be replaced. No local folder was found to back up.',
		zh: '要将模块 {module} 从 {current} 更新到 {target} 吗？当前模块目录将被整体替换，但未找到可备份的本地目录。',
	},
	versionUpdateSubmoduleConfirmation: {
		en: 'Update submodule {module} from {current} to {target}? The submodule will be checked out at the target version (detached HEAD).',
		zh: '要将子模块 {module} 从 {current} 更新到 {target} 吗？子模块将被检出到目标版本（detached HEAD）。',
	},
	updateSuccessVersion: {
		en: 'Updated {module} to {version}.',
		zh: '已将 {module} 更新到 {version}。',
	},
	updateSuccessVersionWithBackup: {
		en: 'Updated {module} to {version}. Backup saved to {backupPath}.',
		zh: '已将 {module} 更新到 {version}。备份已保存到 {backupPath}。',
	},
	relativeJustNow: {
		en: 'just now',
		zh: '刚刚',
	},
	relativeMinutes: {
		en: '{count} minute(s) ago',
		zh: '{count} 分钟前',
	},
	relativeHours: {
		en: '{count} hour(s) ago',
		zh: '{count} 小时前',
	},
	relativeDays: {
		en: '{count} day(s) ago',
		zh: '{count} 天前',
	},
	relativeMonths: {
		en: '{count} month(s) ago',
		zh: '{count} 个月前',
	},
	relativeYears: {
		en: '{count} year(s) ago',
		zh: '{count} 年前',
	},
	versionUnknown: {
		en: 'unknown version',
		zh: '未知版本',
	},
	switchMethodAction: {
		en: 'Switch',
		zh: '切换',
	},
	switchMethodRequiresGitRepo: {
		en: 'Switching the module method is only available when the current workspace folder is a Git repository.',
		zh: '只有当前工作区文件夹是 Git 仓库时，才允许切换模块引入方式。',
	},
	switchMethodPlaceholder: {
		en: 'Choose the module method to switch to',
		zh: '请选择要切换到的模块引入方式',
	},
	switchMethodButton: {
		en: 'Switch module method',
		zh: '切换引入方式',
	},
	signInRequiredToSwitchPrivateModule: {
		en: 'GitHub sign-in is required to switch a private module into submodule mode.',
		zh: '将私有模块切换到 submodule 模式前需要登录 GitHub。',
	},
	switchMethodConfirmation: {
		en: 'Switch module {module} in {repository} from {currentMethod} to {targetMethod}? This recreates {targetPath} from the configured source repository.',
		zh: '要在 {repository} 中将模块 {module} 从 {currentMethod} 切换为 {targetMethod} 吗？这会根据已配置的源仓库重新创建 {targetPath}。',
	},
	switchMethodConfirmationWithBackup: {
		en: 'Switch module {module} in {repository} from {currentMethod} to {targetMethod}? This replaces {targetPath} with a fresh clone from the source repository. Any local changes in the current copy directory will be lost. A zip backup will be saved to {backupDirectory} before the switch.',
		zh: '要在 {repository} 中将模块 {module} 从 {currentMethod} 切换为 {targetMethod} 吗？这会用源仓库的全新克隆替换 {targetPath}，当前 copy 目录中的所有本地修改将会丢失。切换前会在 {backupDirectory} 中保存一个 zip 备份。',
	},
	progressSwitchingMethod: {
		en: 'Switching {module} to {method}...',
		zh: '正在将 {module} 切换为 {method}...',
	},
	switchMethodSuccess: {
		en: 'Switched {module} to {method}.',
		zh: '已将 {module} 切换为 {method}。',
	},
	applyingSubmoduleAdding: {
		en: 'Adding submodule {repo}...',
		zh: '正在添加子模块 {repo}...',
	},
	applyingSubmoduleInit: {
		en: 'Initializing submodule {repo}...',
		zh: '正在初始化子模块 {repo}...',
	},
	applyingCopyCloning: {
		en: 'Cloning {repo} from GitHub...',
		zh: '正在从 GitHub 克隆 {repo}...',
	},
	applyingCopyFiles: {
		en: 'Copying {repo} files...',
		zh: '正在复制 {repo} 文件...',
	},
	applyingReleaseDownloading: {
		en: 'Downloading release assets for {repo}...',
		zh: '正在下载 {repo} 的 Release 附件...',
	},
	releaseHasNoAssets: {
		en: 'Release {release} has no downloadable assets.',
		zh: 'Release {release} 没有可下载的附件。',
	},
	switchMethodSuccessWithBackup: {
		en: 'Switched {module} to {method}. Backup saved to {backupPath}.',
		zh: '已将 {module} 切换为 {method}。备份已保存到 {backupPath}。',
	},
	switchMethodFailed: {
		en: 'Failed to switch module method: {message}',
		zh: '切换模块方式失败：{message}',
	},
	openWorkspaceBeforeInitialize: {
		en: 'Open the target repository as a workspace folder before initializing CSM module management.',
		zh: '初始化 CSM 模块管理前，请先将目标仓库作为工作区文件夹打开。',
	},
	openWorkspaceBeforeCreateRepository: {
		en: 'Open the target repository as a workspace folder before creating a GitHub repository for a local module folder.',
		zh: '为本地模块文件夹创建 GitHub 仓库前，请先将目标仓库作为工作区文件夹打开。',
	},
	openWorkspaceBeforeLinkRepository: {
		en: 'Open the target repository as a workspace folder before linking a local module folder to an online repository.',
		zh: '将本地模块文件夹关联到在线仓库前，请先将目标仓库作为工作区文件夹打开。',
	},
	configAlreadyExists: {
		en: 'Local CSM module config already exists at {configPath}.',
		zh: '本地 CSM 模块配置已存在：{configPath}。',
	},
	configInitializedFromSubmodules: {
		en: 'Initialized local CSM module config from existing git module folders at {configPath}.',
		zh: '已根据现有 Git 模块目录初始化本地 CSM 模块配置：{configPath}。',
	},
	signInCancelled: {
		en: 'GitHub sign-in was cancelled.',
		zh: 'GitHub 登录已取消。',
	},
	signedInAs: {
		en: 'Signed in as {account}.',
		zh: '已登录为 {account}。',
	},
	signedInAsTitle: {
		en: 'Signed in as {account}',
		zh: '已登录为 {account}',
	},
	signedInGitLabTitle: {
		en: 'Signed in to GitLab (@{account})',
		zh: '已登录 GitLab (@{account})',
	},
	signedInDualTitle: {
		en: 'Signed in: {github} · GitLab @{gitlab}',
		zh: '已登录: {github} · GitLab @{gitlab}',
	},
	availableModulesViewTitle: {
		en: 'Available Modules',
		zh: '可用模块',
	},
	signedOut: {
		en: 'Signed out of GitHub.',
		zh: '已退出 GitHub 登录。',
	},
	signOutCancelled: {
		en: 'GitHub sign-out was cancelled.',
		zh: 'GitHub 退出登录已取消。',
	},
	signOutFailed: {
		en: 'Failed to sign out of GitHub: {message}',
		zh: '退出 GitHub 登录失败：{message}',
	},
	signOutUnavailable: {
		en: 'Sign-out is unavailable.',
		zh: '退出登录功能不可用。',
	},
	manageAccounts: {
		en: 'Manage Sign-ins',
		zh: '管理登录',
	},
	accountGitHub: { en: 'GitHub', zh: 'GitHub' },
	accountGitLab: { en: 'GitLab', zh: 'GitLab' },
	accountSignedOut: { en: 'Not signed in', zh: '未登录' },
	accountsOperationFailed: { en: 'Account management failed. Open Manage Sign-ins and try again.', zh: '账号操作失败，请重新打开「管理登录」重试。' },
	gitHubAccountSignIn: { en: 'Sign In to GitHub', zh: '登录 GitHub' },
	gitHubAccountSignOut: { en: 'Sign Out of GitHub', zh: '退出 GitHub 登录' },
	gitlabChooseInstance: { en: 'Choose a GitLab instance', zh: '选择 GitLab 实例' },
	gitlabPublicInstance: { en: 'GitLab.com (HTTPS)', zh: 'GitLab.com（HTTPS）' },
	gitlabLocalInstance: { en: 'Self-managed GitLab (local HTTP)', zh: '自建 GitLab（本地 HTTP）' },
	gitlabLocalAddressPrompt: { en: 'Enter the local HTTP instance base URL, including its port and installation path if applicable.', zh: '输入本地 HTTP 实例根地址，保留端口和部署子路径。' },
	gitlabLocalAddressInvalid: { en: 'Enter a local HTTP base URL without credentials, a query, or a fragment.', zh: '请输入本地 HTTP 根地址，不得包含账号密码、查询参数或片段。' },
	gitlabLocalOnly: { en: 'The HTTP destination is not local. Check the instance address and your connection to the local network.', zh: 'HTTP 目标不在本地网络，请检查实例地址和本地网络连接。' },
	gitlabBack: { en: 'Back', zh: '返回' },
	gitlabConfirmHttp: { en: 'Continue over HTTP', zh: '继续使用 HTTP' },
	gitlabHttpRisk: { en: 'Connect to {address} over unencrypted HTTP?', zh: '确认通过明文 HTTP 连接到 {address}？' },
	gitlabHttpRiskDetails: {
		en: 'Other parties on the network may read your token. Restoring this session will also send the token to this address. Continue only on a trusted local network.',
		zh: '网络中的其他人可能读取令牌。恢复会话时也会向此地址发送令牌。请仅在受信任的本地网络中继续。',
	},
	gitlabEnterToken: { en: 'Enter GitLab personal access token', zh: '输入 GitLab 个人访问令牌' },
	gitlabManageToken: { en: 'Open GitLab token settings', zh: '打开 GitLab 令牌管理页' },
	gitlabOpenTokenFailed: { en: 'Could not open token settings. Open your GitLab.com account settings in the browser.', zh: '无法打开令牌管理页，请在浏览器中打开 GitLab.com 账号设置。' },
	gitlabTokenPrompt: {
		en: '{address} · Recommended scope: api (or read_api + read_repository for read-only)',
		zh: '{address} · 推荐权限：api（仅只读引入可勾选 read_api + read_repository）',
	},
	gitlabLocalTokenPrompt: {
		en: '{address} · Unencrypted HTTP · Recommended scope: api (or read_api + read_repository)',
		zh: '{address} · HTTP 明文传输 · 推荐权限：api（仅只读引入可勾选 read_api + read_repository）',
	},
	gitlabBadToken: { en: 'Token verification failed. Check or replace it and try again.', zh: '令牌未通过验证，请检查或更换后重试。' },
	gitlabPermissions: { en: 'GitLab denied access. Check the read_user scope and the instance policy.', zh: 'GitLab 拒绝访问，请检查 read_user 权限和实例策略。' },
	gitlabRedirect: { en: 'GitLab redirected the request. Check the instance base URL and try again.', zh: 'GitLab 重定向了请求，请检查实例根地址后重试。' },
	gitlabInvalidResponse: { en: 'GitLab did not return valid account information. Check the instance base URL and try again.', zh: 'GitLab 未返回有效账号信息，请检查实例根地址后重试。' },
	gitlabNetwork: { en: 'Could not reach GitLab. Check the address, network connection or certificate and try again.', zh: '无法连接 GitLab，请检查地址、网络连接或证书后重试。' },
	gitlabStorageError: { en: 'Could not access GitLab sign-in storage. Check VS Code secret storage and try again.', zh: '无法访问 GitLab 登录存储，请检查 VS Code 凭据存储后重试。' },
	gitlabAccountDetail: { en: '{account} · {address}', zh: '{account} · {address}' },
	gitlabLocalAccountDetail: { en: '{account} · {address} · Local HTTP', zh: '{account} · {address} · 本地 HTTP' },
	gitlabRevalidate: { en: 'Verify again', zh: '重新验证' },
	gitlabReplace: { en: 'Change instance or account', zh: '更换实例或账号' },
	gitlabSignOut: { en: 'Sign Out of GitLab', zh: '退出 GitLab' },
	gitlabSignOutDetail: { en: 'Remove the extension session without revoking the token.', zh: '仅退出扩展中的会话，不撤销令牌。' },
	gitlabSignedIn: { en: 'Signed in to GitLab as @{account}.', zh: '已登录 GitLab：@{account}。' },
	gitlabSignedOut: { en: 'Signed out of GitLab in this extension.', zh: '已退出扩展中的 GitLab 会话。' },
	gitlabChecking: { en: 'Verifying GitLab sign-in…', zh: '正在验证 GitLab 登录…' },
	gitlabNeedsLogin: { en: 'GitLab sign-in required', zh: '需要重新登录 GitLab' },
	gitlabUnverified: { en: 'Could not verify GitLab sign-in', zh: '暂无法验证 GitLab 登录' },
	moduleScopeGitHub: { en: 'GitHub', zh: 'GitHub' },
	moduleScopeGitLab: { en: 'GitLab', zh: 'GitLab' },
	moduleScopeCatalogGitHub: { en: 'Catalog (GitHub)', zh: '目录（GitHub）' },
	moduleScopeCatalogGitLab: { en: 'Catalog (GitLab)', zh: '目录（GitLab）' },
	catalogProviderBreakdown: { en: '{github} GitHub · {gitlab} GitLab', zh: '{github} GitHub · {gitlab} GitLab' },
	gitlabActiveInstanceSummary: { en: 'Instance: {address}', zh: '实例：{address}' },
	internalVisibility: { en: 'Internal', zh: '内部' },
	badgeTooltipInternal: {
		en: 'Internal repository: visible to any signed-in user on this GitLab instance.',
		zh: '内部仓库：该 GitLab 实例上的任意已登录用户可见。',
	},
	openOnGitLab: { en: 'Open on GitLab', zh: '在 GitLab 中打开' },
	providerBadgeGitHub: { en: 'Source: GitHub', zh: '来源：GitHub' },
	providerBadgeGitLab: { en: 'Source: GitLab', zh: '来源：GitLab' },
	gitlabApplyUnsupportedHint: {
		en: 'Applying GitLab modules is not supported in this phase.',
		zh: '当前阶段暂不支持直接应用 GitLab 模块。',
	},
	gitlabStarUnsupportedHint: {
		en: 'Starring GitLab projects is not supported in this phase.',
		zh: '当前阶段暂不支持收藏 GitLab 项目。',
	},
	refreshAllOnlineCatalogsLabel: {
		en: 'Refresh all online module catalogs',
		zh: '刷新全部在线模块目录',
	},
	refreshAllOnlineCatalogsBothDetail: {
		en: 'Fetch the latest module lists from signed-in sources (GitHub + GitLab) and update caches.',
		zh: '同时拉取已登录源（GitHub + GitLab）的最新模块列表并更新缓存。',
	},
	refreshAllOnlineCatalogsSingleDetail: {
		en: 'Refresh the currently signed-in online source ({source} only).',
		zh: '刷新当前已登录的在线源（仅 {source}）。',
	},
	refreshAllOnlineCatalogsDisabledLabel: {
		en: '$(lock) Refresh all online module catalogs (Not signed in)',
		zh: '$(lock) 刷新全部在线模块目录（未登录）',
	},
	refreshAllOnlineCatalogsDisabledDetail: {
		en: 'Sign in to GitHub or GitLab first; select to open Manage Sign-ins.',
		zh: '需先登录 GitHub 或 GitLab；点选此项不发起请求，提示打开「管理登录」。',
	},
	refreshGitHubCatalogLabel: {
		en: 'Refresh GitHub module catalog',
		zh: '刷新 GitHub 模块目录',
	},
	refreshGitHubCatalogSignedInDetail: {
		en: 'Signed in as {account} · Fetch the latest module list from GitHub.',
		zh: '已登录 {account} · 从 GitHub 拉取最新模块列表。',
	},
	refreshGitHubCatalogDisabledLabel: {
		en: '$(lock) Refresh GitHub module catalog (Not signed in)',
		zh: '$(lock) 刷新 GitHub 模块目录（未登录）',
	},
	refreshGitHubCatalogDisabledDetail: {
		en: 'Sign in to GitHub first; select to open Manage Sign-ins.',
		zh: '需先登录 GitHub；点选此项不发起请求，提示打开「管理登录」。',
	},
	refreshGitLabCatalogLabel: {
		en: 'Refresh GitLab module catalog',
		zh: '刷新 GitLab 模块目录',
	},
	refreshGitLabCatalogSignedInDetail: {
		en: 'Signed in as @{account} · Fetch modules from {address}.',
		zh: '已登录 @{account} · 从 {address} 拉取模块列表。',
	},
	refreshGitLabCatalogDisabledLabel: {
		en: '$(lock) Refresh GitLab module catalog (Not signed in)',
		zh: '$(lock) 刷新 GitLab 模块目录（未登录）',
	},
	refreshGitLabCatalogDisabledDetail: {
		en: 'Sign in to GitLab first; select to open Manage Sign-ins.',
		zh: '需先登录 GitLab；点选此项不发起请求，提示打开「管理登录」。',
	},
	refreshDisabledSignInPrompt: {
		en: 'Sign in to {provider} before refreshing its module catalog.',
		zh: '刷新 {provider} 模块目录前请先完成登录。',
	},
	refreshAllDisabledSignInPrompt: {
		en: 'Sign in to GitHub or GitLab before refreshing online module catalogs.',
		zh: '刷新在线模块目录前请先登录 GitHub 或 GitLab。',
	},
	fetchingGitLabCatalog: {
		en: 'Fetching GitLab module catalog...',
		zh: '正在拉取 GitLab 模块目录...',
	},
	fetchingGitLabCatalogProgress: {
		en: 'Fetched {fetched} GitLab module(s)...',
		zh: '已获取 {fetched} 个 GitLab 模块...',
	},
	gitlabModulesLoaded: {
		en: 'Loaded {count} GitLab CSM module(s).',
		zh: '已加载 {count} 个 GitLab CSM 模块。',
	},
	gitlabCatalogRefreshFailed: {
		en: 'Failed to refresh GitLab modules: {message}',
		zh: '刷新 GitLab 模块目录失败：{message}',
	},
	gitlabReadApiRequired: {
		en: 'GitLab denied access (403): confirm your token includes the read_api scope and you have access to the project.',
		zh: 'GitLab 拒绝访问（403）：请确认令牌已勾选 read_api 权限并具备项目访问权。',
	},
	gitlabSignInRequiredForReadme: {
		en: 'Sign in to the corresponding GitLab instance to view this README.',
		zh: '请先登录对应的 GitLab 实例以查看该模块 README。',
	},
	emptyGitLabSignInTitle: {
		en: 'Connect to GitLab',
		zh: '连接 GitLab',
	},
	emptyGitLabSignInBody: {
		en: 'Sign in to GitLab via Manage Sign-ins, then refresh the GitLab catalog.',
		zh: '请通过「管理登录」连接 GitLab 实例，随后刷新 GitLab 模块目录。',
	},
	emptyGitLabNoCacheBody: {
		en: 'Connected to {address}. Run Refresh to load GitLab modules with topic csm-modsets.',
		zh: '已连接 {address}。请点击「刷新」拉取带有 csm-modsets 主题的 GitLab 模块。',
	},
	applyMethodGitLabReleaseLabel: {
		en: 'GitLab Release',
		zh: 'GitLab Release',
	},
	applyMethodGitLabReleaseDescription: {
		en: 'Download assets from a specific GitLab Release',
		zh: '下载指定 GitLab Release 的发布附件',
	},
	applyMethodGitLabReleaseDetail: {
		en: 'Download and extract assets.links from the chosen GitLab Release (excludes source archives).',
		zh: '自动读取 GitLab Release 的 assets.links 附件并解压到目标模块目录（排除源码包）。',
	},
	gitlabStarScopeRequired: {
		en: 'GitLab denied starring (403): starring or unstarring projects requires a token with the api scope.',
		zh: 'GitLab 拒绝收藏操作（403）：收藏或取消收藏项目需令牌勾选 api 权限。',
	},
	gitlabCloneScopeRequired: {
		en: 'GitLab repository access denied: cloning private or internal repositories over HTTP requires a token with read_repository or api scope.',
		zh: 'GitLab 仓库访问被拒绝：通过 HTTP 克隆或拉取私有/内部仓库需令牌勾选 read_repository 或 api 权限。',
	},
	gitlabSignInRequiredForPrivate: {
		en: 'Sign in to the corresponding GitLab instance before accessing private or internal GitLab modules.',
		zh: '访问私有或内部 GitLab 模块前，请先通过「管理登录」连接对应的 GitLab 实例。',
	},
	linkRepoProviderVisibility: {
		en: '{provider} · {visibility}',
		zh: '{provider} · {visibility}',
	},
	refreshConfirmation: {
		en: 'Refresh CSM modules from GitHub?',
		zh: '要从 GitHub 刷新 CSM 模块吗？',
	},
	refreshAction: {
		en: 'Refresh',
		zh: '刷新',
	},
	refreshModePickPlaceholder: {
		en: 'What would you like to refresh?',
		zh: '请选择要刷新的内容',
	},
	refreshOnlineCatalogLabel: {
		en: 'Refresh online module catalog',
		zh: '刷新在线模块目录',
	},
	refreshOnlineCatalogDetail: {
		en: 'Fetch the latest module list from GitHub and update the local cache.',
		zh: '从 GitHub 拉取最新模块列表，并更新本地存储的在线模块信息缓存。',
	},
	refreshLocalModulesLabel: {
		en: 'Re-scan local modules',
		zh: '重新搜索本地模块',
	},
	refreshLocalModulesDetail: {
		en: 'Re-scan the local module folder to find unmanaged modules.',
		zh: '重新扫描本地模块目录，查找并更新未管理的本地模块。',
	},
	rescanningLocalModules: {
		en: 'Re-scanning local modules...',
		zh: '正在重新搜索本地模块...',
	},
	localModulesRescanned: {
		en: 'Local modules re-scanned. Found {count} unmanaged module(s).',
		zh: '已重新搜索本地模块，发现 {count} 个未管理模块。',
	},
	localModulesRescannedNone: {
		en: 'Local modules re-scanned. No unmanaged modules found.',
		zh: '已重新搜索本地模块，未发现未管理的模块。',
	},
	signInRequiredForRefresh: {
		en: 'GitHub sign-in is required to refresh modules.',
		zh: '刷新模块前需要登录 GitHub。',
	},
	refreshWithoutSession: {
		en: 'Unable to refresh modules without a GitHub session.',
		zh: '没有 GitHub 会话，无法刷新模块。',
	},
	refreshingModules: {
		en: 'Refreshing modules from GitHub...',
		zh: '正在从 GitHub 刷新模块...',
	},
	fetchingCatalog: {
		en: 'Fetching module catalog...',
		zh: '正在获取模块目录...',
	},
	fetchingCatalogProgress: {
		en: 'Fetched {fetched}/{total} modules...',
		zh: '已获取 {fetched}/{total} 个模块...',
	},
	checkingUpdates: {
		en: 'Checking for updates...',
		zh: '正在检查更新...',
	},
	loadingDetailsProgress: {
		en: 'Loading module details {done}/{total}...',
		zh: '正在加载模块详情 {done}/{total}...',
	},
	preloadingReadme: {
		en: 'Preloading README files...',
		zh: '正在预加载 README 文件...',
	},
	modulesUpToDate: {
		en: 'CSM modules are up to date.',
		zh: 'CSM 模块已是最新。',
	},
	modulesRefreshed: {
		en: 'Refreshed {count} module(s).',
		zh: '已刷新 {count} 个模块。',
	},
	refreshFailed: {
		en: 'Failed to refresh CSM modules: {message}',
		zh: '刷新 CSM 模块失败：{message}',
	},
	readmeUnavailableTitle: {
		en: '# README not available',
		zh: '# README 不可用',
	},
	readmeUnavailableBody: {
		en: 'Unable to load README from GitHub for this module.',
		zh: '无法从 GitHub 加载此模块的 README。',
	},
	invalidYamlConfig: {
		en: 'The local CSM module config is not valid YAML. Fix the file or reinitialize the workspace.',
		zh: '本地 CSM 模块配置不是有效的 YAML。请修复该文件或重新初始化工作区。',
	},
	gitUnavailable: {
		en: 'Git is not available. Install Git or configure git.path in VS Code.',
		zh: 'Git 不可用。请安装 Git，或在 VS Code 中配置 git.path。',
	},
	gitCannotAccessRepo: {
		en: 'Git could not access the module repository. Check your GitHub session and repository permissions.',
		zh: 'Git 无法访问模块仓库。请检查 GitHub 会话和仓库权限。',
	},
	networkRequestFailed: {
		en: 'Network request failed while contacting GitHub. Check your connection and try again.',
		zh: '连接 GitHub 时网络请求失败。请检查网络连接后重试。',
	},
	github401: {
		en: 'GitHub rejected the request (HTTP 401). Sign in again and try again.',
		zh: 'GitHub 拒绝了请求（HTTP 401）。请重新登录后再试。',
	},
	github403: {
		en: 'GitHub rejected the request (HTTP 403). Check repository permissions and token scopes.',
		zh: 'GitHub 拒绝了请求（HTTP 403）。请检查仓库权限和令牌作用域。',
	},
	github404Module: {
		en: 'GitHub could not find the requested module data (HTTP 404).',
		zh: 'GitHub 找不到请求的模块数据（HTTP 404）。',
	},
	github404Readme: {
		en: 'GitHub could not find the requested README or repository data (HTTP 404).',
		zh: 'GitHub 找不到请求的 README 或仓库数据（HTTP 404）。',
	},
	githubTemporaryUnavailable: {
		en: 'GitHub is temporarily unavailable (HTTP {status}). Try again in a moment.',
		zh: 'GitHub 当前暂时不可用（HTTP {status}）。请稍后再试。',
	},
	githubRequestFailed: {
		en: 'GitHub request failed (HTTP {status}).',
		zh: 'GitHub 请求失败（HTTP {status}）。',
	},
	signInRequiredForCreateRepository: {
		en: 'GitHub sign-in is required to create a repository for this local folder.',
		zh: '为该本地文件夹创建 GitHub 仓库前需要先登录 GitHub。',
	},
	signInRequiredToLinkPrivateModule: {
		en: 'GitHub sign-in is required to link this local folder to a private repository.',
		zh: '将该本地文件夹关联到私有仓库前需要先登录 GitHub。',
	},
	localFolderMissing: {
		en: 'The local folder {folder} no longer exists.',
		zh: '本地文件夹 {folder} 已不存在。',
	},
	selectRepositoryToLinkPlaceholder: {
		en: 'Choose an online repository to track for {folder}.',
		zh: '为 {folder} 选择一个要跟踪的在线仓库。',
	},
	noRepositoriesAvailableToLink: {
		en: 'No online module repositories are currently loaded. Refresh the catalog and try again.',
		zh: '当前尚未加载任何在线模块仓库。请先刷新目录后再试。',
	},
	linkRepositoryAlreadyManagedAt: {
		en: 'Repository {module} is already recorded at {path}. Remove or update that entry before linking another local folder.',
		zh: '仓库 {module} 已记录在 {path}。请先移除或更新该条目，再关联其他本地文件夹。',
	},
	linkRepositoryConfirmation: {
		en: 'Link local folder {folder} to online repository {module} in {repository}? This records the current folder as a tracked copy target and does not change files immediately.',
		zh: '要在 {repository} 中将本地文件夹 {folder} 关联到在线仓库 {module} 吗？这会把当前文件夹记录为受跟踪的 copy 目录，但不会立即修改文件。',
	},
	linkRepositoryAction: {
		en: 'Link Repository',
		zh: '关联仓库',
	},
	linkRepositoryProgress: {
		en: 'Linking {folder} to {module}...',
		zh: '正在将 {folder} 关联到 {module}...',
	},
	linkRepositorySuccess: {
		en: 'Linked {folder} to {module}.',
		zh: '已将 {folder} 关联到 {module}。',
	},
	linkRepositoryFailed: {
		en: 'Failed to link the local folder: {message}',
		zh: '关联本地文件夹失败：{message}',
	},
	createRepositoryOwnerPlaceholder: {
		en: 'Choose where to create the GitHub repository: your personal account or an organization you belong to.',
		zh: '请选择创建 GitHub 仓库的归属：个人账号或您所属的组织。',
	},
	createRepositoryOwnerUserDescription: {
		en: 'Personal account',
		zh: '个人账号',
	},
	createRepositoryOwnerOrgDescription: {
		en: 'Organization',
		zh: '组织',
	},
	createRepositoryOwnerFetchFailed: {
		en: 'Failed to determine the repository owner: {message}',
		zh: '无法确定仓库归属：{message}',
	},
	createRepositoryNamePrompt: {
		en: 'Enter the GitHub repository name for {folder}.',
		zh: '请输入 {folder} 对应的 GitHub 仓库名称。',
	},
	createRepositoryDescriptionPrompt: {
		en: 'Optionally enter a description for the new GitHub repository.',
		zh: '可选：请输入新 GitHub 仓库的描述。',
	},
	createRepositoryVisibilityPlaceholder: {
		en: 'Choose the visibility for the new GitHub repository.',
		zh: '请选择新 GitHub 仓库的可见性。',
	},
	createRepositoryPrivateLabel: {
		en: 'Private',
		zh: '私有',
	},
	createRepositoryPrivateDescription: {
		en: 'Only invited collaborators can access this repository.',
		zh: '仅受邀协作者可访问此仓库。',
	},
	createRepositoryPublicLabel: {
		en: 'Public',
		zh: '公开',
	},
	createRepositoryPublicDescription: {
		en: 'Anyone can view this repository.',
		zh: '任何人都可查看此仓库。',
	},
	createRepositoryTopicsPrompt: {
		en: 'Enter repository topics separated by commas or spaces.',
		zh: '请输入仓库 topics，可使用逗号或空格分隔。',
	},
	createRepositoryRootSelectionPlaceholder: {
		en: 'Choose the folder level to create the GitHub repository for.',
		zh: '请选择为哪一级目录创建 GitHub 仓库。',
	},
	createRepositoryRootCurrentModuleDetail: {
		en: 'Create a repository for this module only.',
		zh: '仅为该模块单独创建仓库。',
	},
	createRepositoryRootAncestorDetail: {
		en: 'Create a repository rooted at this folder (contains {count} module folder(s)).',
		zh: '以该目录为根创建仓库（包含 {count} 个模块目录）。',
	},
	createRepositoryRootContainsManagedModules: {
		en: 'Cannot create a repository rooted at {folder} because it contains managed CSM modules. Choose a more specific folder instead.',
		zh: '无法以 {folder} 为根创建仓库，因为该目录下包含已管理的 CSM 模块，请选择更具体的目录。',
	},
	recordLocalModuleDirectorySelectionPlaceholder: {
		en: 'Choose the folder level to record as the local module.',
		zh: '请选择将哪一级目录记录为本地模块。',
	},
	recordLocalModuleCurrentModuleDetail: {
		en: 'Record this module folder only.',
		zh: '仅将该模块目录记录为本地模块。',
	},
	recordLocalModuleAncestorDetail: {
		en: 'Record this folder as the local module (contains {count} module folder(s)).',
		zh: '以该目录作为本地模块记录（包含 {count} 个模块目录）。',
	},
	recordLocalModuleContainsManagedModules: {
		en: 'Cannot record {folder} as a local module because it contains managed CSM modules. Choose a more specific folder instead.',
		zh: '无法将 {folder} 记录为本地模块，因为该目录下包含已管理的 CSM 模块，请选择更具体的目录。',
	},
	createRepositoryConfirmation: {
		en: 'Create a {visibility} GitHub repository named {owner}/{name} for local folder {folder}, then publish the current folder contents? Topics: {topics}',
		zh: '要为本地文件夹 {folder} 创建属于 {owner} 的名为 {name} 的 {visibility} GitHub 仓库，并发布当前文件夹内容吗？Topics：{topics}',
	},
	createRepositoryAction: {
		en: 'Create Repository',
		zh: '创建仓库',
	},
	createRepositoryProgress: {
		en: 'Creating GitHub repository {name} and publishing the local folder...',
		zh: '正在创建 GitHub 仓库 {name} 并发布本地文件夹...',
	},
	createRepositorySuccess: {
		en: 'Created GitHub repository {repository}.',
		zh: '已创建 GitHub 仓库 {repository}。',
	},
	createRepositoryFailed: {
		en: 'Failed to create GitHub repository: {message}',
		zh: '创建 GitHub 仓库失败：{message}',
	},
	createRepositoryPublishSuccess: {
		en: 'Created GitHub repository {repository} and published the local folder contents.',
		zh: '已创建 GitHub 仓库 {repository}，并发布本地文件夹内容。',
	},
	createRepositoryPublishFailed: {
		en: 'GitHub repository creation succeeded, but publishing {folder} failed: {message}',
		zh: 'GitHub 仓库已创建成功，但发布 {folder} 失败：{message}',
	},
	createRepositoryLocalStateSyncFailed: {
		en: 'Created GitHub repository {repository} and published {folder}, but failed to update the local CSM module state: {message}',
		zh: '已创建 GitHub 仓库 {repository} 并发布 {folder}，但更新本地 CSM 模块状态失败：{message}',
	},
	createRepositoryNameRequired: {
		en: 'Repository name is required.',
		zh: '仓库名称不能为空。',
	},
	createRepositoryNameInvalid: {
		en: 'Use letters, numbers, period, underscore, or hyphen only.',
		zh: '仓库名称只能包含字母、数字、点、下划线或连字符。',
	},
	createRepositoryNameTooLong: {
		en: 'Repository name must be 100 characters or fewer.',
		zh: '仓库名称长度不能超过 100 个字符。',
	},
	signInRequiredForCreateOnlineRepository: {
		en: 'Sign in to GitHub or GitLab before creating an online repository.',
		zh: '请先登录 GitHub 或 GitLab，再创建在线仓库。',
	},
	selectCreateRepositoryProviderPlaceholder: {
		en: 'Choose the platform where the new repository for {folder} will be created.',
		zh: '请选择为 {folder} 创建新仓库的目标平台。',
	},
	createRepositoryProviderGitHubDesc: {
		en: 'Signed in as {account} · Personal account or GitHub organization',
		zh: '已登录 {account} · 创建到个人账号或 GitHub 组织',
	},
	createRepositoryProviderGitHubDetail: {
		en: 'Create a personal or organization repository on GitHub and push the initial commit.',
		zh: '在 GitHub 上创建个人或组织仓库并推送初始提交。',
	},
	createRepositoryProviderGitLabDesc: {
		en: 'Signed in as @{account} · {baseUrl}',
		zh: '已登录 @{account} · {baseUrl}',
	},
	createRepositoryProviderGitLabDetail: {
		en: 'Create a personal or subgroup project on the connected GitLab instance and push the initial commit.',
		zh: '在当前连接的 GitLab 实例上创建个人或多级群组项目并推送初始提交。',
	},
	createGitLabRepositoryOwnerPlaceholder: {
		en: 'Choose where to create the GitLab project: your personal namespace or a group.',
		zh: '请选择新 GitLab 项目的归属：个人命名空间或群组。',
	},
	createGitLabRepositoryOwnerUserDescription: {
		en: 'Personal namespace',
		zh: '个人命名空间',
	},
	createGitLabRepositoryOwnerGroupDescription: {
		en: 'GitLab group',
		zh: 'GitLab 群组',
	},
	createGitLabRepositoryOwnerSubgroupDescription: {
		en: 'GitLab subgroup',
		zh: 'GitLab 子群组',
	},
	createGitLabRepositoryOwnerFetchFailed: {
		en: 'Failed to fetch GitLab namespaces: {message}',
		zh: '无法读取 GitLab 群组列表：{message}',
	},
	createGitLabRepositoryNamePrompt: {
		en: 'Enter the GitLab project name for {folder}.',
		zh: '请输入 {folder} 对应的 GitLab 项目名称。',
	},
	createGitLabRepositoryDescriptionPrompt: {
		en: 'Optionally enter a description for the new GitLab project.',
		zh: '可选：请输入新 GitLab 项目的描述。',
	},
	createGitLabRepositoryVisibilityPlaceholder: {
		en: 'Choose the visibility for the new GitLab project.',
		zh: '请选择新 GitLab 项目的可见性。',
	},
	createGitLabRepositoryInternalLabel: {
		en: 'Internal',
		zh: '内部',
	},
	createGitLabRepositoryInternalDescription: {
		en: 'Any signed-in user on this GitLab instance can access this project.',
		zh: '当前 GitLab 实例上所有已登录用户均可访问此项目。',
	},
	createGitLabRepositoryConfirmation: {
		en: 'Create a {visibility} GitLab project {owner}/{name} on {baseUrl} for local folder {folder}, then push the current folder contents? Topics: {topics}',
		zh: '要在 {baseUrl} 创建属于 {owner} 的「{visibility}」GitLab 项目 {name}，并将本地目录 {folder} 初始推送至远端吗？Topics：{topics}',
	},
	createGitLabRepositoryProgress: {
		en: 'Creating GitLab project {name} and publishing the local folder...',
		zh: '正在创建 GitLab 项目 {name} 并发布本地文件夹...',
	},
	createGitLabRepositoryPublishSuccess: {
		en: 'Created GitLab project {repository} and published the local folder contents.',
		zh: '已创建 GitLab 项目 {repository}，并发布本地文件夹内容。',
	},
	createGitLabRepositoryFailed: {
		en: 'Failed to create GitLab project: {message}',
		zh: '创建 GitLab 项目失败：{message}',
	},
	createGitLabRepositoryPublishFailed: {
		en: 'Created GitLab project {repository}, but publishing {folder} failed: {message}',
		zh: '已创建 GitLab 项目 {repository}，但发布 {folder} 失败：{message}',
	},
	createGitLabRepositoryLocalStateSyncFailed: {
		en: 'Created GitLab project {repository} and published {folder}, but failed to update local CSM module state: {message}',
		zh: '已创建 GitLab 项目 {repository} 并发布 {folder}，但同步本地 CSM 模块状态失败：{message}',
	},
	gitlabCreateRepoScopeRequired: {
		en: 'GitLab rejected project creation (403): creating a project and pushing requires a token with the "api" scope.',
		zh: 'GitLab 拒绝创建仓库 (403)：创建项目并推送需令牌勾选 api 权限。',
	},
	gitlabPushScopeRequired: {
		en: 'GitLab rejected pushing to {repository}: ensure your token includes the "api" or "write_repository" scope and the branch allows pushing.',
		zh: 'GitLab 拒绝向 {repository} 推送代码：请确认令牌勾选了 api（或 write_repository）权限且目标分支允许推送。',
	},
	publishCommitAuthorNamePrompt: {
		en: 'Git user.name is not configured. Enter the author name for the initial publish commit.',
		zh: '尚未配置 Git user.name。请输入首次发布提交的作者姓名。',
	},
	publishCommitAuthorNameRequired: {
		en: 'Author name is required to create the initial publish commit.',
		zh: '创建首次发布提交前必须提供作者姓名。',
	},
	publishCommitAuthorEmailPrompt: {
		en: 'Git user.email is not configured. Enter the author email for the initial publish commit.',
		zh: '尚未配置 Git user.email。请输入首次发布提交的作者邮箱。',
	},
	publishCommitAuthorEmailRequired: {
		en: 'Author email is required to create the initial publish commit.',
		zh: '创建首次发布提交前必须提供作者邮箱。',
	},
	publishCommitAuthorEmailInvalid: {
		en: 'Enter a valid email address.',
		zh: '请输入有效的邮箱地址。',
	},
	publishOriginConflict: {
		en: 'The local folder already points to a different origin remote.',
		zh: '该本地文件夹已经指向另一个 origin 远端仓库。',
	},
	publishFolderEmpty: {
		en: 'The local folder is empty. Add files before publishing.',
		zh: '本地文件夹为空。请先添加文件后再发布。',
	},
	noCachedReadmeAndNoSession: {
		en: 'No cached README and no GitHub session available.',
		zh: '没有缓存的 README，且当前没有可用的 GitHub 会话。',
	},
	readmePanelTitle: {
		en: 'README: {name}',
		zh: 'README：{name}',
	},
	selectRepositoryPlaceholder: {
		en: 'Select the repository to receive the selected CSM modules.',
		zh: '选择一个仓库来接收所选的 CSM 模块。',
	},
	configRecoveredFromSubmodules: {
		en: 'Recovered local CSM module config from existing git module folders at {configPath}.',
		zh: '已从现有 Git 模块目录恢复本地 CSM 模块配置：{configPath}。',
	},
	configRebuiltFromIncompatible: {
		en: 'The local CSM module config is incompatible with this version and was rebuilt. The previous config was backed up to {backupPath}.',
		zh: '本地 CSM 模块配置与当前版本不兼容，已自动重建。原配置已备份到 {backupPath}。',
	},
	submodulesAutoSyncedToConfig: {
		en: 'Auto-added {count} existing git module folder(s) to CSM module config: {configPath}.',
		zh: '已自动将 {count} 个现有 Git 模块目录添加到 CSM 模块配置：{configPath}。',
	},
	selectConfigToUpdatePlaceholder: {
		en: 'Multiple CSM module configs were found. Select one to update.',
		zh: '发现多个 CSM 模块配置。请选择一个进行更新。',
	},
	noLocalConfigFoundPrompt: {
		en: 'No local CSM module config was found. Initialize one for this repository?',
		zh: '未找到本地 CSM 模块配置。要为此仓库初始化一个吗？',
	},
	useDefaultRoot: {
		en: 'Use {root}/',
		zh: '使用 {root}/',
	},
	chooseDirectory: {
		en: 'Choose Directory',
		zh: '选择目录',
	},
	later: {
		en: 'Later',
		zh: '稍后',
	},
	directoryPrompt: {
		en: 'Enter a directory relative to the repository root for local CSM modules.',
		zh: '请输入相对于仓库根目录的本地 CSM 模块目录。',
	},
	invalidDirectory: {
		en: 'Invalid directory.',
		zh: '目录无效。',
	},
	configInitializedAt: {
		en: 'Initialized local CSM module config at {configPath}.',
		zh: '已初始化本地 CSM 模块配置：{configPath}。',
	},
	initializeAction: {
		en: 'Initialize',
		zh: '初始化',
	},
	unableToLoadReadmePreview: {
		en: 'Unable to load README preview.',
		zh: '无法加载 README 预览。',
	},
	chooseApplyMethodPlaceholder: {
		en: 'Choose how to apply the selected CSM modules.',
		zh: '选择应用所选 CSM 模块的方式。',
	},
	applyMethodSubmoduleLabel: {
		en: 'submodule',
		zh: '子模块',
	},
	applyMethodSubmoduleDescription: {
		en: 'Track each module as a Git submodule.',
		zh: '将每个模块作为 Git 子模块进行跟踪。',
	},
	applyMethodSubmoduleDetail: {
		en: 'Runs git submodule add + git submodule update for {count} selected module(s).',
		zh: '对所选的 {count} 个模块执行 git submodule add 和 git submodule update。',
	},
	applyMethodSubmoduleUnavailableLabel: {
		en: 'submodule (unavailable)',
		zh: '子模块（不可用）',
	},
	applyMethodSubmoduleUnavailablePrompt: {
		en: 'The current workspace folder is not a Git repository, so only copy mode is available and submodule mode cannot be used.',
		zh: '当前工作区文件夹不是 Git 仓库，因此只能使用 copy 模式，无法使用 submodule 模式。',
	},
	applyMethodCopyLabel: {
		en: 'copy',
		zh: '复制',
	},
	applyMethodCopyDescription: {
		en: 'Copy repository files without preserving .git metadata.',
		zh: '复制仓库文件，但不保留 .git 元数据。',
	},
	applyMethodCopyDetail: {
		en: 'Clones then copies files into the local module directory for {count} selected module(s).',
		zh: '先克隆，再把文件复制到本地模块目录，适用于所选的 {count} 个模块。',
	},
	applyMethodReleaseLabel: {
		en: 'GitHub Release',
		zh: 'GitHub Release',
	},
	applyMethodReleaseDescription: {
		en: 'Download the release assets from GitHub.',
		zh: '从 GitHub 下载 Release 附件。',
	},
	applyMethodReleaseDetail: {
		en: 'Downloads the assets of a chosen GitHub release into the local module directory.',
		zh: '把所选 GitHub Release 的附件下载到本地模块目录。',
	},
	applyMethodLocalLabel: {
		en: 'Local',
		zh: '本地',
	},
	loadingModules: {
		en: 'Loading modules...',
		zh: '正在加载模块...',
	},
	noCachedModulesTitle: {
		en: 'No cached modules yet',
		zh: '暂无缓存模块',
	},
	noCachedModulesBody: {
		en: 'No cached modules are available yet. Use Refresh to load the latest module list.',
		zh: '当前还没有可用的缓存模块。请点击刷新以加载最新模块列表。',
	},
	noRepositoriesFound: {
		en: 'No repositories with topic csm-modsets were found.',
		zh: '未找到带有 csm-modsets 主题的仓库。',
	},
	ownerLabel: {
		en: 'Owner',
		zh: '所有者',
	},
	noDescription: {
		en: '_No description_',
		zh: '_暂无描述_',
	},
	noRepositoryDescription: {
		en: 'No repository description provided.',
		zh: '此仓库未提供描述。',
	},
	topicsLabel: {
		en: 'Topics',
		zh: '主题',
	},
	topicsNone: {
		en: 'none',
		zh: '无',
	},
	visibilityLabel: {
		en: 'Visibility',
		zh: '可见性',
	},
	defaultBranchLabel: {
		en: 'Default branch',
		zh: '默认分支',
	},
	repositoryLabel: {
		en: 'Repository',
		zh: '仓库',
	},
	privateVisibility: {
		en: 'private',
		zh: '私有',
	},
	publicVisibility: {
		en: 'public',
		zh: '公开',
	},
	privateVisibilityTag: {
		en: '[PRI]',
		zh: '[私有]',
	},
	publicVisibilityTag: {
		en: '[PUB]',
		zh: '[公开]',
	},
	treeSignInLabel: {
		en: 'Sign in to GitHub',
		zh: '登录 GitHub',
	},
	treeTopicsLine: {
		en: '> {topicsLabel}: {topics} | {branchLabel}: {branch}',
		zh: '> {topicsLabel}：{topics} | {branchLabel}：{branch}',
	},
	treeSummaryLine: {
		en: '> {summaryLabel}: {summary}',
		zh: '> {summaryLabel}：{summary}',
	},
	summaryLabel: {
		en: 'summary',
		zh: '摘要',
	},
	branchLabel: {
		en: 'branch',
		zh: '分支',
	},
	searchModules: {
		en: 'Search modules',
		zh: '搜索模块',
	},
	clearSearch: {
		en: 'Clear search',
		zh: '清除搜索',
	},
	filterMenuType: {
		en: 'Type',
		zh: '类型',
	},
	filterMenuShow: {
		en: 'Show',
		zh: '显示',
	},
	filterMenuScope: {
		en: 'Scope',
		zh: '范围',
	},
	filterMenuOrder: {
		en: 'Order',
		zh: '顺序',
	},
	moduleScopeAll: {
		en: 'All',
		zh: '全部',
	},
	moduleScopeWorkspace: {
		en: 'Workspace',
		zh: '工作区',
	},
	moduleScopeCatalog: {
		en: 'Catalog',
		zh: '目录',
	},
	scopeToolbarLabel: {
		en: 'Switch module scope',
		zh: '切换模块范围',
	},
	includeAppliedModules: {
		en: 'Include applied modules',
		zh: '包含已应用模块',
	},
	applySelected: {
		en: 'Apply Selected',
		zh: '应用所选项',
	},
	signIn: {
		en: 'Sign in',
		zh: '登录',
	},
	rootLabel: {
		en: 'Root',
		zh: '根目录',
	},
	workspaceModulesTitle: {
		en: 'Workspace Modules',
		zh: '工作区模块',
	},
	workspaceModulesSummary: {
		en: '{managed} managed | {unmanaged} unmanaged',
		zh: '已管理 {managed} 个 | 未管理 {unmanaged} 个',
	},
	workspaceManagedSectionTitle: {
		en: 'Managed folders',
		zh: '已管理文件夹',
	},
	workspaceUnmanagedSectionTitle: {
		en: 'Unmanaged folders',
		zh: '未管理文件夹',
	},
	workspaceModulesEmptyTitle: {
		en: 'No module candidates found under {root}/',
		zh: '在 {root}/ 下未发现模块候选目录',
	},
	workspaceModulesEmptyBody: {
		en: 'This workspace does not currently contain detectable module candidate folders in the configured local module root.',
		zh: '当前工作区在已配置的本地模块根目录下还没有可识别的模块候选目录。',
	},
	managedBadge: {
		en: 'Managed',
		zh: '已管理',
	},
	lockedBadge: {
		en: 'Locked',
		zh: '已锁定',
	},
	unlockedBadge: {
		en: 'Unlocked',
		zh: '已解锁',
	},
	unmanagedBadge: {
		en: 'Unmanaged',
		zh: '未管理',
	},
	localBadge: {
		en: 'Local',
		zh: '本地',
	},
	localFolderPathLabel: {
		en: 'Path: {path}',
		zh: '路径：{path}',
	},
	localUnmanagedSummary: {
		en: 'This folder exists under the current local module root but is not recorded in the CSM module config.',
		zh: '该文件夹位于当前本地模块根目录下，但尚未记录到 CSM 模块配置中。',
	},
	localModuleSummary: {
		en: 'This folder is recorded as a local module and is not reused from GitHub.',
		zh: '该文件夹已记录为本地模块，不从 GitHub 复用。',
	},
	recordLocalModule: {
		en: 'Record as Local Module',
		zh: '记录为本地模块',
	},
	recordLocalModuleDescription: {
		en: 'Record this folder as a local module that is not reused from GitHub.',
		zh: '将该文件夹记录为不从 GitHub 复用的本地模块。',
	},
	removeLocalModuleRecord: {
		en: 'Remove Record',
		zh: '移除记录',
	},
	removeLocalModuleRecordConfirmation: {
		en: 'Remove the local module record for {name}? The folder contents will be kept on disk.',
		zh: '移除本地模块 {name} 的记录？文件夹内容将保留在磁盘上。',
	},
	removeLocalModuleRecordSuccess: {
		en: 'Removed local module record for {name}.',
		zh: '已移除本地模块 {name} 的记录。',
	},
	removeLocalModuleRecordFailed: {
		en: 'Failed to remove local module record: {message}',
		zh: '移除本地模块记录失败：{message}',
	},
	recordLocalModuleSuccess: {
		en: 'Recorded {name} as a local module.',
		zh: '已将 {name} 记录为本地模块。',
	},
	recordLocalModuleFailed: {
		en: 'Failed to record local module: {message}',
		zh: '记录本地模块失败：{message}',
	},
	recordLocalModuleConflict: {
		en: 'The folder {path} is already recorded as a module.',
		zh: '文件夹 {path} 已记录为模块。',
	},
	recordLocalModuleNeedsInit: {
		en: 'Initialize local CSM module management before recording a local module.',
		zh: '请先初始化本地 CSM 模块管理，再记录本地模块。',
	},
	openWorkspaceBeforeRecordLocalModule: {
		en: 'Open a workspace before recording a local module.',
		zh: '请先打开工作区，再记录本地模块。',
	},
	openWorkspaceBeforeRemoveLocalModuleRecord: {
		en: 'Open a workspace before removing a local module record.',
		zh: '请先打开工作区，再移除本地模块记录。',
	},
	signInToCreateRepositoryHint: {
		en: 'Sign in to GitHub or GitLab to create an online repository for this folder.',
		zh: '登录 GitHub 或 GitLab 后即可为该文件夹创建在线仓库。',
	},
	refreshCatalogToLinkRepositoryHint: {
		en: 'Click Link Online Repo to load the module catalog first if it is not ready yet.',
		zh: '如果模块目录还没就绪，点击“关联在线仓库”会先自动加载。',
	},
	createGithubRepository: {
		en: 'Create GitHub Repo',
		zh: '创建 GitHub 仓库',
	},
	createOnlineRepository: {
		en: 'Create Online Repo',
		zh: '创建在线仓库',
	},
	linkGithubRepository: {
		en: 'Link Online Repo',
		zh: '关联在线仓库',
	},
	catalogScopePublicLoggedOut: {
		en: 'Loaded {count} public module(s). Sign in to see private modules.',
		zh: '已加载 {count} 个公开模块。登录后可查看私有模块。',
	},
	catalogScopeSignedInPublicOnly: {
		en: 'Loaded {count} public module(s).',
		zh: '已加载 {count} 个公开模块。',
	},
	catalogScopeSignedInWithPrivate: {
		en: 'Loaded {count} module(s), including private.',
		zh: '已加载 {count} 个模块（含私有）。',
	},
	tipTitle: {
		en: 'Tip',
		zh: '提示',
	},
	tipBody: {
		en: 'Use the checkboxes to build a selection, then apply modules from the toolbar or open individual README files from each card.',
		zh: '使用复选框建立选择，然后可从工具栏应用模块，或从每张卡片打开对应的 README。',
	},
	applyNamespacePlaceholder: {
		en: 'Choose where to place the selected modules under the local module root.',
		zh: '选择要在本地模块根目录下放置所选模块的位置。',
	},
	applyNamespaceRootOption: {
		en: 'Use {root}/ directly',
		zh: '直接使用 {root}/',
	},
	applyNamespaceRootDetail: {
		en: 'Modules will be placed directly under {root}/<module-name>.',
		zh: '模块将直接放置到 {root}/<module-name>。',
	},
	applyNamespacePathDetail: {
		en: 'Target namespace path: {path}',
		zh: '目标命名空间路径：{path}',
	},
	applyNamespaceManualInput: {
		en: 'Enter a new namespace path...',
		zh: '输入新的命名空间路径...',
	},
	applyNamespaceManualInputDetail: {
		en: 'Create or use a custom path under the module root (for example: HAL/niDMM).',
		zh: '在模块根目录下创建或使用自定义路径（例如：HAL/niDMM）。',
	},
	applyNamespaceInputPrompt: {
		en: 'Enter a namespace path relative to {root}/ (leave empty to use root directly).',
		zh: '请输入相对于 {root}/ 的命名空间路径（留空表示直接使用根目录）。',
	},
	applyNamespaceCreateConfirm: {
		en: 'Namespace path {path} does not exist yet. Create it now?',
		zh: '命名空间路径 {path} 尚不存在。要立即创建吗？',
	},
	applyNamespaceCreateAction: {
		en: 'Create Namespace',
		zh: '创建命名空间',
	},
	applyNamespaceTip: {
		en: 'Tip: created namespace path {path}. You can reuse it next time from the namespace selector.',
		zh: '提示：已创建命名空间路径 {path}。下次可在命名空间选择器中直接复用。',
	},
	dismissTip: {
		en: 'Dismiss tip',
		zh: '关闭提示',
	},
	workspaceHintTitle: {
		en: 'Workspace hint',
		zh: '工作区提示',
	},
	workspaceHintBody: {
		en: 'Detected an existing csm/ layout and LabVIEW project files in the current repository.',
		zh: '检测到当前仓库中已存在 csm/ 目录结构和 LabVIEW 项目文件。',
	},
	toolbarMetaShown: {
		en: '{filtered} of {total} shown',
		zh: '显示 {filtered}/{total} 个',
	},
	toolbarMetaWorkspace: {
		en: '{total} workspace',
		zh: '{total} 个工作区项',
	},
	toolbarMetaCatalog: {
		en: '{total} catalog',
		zh: '{total} 个目录项',
	},
	toolbarMetaMixed: {
		en: '{workspace} workspace | {catalog} catalog',
		zh: '{workspace} 个工作区项 | {catalog} 个目录项',
	},
	toolbarMeta: {
		en: '{applied} applied | {visibility} | {selected} selected',
		zh: '已应用 {applied} 个 | {visibility} | 已选 {selected} 个',
	},
	sortFieldName: {
		en: 'Name',
		zh: '名称',
	},
	sortFieldOwner: {
		en: 'Owner',
		zh: '所有者',
	},
	sortFieldUpdated: {
		en: 'Updated',
		zh: '更新时间',
	},
	sortFieldApplied: {
		en: 'Applied Status',
		zh: '应用状态',
	},
	sortDirectionAsc: {
		en: 'Ascending',
		zh: '升序',
	},
	sortDirectionDesc: {
		en: 'Descending',
		zh: '降序',
	},
	filterAndSortTitle: {
		en: 'Filter and sort modules. Current: {field}, {direction}.',
		zh: '筛选并排序模块。当前：{field}，{direction}。',
	},
	sortOldestFirst: {
		en: 'Sort by oldest first',
		zh: '按最早更新时间优先排序',
	},
	sortNewestFirst: {
		en: 'Sort by newest first',
		zh: '按最近更新时间优先排序',
	},
	sortUnappliedFirst: {
		en: 'Sort by unapplied modules first',
		zh: '按未应用模块优先排序',
	},
	sortAppliedFirst: {
		en: 'Sort by applied modules first',
		zh: '按已应用模块优先排序',
	},
	sortOwnerAsc: {
		en: 'Sort owner A to Z',
		zh: '按所有者从 A 到 Z 排序',
	},
	sortOwnerDesc: {
		en: 'Sort owner Z to A',
		zh: '按所有者从 Z 到 A 排序',
	},
	sortNameAsc: {
		en: 'Sort name A to Z',
		zh: '按名称从 A 到 Z 排序',
	},
	sortNameDesc: {
		en: 'Sort name Z to A',
		zh: '按名称从 Z 到 A 排序',
	},
	emptySignInTitle: {
		en: 'Sign in to GitHub',
		zh: '登录 GitHub',
	},
	connectGitHub: {
		en: 'Connect GitHub',
		zh: '连接 GitHub',
	},
	unableToLoadModulesTitle: {
		en: 'Unable to load modules',
		zh: '无法加载模块',
	},
	noModulesFoundTitle: {
		en: 'No modules found',
		zh: '未找到模块',
	},
	refreshingCatalogTitle: {
		en: 'Refreshing module catalog',
		zh: '正在刷新模块目录',
	},
	catalogRefreshFailedTitle: {
		en: 'Catalog refresh failed',
		zh: '模块目录刷新失败',
	},
	offlineModeTitle: {
		en: 'Cached list',
		zh: '缓存列表',
	},
	offlineModeBody: {
		en: 'Showing cached modules. Use Refresh to update the catalog.',
		zh: '当前显示缓存模块。点击刷新即可更新目录。',
	},
	lastRefreshDescription: {
		en: 'Updated {relative}',
		zh: '更新于{relative}',
	},
	lastRefreshNever: {
		en: 'Never refreshed',
		zh: '从未刷新',
	},
	hiddenModulesTitle: {
		en: '{count} more module(s) hidden',
		zh: '还有 {count} 个模块未显示',
	},
	hiddenModulesBody: {
		en: 'Use search to narrow the list, or load more below.',
		zh: '可通过搜索缩小列表范围，或在下方继续加载更多。',
	},
	showMore: {
		en: 'Show {count} more',
		zh: '再显示 {count} 个',
	},
	filterNoMatchesTitle: {
		en: 'No modules match this filter',
		zh: '没有模块匹配当前筛选条件',
	},
	filterNoMatchesBody: {
		en: 'Try another keyword or adjust the current filters to see the full catalog again.',
		zh: '请尝试其他关键词，或调整当前筛选条件以重新查看完整目录。',
	},
	clearFilter: {
		en: 'Clear Filter',
		zh: '清除筛选',
	},
	recordedForWorkspace: {
		en: 'Already recorded for {workspace}.',
		zh: '已记录到 {workspace}。',
	},
	recordedUnderRoot: {
		en: 'Already recorded for {workspace} under {root}/.',
		zh: '已记录到 {workspace} 的 {root}/ 下。',
	},
	staleDirectoryMissing: {
		en: 'stale: directory missing',
		zh: '已失效：目录缺失',
	},
	toggleReadmePreviewAria: {
		en: 'Toggle README preview for {name}',
		zh: '切换 {name} 的 README 预览',
	},
	appliedBadge: {
		en: 'Applied',
		zh: '已应用',
	},
	selectModule: {
		en: 'Select module',
		zh: '选择模块',
	},
	selectNamedModule: {
		en: 'Select {name}',
		zh: '选择 {name}',
	},
	openReadme: {
		en: 'Open README',
		zh: '打开 README',
	},
	openOnGitHub: {
		en: 'Open on GitHub',
		zh: '在 GitHub 中打开',
	},
	openFolder: {
		en: 'Open Folder',
		zh: '打开目录',
	},
	starRepository: {
		en: 'Star repository',
		zh: 'Star 仓库',
	},
	unstarRepository: {
		en: 'Unstar repository',
		zh: '取消 Star',
	},
	loadingStarStatus: {
		en: 'Loading star status',
		zh: '正在加载 Star 状态',
	},
	unstarAction: {
		en: 'Unstar',
		zh: '取消 Star',
	},
	unstarConfirmation: {
		en: 'Remove your star from {name}?',
		zh: '确认取消对 {name} 的 Star 吗？',
	},
	starUpdateFailed: {
		en: 'Failed to update the star for {name}: {message}',
		zh: '更新 {name} 的 Star 状态失败：{message}',
	},
	branchBadge: {
		en: 'Branch: {branch}',
		zh: '分支：{branch}',
	},
	remoteHasNewCommits: {
		en: 'Remote has new commits',
		zh: '远端有新提交',
	},
	readmePreviewTitle: {
		en: 'README Preview',
		zh: 'README 预览',
	},
	// ------------------------------------------------------------------
	// 徽章悬浮提示（issue #92 / #93）
	// ------------------------------------------------------------------
	badgeTooltipLvVersion: {
		en: 'LabVIEW development version detected for this module.',
		zh: '该模块检测到的 LabVIEW 开发版本。',
	},
	badgeTooltipManaged: {
		en: 'This module is tracked by the CSM module config and can be updated or removed.',
		zh: '该模块已被 CSM 模块配置管理，可更新或移除。',
	},
	badgeTooltipLocked: {
		en: 'Module files are locked to read-only to prevent accidental edits.',
		zh: '模块文件已锁定为只读，防止误修改。',
	},
	badgeTooltipUnlocked: {
		en: 'Module files are not locked.',
		zh: '模块文件未锁定。',
	},
	badgeTooltipMethodSubmodule: {
		en: 'Introduced as a Git submodule.',
		zh: '以 Git 子模块方式引入。',
	},
	badgeTooltipMethodCopy: {
		en: 'Introduced by copying repository contents.',
		zh: '以复制仓库内容的方式引入。',
	},
	badgeTooltipMethodRelease: {
		en: 'Introduced by downloading a GitHub Release.',
		zh: '以下载 GitHub Release 的方式引入。',
	},
	badgeTooltipMethodLocal: {
		en: 'Recorded as a local module without a GitHub source.',
		zh: '记录为本地模块，无 GitHub 来源。',
	},
	badgeTooltipPrivate: {
		en: 'Private repository, visible only to authorized users.',
		zh: '私有仓库，仅授权用户可见。',
	},
	badgeTooltipStale: {
		en: 'The directory recorded in the config no longer exists on disk.',
		zh: '配置记录的目录在磁盘上已不存在。',
	},
	badgeTooltipRemoteAhead: {
		en: 'The remote branch has new commits that are not applied locally.',
		zh: '远端分支有新提交，尚未应用到本地。',
	},
	badgeTooltipApplied: {
		en: 'This module is applied to the current workspace.',
		zh: '该模块已应用到当前工作区。',
	},
	badgeTooltipUnmanaged: {
		en: 'This folder is not yet tracked by the CSM module config.',
		zh: '该文件夹尚未被 CSM 模块配置管理。',
	},
	badgeTooltipLocal: {
		en: 'Local module, not reused from GitHub.',
		zh: '本地模块，不从 GitHub 复用。',
	},
	badgeTooltipBranch: {
		en: 'The tracked branch of this module.',
		zh: '该模块跟踪的分支。',
	},
	// 版本徽章悬浮提示（issue #93）：第一行版本来源，第二行 短SHA · 提交信息 · 相对日期
	versionKindLabelTag: {
		en: 'Tag: {ref}',
		zh: '标签：{ref}',
	},
	versionKindLabelRelease: {
		en: 'Release: {ref}',
		zh: '发布：{ref}',
	},
	versionKindLabelBranch: {
		en: 'Tracked branch: {ref}',
		zh: '跟踪分支：{ref}',
	},
	versionKindLabelCommit: {
		en: 'Commit',
		zh: '提交',
	},
	versionTooltipNoInfo: {
		en: 'No commit information cached.',
		zh: '暂无提交信息缓存。',
	},
	// 固定版本子模块一致性恢复（issue #96）
	fixedVersionDivergencePrompt: {
		en: 'The local state of {count} module(s) differs from the version recorded in the config:\n{details}\n\nFollow Local Config: restore the local submodule to the recorded version (may fetch from the network).\nFollow Submodule Version: update the config record to the local submodule version (switches to branch tracking, no more prompts).',
		zh: '{count} 个模块的本地状态与配置记录的版本不一致：\n{details}\n\n跟随本地配置文件：将本地 submodule 恢复到配置记录的版本（可能需要联网）。\n跟随 git submodule 版本：将配置记录更新为本地 submodule 的实际版本（切换为分支跟踪，之后不再提示）。',
	},
	recommendationFollowLocal: {
		en: 'Recommended: follow submodule — the local HEAD is ahead of the recorded commit, likely updated by local git operations',
		zh: '推荐：跟随 git submodule 版本 —— 本地 HEAD 领先配置记录的提交，疑似本地 git 操作更新',
	},
	recommendationRestore: {
		en: 'Recommended: follow local config — the local HEAD is not ahead of the recorded commit; keep the pinned version',
		zh: '推荐：跟随本地配置文件 —— 本地 HEAD 未领先配置记录的提交，保持固定版本',
	},
	followConfigVersion: {
		en: 'Follow Local Config',
		zh: '跟随本地配置文件',
	},
	followSubmoduleVersion: {
		en: 'Follow Submodule Version',
		zh: '跟随 git submodule 版本',
	},
	cancelAction: {
		en: 'Cancel',
		zh: '取消',
	},
	followLocalSuccess: {
		en: 'Updated {count} module(s) to follow the local HEAD.',
		zh: '已让 {count} 个模块跟随本地 HEAD。',
	},
	followLocalFailed: {
		en: 'Failed to follow the local version for {name}: {message}',
		zh: '让 {name} 跟随本地版本失败：{message}',
	},
	restoreFixedVersionSuccess: {
		en: 'Restored {count} module(s) to the recorded version.',
		zh: '已将 {count} 个模块恢复到配置记录的版本。',
	},
	restoreFixedVersionFailed: {
		en: 'Failed to restore {name}: {message}',
		zh: '恢复 {name} 失败：{message}',
	},
	// 刷新模式三：根据本地 submodule 情况更新配置文件（issue #96）
	refreshSyncSubmodulesLabel: {
		en: 'Update Config from Local Submodules',
		zh: '根据本地 submodule 更新配置文件',
	},
	refreshSyncSubmodulesDetail: {
		en: 'Scan local submodules and update the config to match their actual versions (local only, no network)',
		zh: '扫描本地 submodule，将配置文件更新为与本地实际版本一致（纯本地，不联网）',
	},
	refreshSyncSubmodulesDone: {
		en: 'Config updated from local submodules: {added} added, {followed} following the local HEAD.',
		zh: '已根据本地 submodule 更新配置：新增 {added} 个，跟随本地 {followed} 个。',
	},
	refreshSyncSubmodulesFailed: {
		en: 'Failed to update config from local submodules: {message}',
		zh: '根据本地 submodule 更新配置失败：{message}',
	},
	// ------------------------------------------------------------------
	// 输入校验 / 底层错误消息本地化（供 userFacingErrors 映射与 InputBox 校验）
	// ------------------------------------------------------------------
	relativeDirectoryRequired: {
		en: 'A relative directory is required.',
		zh: '请输入相对目录。',
	},
	directoryMustBeRelative: {
		en: 'Use a directory relative to the repository root.',
		zh: '请输入相对于仓库根目录的路径。',
	},
	directoryCannotBeRoot: {
		en: 'The directory cannot be the repository root.',
		zh: '目录不能是仓库根目录。',
	},
	directoryInsideRoot: {
		en: 'The directory must stay inside the repository root.',
		zh: '目录必须位于仓库根目录内。',
	},
	namespaceRelativeRequired: {
		en: 'Use a namespace path relative to the module root.',
		zh: '请输入相对于模块根目录的命名空间路径。',
	},
	namespaceInsideRoot: {
		en: 'The namespace path must stay inside the module root.',
		zh: '命名空间路径必须位于模块根目录内。',
	},
	localFolderNotDirectory: {
		en: 'Local folder is not a directory: {folder}',
		zh: '本地文件夹不是目录：{folder}',
	},
	publishedFolderNotDirectory: {
		en: 'Published folder is not a directory: {path}',
		zh: '待发布的文件夹不是目录：{path}',
	},
	releaseRequiredToSwitchToRelease: {
		en: 'A release must be selected to switch to release mode.',
		zh: '切换到 Release 模式前必须选择一个 Release。',
	},
	gitRepoRootRequiredToConvert: {
		en: 'Git repository root is required to convert a module to {method} mode.',
		zh: '将模块转换为 {method} 模式需要 Git 仓库根目录。',
	},
	targetPathInsideRoot: {
		en: 'Target path must stay inside the repository root.',
		zh: '目标路径必须位于仓库根目录内。',
	},
	convertedModuleTargetMissing: {
		en: 'Converted module target is missing or is not a directory after switching to {method} mode.',
		zh: '切换到 {method} 模式后，转换后的模块目标不存在或不是目录。',
	},
	lockStateUpdateFailed: {
		en: 'Failed to update lock state for {count} path(s).',
		zh: '更新 {count} 个路径的锁定状态失败。',
	},
	unableToDetermineLockedRevision: {
		en: 'Unable to determine the locked revision for {path}.',
		zh: '无法确定 {path} 的锁定版本。',
	},
	missingTagReference: {
		en: 'Missing tag reference for {kind} update.',
		zh: '更新缺少 {kind} 标签引用。',
	},
	missingCommitReference: {
		en: 'Missing commit reference for commit update.',
		zh: '提交更新缺少提交引用。',
	},
	releaseAssetDownloadFailed: {
		en: 'Failed to download release asset {name}: HTTP {status}',
		zh: '下载 Release 附件 {name} 失败：HTTP {status}',
	},
	releaseAssetDownloadMissing: {
		en: 'Downloaded release asset is missing: {name}',
		zh: '下载的 Release 附件缺失：{name}',
	},
	unableToDetermineLatestRevision: {
		en: 'Unable to determine the latest revision for branch {branch}.',
		zh: '无法确定分支 {branch} 的最新版本。',
	},
	unknownCommandFailure: {
		en: 'Unknown command failure.',
		zh: '未知命令失败。',
	},
	publishInitialCommitMessage: {
		en: 'Initial publish of {folder}',
		zh: '发布 {folder} 的初始提交',
	},
	applyNamespaceInputPlaceholder: {
		en: 'HAL/niDMM',
		zh: 'HAL/niDMM',
	},
} as const;

export type ModuleManagerMessageKey = keyof typeof messages;

export function t(key: ModuleManagerMessageKey, params?: Record<string, string | number | boolean>): string {
	return localizeBundle(messages, key, params);
}

export function getHtmlLang(): string {
	return getHtmlLangValue();
}

export function getApplyMethodLabel(method: ModuleApplyMethod, provider: 'github' | 'gitlab' = 'github'): string {
	if (method === 'copy') {
		return t('applyMethodCopyLabel');
	}
	if (method === 'release') {
		return provider === 'gitlab' ? t('applyMethodGitLabReleaseLabel') : t('applyMethodReleaseLabel');
	}
	if (method === 'local') {
		return t('applyMethodLocalLabel');
	}
	return t('applyMethodSubmoduleLabel');
}

/**
 * 将 ISO 日期字符串格式化为相对时间（如 "2天前"）。
 * 解析失败或为空时返回空字符串。
 */
export function formatRelativeDate(isoDate: string | undefined): string {
	if (!isoDate) {
		return '';
	}
	const parsed = new Date(isoDate);
	if (Number.isNaN(parsed.getTime())) {
		return '';
	}
	const diffMs = Date.now() - parsed.getTime();
	const minutes = Math.floor(diffMs / 60000);
	if (minutes < 1) {
		return t('relativeJustNow');
	}
	const hours = Math.floor(minutes / 60);
	if (hours < 1) {
		return t('relativeMinutes', { count: minutes });
	}
	const days = Math.floor(hours / 24);
	if (days < 1) {
		return t('relativeHours', { count: hours });
	}
	const months = Math.floor(days / 30);
	if (months < 1) {
		return t('relativeDays', { count: days });
	}
	const years = Math.floor(days / 365);
	if (years < 1) {
		return t('relativeMonths', { count: months });
	}
	return t('relativeYears', { count: years });
}

export function getVisibilityLabel(visibility: 'private' | 'public' | 'internal'): string {
	if (visibility === 'internal') {
		return t('internalVisibility');
	}
	return visibility === 'private' ? t('privateVisibility') : t('publicVisibility');
}

export function getVisibilityTag(visibility: 'private' | 'public'): string {
	return visibility === 'private' ? t('privateVisibilityTag') : t('publicVisibilityTag');
}