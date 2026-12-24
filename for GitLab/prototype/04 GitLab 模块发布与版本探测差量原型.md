# 04 GitLab 模块发布与版本探测差量原型

> [!NOTE]
> 待评审。本阶段为 GitLab 对齐收官阶段，覆盖 **GitLab 在线模块 LabVIEW 版本标签后台探测** 与 **本地未管理目录 / `local` 模块一键创建 GitLab 仓库并发布**。原型贴合真实深色侧边栏 UI 并内嵌 `for GitLab/icon` 源图标，反馈请直接引用标号（`UI-04-00` ~ `UI-04-08`）。

## 1. 整体效果图（一键建仓发布 + GitLab 卡片补齐 LabVIEW 版本标签）

![UI-04-00：未管理与 local 模块统一「创建在线仓库」入口；UI-04-02：发布后原地升级为已管理 GitLab 子模块；UI-04-01：GitLab 在线卡片显示后台探测出的 lv2020 版本标签](assets/04-publish-overview.svg)

- **工作区入口统一（`UI-04-00`）**：未管理卡片与 `local` 模块卡片右上角上传图标及右键菜单统一为 **「创建在线仓库」**；只要 GitHub 或 GitLab 任一平台已登录即开放入口（修复此前仅登录 GitLab 时按钮隐藏并提示登录 GitHub 的限制）。
- **发布后原地升级（`UI-04-02`）**：本地文件夹创建远端 GitLab 仓库并完成初始推送后，在 Git 工作区内自动转为已锁定的 GitLab `submodule`（非 Git 工作区转为 `copy`），原 `local` 记录自动替换，并同步刷新在线目录。
- **在线卡片版本徽章对齐（`UI-04-01`）**：GitLab 在线模块卡片与 GitHub 卡片视觉与信息密度完全一致，自动补齐蓝色 `lv2020` 等 LabVIEW 版本标签。

## 2. GitLab 在线模块 LabVIEW 版本两级探测对比

![UI-04-01：无版本 Topic 的 GitLab 模块通过后台目录树与 .lvproj / .lvlib XML 探测自动补齐 lv2020 标签](assets/04-lv-version-detect.svg)

- 与 GitHub `detectRemoteLabviewVersion` 保持完全一致的两级优先级：
  1. 优先从仓库 Topics 提取（如 `lv2020`、`labview-2020`）；
  2. 若无版本 Topic，目录加载后异步限流（单批最多 10 个未缓存模块）调用 `GET /api/v4/projects/:id/repository/tree?recursive=true` 与 Raw 文件接口，依次按 `DEV ENVIRONMENT*` → `.lvproj` → `.lvlib` 解析 `LVVersion` 并持久化至 `lvVersionCache`（仅需 `read_api` 权限）。

## 3. 创建在线仓库向导（一）：目标平台与 GitLab 个人 / 多级子群组归属

![UI-04-03：双平台同时在线时的平台选择器（单平台在线直入）；UI-04-04：GitLab 个人空间与多级子群组归属选择](assets/04-publish-platform-owner.svg)

- **智能平台选择（`UI-04-03`）**：双平台均在线时第一步选择 `GitHub` 或 `GitLab`；仅单平台在线时直接进入该平台建仓流程，不增加多余点击。
- **个人与多级子群组归属（`UI-04-04`）**：拉取当前账号具备建仓权限的群组与子群组（`GET /api/v4/groups?min_access_level=30`），同屏展示 `@<username>` 个人空间与 `adgccs`、`adgccs/daq-bench` 等多级群组；无可用群组时自动默认个人空间。

## 4. 创建在线仓库向导（二）：表单参数（含 `内部` 三态）与模态确认

![UI-04-05：保留焦点的名称、描述、三态可见性与默认小写 csm-modsets 主题；UI-04-06：模态确认弹窗](assets/04-publish-form-confirm.svg)

- **贴合 GitLab 特性的表单（`UI-04-05`）**：
  - 全程启用 `ignoreFocusOut = true`，切出窗口复制描述或名称不会关闭输入框；
  - 可见性在私有自建实例提供 `私有 (Private)` / `内部 (Internal)` / `公开 (Public)` 三态（公网 `gitlab.com` 仅提供 `私有` / `公开`）；
  - 仓库主题默认预填小写 `csm-modsets`（若本地目录已检出 LabVIEW 版本可一并保留用户补充的主题），保证发布后立即可被在线目录检索。
- **写操作前模态确认（`UI-04-06`）**：清晰展示目标 GitLab 实例地址、可见性、完整命名空间路径、源本地目录与主题列表，并复用本地 Git 提交身份检查。

## 5. 发布落盘转化与低权限令牌精准拦截

![UI-04-07：NAS 端口对齐推送与转化反馈；UI-04-08：缺少 api 权限的 403 拦截与半成功容错提示](assets/04-publish-result-perm.svg)

- **NAS 端口对齐保护（`UI-04-07`）**：若容器内部未配置外部端口导致 `POST /projects` 返回无端口的 `http_url_to_repo` / `web_url`，自动对齐至当前已确认实例 `baseUrl` 再执行 `git push` 与配置落盘。
- **权限拦截与半成功保护（`UI-04-08`）**：
  - 持只读令牌（如 `read_api`）调用建仓返回 `403` 时，精准提示需勾选 `api` 权限并提供「管理登录」按钮，保留现有登录态；
  - 若远端项目已创建成功但后续 `git push` 或本地状态同步失败，单独给出半成功提示，不破坏本地目录文件。
