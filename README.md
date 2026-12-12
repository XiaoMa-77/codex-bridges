# 按需使用 Codex Bridges

Antigravity 和 Codex 默认各自工作。需要协作时，在 Antigravity 输入框中选择 `/codex_bridges`，把任务写在命令后面。

> /codex_bridges 修复当前项目的 CSV 导出乱码，用中文样例验证后告诉我结果。

本次任务由 Antigravity 指挥、监督和独立验收，Codex 执行。返工沿用同一个 Codex 会话。下一条消息自动恢复独立模式。要继续委派，在新消息开头再次选择命令，例如「/codex_bridges 继续上次的 CSV 修复，补上回归测试」。直接在 Codex 里工作不受影响。

## 安装与升级

需要 Windows、PowerShell 7、Node.js 24 或以上、支持 app-server 的 Codex CLI 和已登录的账号。在本目录执行，指定允许委派的项目根目录。

```powershell
pwsh -NoProfile -File .\install.ps1 -WorkspaceRoot 'D:\Projects'
```

安装脚本保留底层 MCP 名称 codex_bridge，安装 skills/codex_bridges/SKILL.md 和 hooks.json 中的 codex-bridges-selection。可指定 -ConfigPath 和 -CodexExecutable。旧的默认委派规则和旧技能仅在内容未被用户修改时移除。已有会话如果没有新命令，请刷新技能和 MCP，或打开新会话。

Antigravity 的 PreToolUse 钩子对六个桥接工具检查当前消息。开头带有独立命令 /codex_bridges 才允许自动调用，其他消息拒绝。明确的用户权限规则仍然生效。选择范围限于当前消息，包含自动监督、验收和返工。若执行时另发新消息，需带上命令才能继续通过桥接跟进或停止。该检查依赖 Antigravity 启用钩子，直接连接 MCP 的其他客户端不受此钩子控制。

## 一轮任务如何流转

| 操作 | 行为 |
| --- | --- |
| codex_send | 新任务传 projectDir、prompt、criteria 和唯一 requestId。重试同一请求时复用 requestId，内容改变会被拒绝。默认只读，用户授权修改时用 workspace-write。 |
| codex_wait | 查看阶段、最新输出、最近 20 项命令或文件变更摘要、执行模型、耗时和最终结果。有验收条件时默认 watch=true，等待期间出现新的命令、文件改动事件或阶段回复会提前返回，Antigravity 继续等待下一次变化。waitSeconds 为 0 时立即返回，上限 60 秒。watch=false 时仅等终态或超时。 |
| codex_steer | canSteer 为 true 时，向正在执行的轮次补充要求。收到确认表示 Codex 接收了指令，最终效果需复查。 |
| codex_review | 必填 evidence。accept 通过，blocked 登记阻碍，revise 还需 feedback。退回自动发起同一会话的下一轮，保留原目录、权限和验收条件。相同裁决重试复用原结果。 |
| codex_recent | 按 projectDir 或 conversationId 查找任务。pendingOnly 筛选运行中和仍需验收的最新轮次。使用 codex_wait 查看细节。 |
| codex_interrupt | 停止当前轮次。随后用 codex_wait 检查终态，已写入的文件不会自动回滚。 |

completed 只代表一轮执行结束。带有 criteria 的任务在完成后进入 pending，须先登记验收才能继续该会话。兼容旧客户端不带 criteria 的追问。升级前已完成的记录标为 untracked。桥接保存验收证据，证据是否充分由 Antigravity 判断。

## 运行边界

- MCP 代理通过 Windows 本机命名管道连接后台执行器。发现工具时不会启动后台，首次调用时才启动并复用 Codex App Server，沿用本机 Codex 的模型提供方和模型配置。未指定模型时查询默认模型。后台同时运行至多 3 个不同项目目录的任务，同一目录一次一个，单轮执行上限 15 分钟。
- 普通断连后，后台执行器仍在运行时可以继续已派出的任务。若宿主关闭时同时终止子进程，未完成任务会中断。自动复查和后续派单需要活跃的 Antigravity 会话。重新打开后可找回任务。Windows 重启或后台退出会停止在途工作，失去心跳的记录在约 90 秒后再次查询时标为失败。
- 本地记录位于 %LOCALAPPDATA%\AntigravityCodex\state，包含提示摘要、验收条件、输出、操作摘要和验收反馈。不要在指令中放凭据。Codex 会话另由 Codex 管理。
- 要停用，在 Antigravity 移除 codex_bridge 并移除配置目录下的 skills/codex_bridges 和 hooks.json 中的 codex-bridges-selection 条目。任务数据将保留。
- 在本目录运行 `node --test` 可离线检查选择开关、按需启动、模拟执行、进度、验收返工和数据库事务。测试使用临时目录，不调用真实模型。
