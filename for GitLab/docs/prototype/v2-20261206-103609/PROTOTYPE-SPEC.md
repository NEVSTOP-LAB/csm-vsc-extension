# CSM 模块（GitLab 版）VS Code 扩展 · v2 交互原型设计规格说明

> **产品名称**：CSM 模块（GitLab 版） / `CSM Modules · GitLab`  
> **扩展标识**：`NEVSTOP-LAB.csm-vsc-support-gitlab`（兼容 `engines.vscode: ^1.63.0`）  
> **适用环境**：公网 `https://gitlab.com` 与企业/团队自建 GitLab 实例（含子路径部署与可选自定义/自签名根证书）  
> **视觉设计基线**：100% 遵循《UI 设计语言规范（基于 Simeon.sh 体系抽象与中英泛化版）》第 1–9 章  
> **原型交付件**：同目录单文件可交互原型 `./gitlab-extension-prototype.html`

---

## 1. 设计目标与核心原则

本 v2 原型在完整承接上游 CSM 模块管理工作流与 GitLab REST API v4 / Git CLI 适配方案的基础上，严格贯彻 Simeon 设计语言的五条最高准则：

1. **双字体分工优先于装饰图形**：仅各级标题（`H1–H5`）使用 `Geist` 几何无衬线体（锁死 `font-weight: 500`）；所有导语正文、卡片说明、按钮文案、主视图切换栏、输入框、徽章标签、键值对与数据表格一律使用 `Geist Mono` 领衔的等宽技术复合字体栈。
2. **三级表面明度阶梯与零阴影死律**：依靠 `bg-canvas` → `bg-surface-1` → `bg-surface-2` → `bg-surface-3` 明度差与 `1px` 精细实线划分边界；页面流内所有容器、卡片、导航栏、按钮、输入框与表格强制 `box-shadow: none`，严禁毛玻璃堆叠与 `translateY` 悬浮弹跳。
3. **外收敛、内左齐脊线与首屏紧凑度**：侧边栏各视图顶部概览区采用窄高单行状态条，将首屏纵向空间优先让渡给模块手风琴列表；卡片与面板内部坚持严格左对齐纵向阅读脊线。
4. **反常规锐利圆角梯度**：大体量结构面板 `2px`、标准卡片与手风琴项 `4px`、状态徽章与行内代码胶囊 `5px–6px`、交互按钮/输入框/下拉器/配置面板 `8px`；`9999px` 全胶囊圆角**仅限**微型几何指示器与拨动开关。
5. **无色相先立层级，微体量释放语义色（`< 2%–5%` 视口面积）**：默认主强调采用高反差无彩色极性反转（Dark 纯白 `#FFFFFF` / Light 深墨 `#08090A`）；语义状态色严格收束在连接圆点、状态徽章与微竖条内，且所有状态徽章均配前置符号/单色矢量微图标，确保灰度模式下无障碍辨识。

---

## 2. 视觉系统与语义 Token 映射

### 2.1 字体栈与中英非对称配平规范

原型通过 Google Fonts 引入开源 `Geist`（`400, 500, 700`）与 `Geist Mono`（`300, 400, 500, 700`），并配置离线安全复合回退栈：

```css
--font-sans-cjk: "Geist", "Inter", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", sans-serif;
--font-mono-cjk: "Geist Mono", "JetBrains Mono", "IBM Plex Mono", "PingFang SC", "HarmonyOS Sans SC", "MiSans", "Source Han Sans SC", "Noto Sans SC", "Microsoft YaHei UI", monospace;
```

