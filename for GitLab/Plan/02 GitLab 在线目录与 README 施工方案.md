# 02 GitLab 在线目录与 README 施工方案

> [!NOTE]
> 待评审。与 [01 登录阶段](01%20GitLab%20登录施工方案.md) 分开交付。本阶段交付 GitLab 在线目录发现、双源合并与按源查看、刷新与登录态联动、卡片源图标及 README 内置预览；原型见 [02 整体效果与差量原型](../prototype/02%20GitLab%20在线目录与%20README%20差量原型.md)。

## 交付范围与 UI 对齐基线

- **多源并存与按源切换（`UI-02-00`、`UI-02-03`、`UI-02-04`）**：
  - 搜索栏下方的范围胶囊与漏斗菜单 `范围` 分组统一调整为 4 项：**`全部`、`工作区`、`GitHub`、`GitLab`**（`ModuleListScope = 'all' | 'workspace' | 'github' | 'gitlab'`，旧持久化值 `'catalog'` 自动归一为 `'all'`）。
  - `全部` 同屏展示「工作区」与合并后的「目录」（GitHub + GitLab 模块统一按选定规则排序）；`工作区` 仅展示本地项；`GitHub` / `GitLab` 分别仅展示对应平台的在线目录项。
- **刷新菜单与登录态严格一致（`UI-02-05`、`UI-02-06`）**：
  - `refreshCommand` 弹出菜单提供 5 个选项：`刷新全部在线模块目录`、`刷新 GitHub 模块目录`、`刷新 GitLab 模块目录`、`重新搜索本地模块`、`根据本地 submodule 更新配置文件`。
  - 单平台刷新项仅在对应平台**已登录**时启用；未登录时置灰加锁（标注「未登录」），点击不发起网络请求并提示跳转「管理登录」。
  - `刷新全部在线模块目录` 在**至少登录任一平台**时启用（仅刷新当前已登录的在线源，副标题动态标明目标源）；双平台均未登录时同步置灰禁用。两项纯本地操作始终启用。
- **展示卡一致性与源图标（`UI-02-01`、`UI-02-07` ~ `UI-02-09`）**：
  - 将 `for GitLab/icon/github.png` 与 `for GitLab/icon/gitlab.png` 纳入扩展图标资源（`images/providers/`，随 VSIX 打包，通过 `asWebviewUri` 加载）。在**在线目录卡**与**工作区已管理模块卡**（按 `source` / `repoUrl` 判定远端源，`method: local` 纯本地卡不显示）的标题行模块名左侧展示 `15×15px` 源图标；深色与高对比度主题下对 `github.png` 应用 CSS 反色滤镜提亮。
  - GitLab 目录卡与 GitHub 目录卡保持 100% 一致的卡片壳层、字号、圆角胶囊徽章（新增支持 GitLab `内部` `internal` 可见性徽章，兼容多级子群组 `@group/subgroup`）以及右上角 **4 个图标槽位**：`勾选框` + `星标` + `在 GitLab 中打开` + `打开 README`。02 阶段未实现的 `勾选框` 与 `星标` 保持原位但置灰禁用（`disabled` + 悬浮说明），右键菜单未支持动作同步隐藏/禁用。
- **README 内置预览（`UI-02-02`、`UI-02-10`、`UI-02-11`）**：
  - 与 GitHub 一致：点击卡片书本图标调用 `markdown.showPreview` 在右侧编辑区打开内置 Markdown 预览标签页。

## 施工顺序

1. **多源数据模型与缓存隔离**
   - `CsmModuleEntry` 扩展 `provider: 'github' | 'gitlab'`、`providerBaseUrl?: string`、`projectId?: number`、`rawVisibility?: 'public' | 'internal' | 'private'`。
   - 目录项唯一键升级为平台隔离键（`github:<owner>/<name>` 与 `gitlab:<normalizedBaseUrl>:<projectId>`），工作区已应用状态（`appliedModuleKeys`）结合模块 `source` 归属匹配，防止双源同名仓库串标。
   - `ModuleCacheStore` 保留原 GitHub 缓存键零迁移；新增按 `gitlab:<normalizedBaseUrl>:<userId>` 隔离的 GitLab 目录快照缓存。退出 GitLab、切换实例/账号或令牌 `401` 失效时，立即清空非公开（`private` / `internal`）GitLab 目录与预览缓存，不影响 GitHub 缓存。
