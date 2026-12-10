# CSM VS Code 扩展对接 GitLab（公网 & 私域）施工方案

> [!IMPORTANT]
> 本方案严格遵循「UI 最小侵入、GitHub 与本地能力零回归、公网与私域 GitLab 功能对等」三项约束。所有代码修改在本方案与 `for GitLab/prototype` 原型确认后再启动实施。

---

## 1. 已确认的产品与环境基线

- **Provider 切换入口**：
  - 在 VS Code 设置中新增 `csmModules.provider`（默认 `github`）与 `csmModules.gitlabBaseUrl`（默认 `https://gitlab.com`）
  - 在侧边栏视图标题栏原生「`...`」更多菜单中新增 `CSM 模块：切换模块源` 命令，**侧边栏主界面零新增按钮与筛选控件**
- **GitLab 认证方式**：
  - 复用侧边栏标题栏原有登录/退出图标按钮与空状态连接按钮
  - 点击登录后先确认实例地址（`GitLab.com` 或自定义私域地址），再通过密码输入框（`InputBox` `password: true`）录入 Personal Access Token（PAT），密文存入 VS Code `SecretStorage`
- **私域测试环境特征（NAS 自建 GitLab）**：
  - 存在**自定义端口或反向代理子路径**（如 `http://192.168.x.x:8929` 或 `https://nas.example.com:8443/gitlab`）
  - 内网/NAS 环境安全性配置宽松，可能使用 **`http://` 明文协议**或**自签名 HTTPS 证书**
- **功能对等范围（一期全覆盖）**：
  - 在线目录发现、搜索、排序、Star / 取消 Star、README 预览（含私有仓库相对路径图片）
  - `submodule` / `copy` 引入、版本来源选择（默认分支 / 提交记录 / 标签 / 分支）与更新（HTTPS + PAT 自动认证）
  - 兼容本地已配置 SSH 密钥的 `git@...` 与 `ssh://git@host:port/...` 子模块状态识别、同步与更新
  - `GitLab Release` 附件下载引入、更新及 `submodule / copy / Release` 三种引入方式互转
  - 本地未管理文件夹与 `local` 模块一键建仓发布，支持选择**个人空间**或有权限的**各级 Group / Subgroup**

---

## 2. 架构与模块分层设计

### 2.1 核心解耦原则：目录级路由 vs 模块级路由

多平台共存时必须区分两类操作路由，避免切换目录后导致已应用模块失效：

1. **目录与新建仓库级操作（跟随当前激活的 `csmModules.provider`）**：
   - 登录 / 退出登录 / 会话恢复
   - 刷新在线模块目录、预加载目录 Star 状态与远程 LabVIEW 版本
   - 本地未管理文件夹「关联在线仓库」与「创建 GitLab/GitHub 仓库」
2. **已应用模块级操作（跟随模块自身 `source` URL 归属）**：
   - 本地已管理模块卡片的「在 GitHub/GitLab 中打开」按钮文案与跳转
   - 打开已应用模块的 README、查询可选更新版本（分支 / 标签 / 提交 / Release）、执行更新、切换引入方式
   - 子模块自动同步、一致性检查与远端新提交检测

```mermaid
flowchart TB
    UI["ModuleSidebarViewProvider / QuickPick / Settings"] --> CTRL["ModuleManagerController"]
    CTRL --> REG["ProviderRegistry（平台路由层）"]
    REG -->|"当前激活 Provider"| ACTIVE["目录发现 / 登录认证 / 新建仓库"]
    REG -->|"按模块 source URL 解析"| SOURCE["README / 版本列表 / Release 下载 / 网页跳转"]
    ACTIVE --> GH["GitHub 适配层\nAuthService + GitHubModuleService"]
    ACTIVE --> GL["GitLab 适配层\nGitLabAuthService + GitLabModuleService"]
    SOURCE --> GH
    SOURCE --> GL
    CTRL --> WS["WorkspaceModuleService\n（多级子组坐标解析 + 同源安全下载）"]
    WS --> GIT["GitService\n（GitHub / GitLab 同源 Askpass + SSH 透传）"]
```

### 2.2 新增与修改文件清单

