# 03 GitLab 模块引入、更新与收藏差量原型

> [!NOTE]
> 待评审。基于扩展当前真实侧边栏（`moduleSidebarHtml.ts`）与 VS Code 原生 QuickPick 弹窗绘制，内嵌 `for GitLab/icon` 真实源图标。反馈请直接引用图中标号（`UI-03-00` ~ `UI-03-10`）。

## 1. 整体效果图（双源工作区并存与 GitLab 卡片全功能启用）

![UI-03-00：工作区同屏管理 GitHub 与 NAS GitLab 模块；UI-03-01：GitLab 目录卡勾选框与星标正式启用并支持混选批量应用；UI-03-02：已管理 GitLab 卡片支持完整更新、方式切换与远端新提交提示](assets/03-apply-overview.svg)

- 上方「工作区」分组同屏管理 GitHub 模块与 NAS GitLab 模块（含多级子组 `@hw-team/devices/sensors`、`内部/私有` 徽章、版本徽章与 `远端有新提交` 提示）。
- 下方「目录」分组解除 02 阶段的置灰限制：GitLab 卡片可与 GitHub 卡片一起勾选，点击视图标题栏「应用所选项」一次性批量引入。

## 2. GitLab 目录卡激活态与右键菜单对齐

![UI-03-03：GitLab 目录卡启用勾选框、实心星标与已应用徽章；UI-03-04：右键菜单与 GitHub 卡片 100% 对称开放](assets/03-apply-card-menu.svg)

- 卡片右上角 4 个图标槽位（`勾选框`、`收藏星标`、`在 GitLab 中打开`、`打开 README`）全部可用，视觉样式与 GitHub 卡片零差异。
- 右键菜单完整开放 `应用到工作区`、`更新已应用模块`、`从工作区移除`、`收藏 / 取消收藏` 与选择操作。

## 3. 引入方式、`GitLab Release` 与版本来源向导

![UI-03-05：引入方式与切换引入方式选择器动态显示 GitLab Release；UI-03-06：版本来源与 GitLab Release 附件选择列表](assets/03-apply-wizard.svg)

- 针对 GitLab 模块执行单选应用或右键「切换引入方式」时，第三项动态显示为 **`GitLab Release`**（读取 `assets.links` 下载解压附件，自动对齐 NAS 实例端口并安全处理重定向）。
- `submodule / copy` 单选应用与更新复用现有版本来源流程（默认分支 / 提交记录 / 标签 / 分支）。

## 4. 本地未管理目录「关联在线仓库」双源候选

![UI-03-07：未管理文件夹触发关联在线仓库；UI-03-08：候选列表合并展示 GitHub 与 GitLab 模块并标明平台与可见性](assets/03-apply-link.svg)

- 未管理卡片点击链接图标后，QuickPick 列表展示所有已加载的 GitHub 与 GitLab 在线模块（同名文件夹优先置顶），右侧清晰标注 `GitLab · 内部/私有/公开` 或 `GitHub · 私有/公开`。

## 5. PAT 权限说明升级与低权限精准引导

![UI-03-09：登录令牌输入框补充 api 与 read_repository 权限说明；UI-03-10：只读令牌执行收藏或克隆受拒时的精准提示](assets/03-apply-permissions.svg)

- 登录阶段仍以 `read_user` 完成身份校验（兼容已有会话），输入框提示明确推荐勾选 `api`（或只读拉取勾选 `read_api, read_repository`）。
- 若持仅含 `read_api` 的令牌克隆私有库或点击收藏星标触发权限不足，精准指出缺失权限并提供「管理登录」入口更换令牌。
