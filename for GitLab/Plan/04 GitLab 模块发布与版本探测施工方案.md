# 04 GitLab 模块发布与版本探测施工方案

> [!NOTE]
> 已完成施工并通过自动化测试。承接 [01 登录阶段](01%20GitLab%20登录施工方案.md)、[02 在线目录与 README 阶段](02%20GitLab%20在线目录与%20README%20施工方案.md) 与 [03 引入、更新与收藏阶段](03%20GitLab%20模块引入、更新与收藏施工方案.md)。本阶段为 GitLab 对齐收官阶段，打通 **GitLab 在线模块 LabVIEW 版本标签后台探测** 与 **本地未管理目录 / `local` 模块一键创建 GitLab 仓库并发布**；差量原型见 [04 整体效果与差量原型](../prototype/04%20GitLab%20模块发布与版本探测差量原型.md)，验收步骤见 [04 人工验证手册](../manual/04%20GitLab%20模块发布与版本探测人工验证手册.md)。

## 1. 交付范围与设计对齐

- **GitLab 在线模块 LabVIEW 版本两级探测（`UI-04-01`）**：
  - 对齐 GitHub 现有机制：优先读取仓库 Topics 中的版本标签；当 Topics 未包含版本信息时，在刷新或加载 GitLab 目录后后台异步调用 `GET /api/v4/projects/:id/repository/tree?ref={branch}&recursive=true&per_page=100`（设合理分页上限）与 Raw 文件读取接口，按 **`DEV ENVIRONMENT*` → `.lvproj` → `.lvlib`** 优先级解析 `LVVersion` 属性。
  - 结果以 `gitlab:<baseUrl>:<owner>/<name>` 为键写入现有 `lvVersionCache`（`globalState` 持久化，跨窗口共享），单批限流最多检测 10 个未缓存且未应用的模块，不阻塞目录首屏渲染；仅需 `read_api`（或 `api`）权限。
- **统一「创建在线仓库」入口与登录门控（`UI-04-00`、`UI-04-03`）**：
  - 未管理文件夹卡片与 `local` 模块卡片右上角按钮提示、底部未登录提示及右键菜单标题统一由「创建 GitHub 仓库」升级为 **「创建在线仓库」**。
  - 启用条件升级为 `gitHubSignedIn || gitLabSignedIn`：双平台均在线时第一步弹出 `GitHub / GitLab` 目标平台选择；仅单平台在线时直接进入该平台建仓向导（GitHub 单平台路径零多余步骤）。
  - 深层未管理子目录继续复用现有「选择新仓库根目录」前置步骤与「禁止包含其他已管理模块」安全校验。
- **GitLab 个人/多级群组归属与三态可见性建仓向导（`UI-04-04` ~ `UI-04-06`）**：
  - **归属命名空间**：调用 `GET /api/v4/groups?min_access_level=30&per_page=100` 拉取具备建仓权限（Developer 及以上）的群组与多级子群组（`full_path`），与个人空间 `@<username>` 合并展示；若无可用群组候选则自动默认个人空间。
  - **表单与焦点保持**：名称（预填目录名）、描述、可见性（自建实例支持 `私有 / 内部 / 公开` 三态，公网 `gitlab.com` 展示 `私有 / 公开`）、主题（默认预填小写 `csm-modsets`）全程启用 `ignoreFocusOut = true`。
  - **模态确认与 Git 身份**：写操作前弹出模态确认框列明目标实例、可见性、完整路径、本地目录与主题，并复用 `promptPublishGitIdentity` 校验本地 Git 作者配置。
- **远端建仓、NAS 端口对齐推送与本地原地升级（`UI-04-02`、`UI-04-07`、`UI-04-08`）**：
  - 调用 `POST /api/v4/projects` 创建空仓库（`initialize_with_readme: false`，携带 `name`、`path`、`namespace_id`、`description`、`visibility`、`topics`；若旧版实例创建响应未回显 `topics`，自动补调一次 `PUT /projects/:id` 写入 `topics`）。
  - **NAS 容器端口对齐**：若容器内部未配置外部端口导致返回的 `http_url_to_repo` / `web_url` 与当前已确认 `baseUrl` 同主机但缺失端口或实例子路径，自动对齐至已确认 `baseUrl`（同步加固目录拉取的 `repoUrl`）。
  - 复用 `publishLocalFolder`（同源 `oauth2:<PAT>` 推送初始提交）与通用化后的 `syncPublishedLocalFolderState`（Git 工作区自动转为已锁定的 `submodule`，非 Git 工作区转为 `copy`，自动替换原 `local` 记录并刷新 GitLab 在线目录）。
  - **权限与半成功保护**：建仓阶段遇 `403` 明确提示需 `api` 权限并附「管理登录」按钮（不清除现有登录态）；若远端建仓成功而 `git push` 失败，明确提示半成功状态并保留本地文件不动。

## 2. 模块改动清单