| 路径 | 变更类型 | 职责边界 |
| --- | --- | --- |
| `src/modules/gitlabUrl.ts` | 新增 | GitLab 实例 URL 规范化（保留端口与子路径、剥离尾部 `/` 与误填的 `/api/v4`）、同源判定、仓库坐标解析（支持多级 Subgroup、SSH 自定义端口、子路径前缀剥离） |
| `src/modules/gitlabAuthService.ts` | 新增 | 基于 `vscode.SecretStorage` 的按实例隔离 PAT 读写、登录向导（实例选择 + 令牌校验 `GET /api/v4/user`）、退出清理 |
| `src/modules/gitlabModuleService.ts` | 新增 | GitLab REST API v4 客户端（项目列表分页、README 原始文件、Star 批量查询与切换、分支/标签/提交/Release、群组查询、创建项目、远程 LV 版本检测、受控自签名 TLS 适配） |
| `src/modules/providerRegistry.ts` | 新增 | 统一封装 `ModuleCatalogProvider` 接口，负责读取当前配置并返回对应平台服务，以及按 `repoUrl` / `source` 反查归属平台服务 |
| `src/modules/types.ts` | 修改 | 新增 `ModuleProviderKind`（`'github' \| 'gitlab'`）、`GitLabVisibility`（兼容 `'internal'`），`CsmModuleEntry` 增加可选 `provider`、`providerBaseUrl`、`projectId`、`rawVisibility` 字段 |
| `src/modules/constants.ts` | 修改 | 新增命令 `csmModules.switchProvider`、配置键（`provider`、`gitlabBaseUrl`、`gitlabAllowInsecureTls`）、`GITLAB` 常量与 `SecretStorage` 键前缀 |
| `src/modules/cacheStore.ts` | 修改 | 目录快照、ETag、认证快照、远程 LV 版本缓存与版本提交缓存支持按 `providerScopeKey`（GitHub 沿用原键名实现零迁移，GitLab 使用 `gitlab:<normalizedBaseUrl>`）隔离读写 |
| `src/modules/gitService.ts` | 修改 | 按目标 `repoUrl` 区分 GitHub（`x-access-token`）与同源 GitLab（`oauth2`）；允许对已配置同源私域 `http://` 注入 `GIT_ASKPASS`；同源开启 `gitlabAllowInsecureTls` 时追加 `-c http.sslVerify=false`；SSH URL 原样透传系统 SSH |
| `src/modules/versionService.ts` | 修改 | 注入平台无关的版本 API 接口，按目标模块的 `repoUrl` 路由至 GitHub 或对应 GitLab 实例 API，失败时保留现有 Git CLI 兜底 |
| `src/modules/workspaceModuleService.ts` | 修改 | `parseRepositoryCoordinates` 支持多级子组与实例子路径；`downloadReleaseAssets` 支持 GitLab `PRIVATE-TOKEN` 同源注入与跨域重定向自动剥离鉴权头 |
| `src/modules/readmeAssetCache.ts` | 修改 | 缓存目录加入平台/主机命名空间防冲突；GitLab 私有仓库或 `http://` 私域 README 中的相对路径图片下载落盘至本地 `assets/` 目录并重写为相对路径 |
| `src/modules/readmePreviewService.ts` | 修改 | 按模块归属平台选择对应 README 拉取服务与令牌 |
| `src/modules/moduleSidebarHtml.ts` | 修改 | 保持现有 DOM 结构与 CSS 100% 不变；仅使平台相关按钮悬浮提示与空状态文案支持传入当前平台名或按卡片 `source` 动态生成，支持 GitLab `内部`（`internal`）可见性徽章展示 |
| `src/modules/moduleSidebarViewProvider.ts` | 修改 | 向 `renderModuleSidebarHtml` 透传当前激活平台标识 |
| `src/modules/moduleManagerController.ts` | 修改 | 注册 `switchProviderCommand`，监听 `csmModules.provider` / `gitlabBaseUrl` 配置变更自动切换视图与缓存；接入 `ProviderRegistry`；GitLab 下禁用跨平台 `autoStarCsmCore` |
| `src/modules/userFacingErrors.ts` | 修改 | 增加 GitLab HTTP 状态码（401 / 403 `insufficient_scope` / 404 / 429 / 5xx）、自签名证书错误（`DEPTH_ZERO_SELF_SIGNED_CERT` / `UNABLE_TO_VERIFY_LEAF_SIGNATURE`）与 URL 校验错误的本地化映射 |
| `package.json` / `package.nls*.json` / `src/i18n/messages.ts` | 修改 | 新增设置项、标题栏 `...` 菜单项及中英文成对本地化文案 |

