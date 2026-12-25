# GitHub 与 GitLab 登录设计

> [!NOTE]
> 首版登录设计。范围仅包含 GitLab 连接与身份验证、GitHub/GitLab 会话共存。不包含 GitLab 模块发现、下载、创建仓库、发布或 Git 命令认证。已登录不代表相应模块操作已受支持。

## 1. 首版登录方式

GitHub 沿用 VS Code 内置的 GitHub 登录。GitLab.com 和自建 GitLab 共用个人访问令牌（PAT）登录：用户在 GitLab 网页创建令牌并复制到 VS Code，扩展验证令牌并建立会话。扩展不收集 GitLab 用户名和密码。

| 方式 | 首版处理 | 适用条件 |
| --- | --- | --- |
| GitLab PAT | 支持 | GitLab.com 使用原生 HTTPS；自建首版仅支持本地 HTTP。身份检查使用 `read_user` 权限，不要求完整 `api` 权限。 |
| 浏览器 OAuth | 不纳入首版 | 用户浏览器授权后回到扩展，无须粘贴令牌。授权码 + PKCE 需要在目标实例注册 OAuth 应用及回调地址。禁用 PAT 的实例不在首版支持范围。 |

首版支持一个 GitHub 会话和一个 GitLab 会话同时在线。GitLab 会话可指向 GitLab.com 或任意受支持的自建实例；不要求同时维持两个 GitLab 实例或同一实例的多个账号。

## 2. 登录入口与交互

在模块管理侧边栏提供「管理登录」入口，并在命令面板提供同一命令。使用 VS Code 原生 Quick Pick 展示 **GitHub** 和 **GitLab** 两项，无论是否登录，两项始终可见。已有的 GitHub 专属登录和退出命令保留原语义。

| 选择项 | 未登录 | 已登录 |
| --- | --- | --- |
| GitHub | 调用现有 VS Code GitHub 登录流程 | 显示账号，提供退出入口；退出仍遵循 VS Code 的 GitHub 账号行为 |
| GitLab | 选择 GitLab.com 或自建实例，输入并验证 PAT | 显示实例地址和 `@用户名`，提供「重新验证」「更换实例或账号」「退出」 |

GitLab 登录流程：

1. 选择 `GitLab.com` 或「自建 GitLab（本地 HTTP）」。自建项填写实例根地址，例如 `http://gitlab.local:34387/gitlab/`，并确认完整目标和明文传输风险。选择返回或取消时不采集或发送令牌。
2. 令牌输入框显示目标实例和权限；GitLab.com 提供打开令牌管理页的入口，本地 HTTP 显示明文提示，不引导打开 GitLab 登录网页。原生密码输入框隐藏令牌、允许粘贴；不在 Webview 中采集或传递令牌。
3. 提交后显示「正在验证」并允许取消。成功后显示目标实例与 GitLab 返回的用户名；输入错误留在对应步骤说明修正方式。取消不改变已有会话。更换实例或账号时，只有新会话验证并保存成功才替换旧会话。

状态用文字区分，不依赖颜色。入口、返回、取消及重试均可通过键盘完成；启动和后台状态检查不得弹出登录窗口。

地址和 PAT 输入框在切换窗口时保留当前输入；按 `Esc` 取消。未提交的 PAT 不持久化。

## 3. 会话与请求边界

当前模块控制器的 `signedIn`、账号及模块缓存都按 GitHub 处理。登录层新增独立的 GitLab 会话，不将原有 `signedIn` 改为「任一平台已登录」。账号入口汇总两方状态；现有 GitHub 操作只认 GitHub 会话，未来 GitLab 操作只认目标实例的 GitLab 会话，不按最近登录顺序选择凭据。