| 文件路径 | 变更内容 |
| --- | --- |
| `src/modules/gitlabIdentity.ts` | 扩展 `requestGitLabApi` 支持 `PUT` 方法（兼容旧版实例补写 `topics`）与 JSON 请求体发送，抽取同主机 URL 端口/子路径对齐工具函数供目录、建仓与附件下载共用。 |
| `src/modules/gitlabCatalogService.ts` | 新增：<br>1. `detectRemoteLabviewVersion(target, token, project, branch)`：查询 `/repository/tree` 与 Raw XML 解析 `lv20xx`；<br>2. `fetchCreatableGroups(target, token)`：分页拉取 `min_access_level=30` 的群组/子群组列表；<br>3. `createProject(target, token, options)`：调用 `POST /projects` 创建仓库、对齐返回 URL 并返回标准 `CsmModuleEntry`。 |
| `src/modules/moduleManagerController.ts` | 1. 扩展 `detectRemoteVersionsBackground` 同时支持 GitHub 与 GitLab 未缓存模块的后台限流版本探测；<br>2. 改造 `createLocalFolderRepositoryCommand` 支持双平台选择 / 单平台直入与 GitLab 完整建仓发布链路，通用化 `syncPublishedLocalFolderState` 同时接受 GitHub 与 GitLab 新建仓库。 |
| `src/modules/moduleSidebarHtml.ts` / `src/modules/moduleSidebarViewProvider.ts` | 本地未管理卡片与 `local` 模块卡片启用条件改为 `canCreateRepository = signedIn \|\| gitlabSignedIn`，更新 `data-vscode-context` 与未登录提示文案。 |
| `package.json` / `package.nls*.json` / `src/i18n/messages.ts` / `src/modules/userFacingErrors.ts` | 命令与右键菜单 `csmModules.contextCreateLocalRepository` 标题及条件更新为「创建在线仓库」（`canCreateRepository`）；补充平台选择、GitLab 群组选择、三态可见性及 `403` 建仓权限提示的中英文词条。 |
| `README.md` / `CHANGELOG.md` / `docs/module-management.md` | 同步更新模块发布双平台支持与 GitLab 远程 LabVIEW 版本检测说明。 |

## 3. 施工顺序

1. **GitLab 远程 LabVIEW 版本探测与缓存接入**
   - 在 `gitlabCatalogService.ts` 实现目录树与 `.lvproj / .lvlib` 版本解析，接入 `moduleManagerController.ts` 后台限流探测与 `lvVersionCache` 合并，编写单元测试覆盖三层检测优先级与异常降级。
2. **GitLab 群组查询、项目创建与 URL 端口对齐**
   - 在 `gitlabIdentity.ts` 与 `gitlabCatalogService.ts` 实现 `fetchCreatableGroups`、`createProject`（含 `topics` 兜底与 NAS 端口对齐），用本地 Mock HTTP 服务覆盖个人空间、多级子群组、`internal` 可见性及 `403` 权限错误。
3. **控制器双平台建仓向导与侧边栏入口统一**
   - 升级侧边栏按钮/菜单门控为 `canCreateRepository`，打通未管理目录与 `local` 模块发布到 GitLab 并原地转为 `submodule / copy` 的闭环，确保单登录 GitHub 既有流程与测试零破坏。
4. **文档同步、全量验证、打包与 `04` 验收手册**
   - 跑通 `tsc`、`eslint` 与全部单元测试，更新 `for GitLab\build` 下唯一最新 VSIX，输出编号为 `04` 的人工验证手册。

## 4. 验收安排（NAS 私有 GitLab 实机）

> [!IMPORTANT]
> 实机验收针对 **NAS 私有 GitLab（本地 HTTP）**；GitLab.com（HTTPS）实机状态单列为「待验证」（公网实例禁用 `internal` 可见性的分支由单元测试覆盖）。测试建仓发布需使用勾选 **`api`** 权限的短期测试 PAT。

| 验收面 | 通过条件 |
| --- | --- |
| GitLab 在线卡片 LabVIEW 版本标签 | 即使 NAS 仓库仅打 `csm-modsets` 未打版本 Topic，刷新目录后数秒内自动检出并显示 `lv2020` 等版本徽章，重开窗口直接命中缓存秒开。 |
| 入口门控与平台路由 | 仅登录 NAS GitLab（退出 GitHub）时，未管理目录与 `local` 模块仍显示「创建在线仓库」并直入 GitLab 向导；双平台同时在线时先弹出 `GitHub / GitLab` 选择。 |
| 个人与群组（含 `内部` 可见性）建仓发布 | 可选择 `@Kiven` 个人空间或 `adgccs` 群组，支持 `私有 / 内部 / 公开` 三态及默认 `csm-modsets` 主题，切窗输入不消失；确认后自动完成远端建仓、初始推送、转为工作区已管理模块并出现在 `[GitLab]` 在线目录中。 |
| 低权限拦截与半成功保护 | 持 `read_api` 令牌尝试建仓时精准提示需勾选 `api` 权限并提供「管理登录」；空目录等推送失败场景保留本地目录并准确报错。 |

参考：[Projects API — Create project](https://docs.gitlab.com/api/projects/#create-project)、[Groups API — List groups](https://docs.gitlab.com/api/groups/#list-groups)、[Repositories API — List repository tree](https://docs.gitlab.com/api/repositories/#list-repository-tree)。