| 排版角色 | 适用组件范围 | 字体栈 | 英文规范 (`lang="en"`) | 中文配平规范 (`lang="zh-CN"`) | 数字与混排约束 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **H3 面板主标题** | README 预览主标题、空状态标题 | `--font-sans-cjk` | `20px` · `500` · LH `1.10` · `-0.04em` | `19px` · `500` · LH `1.30` · `-0.01em` | 严禁 `700/800` 粗体 |
| **H4 分节/抽屉标题** | 贴顶配置面板标题、编辑器分节标题 | `--font-sans-cjk` | `16px` · `500` · LH `1.10` · `-0.04em` | `16px` · `500` · LH `1.32` · `0em` | 左对齐，与徽章 `gap: 8px` |
| **H5 卡片/侧栏标题** | 侧边栏原生标题、模块手风琴标题 | `--font-sans-cjk` | `14.5px` · `500` · LH `1.15` · `-0.03em` | `14.5px` · `500` · LH `1.35` · `0em` | 严禁负字距粘连汉字 |
| **Control-Label** | 按钮、主视图切换项、输入框、下拉器、开关标签 | `--font-mono-cjk` | `13px–14px` · `500` · LH `1.20` · `-0.02em` | `13.5px–14px` · `500` (输入框 `400`) · LH `1.25` · `+0.02em` | 单行 `inline-flex` 垂直居中 |
| **Body-Dense** | 模块摘要、展开详情说明、校验提示、表格单元格 | `--font-mono-cjk` | `12.5px` · `400` · LH `1.50` · `-0.02em` | **`13px–14px`** · `400` · LH `1.60` · `+0.02em` | 中文多行严禁低于 `13px` |
| **Caption / Badge** | `14×8px` 章节眉标、状态徽章、时间戳、项目 `#ID` | `--font-mono-cjk` | `12px` · `400/500` · LH `1.25` · `-0.01em` | `12px` · `400/500` · LH `1.30` · `+0.02em` | 强制 `tabular-nums` 不折行 |
| **Code-Inline** | YAML 预览、`.csmlog` 日志行、短 SHA、路径胶囊 | `--font-mono-cjk` | `12px–12.5px` · `400` · LH `1.45` · `0em` | `12.5px` · `400` · LH `1.50` · `0em` | `bg-code-inline` + `1px border-subtle` |

- **数字与标点铁律**：所有统计计数、角标、项目 `#ProjectID`、短 SHA、版本号、时间戳、侧栏宽度读数均显式声明 `font-variant-numeric: tabular-nums`。中英/中数混排保留半角空格（`%`、`px`、`ms` 前不加空格）；中文统一采用全角标点与直角引号 `「」`。

### 2.2 圆角梯度白名单（Sharp-Technical Radius Scale）

| Token | 尺寸 | 严格限定适用范围 | 禁止事项 |
| :--- | :--- | :--- | :--- |
| `--radius-xs` | `2px` | 工作台结构外框、侧边栏紧凑概览状态条、行内通知横幅 | 禁止无度圆润化 |
| `--radius-sm` | `4px` | 模块手风琴卡片、搜索筛选工具栏底板、面包屑当前视图标签、概览统计小块 | **严禁**给卡片使用 `12px–24px` 圆角 |
| `--radius-md` | `5px` (`4px–6px`) | 状态徽章（固定 `5px`）、行内代码胶囊（`5px`）、文件装饰小标（`4px`） | 禁止把状态徽章做成 `9999px` 胶囊 |
| `--radius-lg` | `8px` | 主/次/静默按钮、引入方式切换按钮、文本输入框、下拉选择器、贴顶配置面板、细线网格表外框 | **严禁**把操作按钮做成 `9999px` 胶囊按钮 |
| `--radius-full` | `9999px` | **仅限 5 类微元件**：`14×8px` 章节眉标胶囊点、`2×16px` 手风琴左竖条、`8×8px` 状态圆点、`36×18px` 拨动开关轨道、`14×10px` 开关内部扁胶囊滑块 | 除上述 5 类外一律禁用 `9999px` |

### 2.3 双主题语义色彩 Token 对照表（Dark Default & Light Mode）