| GitHub | GitLab | 账户入口与操作语义 |
| --- | --- | --- |
| 未登录 | 未登录 | 两项均可登录；保留现有 GitHub 未登录行为 |
| 已登录 | 未登录 | GitHub 按原有规则可用；可以另行连接 GitLab |
| 未登录 | 已登录 | 显示 GitLab 账号；不解锁 GitHub 私有操作或 GitHub 专属命令 |
| 已登录 | 已登录 | 分别显示两项；任一方退出或失效不清除另一方的会话或缓存 |

- GitLab 会话在 VS Code `SecretStorage` 中保存实例根地址、令牌、用户 ID 和用户名。身份以「规范化实例地址 + GitLab 用户 ID」识别，显示名不参与匹配。令牌不写入配置、工作区、日志或遥测。
- GitLab.com 固定使用 HTTPS 且校验证书，不降级到 HTTP。自建地址保留端口和部署子路径，拒绝内嵌凭据、查询参数或片段，不从仓库配置自动改写登录目标。
- 自建 HTTP 是按实例确认的例外。每次发送前约束实际连接目的地为扩展宿主可达的回环、私网或链路本地地址；主机名（包括 `.local`）也按实际连接地址判断，不只检查后缀。确认绑定完整实例根地址及该会话，不能沿用到另一地址。恢复时仅对已确认的实例静默复验；尚未确认或目的地校验失败时不发送 PAT，提示用户处理。
- 验证请求为实例根地址下的 `GET api/v4/user`，使用 `PRIVATE-TOKEN` 请求头，不跟随重定向。仅在成功响应包含有效用户 ID 和用户名时建立会话。扩展端对切换和退出后的迟到响应不更新状态。
- GitLab 退出只删除扩展中的 GitLab 会话，不注销浏览器或撤销服务器端令牌；界面标明该区别。GitHub 会话继续由 VS Code 管理，不复制其令牌到 GitLab 存储。

## 4. 恢复、错误与验收

重启后恢复保存的会话，并静默验证：确认前显示「验证中」或「暂无法验证」，不把本地存在令牌标成已验证。网络超时、证书失败或服务暂不可用时保留已存凭据，允许重试，不自动退出。已存令牌被明确拒绝（`401`）时将该 GitLab 会话标为「需要重新登录」；`403` 提示检查权限或实例策略，不笼统判为过期。错误信息仅显示平台、实例及可执行下一步，不显示令牌、请求头或原始响应体。

- GitLab.com（HTTPS）和一个自建实例（本地 HTTP）分别登录成功。覆盖本地主机名、非默认端口及子路径。未确认、取消、目标解析到公网或 HTTPS 证书无效时不发送 PAT；响应重定向时不转发 PAT。
- 覆盖四种会话组合，并分别在「双登录」时退出一方；GitLab 登录、退出或失效不改变 GitHub 私有模块的权限判断。重启后静默恢复，不弹窗。
- 覆盖错误令牌、令牌撤销、断网、取消、切换失败、退出后迟到响应。验证失败的候选令牌不写入存储，切换失败不清除已有会话。
- 自建联调提供测试实例的版本、根地址和 PAT 策略。只在受控本地网络使用非管理员测试账号的短期令牌，由测试人员在扩展内输入，联调后在 GitLab 撤销。不在聊天中发送账号密码或令牌。

## 5. 已确认范围与联调前提

- GitLab 首版使用 PAT，支持 GitHub 与一个 GitLab 实例同时在线，不要求 GitLab.com 与自建实例同时在线。
- 自建首版支持受控本地网络上的 HTTP，不要求测试实例先配置 HTTPS。自建 HTTPS 与公网 HTTP 不在首版范围内。

参考：[GitLab REST 认证](https://docs.gitlab.com/api/rest/authentication/)、[个人访问令牌](https://docs.gitlab.com/user/profile/personal_access_tokens/)、[GitLab OAuth 应用](https://docs.gitlab.com/integration/oauth_provider/)、[OAuth 2.0 API](https://docs.gitlab.com/api/oauth2/)、[VS Code Authentication 与 SecretStorage](https://code.visualstudio.com/api/references/vscode-api#SecretStorage)。
