# CSM 扩展 GitLab 内网版原型设计规格（Liquid Glass 窄栏体系）

本文档定义 GitLab 内网版侧边栏插件的视觉设计语言、单列信息架构与内聚交互契约。配套可交互高保真原型见 [`./gitlab-extension-prototype.html`](./gitlab-extension-prototype.html)，底层架构与安全边界见 [`../TECHNICAL-DESIGN.md`](../TECHNICAL-DESIGN.md)。

> [!IMPORTANT]
> 本原型突破原有仓库的多色徽标堆砌、双长列表混排与连环弹窗割裂感，全面采用 **Liquid Glass Sidebar Plugin（液态玻璃风侧边栏插件）** 设计规范与 **UI/UX Pro Max** 可用性准则，实现「外透内实、单列内聚、唯一明度反转焦点」的高效体验。

---

## 1. 设计语言与视觉契约

### 1.1 宿主视觉兼容与材质分级（外透内实）

插件作为 VS Code `WebviewView` 嵌入主侧边栏（外缘 `0px` 直角贴合宿主视口，支持 `280px–460px` 拖拽自适应，默认基准宽 `368px`），在不透明基底上叠加柔和环境光晕以兼顾宿主融合度与独立质感：

- **宿主融合模式（Adaptive Blend，推荐施工默认态）**：插件根容器不透明底色直接锚定 `--vscode-sideBar-background`（自动适配 Dark Modern `#181818`、Light Modern `#F8F8F8`、One Dark Pro `#21252B` 等冷暖主题），仅在面板顶部叠加低透明度暖琥珀径向光晕，彻底消除与上方 `35px` 原生侧栏标题栏之间的生硬色块接缝。
- **独立暖调模式（Warm Canvas，Mockup 实时对照态）**：插件内部固定使用暖燕麦浅灰白（`#F4F1EC`）或深烟熏碳灰（`#171615`）基底，仅随 VS Code 亮暗极性（`vscode-light` / `vscode-dark`）自动切换，可在原型顶栏一键切换对比。
- **高通透磨砂层**：仅用于**吸顶实例状态胶囊/分段切换栏**、**未展开的手风琴筛选行**与**折叠态列表条目**（背景模糊 + 低不透明度填充 + `1px` 细亮高光描边）。
- **高不透明实底板**：强制用于**首屏核心焦点卡**、**展开态详情卡**、**底部滑出抽屉（Sheet）**及输入表单区，确保窄栏文字对比度在任意 VS Code 主题下均达到 WCAG AA（`>= 4.5:1`）。

### 1.2 单色配额与黑白明度反转焦点

- **单一功能点缀色**：全局仅保留暖琥珀渐变（`#D97706 -> #EA580C`），严格限定于首屏横向胶囊占比槽、关键百分比与小型正圆图标微光底托；常规列表文本、分支、LabVIEW 版本及可见性一律使用中性灰阶文字与单色矢量 SVG 图标，禁用高饱和五彩胶囊标签。
- **单屏唯一明度反转锚点（焦点守恒）**：
  - **亮调模式**：全屏仅保留 **1 张深黑实底焦点卡**（`#1B1917`，内带微弱暖光晕染）承载当前最高优状态或引导；展开态模块详情卡采用纯白实底（`#FFFFFF`），卡内唯一主行动按钮（Primary CTA）采用深黑实心圆角块配白字。
  - **暗调模式**：未展开列表项保持暗色磨砂配浅字；当列表无展开项时，首屏焦点卡反转为亮暖白实底（`#F6F3EE`）配深黑字；当用户点击展开任一模块条目时，**该展开详情卡接管全屏唯一的亮暖白实底反转焦点**，首屏卡自动退为深炭实底（`#22201E`），严禁单屏同时出现两张反转卡片。

### 1.3 字族分工、三级字阶与两层容器上限