| 语义 Token | Dark Default (`data-theme="dark"`) | Light Mode (`data-theme="light"`) | 用途说明 |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#080A09` | `#F7F8F8` | 全局底层画布、编辑器代码底、内凹搜索框底、交替矩阵奇数行 |
| `--bg-surface-1` | `#131517` | `#EFF1F0` | 侧边栏一级卡片、手风琴项、贴顶配置面板、输入框、交替矩阵偶数行 |
| `--bg-surface-2` | `#232326` | `#DDDFDF` | 次要按钮常态底、未激活 `2×16px` 左竖条、卡片内 `1px` 分割线 |
| `--bg-surface-3` | `#303131` | `#CBD0CF` | 次要按钮 Hover 底、手风琴悬停竖条提亮底、强表面激活底 |
| `--bg-code-inline` | `#121616` | `#EFF1F0` | 行内代码胶囊、路径标签与短 SHA 底色 |
| `--text-primary` | `#FFFFFF` | `#060909` | 标题、激活态导航、表单录入值、主统计数字（对比度 `≥ 12:1`） |
| `--text-secondary` | `rgba(255, 255, 255, 0.80)` | `rgba(17, 17, 17, 0.75)` | 卡片描述、常规正文、次要按钮与常态导航文字（对比度 `≥ 7:1`） |
| `--text-muted` | `rgba(255, 255, 255, 0.68)` | `#5E6462` | 时间戳、辅助说明、输入框占位符、行号 |
| `--border-subtle` | `rgba(255, 255, 255, 0.08)` | `rgba(0, 0, 0, 0.06)` | 工作台区域 `1px` 分割线、卡片微描边、细线表格行分割线 |
| `--border-default` | `#303131` | `#D0D5D4` | 输入框、下拉器、`Switch` 轨道、贴顶配置面板外框 |
| `--border-strong` | `rgba(255, 255, 255, 0.25)` | `#A2ABAB` | 输入框/卡片 Hover 提亮边框、高对比选中态辅助描边 |
| `--accent-primary` | `#FFFFFF` | `#08090A` | 主按钮（Primary CTA）、引入方式选中态填充、开关开启态滑块 |
| `--text-on-accent` | `#08090A` | `#FFFFFF` | 置于 `--accent-primary` 之上的反色文字与微图标 |
| `--accent-ring-hover` | `rgba(255, 255, 255, 0.50)` | `rgba(8, 9, 10, 0.35)` | 主按钮 Hover 态 `0 0 0 2px` 扁平外扩光环（无模糊扩散） |
| `--status-success` | `#4ADE80` (底 `#043315` / 边 `#228B4E`) | `#15803D` (底 `#DCFCE7` / 边 `#16A34A`) | GitLab 已连接（含 PAT 认证与匿名公开模式）、模块 `✓ 已同步` 徽章 |
| `--status-warning` | `#FBBF24` (底 `#2B1D05` / 边 `#B45309`) | `#B45309` (底 `#FEF3C7` / 边 `#D97706`) | 远端落后 `↑ 可更新`、Release 无附件警示、离线降级/未连接警示状态条 |
| `--status-danger` | `#F87171` (底 `#310B0E` / 边 `#B91C1C`) | `#B91C1C` (底 `#FEE2E2` / 边 `#DC2626`) | GitLab 未连接或阻断异常（TLS / 403 红色报错状态条）、`! 待继续推送` 徽章 |
| `--status-info` | `#60A5FA` (底 `#0B1F3A` / 边 `#2563EB`) | `#1D4ED8` (底 `#DBEAFE` / 边 `#3B82F6`) | `! 外部源隔离` 徽章、宿主代理图片缓存标记 |
| `--status-violet` | `#C4B5FD` (底 `#1E1338` / 边 `#7C3AED`) | `#6D28D9` (底 `#EDE9FE` / 边 `#8B5CF6`) | 新发现 `+ 未纳管` 本地候选目录专属醒目提示色 |
| `--status-slate` | `#CBD5E1` (底 `#1B2228` / 边 `#475569`) | `#334155` (底 `#E2E8F0` / 边 `#94A3B8`) | 已登记 `⌂ 本地模块`（`method: local`）中性青灰识别色 |

---

## 3. 布局拓扑与宿主结构

