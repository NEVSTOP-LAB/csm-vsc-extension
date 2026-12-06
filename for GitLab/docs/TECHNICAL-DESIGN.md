# CSM 扩展 GitLab 版

## 1. 结论：可行，做成独立 VSIX

用户仍在 VS Code 里查看、引入和更新 CSM 模块，仓库来自用户配置的 GitLab.com 或自建 GitLab 实例。现有 GitHub 版保持原样，所有新增文件只放在 `.\for GitLab\`。

| 原有能力 | GitLab 版怎么处理 |
| --- | --- |
| 编辑 `.csmlog` / `.lvcsm` | 原样复用语法高亮、Hover、大纲、日志折叠、文件装饰和设置。 |
| 管理工作区模块 | 保留扫描、初始化、本地登记、关联、批量引入、更新、移除、锁定、切换引入方式、备份和子模块状态同步。复用 Git 流程，适配远端地址和凭据。 |
| 浏览和发布远端模块 | 保留发现、搜索、排序、收藏、README、离线缓存和 LabVIEW 版本识别。改用 GitLab 查询分支、标签、提交和 Release，并向有权限的个人或组／子组发布项目。 |

> [!IMPORTANT]
> 公开 API 支持所需能力，目标部署尚未验证。完整功能对等取决于能否**看私有 README 图片、装私有 Release 附件、创建项目并推送**。只有自动生成源码包的 Release 不算提供发布附件，检出 tag 也不能代替附件安装。

## 2. 架构：保留工作流，替换远端接入

### 现有 GitHub 版

![现有架构：模块管理器复用 VS Code 的 GitHub 登录，通过 REST 接口和 Git CLI 访问 GitHub.com](./github-architecture.svg)

### 拟议 GitLab 版

![拟议架构：语言与本地能力保持不变，远端接入改用 PAT，经 REST 接口和 Git CLI 访问 GitLab 实例](./gitlab-architecture.svg)

**对照着看：** 两图中相同位置对应相同职责。本地扫描、YAML 读写和模块操作沿用现有流程；认证和远端接入改用 PAT 与用户配置的 GitLab 实例。模块库、收藏、版本、README 和建仓经 GitLab API；拉取、推送和子模块操作仍走 Git CLI。模块管理器使用统一的项目、版本和文件模型，不直接处理 GitLab 响应。GitHub 不是备用来源。

## 3. 预期目录

这是**实现后的布局**，不是当前文件清单。`overlay` 只保留新增或替换的源码，原有语言功能、语法和图标不用再维护一份副本。

```text
for GitLab/
├── docs/
│   ├── TECHNICAL-DESIGN.md   # 本方案
│   ├── *-architecture.html   # GitHub 版与 GitLab 版的架构图源稿
│   ├── *-architecture.svg    # 在本方案中直接显示的架构图
│   └── prototype/            # 交互原型（HTML）与原型规格说明
├── .gitignore                # 仅排除此目录下的生成文件
├── upstream.json             # 上游基线提交和复用文件白名单
├── package.json              # 独立扩展清单和构建入口
├── package-lock.json         # GitLab 版依赖锁
├── package.nls*.json         # 中英文扩展清单文案
├── scripts/                  # 装配、构建、检查和 VSIX 打包
├── overlay/                  # 按上游相对路径叠加到临时构建树
│   └── src/
│       ├── modules/          # 模块管理接线及 GitLab 认证、目录、版本和下载
│       └── i18n/             # GitLab 版运行时文案
├── test/                     # GitLab 适配测试与功能回归
├── .tmp/                     # 生成：临时构建树、依赖及构建／测试输出
└── artifacts/                # 生成：内网分发用 VSIX
```

**怎么构建。** 从上游提交 `fc12d01001a3` 按白名单只读组装共享文件，在 `.tmp/` 叠加变体后编译、测试、打包。`.tmp/` 和 `artifacts/` 不进版本控制。升级上游时显式调整基线，检查叠加文件并重跑回归。安装自包含 VSIX 不需要原仓库。

**怎么隔离。** 首版在专用分支维护；GitHub 版继续从不含变体的原发布分支构建。根 `tsconfig.json` 没有限定 `include`，根 `.vscodeignore` 也没排除 `for GitLab`，不能在含变体的检出目录直接跑根构建或打包。同分支发布两个版本不在首版范围内；若将来需要，先隔离输入并核对两个 VSIX 的文件清单。

**怎么安装。** 内网分发独立 ID 的 VSIX（拟用 `NEVSTOP-LAB.csm-vsc-support-gitlab`）。首版启用 GitLab 版前先禁用 GitHub 版，两版保留相同语言 ID 和操作入口，不同时注册命令、视图及语言 Provider。保留 AGPL-3.0-only 及版权声明。VS Code 最低版本沿用 `engines.vscode: ^1.63.0`；HTTP 客户端不依赖全局 `fetch`（基线构建目标为 Node 14）。

## 4. 适配细节

### 连接、身份与缓存

- **连接**：用户级设置指定单个 HTTPS 实例，允许部署在子路径，工作区不能修改凭据目的地。按需为 API 和 Git 配置自定义 CA，不跳过 TLS 校验。
- **登录**：以 `/api/v4/user` 验证个人访问令牌（PAT），只在 VS Code `SecretStorage` 持久化。匿名仅看公开项目；按操作使用 `read_api`、`read_repository` 和 `api`（收藏、建仓），HTTPS 推送另验写仓权限。如部署允许 SSH，使用本机 SSH 凭据，不复用 PAT。
- **身份**：按「实例基址 + GitLab 项目 ID」区分项目。浏览器 `web_url` 与 HTTPS／SSH 克隆地址分开；匹配完整命名空间或规范化源地址，不按短名认领。私有缓存再按账号隔离；退出或切换账号不显示前一账号的数据。
- **本地配置**：尽量延用 `csm-modules.yaml`；`owner` 保存完整命名空间，`source` 保存无凭据的克隆地址。原有 GitHub 条目不自动迁移或联网更新；迁移需逐项确认目标项目和版本。

### 模块库、内容与发布

打开扩展时默认显示「工作区」；未打开工作区文件夹时显示「模块库」，可搜索和预览，不执行本地引入。手动引入模块时默认选 `copy`。

| 流程 | GitLab 版行为 |
| --- | --- |
| 找模块并收藏 | Projects API 按 `topic=csm-modsets` 分页（以目标版本为准）。映射 `path_with_namespace` 等字段，`internal` 不视为公开。沿用筛选和同名显示策略；同名分组不影响关联。自动收藏的 CSM 核心项目可配置，未配置不发请求。 |
| 看 README 与 LabVIEW 版本 | 按默认分支的 README 路径和 ref 解析相对图片，私有图片由扩展宿主取回后作为本地资源渲染。LabVIEW 版本优先读 topic，再按需查询仓库树和文件。 |
| 选版本并引入 | 分支、标签和提交走仓库 API，保留 Git CLI 回退。Release 只安装 `assets.links` 中可下载的附件，排除 `assets.sources`；没有可用附件就明确提示。 |
| 发布本地模块 | 向导列出个人及候选组／子组，建仓以 `POST /projects` 的权限结果为准。随后沿用首次提交、推送和写回配置流程。建仓成功但推送失败应能继续推送，不重复建仓。 |

> [!NOTE]
> 已存令牌不回传 Webview，也不写进 Webview 持久化状态、Git 配置、URL、日志或缓存。下载只访问配置允许的来源，跨源重定向不转发 GitLab 凭据，独立附件服务单独验来源和认证。Git 同样只对校验过的实例提供凭据，递归子模块也不能把凭据带到其他主机。离线保留本地操作和当前账号的缓存；认证失败、权限不足、项目不可见、附件不可用与网络错误分别提示，文案沿用中英本地化。

## 5. 实施与验收

1. **先验证目标实例的三条链路。** 确认 GitLab 版本、实例基址、CA 和认证政策。在多级命名空间的私有项目中，实际读取 README 图片、下载 Release 附件；再确认组／子组建仓与默认分支权限，走通建空项目和首次推送。通过后再接完整界面。
2. **再做独立构建与 GitLab 适配。** 先打包并对照基线验证语言功能，再接认证、目录、项目身份、README、版本和发布。覆盖匿名／登录／离线、分页、同名子组项目、切换账号、拒权、重定向的凭据隔离及推送失败后恢复。
3. **最后安装 VSIX 验收。** 在所声明的最低 VS Code 版本上验证语言功能及 `submodule`、`copy`、`release`、`local` 对应流程，包括单选指定版本、批量使用默认分支、更新、切换方式、锁定和移除。阻断 GitHub、保留内网 GitLab 访问再复测；确认运行时无 GitHub 请求，并确认构建未写入 `for GitLab` 之外的仓库文件。

接口参考：[Projects](https://docs.gitlab.com/api/projects/) · [REST 认证](https://docs.gitlab.com/api/rest/authentication/) · [Repository Files](https://docs.gitlab.com/api/repository_files/) · [Releases](https://docs.gitlab.com/api/releases/) · [Release Links](https://docs.gitlab.com/api/releases/links/) · 原型设计（v2）：[交互规格说明](./prototype/v2-20261206-103609/PROTOTYPE-SPEC.md) · [可交互 HTML 原型](./prototype/v2-20261206-103609/gitlab-extension-prototype.html) · [图解用户手册](./prototype/v2-20261206-103609/USER-MANUAL.md)
