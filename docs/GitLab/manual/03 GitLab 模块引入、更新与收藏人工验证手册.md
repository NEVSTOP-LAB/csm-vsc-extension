# 03 GitLab 模块引入、更新与收藏人工验证手册

> [!NOTE]
> 本轮验收 **GitLab 模块收藏（Star）、勾选与单选应用（`submodule` / `copy` / `GitLab Release`）、版本选择与更新、三种引入方式互转、远端新提交检测及本地未管理目录关联在线仓库**。实机验收针对 **NAS 私有 GitLab（本地 HTTP）**；GitLab.com（HTTPS）实机状态单列为「待验证」。一键创建 GitLab 仓库并发布属于下一阶段（`04`）。

## 1. 覆盖安装最新测试包到独立窗口

1. 若此前打开过独立测试窗口，先关闭该测试窗口（无需关闭或重载日常开发的 VS Code 窗口）。
2. 在**当前工作区根目录**打开 PowerShell，强制覆盖安装 `for GitLab\build` 下的唯一最新测试包，再启动独立测试窗口并打开一个测试用本地 Git 仓库：

   ```powershell
   code --user-data-dir "$PWD\tmp\gitlab-manual-user" --extensions-dir "$PWD\tmp\gitlab-manual-extensions" --install-extension "$PWD\for GitLab\build\csm-vsc-support-0.0.26-gitlab-test.vsix" --force
   code --new-window --user-data-dir "$PWD\tmp\gitlab-manual-user" --extensions-dir "$PWD\tmp\gitlab-manual-extensions"
   ```

## 2. NAS 测试前置准备

- **测试令牌（PAT）升级为 `api` 权限**：
  - 02 阶段的 `read_api` 仅覆盖接口读取；本轮需执行 HTTP Git 克隆（需 `read_repository`）与收藏切换（`POST`，需 `api`）。
  - 请在 NAS GitLab 个人设置中新建一个勾选 **`api`** 权限的短期测试 PAT，通过 `CSM 模块 → … → 管理登录 → GitLab → 更换实例或账号` 换入（输入框下方提示对应 `UI-03-09`）。
- **测试模块仓库准备**：
  - 至少 1 个带 `csm-modsets` 主题的 NAS GitLab 模块仓库（建议含多个 commit 或至少 1 个 git tag；如需测 `M03-05` Release 引入，可在该仓库 Releases 页新建一个挂载了 `.zip` 附件链接的 Release）。
  - 准备一个本地测试 Git 仓库作为 VS Code 工作区（空仓库执行 `git init` 并做一次初始提交即可，便于验证 `submodule` 模式）。

> [!WARNING]
> 本地 HTTP 明文传输令牌。请仅在受信任的本地网络测试窗口中输入短期测试 PAT，切勿粘贴到聊天或截图中；验收完成后在 NAS GitLab 撤销该测试令牌。

## 3. 逐项验收清单

按顺序执行；界面区域可对照 [03 差量原型](../prototype/03%20GitLab%20模块引入、更新与收藏差量原型.md) 中的 `UI-03-00` ~ `UI-03-10` 标号。