### 3.1 外置「原型演示控制条」（Prototype Harness Bar）
置于工作台顶部的独立工程控制条（高 `44px`），不混入插件正式 UI，提供以下实时仿真控制：
1. **五种预设业务场景**：
   - `S1 未连接`：尚未建立 GitLab 连接（连接状态呈语义红 `× 未连接`），展开贴顶连接配置面板，工作区保留离线本地管理。
   - `S2 日常工作区`（**默认启动场景**）：已连接 `https://gitlab.com`（语义绿 `✓ 已连接`），默认激活 `工作区` 视图，完整呈现 5 类本地模块状态。
   - `S3 Release 附件校验`：自动切至 `模块库` 并展开 `acme-ate/daq/ni-daqmx-worker (#3104)`，选中 `Release` 与无 `assets.links` 的 `v2.1.0-src-only`，直观验证无附件阻断与「改用 Copy 引入」一键回退。
   - `S4 首次推送中断续推`：模拟远端空仓库已通过 `POST /api/v4/projects` 创建成功但首次 `git push` 网络中断，展示幂等「继续首次推送」恢复闭环。
   - `S5 连接异常诊断`：模拟连接异常（支持在 `TLS 证书校验失败` / `403 令牌权限不足` / `实例离线不可达` 三种子状态间切换诊断），连接状态呈语义红 `! 连接异常`，且顶部状态摘要栏按严重度分级着色（TLS/403 阻断报错呈醒目红色底框，离线缓存降级呈警示琥珀橙底框）。
2. **「无工作区目录」拨动开关（`Switch`）**：模拟 VS Code 未打开文件夹状态——自动切换并锁定至 `模块库`（`工作区` 与 `配置清单` 页签置为 `disabled`），支持搜索、筛选、展开详情与点击 `README` 预览文档，但所有模块的 `引入至工作区` 按钮置为 `disabled`。
3. **侧栏宽度预设与拖拽调节**：一键切换 `300px / 380px / 460px`，并支持拖拽侧边栏右边界 `1px` 分割条在 `280px–540px` 范围内连续调宽。
4. **主题与语言切换**：`Dark / Light` 双主题实时切换；`中文 / EN` 双语全量实时切换。

### 3.2 VS Code 工作台四区架构
1. **左侧活动栏（`44px`）**：单色几何矢量图标，当前激活「CSM 模块」容器（配 `2×16px` 左侧指示竖条）。
2. **CSM 模块侧边栏（默认 `380px`）**：
   - **原生标题栏（`36px`，常驻可见不被遮挡）**：左侧 `H5` 标题 `CSM 模块（GitLab 版）`，右侧静默工具按钮（`刷新菜单`、`发布模块`、`初始化配置`）。
   - **侧边栏内容区（`sidebar-body`）**：
     - **贴顶配置面板槽位（`top: 0` 紧贴内容区上沿）**：展开「GitLab 连接配置」或「发布模块至 GitLab」面板时贴齐内容区上沿（距上边沿 `0px`，圆角 `8px`），向下推开或置顶承载表单，绝不遮挡原生标题栏。
     - **紧凑连接状态条**：显示 `8×8px` 绿/红圆点、语义徽章（`✓ 已连接` / `✓ 匿名公开` / `× 未连接` / `! 连接异常`）、实例主机与账号摘要，点击可展开/收起贴顶连接配置面板。
     - **主视图切换栏**：`工作区`（默认激活）、`模块库`（`Catalog`）、`配置清单`（`Manifest`）。
     - **紧凑概览指标条**：单行窄高 `2px` 圆角表面条，克制显示核心计数与上下文单键同步入口（如 `同步落后模块`、`继续首次推送`），把首屏空间留给模块手风琴列表。
3. **右侧多标签主编辑器**：
   - 页签 1：`csm/csm-modules.yaml` —— 与左侧引入、更新、锁定/解锁、本地登记、建仓发布实时同步渲染，并对最新变更模块做行高亮提示。
   - 页签 2：`logs/bench-session.csmlog` —— 展示 `.csmlog` 语法着色与重复周期日志块（`×24 repeats` / `×12 repeats`）折叠/展开交互。
   - 页签 3：`README.md · Preview` —— 展示项目来源身份条（实例 + `path_with_namespace` + `#ProjectID` + 私有图片经宿主代理缓存标识）、SVG 消息路由拓扑图与 `.lvcsm` 调用代码。