---

## 3. 关键技术细节与避坑规范

### 3.1 私域 URL 规范化与 NAS 网络适配（高危避坑点）

> [!WARNING]
> NAS 或企业反代环境常将 GitLab 挂载在非标端口或子路径下（如 `http://192.168.1.50:8929/gitlab`）。**严禁使用 `new URL(input).origin` 拼接 API 地址**，否则会丢失 `/gitlab` 子路径导致全部请求 404。

- **URL 归一化规则（`normalizeGitLabBaseUrl`）**：
  1. 校验协议仅允许 `https:` 或 `http:`；缺少协议头时报错提示补充 `https://` 或 `http://`
  2. 保留 `protocol + host（含端口）+ pathname`，移除末尾连续的 `/`；若用户末尾误填 `/api/v4`，自动剥离后缀还原为实例根地址
  3. 生成 `apiBaseUrl = "${normalizedBaseUrl}/api/v4"`
- **`http://` 明文私域安全边界**：
  - 允许用户在 NAS/局域网使用 `http://` 实例地址；首次在登录向导确认 `http://` 地址时弹出一次非阻塞/模态风险确认，记录该地址已确认状态
  - **令牌防泄露铁律**：仅当请求 URL 或 Git 远程 URL 以 `${normalizedBaseUrl}/` 开头（协议、主机、端口、子路径前缀全部一致）时，才附带 `PRIVATE-TOKEN` 或注入 `GIT_ASKPASS`；任何跳往其他主机或端口的请求一律不带凭据
- **自签名 HTTPS 证书支持（`csmModules.gitlabAllowInsecureTls`）**：
  - 默认 `false`（严格校验证书）
  - 当请求命中证书错误（`SELF_SIGNED_CERT_IN_CHAIN`、`DEPTH_ZERO_SELF_SIGNED_CERT`、`UNABLE_TO_VERIFY_LEAF_SIGNATURE`）时，错误提示明确告知用户：若为可信内网/NAS 自签名实例，可在设置中开启 `csmModules.gitlabAllowInsecureTls`
  - 开启后：Node 侧仅对匹配 `normalizedBaseUrl` 的请求使用局部自定义 TLS Agent / Dispatcher（**严禁设置全局 `process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'`**）；Git CLI 侧仅在同源时追加 `-c http.sslVerify=false`

### 3.2 GitLab API v4 契约映射