- **字族角色**：首屏焦点卡核心结论采用衬线体（Serif）建立视觉重心；切换栏、正文与操作控件采用现代无衬线体（Sans-serif）；统计数值、百分比与短提交号启用等宽数字（`tabular-nums`）。
- **窄卡三级固定字阶**：
  - **一级（核心指标 / 主状态值）**：`22px–26px` 高对比色，独立单行展示。
  - **二级（模块名 / 卡片主标题）**：`14.5px` 中粗字重（`600`），单行省略并在展开态完整展示。
  - **三级（命名空间路径 / 版本状态 / 辅助说明）**：`12px–12.5px` 常规字重（`400`）中浅灰，严禁低于 `12px` 或使用纯黑粗体。
- **两层容器与圆角递减**：严格遵循「插件根画布 -> 内容卡片（`18px` 圆角）-> 内部无框排版与控件（`11px` 圆角）」两层上限，禁止卡片内套第三层有框子卡片；前置图标统一使用 `36px` 正圆底托；隐藏外露系统滚动条，底边叠加平滑渐隐遮罩。

---

## 2. 宿主顶栏协同与核心交互流（零连环弹窗）

### 2.1 原生侧栏头去重与单列三视图导航

为避免 VS Code 原生侧栏标题栏与 Webview 内部顶栏出现双层重复图标，采用清晰的职责分层：

- **VS Code 原生侧栏头（`35px` `view/title`）**：左侧显示 `CSM 模块`（英文 `CSM MODULES`），右侧承载原生 Codicon 全局动作：`刷新 $(refresh)`、`连接设置 $(gear)` 与 `更多操作 $(ellipsis)`（初始化工作区管理、打开输出日志、退出登录）。
- **Webview 吸顶紧凑区**：去除重复的刷新/齿轮按钮，仅保留单行可点击的**实例状态胶囊**（显示 `gitlab.corp.local · @zhangsan` 或连接异常提示，点击呼出连接抽屉）与下方「常态隐形、激活显形」的**三段视图切换器**，消除原有上下双长列表混排滚屏：

1. **工作区（Workspace）**：展示首屏同步健康度焦点卡（含圆角胶囊占比条与一键同步动作）及本地模块单列手风琴列表（已关联 GitLab 模块、纯本地登记模块、历史外部源兼容模块、未纳入管理本地目录）。
2. **内网库（Catalog）**：顶部配置实时搜索框与**单行磨砂手风琴筛选条**（`+ / −` 折叠展开可见性 `公开 / 内部 / 私有` 与多级子组筛选），下方单列呈现内网 GitLab `csm-modsets` 模块，点击任一条目手风琴互斥展开详情与行内引入面板。
3. **配置清单（Manifest）**：在插件单列流内速览并一键定位/复制 `csm/csm-modules.yaml`，同时与右侧 VS Code 主编辑器实时同步。

### 2.2 内聚连接抽屉与凭据安全契约

点击顶栏实例胶囊或未连接焦点卡主按钮，从插件底部平滑升起**高不透明实底连接抽屉（Bottom Sheet）**：

- **表单与行内校验**：
  - `内网实例 HTTPS 地址`：显式 `<label>`，失焦时自动裁剪空白与末尾误填的 `/api/v4`，非 `https://` 或含内嵌凭据段时就地显示错误说明与修复提示，修正后立即清除报错。
  - `个人访问令牌 (PAT)`：支持粘贴与密码显隐切换图标；留空可直接以匿名模式浏览公开模块。
  - `+ 企业内网根证书 (可选)`：默认收折为单行手风琴，按需展开填写 PEM 根证书路径（写入 `csmModules.gitlab.caCertPath`）。
- **安全边界**：提交瞬间由 Webview 通过一次性消息交由扩展宿主验证 `GET /api/v4/user` 并直写 `SecretStorage`（实例地址与证书路径写入 `"scope": "application"` 用户全局设置，忽略工作区篡改），随即清空输入框内存值；**已存令牌绝不回传 Webview，亦不写入 `vscode.setState`、日志或 YAML**。命令面板仍保留 `csmModules.configureInstance` / `csmModules.login` / `csmModules.logout` 快捷入口。

### 2.3 多级子组、可见性与行内引入面板

