# 01 GitLab 登录差量原型

只展示新增或变化的区域。反馈时引用图中的编号，例如「UI-05：令牌权限提示放到地址下一行」。

## 入口与平台状态

![UI-01：标题栏更多菜单中的管理登录；UI-02：平台列表分别显示 GitHub 与 GitLab 的状态](assets/login-entry.svg)

## 实例选择

![UI-03：选择 GitLab.com 或本地自建 GitLab；UI-04：本地 HTTP 实例根地址输入](assets/login-instance.svg)

![UI-09：在输入 PAT 前确认完整的 HTTP 目标及明文风险，默认返回](assets/login-http-confirm.svg)

## PAT 输入与失败反馈

![UI-05：显示 HTTP 目标、权限与明文提示，遮蔽令牌；UI-06：错误在输入框下方，保留返回和取消](assets/login-token.svg)

GitLab.com 使用同一输入流程，不显示 HTTP 提示，并提供令牌管理入口。

## 已连接的 GitLab

![UI-07：显示 GitLab 账号与实例；UI-08：重新验证、更换和仅退出扩展中的 GitLab 会话](assets/login-account.svg)
