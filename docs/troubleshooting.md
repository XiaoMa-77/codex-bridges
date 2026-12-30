# 故障排查

在 Agent One 里直接新建的对话请先切到 **Team 模式** 查看。[Team 专项排障](team.md#停止恢复和排障)涵盖助手不可用、停止和恢复。原生客户端发起的对话在 **桥接模式**。

[回到首页](../README.md) · [安装与授权](setup.md) · [查看状态含义](usage.md#如何读任务记录)

## 先确认卡在哪一步

1. 在 Antigravity 发 `/codex_bridges 只调用 codex_recent 查询最近 5 条任务，不要派单。`
2. 能返回列表，说明本次选择检查、MCP 连接和本地查询已通。再对已授权项目发起[只读验证](../README.zh-CN.md#第一次使用-antigravity-派单)，检查模型能否执行。
3. 如果任务已经创建，先读详情。列表只显示摘要，具体错误、阶段输出与验收证据在 `codex_wait` 返回的详情里。

```text
/codex_bridges 请查询当前项目最近一次任务的详情，告诉我执行状态、验收状态、具体错误和遗留改动。只读检查，不要重新派单。
```

## 根据现象处理

| 现象 | 建议 |
| --- | --- |
| 找不到斜杠命令 | 核对 `skills/codex_bridges/SKILL.md` 是否安装在当前 Antigravity 配置目录。刷新技能或打开新会话，也可直接输入完整命令。 |
| `tool call denied by pre-tool hook` | 本条消息必须以 `/codex_bridges ` 开头。注意复数、空格和前面没有引号。上一次选择不会延续。 |
| 找不到 `codex_bridge` 或工具列表为空 | 核对 MCP 服务是否启用，配置中的 Node、代理脚本和 Codex 路径是否存在。更新后重新连接服务。 |
| `projectDir must resolve …` 或 `outside the configured project roots` | 使用已存在的绝对路径。检查目录链接的真实目标，必要时[添加授权目录](setup.md#调整允许的项目目录)。 |
| 查不到上一轮 | 选择派单时的精确目录，取消 `pendingOnly`。授权范围变窄后，其他目录的历史将被隐藏。 |
| `Project busy` | 同一目录已有任务。用 `codex_wait` 查看它，等结束后再派单。不要通过换成重叠子目录来绕过并发限制。 |
| `Review task … before continuing` | 上一轮带有验收条件且尚未登记。先核对交付并提交 `codex_review`。 |
| `already been reviewed` | 这一轮已经有结论。查看最新轮次和 `revisionTaskId`，不重复退回。 |
| `requestId already belongs to different instructions` | 指令、验收条件、权限或会话发生变化时使用新请求 ID。只有同一项目的完全相同请求才复用旧 ID。 |
| `usage limit`、额度耗尽 | 等提供方提示的恢复时间或核对当前账号。历史查询仍可用。额度恢复后确认无在途任务，再用新请求 ID 重试。 |
| `model_not_found`、无法登录 | 检查安装脚本输出的那个 Codex 可执行文件及其模型、提供方与登录状态。Antigravity 的模型选择不决定 Codex 的执行模型。 |
| `EOF`、`Executor disconnected` | 先重连并查询记录。任务可能已经接收，也可能因宿主关闭而中断。先核对文件和最新状态，再决定是否重试。 |
| 监看页显示连接中断或未授权 | 重新双击 `Open-Monitor.cmd`，不要单独复制端口或收藏去掉令牌的地址。检查已安装的 `monitor.mjs` 和 `monitor` 资源目录。 |
| 网页显示旧任务摘要，或原生对话打不开 | 旧版只保存了部分消息。原生跳转还需要本机已安装并注册 `codex://` 的 Codex 客户端，且能访问该线程。可继续在监看页查看桥接记录。 |

## 等待与重试

- `codex_wait` 默认等待 55 秒，`codex_send` 和 `codex_review` 默认 25 秒。`waitSeconds` 范围为 0 到 60，0 表示立即返回。带验收条件的任务默认开启 `watch`，有进度会提前返回。返回 `running` 时继续等待即可。
- 每个后台执行器最多同时运行 3 个不同项目目录的任务，另有最多 30 个排队位置。桥接器不限制单轮执行时长。单次 `codex_wait` 最多等待 60 秒，返回后可用同一任务 ID 继续查询。需要停止时使用 `codex_interrupt`。
- 返回 `revise` 后桥接会自动启动返工，沿用原目录、模式和验收条件。相同的返工请求重试会返回同一子任务。不要同时再发 `codex_send`。
- 保持 Antigravity 会话活跃才能持续验收。执行器若仍存活，普通断连后工作可能继续。重启电脑或宿主终止执行器时，遗留记录在心跳过期约 90 秒后由下一次任务查询标记失败。
- 任务有 `truncated=true` 时，保存的输出已截断。检查项目里的交付文件，不能只依赖最后一条回复。

## 本机只读自检

下面的 PowerShell 代码只检查路径，不会打印其他 MCP 服务的配置或密钥。非默认配置请先修改第一行。

```powershell
$dir = Join-Path $HOME '.gemini\config'
$entry = (Get-Content -LiteralPath "$dir\mcp_config.json" -Raw | ConvertFrom-Json).mcpServers.codex_bridge
if (-not $entry) { throw 'codex_bridge is not configured' }
$paths = @($entry.command) + @($entry.args) + @("$dir\skills\codex_bridges\SKILL.md", "$dir\hooks.json")
foreach ($path in $paths) {
    [pscustomobject]@{ Exists = Test-Path -LiteralPath $path; Path = $path }
}
```

首次使用前，状态目录可能尚未创建。启动失败时检查 `<InstallRoot>\state\executor-startup.log`。反馈问题时只提供必要的错误片段、版本和复现步骤，隐藏凭据及个人路径。