- **跨子组同名模块消歧**：模块唯一键为 `{normalizedInstanceUrl}#project:{projectId}`；折叠行副标题直接显示完整父级组路径（如 `@nevstop/ate/drivers` 与 `@legacy-dept/bench/drivers` 同名 `serial-port` 并列时附 `#104` / `#209` 清晰区分）。
- **三态可见性语义**：区分 `Public（公开）`、`Internal（内部：仅内网登录用户可见，按需认证仓库管控）`、`Private（私有）`，辅以矢量锁/盾牌小图标，不依赖纯颜色传达状态。
- **私有 README 图片安全代理**：展开详情卡展示默认分支 README 摘要时，相对路径图片由扩展宿主带认证取回至 `getTempRoot()` 缓存目录，转换为本地资源 URI 渲染。
- **行内引入与 Release `assets.links` 校验**：
  - 展开目录条目即可在卡内直接切换 `Submodule` / `Copy` / `Release 附件` 并选择分支或版本，底部设唯一深黑主 CTA。
  - 选择 `Release 附件` 时仅提取 `release.assets.links`，**严格排除 `release.assets.sources` 自动源码压缩包**；若目标版本无发布附件（如 `v2.0.0`），卡内就地提示原因并提供「一键改用 Copy 引入该 Tag」恢复按钮，无需弹窗中断。
- **历史外部源只读保护**：`csm-modules.yaml` 中存量的 `github.com` 等外部源条目保留本地打开、锁定与移除能力，阻断自动联网更新且不发送内网凭据。

### 2.4 子组建仓抽屉与首次推送断点续推

- **单页建仓抽屉**：点击本地未管理模块的「发布到内网 GitLab」，底部实底抽屉列出 `个人空间 (@username)` 与 `min_access_level=30` 的多级候选 Group/Subgroup（如 `nevstop/ate/drivers`），并根据所选父组可见性上限自动约束可选可见性级别（如父组为 `Internal` 时禁用 `Public` 并行内说明原因）。
- **断点续推自愈**：若 `POST /api/v4/projects` 已建仓成功但首次 `git push` 中断（如缺少 `write_repository` 权限或网络波动），工作区缓存记录远端项目元数据，首屏焦点卡与对应模块项切换为「待完成首次推送」状态，点击主按钮直接续推写回配置，不重复调用建仓 API。

---

## 3. VS Code 整体工作台 Mockup 交互说明

打开 [`./gitlab-extension-prototype.html`](./gitlab-extension-prototype.html)，页面完整还原 **Visual Studio Code 工作台**（标题栏、左侧含 `CSM` 图标的 Activity Bar、原生 `35px` 侧栏标题栏、可拖拽调节宽度 `280px–460px` 的侧边栏分割线、右侧多标签主编辑器、底部 `CSM GitLab` 输出面板与状态栏）。顶部外置轻量演示控制栏支持实时切换：

- **3 套真实 VS Code 宿主主题**：`Dark Modern（默认深色）`、`Light Modern（默认浅色）`、`One Dark Pro（冷蓝灰深色）`，直观检验插件在不同宿主背景色温下的融合表现。
- **2 种基底融合策略（A/B 实时对比）**：一键切换 `宿主融合（锚定 --vscode-sideBar-background）` 与 `独立暖调（#F4F1EC / #171615）`，直接观察侧栏顶边接缝、边框与编辑器区域的协调度。
- **右侧编辑器与输出面板实时联动**：在侧栏引入、更新、锁定、移除或发布模块时，右侧 `csm/csm-modules.yaml` 标签页内容与底部 `输出 · CSM GitLab` API/Git 追踪日志同步更新；同时可切换查看 `.csmlog` 语法高亮/重复日志折叠与模块 `README.md` 私有图片本地代理预览。
- **5 类核心业务预设（P1–P5）**：
  - **P1 未连接引导**：演示首次安装时本地工作区离线可用、首屏反转焦点卡引导连接、滑出底部连接抽屉完成 HTTPS 校验与 PAT/匿名接入。
  - **P2 日常工作台**：演示已登录态下首屏同步健康度胶囊条、`dmm` 远端新提交一键更新、`github.com` 外部源保护、跨子组同名 `serial-port` 消歧与单行手风琴筛选。
  - **P3 引入与 Release 校验**：直接定位至内网库 `ni-pxi-release` 展开卡，对比 `v2.1.0`（含编译附件直装进工作区）与 `v2.0.0`（仅自动源码包行内阻断并一键转 Copy）。
  - **P4 子组建仓与续推**：演示本地模块 `custom-psu` 选择多级子组与受限可见性建仓，以及首次推送中断后的断点续推闭环。
  - **P5 内网异常自愈**：演示内网自签名 TLS 根证书校验失败与 PAT 401/403 权限不足时，首屏焦点卡的清晰归因与一键行内修复入口。