| 能力 | GitHub 现状 | GitLab 对接方案（v4） | 关键差异与兼容处理 |
| --- | --- | --- | --- |
| 模块目录拉取 | `GET /search/repositories?q=topic:csm-modsets` | `GET /projects?topic=csm-modsets&per_page=100` | 跟随响应头 `Link: rel="next"` 或 `x-next-page` 分页；过滤 `marked_for_deletion_on` 非空项目；兼容旧版实例返回 `tag_list` |
| 命名空间与模块名 | `full_name` 拆两段 `owner/name` | `owner = namespace.full_path`，`name = path` | 天然支持多级子组 `group/sub`；使用 URL slug `path`（而非含空格的展示名 `name`）作为目录名与仓库标识 |
| 可见性模型 | `public` / `private` | `public` / `internal` / `private` | **安全规则**：仅 `visibility === 'public'` 可在未登录缓存中保留；`internal` 与 `private` 在退出登录或账号不一致时一律隐藏 |
| Star 状态同步 | 逐个请求 `/user/starred/{owner}/{repo}` | 批量 `GET /projects?starred=true&topic=csm-modsets&per_page=100` + 单项 `POST /projects/:id/(un)star` | 一次分页即可构建已 Star 集合，大幅减少私域请求压力；GitLab 重复 Star 返回 `304` 视为成功 |
| README 与图片 | `GET /repos/{o}/{r}/readme` + 重写到 `raw.githubusercontent.com` | 从 `readme_url` 提取文件名（兜底 `README.md` / `readme.md`），调 `GET /projects/:id/repository/files/:file_path/raw?ref=<branch>` | 公开 HTTPS 项目重写到 `/-/raw/<branch>/`；非公开或 `http://` 实例在保存缓存时将同源相对图片拉取到 `ReadmeAssetCache` 本地 `assets/` 目录，避免预览器无鉴权裂图与令牌外泄 |
| 分支 / 标签 / 提交 | `/repos/{o}/{r}/branches\|tags\|commits` | `/projects/:id/repository/branches\|tags\|commits` | `:id` 优先传 `projectId`，无 `projectId`（如从 `csm-modules.yaml` 合成的条目）传 `encodeURIComponent("${owner}/${name}")` |
| Release 附件 | `/repos/{o}/{r}/releases` 过滤 `Source code` | `/projects/:id/releases` 读取 `assets.links`（忽略 `assets.sources`） | 同源链接带 `PRIVATE-TOKEN` 且 `redirect: 'manual'`：同源重定向保留头，异源对象存储重定向剥离头；阶段 0 实测 NAS 实例上 `/uploads/` 与 Generic Package 链接下载行为 |
| 创建仓库归属 | `/user` + `/user/orgs` + `/orgs/{org}/memberships/{u}` | `GET /user` + `GET /groups?min_access_level=30&per_page=100` | 支持个人空间（不传 `namespace_id`）及任意层级 Group/Subgroup（传对应 `namespace_id`）；`POST /projects` 一次写入 `name`、`path`、`visibility`、`topics` |

### 3.3 多级子组与 SSH 子模块兼容规则

1. **坐标解析（`parseRepositoryCoordinates`）**：
   - 若 URL 匹配已配置的 `gitlabBaseUrl`（含子路径，如 `http://nas:8929/gitlab/team/instrument/dmm.git`）：剥离 `gitlabBaseUrl` 后得到 `team/instrument/dmm`，解析为 `{ owner: 'team/instrument', name: 'dmm' }`
   - 标准 HTTP(S) / `ssh://git@host:port/team/instrument/dmm.git`：去掉 `.git` 后按 `/` 分段，末段为 `name`，其余段拼合为 `owner`（对 GitHub 单层 `owner/name` 结果完全不变）
   - SCP 风格 SSH `git@host:team/instrument/dmm.git`：提取冒号后路径，若存在实例子路径前缀则剥离，末段为 `name`，前缀段拼合为 `owner`
2. **本地配置文件 `csm-modules.yaml` 零迁移兼容**：
   - **不升级 `CONFIG_VERSION`（维持 `'3'`）**，不新增必填 YAML 字段
   - `LocalModuleConfigEntry.owner` 原生存储 `'team/instrument'`，`key` 由现有 `sanitizeModuleKeyPart` 生成 `'team_instrument__dmm'`，`source` 保留完整仓库 URL
   - 切换 `csmModules.provider` **绝不改写**已有 `csm-modules.yaml`

---

## 4. UI 变更边界对照（严格遵守一致性要求）

| 界面位置 | 原有 GitHub 表现 | 增加 GitLab 后表现 | 是否改变布局/样式 |
| --- | --- | --- | --- |
| 侧边栏主界面骨架、搜索框、`Filter` 菜单、范围胶囊 | 搜索框 + 漏斗菜单（显示/范围/类型/顺序）+ 范围胶囊 | **完全一致，不加任何新按钮或筛选项** | 否 |
| 侧边栏标题栏右侧图标 | 初始化、应用、移除、刷新、登录/退出 | **图标数量、位置、顺序完全一致**；悬浮文案随当前 Provider 显示 `登录 GitHub` 或 `登录 GitLab` | 否 |
| 侧边栏标题栏「`...`」更多菜单 | 原生视图默认菜单 | 增加 1 项：`CSM 模块：切换模块源` | 否（收纳在原生 `...` 内） |
| 在线目录卡片 & 空状态 | `@owner`、公开/私有徽章、`在 GitHub 中打开` | GitLab 下 `@owner` 支持显示 `@group/subgroup`，可见性徽章支持 `内部`（复用同款 `.badge`），按钮提示为 `在 GitLab 中打开` | 否 |
| 本地已管理模块卡片 | 固定提示 `在 GitHub 中打开` | **按卡片自身 `source` 归属**显示 `在 GitHub 中打开` 或 `在 GitLab 中打开` | 否 |
| 本地未管理卡片 / 本地模块 | `创建 GitHub 仓库` | 随当前激活 Provider 显示 `创建 GitHub 仓库` 或 `创建 GitLab 仓库` | 否 |
| 引入方式 / 切换引入方式选择器 | `子模块` / `复制` / `GitHub Release` | 当前目标为 GitLab 时第三项显示 `GitLab Release` | 否 |
| VS Code 扩展设置页 | 现有 11 项 `csmModules.*` 配置 | 新增 `provider`、`gitlabBaseUrl`、`gitlabAllowInsecureTls` 3 项设置 | 否（原生设置项） |

