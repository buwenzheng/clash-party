# MCP

在「设置 → MCP」启用服务。默认地址为 `http://127.0.0.1:28765/mcp`，端口和 Token 在该页面配置。客户端使用 Streamable HTTP，并在请求中发送 `Authorization: Bearer <token>`。

服务默认关闭、默认只读。「允许 MCP 编辑和操作」开启后，默认每次写入或运行操作还需要本机确认；取消或无法显示确认窗口均不执行。确认窗口默认选择取消。

首次启用时若 Token 为空，应用会自动生成 Token。

「MCP 操作免确认」（`mcpAutoApprove`）默认关闭，需在应用设置中开启 MCP 和写权限后才能操作该开关。开启后，已获写权限的客户端可直接执行编辑、重载、重启等 MCP 操作。鉴权、参数校验、编辑版本检查、并发限制和执行前的权限/取消复查仍然生效；只开启免确认不能获得写权限。关闭免确认后，后续操作恢复本机确认；尚未执行的免确认操作在执行前检测到此变化会返回 `APPROVAL_REQUIRED`。已经显示的确认窗口仍以本次用户选择为准。Agent 配置导入的本机确认不受此开关影响。

客户端参数、工具 annotations 或 `confirm=true` 都不能开启写权限或免确认。`get_state.permissions.localConfirmationRequired` 返回当前是否需要本机确认，写工具描述也会说明此策略。

此接口面向原生 MCP 客户端，只监听 IPv4 loopback，检查 Host，并拒绝含 Origin 的浏览器请求。Token 不能代替应用内的写权限和确认策略；拥有 Token 的客户端可以读取下述公开状态，也可以使用应用中已经保存的测速地址进行测速。

## Agent 一键导入

在「设置 → MCP → 一键导入 Agent」选择客户端。导入前会先保存当前端口和 Token；必须已启用 MCP。

| 客户端      | 导入方式                                                                                                                                     |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Cursor      | 调用原生 `cursor://…/mcp/install` 协议，在 Cursor 确认安装                                                                                   |
| VS Code     | 调用原生 `vscode:mcp/install` 协议，在 VS Code 确认安装                                                                                      |
| Claude Code | 本机确认后，在 `~/.claude.json` 的 `mcpServers.clash-party` 添加或替换 HTTP 服务；设置了 `CLAUDE_CONFIG_DIR` 时使用该目录下的 `.claude.json` |
| Codex       | 本机确认后，在 `~/.codex/config.toml` 的 `mcp_servers.clash-party` 添加或替换 HTTP 服务；设置了 `CODEX_HOME` 时使用该目录下的 `config.toml`  |

配置只包含本机 MCP 地址和 Bearer 鉴权头，不会开启 MCP 写权限。导入接口仅接受上述客户端标识，不接受自定义链接、命令、路径或配置内容，也不会作为 MCP 工具暴露。

## 工具

工具通过标准 `tools/list` 自描述。参数是具名字段，额外字段会被拒绝。

| 工具                                                  | 用途                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| `get_state`                                           | 应用/内核状态、当前配置摘要、操作模式、游戏加速摘要及写权限 |
| `list_profiles`                                       | 配置元数据及编辑所需的 `revision`                           |
| `get_core_version`                                    | 正在运行的 Mihomo 版本                                      |
| `list_proxy_groups`、`list_group_members`             | 策略组、成员和当前选择                                      |
| `list_rules`、`list_providers`                        | 运行时规则及集合摘要                                        |
| `test_proxy_delay`                                    | 已有组成员测速，仅使用应用保存的测试地址                    |
| `select_profile`、`update_profile`                    | 切换已有配置、刷新已有远程订阅                              |
| `select_proxy`、`reset_proxy_selection`               | 选择组内成员、取消固定选择                                  |
| `set_proxy_mode`、`set_rule_enabled`                  | 设置有限枚举的代理模式、启停已有运行时规则                  |
| `update_provider`、`close_connections`                | 更新已有集合、关闭全部或指定组连接                          |
| `reload_config`、`restart_core`                       | 重载保存的配置、重启内核                                    |
| `edit_profile`                                        | 编辑配置名称及有限的订阅更新选项                            |
| `get_local_node`、`edit_local_node`                   | 读取节点摘要，编辑简易模式已有节点                          |
| `get_local_group`、`edit_local_group`                 | 读取并编辑简易模式已有策略组                                |
| `list_local_rules`、`edit_local_rule`                 | 读取简易模式规则，增删改单条结构化规则                      |
| `get_game_accel_state`、`get_game_live_state`         | 游戏加速状态、实时流量、抓取与告警                          |
| `scan_games`、`get_game_accel_preview`                | 扫描游戏候选、预览编译摘要与诊断（不含 YAML 与图标）        |
| `get_game_traffic_top`、`diagnose_game_accel`         | 游戏流量主机排行、诊断游戏加速                              |
| `set_game_accel_enable`、`upsert_game`、`remove_game` | 开关游戏加速、增改/删除游戏                                 |
| `optimize_game_group`                                 | 优选游戏组                                                  |
| `set_game_platform_direct`、`restore_game_auto`       | 游戏平台组强制直连、恢复自动选择                            |

列表工具使用 `offset` 和 `limit`，默认每页 50 条，最多 200 条。返回 `items`、`total` 和 `nextOffset`；本地规则列表还包含编辑版本和可用出站。

## 编辑

简易模式编辑工具要求 `operationMode === 'simple'`，`profileId` 使用 `simple-mode` 或当前配置 ID。刷新前端时发送 `simpleConfigUpdated`。

1. 读取目标，取得 `revision`。
2. 用同一个目标和 `revision` 调用编辑工具。
3. 在应用窗口核对操作、目标和变更并确认。
4. 如返回 `CONFLICT`，重新读取并核对新内容，使用新版本重试。不能自动覆盖冲突。

本接口不提供通用函数调用、任意配置 patch、原始 YAML/JS、文件路径读写、覆写脚本修改、任意 URL 抓取、应用提权或安装功能。