2. **GitLab 目录服务与刷新路由**
   - 新增只读 `GitLabCatalogService`：复用 `gitlabIdentity.ts` 的本地地址 DNS 校验、超时与禁止重定向传输层，请求当前已登录实例的 `GET /api/v4/projects?topic=csm-modsets&per_page=100`；沿同源 `x-next-page` / `Link` 分页拉齐后一次性更新快照；兼容 `topics` 与旧版 `tag_list`，过滤 `marked_for_deletion_on` 项目。
   - 改造 `refreshCommand`：读取 GitHub 与 GitLab 实时会话状态构造 5 项菜单；执行「全部刷新」时并发拉取所有已登录源，任一源失败在通知与顶部横幅标明具体平台，另一源成功结果正常落盘更新。
   - 区分错误语义：登录阶段仅校验 `read_user`，目录与文件读取需 `read_api`；命中 `403` 时明确提示检查令牌 `read_api` 权限并提供「管理登录」按钮，命中 `401` 标记会话需重新登录，绝不将权限错误渲染为空目录。
3. **README 与私有图片本地缓存预览**
   - 按条目 `provider` 路由 `loadReadmeMarkdown`：GitLab 通过 `GET /api/v4/projects/:id/repository/files/:file_path/raw?ref=<defaultBranch>` 读取原文（路径优先从同项目 `readme_url` 提取相对路径，兜底 `README.md` / `readme.md`，不直接请求网页 URL）。
   - `ReadmeAssetCache` 按 `provider + 主机 + 账号 + projectId` 分目录落盘；保存 GitLab Markdown 时解析仓库内相对图片路径，通过同项目 Repository Files Raw API 下载至本地 `assets/` 子目录并重写为相对路径，站外 URL 不附带 PAT，杜绝预览裂图与令牌外泄。
4. **侧边栏视图与双语本地化**
   - 更新 `moduleSidebarHtml.ts` 与 `moduleSidebarViewProvider.ts`：接入 4 胶囊范围栏与漏斗菜单同步、双源图标渲染、GitLab `internal` 徽章及 02 阶段卡片禁用态；补齐 `src/i18n/messages.ts` 中英文键值。本阶段不改 `csm-modules.yaml` 格式。

## 验收安排

> [!IMPORTANT]
> 当前仅具备 **NAS 私有 GitLab（本地 HTTP）** 实机环境；GitLab.com（HTTPS）通过本地 Mock 服务完成自动化契约验收，实机状态在验收记录中单列为「待验证」。

| 验收面 | 通过条件 |
| --- | --- |
| 刷新与登录禁用联动 | 双未登录、仅 GitHub、仅 NAS GitLab、双登录 4 种状态下，`全部刷新 / GitHub / GitLab` 的启用与灰显加锁状态严格匹配；点击未登录项仅引导「管理登录」；两项本地刷新始终可用。 |
| 范围切换与双源卡片 | `[全部]` 同屏展示工作区与 GitHub + NAS GitLab 目录；`[GitHub]` / `[GitLab]` 准确按源过滤，漏斗菜单同步；目录卡与工作区已管理卡标题左侧正确显示源图标（深色主题下 GitHub 图标清晰可见）；GitLab 卡片右上角勾选与星标置灰禁用，外链与 README 正常可用。 |
| NAS 实机：目录与 README | 使用含 `read_api` 的短期测试 PAT 刷新出带 `csm-modsets` 的 NAS 项目（含群组路径与 `内部`/`私有` 徽章），过滤无该 topic 的项目；点击书本图标在右侧编辑区打开内置 Markdown 预览并正常显示仓库内相对图片；使用仅 `read_user` 的 PAT 验证 `403` 权限提示与「管理登录」跳转。 |
| 自动化回归与打包 | 模拟覆盖 GitLab.com HTTPS、端口/子路径、分页、同名跨源消歧、退出清理非公开缓存、`401/403` 及 GitHub 全量回归测试；确认可安装后更新 `for GitLab\build` 下的唯一最新 VSIX 并更新人工验证手册。 |

参考：[Projects API](https://docs.gitlab.com/api/projects/)、[Repository Files API](https://docs.gitlab.com/api/repository_files/)、[个人访问令牌](https://docs.gitlab.com/user/profile/personal_access_tokens/)。