4. **底部 `CSM GitLab` 输出日志通道与底部状态栏**：实时记录带毫秒时间戳的 API 与 Git 操作流水，显式体现凭据按实例基址隔离与 `SecretStorage` 保护策略。

---

## 4. 核心视图与交互组件契约

### 4.1 「工作区」视图（Workspace）模块状态矩阵

每张模块卡采用标志性 **`2×16px` 左竖条联动手风琴卡**（`bg-surface-1`，`border-radius: 4px`）；卡片右侧采用**上下双层右对齐结构**（上层放置只读锁/星标与 `+ / −` 展开符，下层放置状态徽章以释放标题行横向空间）；6 类工作区状态分配互不重复的专属微色相；展开区按钮统一采用**无边框底色「图标 + 文本」轻量双行工具栏**：
- **第一行（左起排列 + 右侧锁开关锚定）**：核心动作与 `README` 从左往右排列，`解锁 / 锁定` 按钮通过 `margin-left: auto` 固定在最右侧，与卡片右上角锁图标形成垂直对齐脊线；
- **第二行（水平均匀分布）**：`切换方式`、`打开目录`、`移除` 水平均匀分布；
- **高对比语义悬浮反馈**：常规项悬浮升至 `--bg-surface-3` + `--border-strong` 亮框；正向推进项（`同步更新` / `发布至 GitLab…` / `继续首次推送`）悬浮呈翡翠绿底框；`解锁` 悬浮呈琥珀橙提醒；破坏项（`移除` / `移除登记`）悬浮呈绯红底框。

| 模块类型 | 示例模块 | 零重复微图标与状态徽章 | 双行轻量图标工具栏（上行右锚定锁 / 下行水平均分） |
| :--- | :--- | :--- | :--- |
| **GitLab 受管 · 远端落后** | `csm-core/watchdog-monitor` (`#1024`) | 琥珀橙 `↑ 可更新` (`status-warning`) + `🔒 只读` | 上行：`↻ 同步更新`、`📖 README`、（右锚定）`🔓 解锁`；下行：`⇄ 切换方式`、`↗ 打开目录`、`🗑 移除` |
| **GitLab 受管 · 正常已同步** | `acme-ate/tcp-router` (`#2081`) | 翡翠绿 `✓ 已同步` (`status-success`) + `🔒 只读` | 上行：`📖 README`、（右锚定）`🔓 解锁`；下行：`⇄ 切换方式`、`↗ 打开目录`、`🗑 移除` |
| **外部源隔离模块** | `NEVSTOP-LAB/CSM-MassData-Parameter` (`github.com`) | 冰蓝 `! 外部源隔离` (`status-info`) + `🔒 只读` | 上行：`🔍 查找替代`、（右锚定）`🔓 解锁`；下行：`↗ 打开目录`、`🗑 移除` |
| **纯本地登记模块** | `station-calibrator` (`method: local`) | 青灰 `⌂ 本地模块` (`status-slate`) + `🔓 未锁定` | 上行：`↑ 发布至 GitLab…`、（右锚定）`🔒 锁定`；下行：`↗ 打开目录`、`🗑 移除登记` |
| **未纳管本地目录** | `dmm-agilent-34465a` (扫描候选) | 紫罗兰 `+ 未纳管` (`status-violet`) | 上行：`↑ 发布至 GitLab…`、`⌂ 登记本地模块`；下行：`↗ 打开目录` |
| **首次推送中断待恢复** | `dmm-agilent-34465a` (`#4092` 空仓已建) | 珊瑚红 `! 待继续推送` (`status-danger`) | 上行：`↑ 继续首次推送`；下行：`↗ 打开目录` |

### 4.2 「模块库」视图（Catalog）与引入契约

1. **检索与筛选栏**：
   - 搜索框：内凹 `--bg-canvas` 底 + `1px solid var(--border-default)` + `8px` 圆角，实时检索 `path_with_namespace`、`#ProjectID`、描述与 Topic。
   - 可见性筛选：`全部 / 公开 / 内部 / 私有`（统一采用未选中悬浮升阶、选中极性反色的动态切换范式）。
   - 多级命名空间子组筛选：采用统一 `8px` 圆角自定义下拉浮层组件（`.csm-select`），彻底替代操作系统原生直角 `<select>`。
   - 收藏筛选开关：严格采用 **`36×18px` 胶囊轨道 + `14×10px` 扁胶囊滑块** 的 `Switch` 控件（「仅看已收藏」）。