---

## 4. 设置项与双语本地化键值表

### 4.1 用户级连接设置（强制 `scope: application`）

> [!WARNING]
> 以下连接与证书设置必须固定为 `"scope": "application"`，禁止工作区 `.vscode/settings.json` 覆盖凭据发送目标。

| 设置键 | 类型与默认值 | 说明 |
| --- | --- | --- |
| `csmModules.gitlab.instanceUrl` | `string` (`""`) | 内网 GitLab 实例 HTTPS 根地址（支持部署子路径，自动剥离末尾 `/` 与 `/api/v4`） |
| `csmModules.gitlab.caCertPath` | `string` (`""`) | 企业内网自签名根 CA 证书绝对路径（PEM），同步作用于 HTTPS API 与 `GIT_SSL_CAINFO` |
| `csmModules.gitlab.coreProjectPath` | `string` (`""`) | 可选内网 CSM 核心项目完整命名空间路径；为空时不自动发起星标请求 |

### 4.2 核心新增本地化键值（`zh` / `en` 成对同步）

| 键名 | 中文（`zh`） | 英文（`en`） |
| --- | --- | --- |
| `tabWorkspace` | 工作区 | Workspace |
| `tabCatalog` | 内网库 | Catalog |
| `tabManifest` | 配置清单 | Manifest |
| `focusUnconfiguredTitle` | 连接内网 GitLab | Connect Internal GitLab |
| `focusUnconfiguredBody` | 本地模块扫描已就绪。连接实例后可检索、引入与发布团队共享模块。 | Local module scan is ready. Connect your instance to browse, install, and publish shared modules. |
| `focusPulseSynced` | {synced}/{total} 模块已同步 | {synced}/{total} Modules Synced |
| `sheetConnectTitle` | 内网 GitLab 连接配置 | Internal GitLab Connection |
| `fieldInstanceUrlLabel` | 实例 HTTPS 地址 | Instance HTTPS URL |
| `fieldInstanceUrlHttpsError` | 仅支持 https:// 开头的实例地址，且不可包含账号密码参数。 | Only https:// URLs without embedded credentials are supported. |
| `fieldPatLabel` | 个人访问令牌 (PAT) | Personal Access Token (PAT) |
| `fieldPatHelper` | 留空可匿名浏览公开库；拉取内部/私有模块需 read_api 与 read_repository，建仓需 api。 | Leave empty for public access; internal/private modules require read_api & read_repository (api to publish). |
| `filterAccordionSummary` | 筛选 · {visibility} · {group} | Filter · {visibility} · {group} |
| `visibilityInternal` | 内部 (Internal) | Internal |
| `releaseNoLinksInline` | {tag} 仅含 GitLab 自动生成的源码包，未上传发布附件。 | {tag} only contains auto-generated source archives and has no release asset links. |
| `switchToCopyAction` | 改用 Copy 引入 {tag} | Import {tag} via Copy Instead |
| `publishVisibilityCapped` | 受父组「{group}」策略限制，最高可见性为 {maxLevel}。 | Capped at {maxLevel} by parent group "{group}" policy. |
| `pendingPushResumeCta` | 继续首次推送（不重复建仓） | Resume Initial Push |
| `foreignSourceReadonlyHint` | 源地址来自外部主机（{host}），已保护性禁用内网凭据联网更新。 | Hosted on external origin ({host}); online sync with internal credentials is disabled. |
| `tlsCertActionTitle` | TLS 根证书未受信任 | Untrusted TLS Root Certificate |