---

## 5. 分阶段施工与测试验证计划

### 阶段 0：NAS 私域服务器探针联调（约 0.5–1 人日，改代码前或底座完成后立即执行）
- 使用只读脚本在您提供的 NAS GitLab 测试环境核实 6 项事实：
  1. 实例版本号、访问根地址（协议 `http/https`、端口、是否含反向代理子路径、是否自签名证书）
  2. 匿名与持 PAT（`read_api` vs `api`）访问 `GET /api/v4/projects?topic=csm-modsets` 的分页头与返回字段
  3. 多级子组项目的 `namespace.full_path`、`http_url_to_repo`、`ssh_url_to_repo`（含自定义 SSH 端口）格式
  4. 私有项目 `files/:path/raw` 读取 README 与相对路径图片的返回行为
  5. Release 中资产挂载方式（Package Registry / 外部链接 / 项目上传 `/uploads/`）在带 `PRIVATE-TOKEN` 下的真实下载响应
  6. 目标测试账号在子群组下 `GET /groups?min_access_level=30` 与 `POST /projects` 建仓推送闭环

### 阶段 1：URL 工具、认证存储与多实例缓存底座（约 2 人日）
- 实现 `gitlabUrl.ts`、`gitlabAuthService.ts`、`cacheStore.ts` 按 `providerScopeKey` 隔离
- 单元测试覆盖：端口/子路径归一化、多级子组与 SSH 坐标解析、跨实例缓存不串读、退出登录自动剥离 `private` 与 `internal` 模块、GitHub 旧缓存无损读取

### 阶段 2：GitLab 服务、版本/Release 与 Git CLI 适配（约 3–4 人日）
- 实现 `gitlabModuleService.ts`、`providerRegistry.ts`，改造 `gitService.ts`、`versionService.ts`、`workspaceModuleService.ts`、`readmeAssetCache.ts`
- 单元测试覆盖：API 分页、Star 批量映射、Release 附件筛选与跨域重定向剥离 Token、`GitService` 同源 `oauth2` 注入与异源 `http://` 拒绝注入、自签名 TLS 局部开关

### 阶段 3：控制器接入、最小 UI 触点与双语本地化（约 2 人日）
- 改造 `moduleManagerController.ts`、`moduleSidebarHtml.ts`、`moduleSidebarViewProvider.ts`、`userFacingErrors.ts`
- 补齐 `package.json`、`package.nls.json`、`package.nls.zh-cn.json`、`src/i18n/messages.ts` 全部中英文键值，运行键值一致性测试与类型检查

### 阶段 4：三环境端到端验收与文档同步（约 1.5–2 人日）
1. **GitHub 回归验收**：默认配置下登录、刷新、预览、`submodule/copy/Release` 应用与更新、创建仓库、本地模块管理全部通过，现有 444+ 单元测试全绿
2. **GitLab.com 公网验收**：匿名公开目录、PAT 登录含私有项目、应用/更新、Release 下载、建仓发布通过
3. **NAS 私域 GitLab 验收**：自定义端口/子路径连接、登录校验、子组模块发现与预览、HTTPS+PAT 与 SSH 子模块双路径、Release 附件引入、子群组一键建仓发布、混合工作区（GitHub + NAS GitLab 模块并存）验证通过
4. **文档同步**：确认实施完成后再按仓库规范同步 `README.md`、`CHANGELOG.md` 与 `docs/module-management.md`
