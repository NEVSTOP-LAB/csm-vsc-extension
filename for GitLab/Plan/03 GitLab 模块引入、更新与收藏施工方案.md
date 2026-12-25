# 03 GitLab 模块引入、更新与收藏施工方案

> [!NOTE]
> 待评审。承接 [01 登录阶段](01%20GitLab%20登录施工方案.md) 与 [02 在线目录与 README 阶段](02%20GitLab%20在线目录与%20README%20施工方案.md)。本阶段打通 GitLab 模块的 **Star 收藏、勾选与单选应用（`submodule / copy / GitLab Release`）、版本选择与更新、三种引入方式互转、远端新提交检测及本地未管理目录关联在线仓库**；原型见 [03 整体效果与差量原型](../prototype/03%20GitLab%20模块引入、更新与收藏差量原型.md)。

## 1. 交付范围与 UI 对齐基线

- **GitLab 目录卡全面激活（`UI-03-00`、`UI-03-01`、`UI-03-03`、`UI-03-04`）**：
  - 解除 02 阶段对 GitLab 目录卡右上角「勾选框」与「星标」按钮的置灰禁用；支持单选/多选（含跨 GitHub + GitLab 混合批量勾选应用）与点击切换星标状态。
  - 右键菜单与 GitHub 目录卡 100% 对齐：完整开放 `应用到工作区`、`更新已应用模块`、`从工作区移除`、`在 GitLab 中打开`、`打开 README`、`收藏 / 取消收藏`、`选择模块 / 清除选择`。
- **工作区双源并存与生命周期对等（`UI-03-02`）**：
  - 工作区已管理模块区同屏支持 GitHub 与 GitLab 模块并存，按每张卡片自身 `source` URL 独立路由更新、切换引入方式、移除、版本提交信息回填、branch 子模块 `远端有新提交` 检测及固定版本（commit/tag/release）子模块一致性恢复。
  - 不升级 `csm-modules.yaml` 的 `CONFIG_VERSION`，`owner` 原生存储多级子组路径（如 `hw-team/devices/sensors`），`key` 生成 `hw-team_devices_sensors__sensor-driver`，对现有 GitHub 配置零迁移。
- **引入方式、版本选择与 GitLab Release（`UI-03-05`、`UI-03-06`）**：
  - 应用单个 GitLab 模块或切换已管理 GitLab 模块的引入方式时，第三项动态显示 **`GitLab Release`**（GitHub 模块保持 `GitHub Release`；跨平台多选批量应用时本来就不展示单模块 Release 项）。
  - 单选应用 `submodule / copy` 与执行 `更新` 时，复用现有两步版本选择器（`使用默认分支或更新到最新` / `提交记录` / `标签` / `分支`）。
- **本地未管理目录「关联在线仓库」（`UI-03-07`、`UI-03-08`）**：
  - 点击未管理卡片的「关联在线仓库」时，候选列表合并展示当前已加载的 GitHub 与 GitLab 模块，描述栏明确标注平台与可见性（如 `GitLab · 内部`、`GitLab · 私有`、`GitHub · 公开`），关联后自动使用对应平台的远程分支解析与凭据。
- **PAT 权限梯度与精准提示（`UI-03-09`、`UI-03-10`）**：
  - GitLab 权限模型中：`read_api` 仅覆盖 REST API 读取；HTTP Git 克隆/拉取需 `read_repository`（或 `api`）；Star/取消 Star（`POST`）需 `api`。
  - 登录输入框提示升级为推荐勾选 `api`（或只读引入勾选 `read_api, read_repository`）；当持低权限令牌执行克隆或点击星标遇到 `403` / Git 鉴权失败时，精准提示缺失的权限项并提供「管理登录」按钮；应用模块后的自动 Star（`autoStarModuleRepo`）对缺少 `api` 权限的 `403` 静默降级不阻断主流程，且应用 GitLab 模块绝不跨平台触发 GitHub 的 `autoStarCsmCore`。

## 2. 架构与模块改动清单