2. **同名跨子组项目唯一身份与右侧双层布局**：例如 `acme-ate/daq/ni-daqmx-worker (#3104 · LV2020)` 与 `acme-ate/legacy-rig/ni-daqmx-worker (#1892 · LV2018)` 并列展示；右上层放星标与 `+ / −`，右下层放 `✓ 已安装` 或兼容 LabVIEW 版本徽章。
3. **内嵌圆角引入配置舱（`.import-console`）**：
   - **三种引入方式按钮**：`Copy`（**默认选中**）、`Submodule`、`Release`；统一采用 `8px` 圆角与极性反色激活态。
   - **统一圆角自定义版本下拉器**：触发框与展开浮层均采用 `8px` 圆角、`Geist Mono` 等宽排版与当前项前置 `✓` 高亮。
   - **Release 附件合法性校验**：当选中 `Release` 且当前版本无 `assets.links` 附件（仅含自动源码包 `assets.sources`）时，显示前置 `!` 行内警示框并提供 **「改用 Copy 引入」** 一键回退按钮，同时禁用主引入按钮。
   - **底部单行紧凑操作栏（高 `28px`）**：左侧保留唯一实心反色主行动按钮 `引入至工作区`（`flex: 1`），右侧单行紧凑排列无底框轻量工具按钮 `[📖 README]` 与纯星标收藏图标按钮 `[☆ / ★]`（`280px–540px` 全宽度单行不折行）。

### 4.3 「配置清单」三层头部与贴顶配置面板契约

1. **「配置清单」紧凑三层摘要操作栏**：第 1 行展示受管项统计与 `Schema v3`，第 2 行（间距 `4px`）以微文件图标 + 次级等宽文本独立展示完整路径 `csm/csm-modules.yaml`（防窄栏截断且不显臃肿），第 3 行采用 `1fr 1fr` 等宽双按钮网格排列 `在编辑器查看` 与 `复制 YAML`。
2. **「GitLab 连接配置」面板**：
   - `GitLab 实例地址（HTTPS）`：兼容 `https://gitlab.com` 与自建实例 URL；实时与失焦双重校验 `https://` 协议头与主机名格式。
   - `访问方式`：`个人访问令牌 (PAT)` 与 `匿名公开模式` 动态极性反色切换；PAT 密码框右侧采用纯图标眼睛按钮（`Eye / Eye-off`）切换明暗文，释放横向输入空间。
   - 可折叠高级项：`自定义/自签名根证书（PEM，可选）`。
3. **「发布模块至 GitLab」面板**：
   - 待发布本地目录与目标命名空间均采用统一 `8px` 圆角自定义下拉浮层组件（`.csm-select`），消除原生直角弹出框割裂感。
   - **父组可见性策略联动**与**「模拟建仓后首次推送中断」拨动开关**。

---

## 5. 中英双语本地化键值表（i18n Keys Excerpt）

原型内置完整 `I18N` 字典，无任何硬编码漏翻文案，以下为核心键值摘录：

