# 01 GitLab 登录人工验证手册

本轮验收 **GitHub 与 GitLab 的登录和会话管理**。GitLab.com 使用 HTTPS，自建 GitLab 使用本地 HTTP 和个人访问令牌（PAT）。GitLab 模块目录、下载、建仓、发布、浏览器 OAuth 和自建 HTTPS 均不在本轮范围内。

## 1. 安装到独立测试窗口

1. 已有 VS Code Desktop 可以直接使用；未安装时，从 [VS Code 下载页](https://code.visualstudio.com/Download) 安装 Windows 版。不要用 `vscode.dev` 做本轮验收。
2. 在**当前工作区根目录**打开 PowerShell，用独立的用户数据和扩展目录启动 VS Code。不重载或关闭日常窗口：

   ```powershell
   code --new-window --user-data-dir "$PWD\tmp\gitlab-manual-user" --extensions-dir "$PWD\tmp\gitlab-manual-extensions"
   ```

3. 在测试窗口按 `Ctrl+Shift+P`，运行「扩展：从 VSIX 安装…」/ `Extensions: Install from VSIX...`，选择当前工作区的 `for GitLab\build\csm-vsc-support-0.0.26-gitlab-test.vsix`。`for GitLab\build` 只保留最新测试包，不要从 Marketplace 替代安装。
4. 确认「扩展」页显示 **Communicable State Machine(CSM) / 可通信状态机(CSM)**，版本 `0.0.26`。打开侧边栏 **CSM Modules / CSM 模块 → … → 管理登录**，也可在命令面板运行「CSM 模块：管理登录」。

已安装同版本旧测试包时，先关闭独立测试窗口，在工作区根目录执行以下命令覆盖安装，再用第 2 步重新启动：

```powershell
code --user-data-dir "$PWD\tmp\gitlab-manual-user" --extensions-dir "$PWD\tmp\gitlab-manual-extensions" --install-extension "$PWD\for GitLab\build\csm-vsc-support-0.0.26-gitlab-test.vsix" --force
```

## 2. 准备登录信息

- **GitHub**：使用自己的测试账号，在 VS Code 打开的授权流程中完成登录。不需要为 GitHub 新建 PAT。
- **自建 GitLab**：让运行测试窗口的电脑连接到受信任的 NAS 本地网络。准备实例**根地址**，例如 `http://gitlab.local:34387/gitlab/`；保留实际端口和部署子路径，去掉 `/users/sign_in`，不要填 API 地址。
- **GitLab PAT**：为每个要测试的实例分别准备非管理员测试账号的短期 PAT，选择 `read_user` 权限。GitLab.com 的令牌输入框提供打开令牌管理页的入口。没有 GitLab.com 测试账号时，记录相应用例为「跳过」；不要把 NAS PAT 用于 GitLab.com。

> [!WARNING]
> 本地 HTTP 不加密。只在受信任的测试网络中使用新令牌，并直接粘贴进扩展的遮蔽输入框。不要使用已在聊天中发过的令牌，也不要把密码或令牌放进截图、日志或反馈。联调结束后在对应 GitLab 实例撤销测试令牌。

## 3. 逐项验收

按顺序执行；不具备的条件记为「跳过」并说明原因，不记为通过。

| 编号 | 操作 | 预期结果 |
| --- | --- | --- |
| **M01** 安装与入口 | 按第 1 节安装，从侧边栏 `…` 和命令面板分别打开「管理登录」。 | 两个入口都打开同一列表。干净的测试窗口中，GitHub 与 GitLab 都显示「未登录」。 |
| **M02** 仅 GitHub | 选 GitHub，完成 VS Code 的授权，再打开「管理登录」。 | 显示 GitHub 账号，GitLab 仍未登录。原有 GitHub 登录、退出入口仍可用。 |
| **M03** 本地 HTTP 确认 | 选 GitLab →「自建 GitLab（本地 HTTP）」→ 填根地址。在风险提示中先选「返回」，再次提交地址并取消。 | 提示显示完整目标、HTTP 明文风险和恢复会话的行为。返回可修改地址；取消不建立 GitLab 会话，也不影响 GitHub。 |
| **M04** GitHub + 自建 GitLab | 重走 M03，选「继续使用 HTTP」，在遮蔽输入框粘贴自建实例 PAT，提交。 | 输入框显示目标、`read_user` 权限和 HTTP 提示；成功后两方同时在线。GitLab 显示 `@用户名` 与完整实例地址。 |
| **M05** 重验与失败切换 | 进入已登录的 GitLab，先选「重新验证」。再选「更换实例或账号」，给同一目标输入一个**随手编造的假值**，看到错误后取消。 | 重验成功显示账号；错误留在输入框，可修正重试。失败及取消后原 GitLab 和 GitHub 会话仍在。 |
| **M06** 重开恢复 | 关闭**测试窗口**，用第 1 节同一条命令重新打开，等片刻再查看「管理登录」。 | 不自动弹出登录向导；GitHub 与 GitLab 会话分别恢复。若 NAS 暂不可达，GitLab 显示暂无法验证，不影响 GitHub。 |
| **M07** 分别退出 | 双登录状态下先退出 GitLab，确认 GitHub 仍在线；再登录自建 GitLab，从管理列表退出 GitHub，并完成 VS Code 的退出确认。 | 第一次变成「仅 GitHub」，第二次变成「仅 GitLab」。仅登录 GitLab 时，GitHub 原入口仍处于未登录状态，不会解锁 GitHub 私有模块操作。退出 GitLab 不撤销服务器端 PAT。 |
| **M08** GitLab.com 与成功切换 | 从自建 GitLab 的「更换实例或账号」选择 GitLab.com，使用 GitLab.com 的短期 PAT。重新登录 GitHub，再退出两方。 | GitLab.com 不显示 HTTP 风险确认。成功后 GitLab 项只显示新实例；可与 GitHub 同时在线，最后可回到两方均未登录。 |
| **M09** 已保存令牌被撤销 | 用一个专门为本项创建的短期自建 PAT 登录，在 GitLab 网页撤销**该测试令牌**，回到扩展点「重新验证」。 | GitLab 提示验证失败，列表显示「需要重新登录」。另一方会话维持原状。 |
| **M10** 地址拒绝与 GitHub 回归 | 尝试在自建入口输入 HTTPS 根地址或含查询参数的地址，不提交任何真实 PAT。随后用 GitHub 测试账号刷新在线模块目录、打开一个已知模块的 README。 | 自建入口保留在地址输入并提示修正。GitHub 在线目录和 README 仍按原规则工作。 |
| **M11** 切窗复制 | 打开自建 GitLab 登录或「更换实例或账号」。在地址框先输入 `http://`，按 `Alt+Tab` 切到另一应用复制地址，再切回并补全。确认 HTTP 风险后，在 PAT 框输入任意假值，再切出、切回，最后按 `Esc`，不要提交。此项不需要连接 NAS，可用 `http://127.0.0.1:18080`。 | 两次切回都留在原输入步骤，已输入的部分保留，PAT 仍遮蔽。`Esc` 关闭输入框，不建立或替换会话。 |

定位界面问题时可引用[01 登录差量原型](../prototype/01%20GitLab%20登录差量原型.md)的编号，例如 `M03 / UI-09`（HTTP 风险确认）或 `M11 / UI-04`（地址切窗）、`M11 / UI-05`（PAT 切窗）。

## 4. 反馈模板

一个问题记录一条。用例 ID、实际停在哪一步和**完整错误文案**比「登录不了」更有帮助。需要日志时，打开「查看 → 输出」，选择 **CSM 模块 / CSM Modules**，只截取与故障时间对应的几行，并脱敏后粘贴。

```text
结果：失败 / 跳过
用例编号与区域：M__ / UI-__（没有对应界面，可省略 UI 编号）
发生时间与时区：
VS Code Desktop 版本 / 操作系统：
扩展版本 / VSIX 文件名：
平台：GitHub / GitLab.com / 自建 GitLab（版本如已知）
操作前状态：GitHub 已登录/未登录；GitLab 已登录/未登录/暂无法验证
自建环境（如适用）：域名或 IP（可脱敏）/ HTTP / 端口 / 有无子路径 / 测试窗口是否在同一受信任网络
步骤：1. …  2. …  3. …
期望：
实际及完整报错：
复现频率：每次 / 偶发（次数）/ 仅一次
脱敏截图或「CSM 模块」输出：
```

完成后关闭独立测试窗口，在 GitLab 撤销本轮的测试 PAT。无需重载日常 VS Code 窗口。