| 编号 | 操作步骤 | 预期结果 |
| --- | --- | --- |
| **M03-01** 卡片全功能启用与收藏切换（`UI-03-01`、`UI-03-03`、`UI-03-04`） | 刷新 GitLab 模块目录后悬浮在 NAS 模块卡片上；点击右上角星标收藏，再点击一次并在确认框中取消收藏；右键点击该卡片查看上下文菜单。 | 勾选框与星标均已解除置灰正常可用；点击后切换为黄色实心星，再次点击确认后恢复空心星；右键菜单完整展示「应用到工作区 / 更新已应用模块 / 从工作区移除 / 在 GitLab 中打开 / 打开 README / 收藏仓库 / 选择模块」。 |
| **M03-02** 单选 `submodule` 引入与多级子组落盘（`UI-03-02`） | 右键 NAS GitLab 模块卡片 →「应用到工作区」→ 选择「子模块」→ 选择根目录或自定义命名空间 → 选择「使用默认分支」并确认。 | 无需在终端或系统弹窗重复输入账号密码，直接拉取成功；工作区分组出现带 GitLab 狐狸图标与绿色竖线的已管理卡片，文件默认锁定只读；打开 `csm/csm-modules.yaml` 可见 `owner` 完整保留群组/子群组路径，`source` 为 NAS 仓库地址。 |
| **M03-03** 指定历史版本与更新模块（`UI-03-02`） | 点击上述已管理 GitLab 卡片右上角的「更新」图标 → 选「提交记录」或「标签」切换到较早版本；成功后再次点「更新」→ 选置顶「更新到最新」。 | 提交记录和标签列表正常从 NAS 拉取；回退旧版本后卡片版本徽章（及悬浮提示）同步更新；切回分支最新时正常拉取最新提交。 |
| **M03-04** `copy` 引入与双源混合批量勾选（`UI-03-00`） | 同时登录 GitHub 与 NAS GitLab 并「刷新全部在线模块目录」；在目录中勾选 1 个 GitHub 模块 + 1 个未应用的 NAS GitLab 模块，点击侧边栏标题栏的「应用到当前仓库」图标，选择「复制」并确认。 | 两个跨源模块一次性批量拉取成功，工作区已管理分组同屏并存带反色提亮 GitHub 图标与彩色 GitLab 图标的两张已管理卡片，互不干扰。 |
| **M03-05** `GitLab Release` 引入与三种方式互转（`UI-03-05`、`UI-03-06`） | （若 NAS 测试仓库建有带附件的 Release）对单个 GitLab 模块执行应用或对已管理 GitLab 卡片右键 →「切换引入方式」。 | 第三项动态显示为 **`GitLab Release`**；选择后列出 Release 列表（自动排除源码包），选中后成功下载解压附件到模块目录，且可在 `子模块 / 复制 / GitLab Release` 三者间正常互转。（无测试 Release 时可记为跳过，验证菜单显示 `GitLab Release` 即可。） |
| **M03-06** 本地未管理文件夹「关联在线仓库」（`UI-03-07`、`UI-03-08`） | 在工作区 `csm/` 下新建一个含任意 `.vi` 空文件的测试目录，点击「刷新 → 重新搜索本地模块」；在出现的「未管理」卡片右上角点击链接图标（关联在线仓库）。 | 候选列表同时列出已缓存的 GitHub 与 NAS GitLab 模块（同名文件夹优先置顶），每项右侧清晰标注 `GitLab · 私有/内部/公开` 或 `GitHub · 公开/私有`；选中 NAS 模块确认后成功转为受管理的 `copy` 模块。 |
| **M03-07** 远端新提交提示与移除清理（`UI-03-02`） | 若有按分支跟踪的 GitLab `submodule`，在 NAS 网页端向该仓库默认分支新增一次提交，回到扩展执行「刷新 GitLab 模块目录」；最后右键已管理 GitLab 模块执行「从工作区移除」。 | 刷新后该已管理卡片出现黄色 `远端有新提交` 徽章；执行移除后本地目录与 `csm-modules.yaml` 对应记录清理干净，其他 GitHub 已管理模块不受影响。 |
| **M03-08** 低权限令牌精准提示（可选，`UI-03-10`） | 换用仅含 `read_api`（不含 `api` 与 `read_repository`）的令牌点击星标或克隆私有 GitLab 仓库。 | 点击星标提示需勾选 `api` 权限，克隆私有库提示需勾选 `read_repository` 或 `api` 权限，并提供「管理登录」入口。 |

## 4. 问题反馈模板

遇到不符合预期的情况时，请按以下格式反馈：

```text
结果：失败 / 跳过 / 体验建议
用例与原型区域：M03-__ / UI-03-__
操作模式：submodule / copy / GitLab Release / 关联仓库 / 收藏切换
PAT 权限范围：api / read_api + read_repository / 其他
复现步骤：1. …  2. …  3. …
期望表现：
实际表现与完整报错文案：
脱敏截图或「输出 → CSM 模块」相关日志：
```

验收完成后关闭独立测试窗口，并在 NAS GitLab 网页撤销本轮创建的测试 PAT。