| 键值 Key | 简体中文 (`zh-CN`) | English (`en`) |
| :--- | :--- | :--- |
| `app.title` | `CSM 模块（GitLab 版）` | `CSM Modules · GitLab` |
| `conn.connected` | `已连接` | `Connected` |
| `conn.anonymous` | `已连接 · 匿名公开` | `Connected · Public Only` |
| `conn.disconnected` | `未连接` | `Disconnected` |
| `conn.error` | `连接异常` | `Connection Error` |
| `conn.panelTitle` | `GitLab 连接配置` | `GitLab Connection Settings` |
| `conn.caLabel` | `自定义/自签名根证书（PEM，可选）` | `Custom / Self-Signed Root CA (PEM, Optional)` |
| `conn.urlError` | `请输入以 https:// 开头的有效 GitLab 实例地址` | `Enter a valid GitLab instance URL starting with https://` |
| `nav.workspace` | `工作区` | `Workspace` |
| `nav.catalog` | `模块库` | `Catalog` |
| `nav.manifest` | `配置清单` | `Manifest` |
| `catalog.starredOnly` | `仅看已收藏` | `Starred Only` |
| `catalog.method.copy` | `Copy` | `Copy` |
| `catalog.method.submodule` | `Submodule` | `Submodule` |
| `catalog.method.release` | `Release` | `Release` |
| `catalog.noAssetWarn` | `所选 Release 仅含自动生成的源码包（无 assets.links 发布附件），不支持按附件安装。` | `Selected release only has auto-generated source archives (no assets.links packages) and cannot be installed as release assets.` |
| `catalog.fallbackCopy` | `改用 Copy 引入` | `Switch to Copy` |
| `catalog.importBtn` | `引入至工作区` | `Import to Workspace` |
| `common.readmeBtn` | `README` | `README` |
| `ws.syncUpdate` | `同步更新` | `Sync` |
| `ws.resumePush` | `继续首次推送` | `Resume Push` |
| `ws.findReplacement` | `查找替代` | `Find Replacement` |
| `ws.registerLocal` | `登记本地模块` | `Register Local` |
| `ws.publishGitLab` | `发布至 GitLab…` | `Publish to GitLab…` |
| `pub.panelTitle` | `发布模块至 GitLab` | `Publish Module to GitLab` |
| `pub.simulateInterrupt` | `模拟建仓后首次推送中断` | `Simulate Interrupted Initial Push` |

---

## 6. Simeon 设计规范第 8 章十条评审红线对照表

| 评审维度 | 本 v2 原型工程落实方式 | 状态 |
| :--- | :--- | :--- |
| **1. 双字体气质** | `h1–h5` 专用 `--font-sans-cjk` (`Geist`)；`body/button/input/select/table/nav/badge` 全量绑定 `--font-mono-cjk` (`Geist Mono`)。 | 已落实 |
| **2. 标题字重与字距** | 全部标题锁死 `font-weight: 500`；英文标题 `-0.04em / 1.10`，中文标题 `-0.01em ~ 0em / 1.28–1.35`。 | 已落实 |
| **3. 中文小字可读性** | 中文模式下主视图切换栏、多行说明、列表摘要与表格单元格全部设为 `13px–14px`、`Weight 400`、`LH 1.60`、`+0.02em`；仅单行徽章/时间戳用 `12px`。 | 已落实 |
| **4. 圆角梯度关系** | 结构条 `2px`、模块手风琴卡 `4px`、徽章 `5px`、按钮/输入框/下拉器/配置面板 `8px`；`9999px` 仅用于 `14×8px` 眉标点、`2×16px` 左竖条、`8×8px` 圆点与 `36×18px` 开关。 | 已落实 |
| **5. 表面与阴影** | 严格三级明度阶梯 + `1px` 描边；流内全部容器、卡片、按钮、输入框、面板常态 `box-shadow: none`，零毛玻璃模糊堆叠。 | 已落实 |
| **6. 悬停反馈克制度** | 主按钮 Hover 外扩 `0 0 0 2px var(--accent-ring-hover)` 扁平环；次要按钮与左竖条升一级表面明度；零 `translateY` 位移。 | 已落实 |
| **7. 章节对齐脊线** | 侧边栏面板、卡片、README 导语（限宽阅读轨）与配置矩阵全部左对齐纵向锚定。 | 已落实 |
| **8. 色彩面积纪律** | 主强调采用黑白高反差极性反转，语义绿/琥珀/红仅出现于微型连接点、徽章与左竖条，总面积远低于 `2%`。 | 已落实 |
| **9. 去色相无障碍** | 全部状态徽章带 `✓ / ↑ / ! / × / 🔒 / +` 前置符号或微图标；`:focus-visible` 提供 `2px` 键盘焦点环，鼠标点击无残留轮廓。 | 已落实 |
| **10. 原站特例隔离** | 纯净工程几何表面与单色拓扑矢量图，不含任何营销噪点壁纸、波点底纹或霓虹渐变。 | 已落实 |