| 文件路径 | 变更内容 |
| --- | --- |
| `src/modules/gitlabCatalogService.ts` | 扩展 GitLab API v4 方法：批量拉取已 Star 模块集（`GET /projects?starred=true&topic=csm-modsets`）、切换星标（`POST /projects/:id/star` 与 `unstar`，兼容重复操作返回 `304`）、分支列表（`repository/branches`）、标签列表（`repository/tags`）、提交列表与单次提交详情（`repository/commits`）、Release 列表（`GET /projects/:id/releases`，读取 `assets.links` 并忽略源码包）及受控 Release 附件下载。 |
| `src/modules/gitService.ts` | 扩展 `GitAuthContext`（支持传入平台类型与允许的同源 `baseUrl`）：GitHub 继续仅对 `https://github.com/` 注入 `CSM_GIT_USERNAME = 'x-access-token'`；GitLab 仅在目标 `repoUrl` 严格匹配当前已确认实例 `baseUrl`（含本地已确认 `http://` 端口/子路径或 `https://gitlab.com`）时注入 `CSM_GIT_USERNAME = 'oauth2'` 与 PAT；异源 URL 绝不附带凭据；SSH URL 原样透传系统 SSH。 |
| `src/modules/versionService.ts` | 支持按目标仓库归属路由版本查询：GitLab 模块优先调 `GitLabCatalogService` 的分支/标签/提交/Release 接口，失败时对分支/标签/提交复用带 GitLab 同源凭据的 Git CLI（`git ls-remote` / 临时 `fetch`）兜底。 |
| `src/modules/workspaceModuleService.ts` | 1. 升级 `parseRepositoryCoordinates`：若匹配已配置的 GitLab `baseUrl`（含子路径），先剥离 `baseUrl` 再拆解多级子组 `owner = group/sub` 与 `name = repo`；同时兼容标准 HTTP(S) 多段路径与 `git@host:group/sub/repo.git` / `ssh://`。<br>2. `downloadReleaseAssets` 支持按平台路由：GitLab Release 附件将容器内部同项目链接对齐至已确认 `baseUrl`，手动处理重定向（同源保留 `PRIVATE-TOKEN` 且本地 HTTP 走私网 DNS 校验，跨域重定向自动剥离鉴权头）。 |
| `src/modules/moduleManagerController.ts` | 开放 GitLab 模块的勾选、单选/多选应用、更新、切换引入方式、移除、Star 切换、关联在线仓库、提交信息缓存回填与 `远端有新提交` 检测；按模块归属分别获取 GitHub Token 或同源 GitLab PAT。 |
| `src/modules/moduleSidebarHtml.ts` / `package.json` | 移除 GitLab 目录卡勾选框与星标的强制禁用，统一 `webviewSection: 'moduleCard'` 并附带 `providerSignedIn` 上下文使右键菜单与星标显隐完全对称；本地已管理 GitLab 卡片悬浮提示与徽章（含 `内部`）完整对齐。 |
| `src/modules/gitlabLogin.ts` / `src/i18n/messages.ts` | 新增 `GitLab Release`、关联仓库平台标识及 GitLab 克隆/Star 权限不足的中英文词条，更新登录令牌输入框推荐权限说明。 |

## 3. 施工顺序

1. **Git CLI 同源鉴权与多级子组坐标底座**
   - 改造 `gitService.ts` 与 `workspaceModuleService.ts` 的坐标解析，先用单元测试锁死 GitHub 单层坐标零回归、GitLab 端口/子路径/多级子组/SSH 坐标解析，以及同源本地 `http://` 注入 `oauth2` + 异源拒绝注入的安全边界。
2. **GitLab Star、版本与 Release API 适配**
   - 在 `gitlabCatalogService.ts` 与 `versionService.ts` 实现星标批量映射与切换、分支/标签/提交/Release 查询，以及 NAS 容器端口对齐与重定向安全的附件下载器。
3. **控制器全流程接线与侧边栏解禁**
   - 在 `moduleManagerController.ts`、`moduleSidebarHtml.ts`、`package.json` 中打通勾选应用（支持双源混选批量应用）、单选版本/Release 应用、更新、三种方式互转、关联仓库、远端新提交检测与 Star 交互。
4. **自动化测试、打包与验收手册**
   - 补充覆盖上述全部链路的自动化测试，确保 `tsc`、`eslint` 与全量测试通过；隔离实装校验后替换 `for GitLab\build` 下的唯一最新 VSIX，并输出 `03` 人工验收手册。

## 4. 验收安排（NAS 私有 GitLab 实机）

> [!IMPORTANT]
> 实机验收仅针对 **NAS 私有 GitLab（本地 HTTP）**；GitLab.com（HTTPS）通过本地 Mock 覆盖自动化契约，实机状态在手册中单列为「待验证」。建议在 NAS 准备一个勾选 `api` 权限的短期测试 PAT（覆盖克隆、API 读取与 Star 写操作）。

| 验收面 | 通过条件 |
| --- | --- |
| Star 收藏与卡片菜单 | 目录刷新后准确反映 NAS 项目的已收藏状态；点击星标与右键菜单可收藏/取消收藏；仅含只读权限时给出 `api` 权限提示而不崩溃。 |
| `submodule` 与 `copy` 引入 | 支持单选（选默认分支 / 指定分支 / 标签 / 提交）与多选（含 GitHub + NAS GitLab 同时勾选）引入到工作区；`csm-modules.yaml` 正确记录多级子组 `owner` 与 `source`，文件默认锁定只读。 |
| `GitLab Release` 与方式互转 | 选择 `GitLab Release` 可列出 Release 并下载解压 `assets.links` 附件（含 NAS 端口对齐）；支持已管理 GitLab 模块在 `submodule`、`copy`、`GitLab Release` 三者间互相切换。 |
| 更新、一致性恢复与关联仓库 | 已管理 GitLab 模块可更新到最新或回退指定版本；远端有新提交时显示徽章；外部 checkout 固定版本子模块时触发一致性恢复弹窗；本地未管理目录可关联到已加载的 NAS GitLab 模块。 |
| GitHub 与混合工作区回归 | 同一工作区同时管理 GitHub 模块与 NAS GitLab 模块时，各自更新、切换、移除与刷新互不干扰，现有单元测试全绿。 |

参考：[Access token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/)、[Project releases API](https://docs.gitlab.com/api/releases/)、[Repositories / Commits / Tags API](https://docs.gitlab.com/api/repositories/)。
