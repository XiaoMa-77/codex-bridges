# Windows 安装与项目授权

首次使用 **Team 模式** 时，建议准备好已登录的 Codex CLI 与 `agy.exe`，运行双向安装。打开 Agent One 后即可[新建 Team 会话](team.md)，无需在原生客户端输入技能命令。只有 Codex CLI 时，Team 可单独使用 Codex。请使用与本说明匹配的 4.0 及以上安装包。

[首页](../README.md) · [使用手册](usage.md) · [故障排查](troubleshooting.md)

## 准备环境

需要 Windows、本机 Antigravity、PowerShell 7、Node.js 24 或更高版本，以及支持 `app-server` 的原生 Codex CLI。确认 Codex 可以在本机正常使用，模型提供方已配置或账号已登录。安装桥接不需要另建 API 服务，也不需要运行 `npm install`。

### 完整安装（网页 + 桌面 App）

从[最新正式 Release](https://github.com/XiaoMa-77/Agent-One/releases/latest) 下载名称含 `Windows` 的 ZIP 并完整解压，双击 Install-Full.cmd，按提示授权项目路径，完成桥接、网页监看、Windows App 和 Agent One 桌面快捷方式安装。原命令、安装目录及 MCP 名称不变。桌面依赖 WebView2 Runtime 与 .NET Framework 4.8。Install.cmd 仅安装桥接，Install-Desktop.cmd 用于单独补装。完整安装器不修改系统执行策略，只在本次启动的 PowerShell 进程内使用 Bypass。

### 使用安装向导

完整解压 ZIP，双击根目录的 `Install-Full.cmd`（仅需网页监看时使用 `Install.cmd`）。把已有的项目文件夹逐个拖进窗口，每个路径按一次回车，最后空行回车。按提示指定 `codex.exe` 或回车自动查找，选择派单时是否打开监看页。核对授权目录后输入 `y` 确认。安装成功后在 Antigravity 新建会话，按[首页步骤](../README.zh-CN.md#第一次使用-antigravity-派单)检查连接，无需重复运行下面的安装命令。

使用自定义 `-ConfigPath` 时，请从安装目录的 `bridge` 文件夹运行 `Open-Monitor.cmd`。解压目录的启动器读取默认 Antigravity 配置，并打开它所注册的安装版本。

### 使用命令行

打开 **PowerShell 7**，检查版本和当前命令路径。

```powershell
$PSVersionTable.PSVersion
node --version
Get-Command node.exe
Get-Command codex.exe -All
```

如果只有 npm 的 `codex.cmd` 或 `codex.ps1`，安装脚本还会查找 npm 包中 Windows x64 的 `codex.exe`。有多个版本时，可以用 `-CodexExecutable` 指定完整路径。安装程序会执行 `codex.exe app-server --help` 检查支持情况，真实模型可用性仍需通过只读派单验证。

## 双向部署

在同一 Windows 用户下登录两个 CLI。运行 `codex --version`，再检查 `agy.exe --help`，或运行 `& "$HOME\.gemini\bin\agy.exe" --help`。需要支持 `--input-format stream-json`、`--conversation`、`--settings` 和 `--sandbox` 的版本。双击安装向导时会检测默认目录和 PATH。缺少 agy.exe 时只配置 Antigravity 指挥 Codex。

```powershell
.\install.ps1 -WorkspaceRoot 'D:\Projects\Demo' -Bidirectional -OpenMonitor
```

可加 `-AntigravityExecutable 'D:\Tools\agy.exe'` 指定路径。升级会保留双向模式，并按本次完整目录列表更新授权。安装后重载两个客户端的 MCP 或重开客户端。在 Codex 新会话输入 `$codex-bridges 只调用 agy_recent 查看最近任务，不派单。`。在 Antigravity 输入 `/codex_bridges 只调用 codex_recent 查看最近任务，不派单。`。两边都能查到列表后再用[共享指南](sharing.md)验证真实模型。

## 首次安装

有仓库访问权限时，可用 Git 克隆，也可以解压下载的仓库并在根目录打开 PowerShell 7。

```powershell
git clone https://github.com/XiaoMa-77/Agent-One.git
Set-Location .\Agent-One
```

把 `D:\Projects\Demo` 换成**已经存在**的目标项目目录。只需要一个项目时，授权对应文件夹即可。子目录也会被允许。

```powershell
.\install.ps1 -WorkspaceRoot 'D:\Projects\Demo' -OpenMonitor
```

- `-OpenMonitor` 表示新派单时自动打开浏览器监看页。全新安装省略它时默认手动打开。以后升级时省略会保留之前的选择。
- 看到 `Registered codex_bridge` 后，核对 `Allowed projects` 和 `Codex`，确认它们指向预期的目录与可执行文件。
- 在 Antigravity 刷新 MCP 和技能或开启新会话。按[首页的两步检查](../README.zh-CN.md#第一次使用-antigravity-派单)先查询历史，再执行只读任务。只在已授权项目中派单。
- 用 `-ConfigPath` 可以指定其他 Antigravity MCP 配置文件。技能和钩子将装到该配置文件所在目录。执行模块和数据库仍由本机 Windows 用户共享。

## 调整允许的项目目录

在 Antigravity 选择项目只决定工作上下文。桥接另外检查目录解析后的真实路径。`No Project` 时可以查询全部授权范围的历史，派单时应在消息中明确指定已存在的完整路径。

**重新安装会替换整个目录列表。** 想保留原目录并添加一个项目，可在仓库根目录运行下面的代码。把 `$newProject` 改成实际项目路径。使用自定义配置时同步修改 `$configPath`。

```powershell
$configPath = Join-Path $HOME '.gemini\config\mcp_config.json'
$entry = (Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).mcpServers.codex_bridge
$roots = @($entry.args | Select-Object -Skip 4)
$roots
$newProject = 'D:\Projects\SecondProject'
$all = @(($roots + $newProject) | Select-Object -Unique)
.\install.ps1 -WorkspaceRoot $all -ConfigPath $configPath -CodexExecutable $entry.args[2]
```

如果希望缩小范围，直接传完整的保留列表。例如下方命令只保留两个指定项目，并关闭自动弹出监看页。项目文件和历史数据库会保留。

```powershell
.\install.ps1 -WorkspaceRoot @('D:\Projects\Demo', 'D:\Projects\SecondProject') -OpenMonitor:$false
```

调整前先处理运行中的任务。更新后让 Antigravity 重新连接 MCP，关闭旧监看标签并重新打开。通过 `codex_recent` 按新目录查询，空结果和目录被拒绝有不同含义。

## 更新与停用

在没有未保存源码改动时，进入仓库执行 `git pull --ff-only`。随后用上面的完整根目录列表重新运行安装脚本。只拉取 Git 代码不会覆盖已经部署在本机的副本。安装程序会检查同名技能和钩子，遇到冲突时先备份并检查用户自定义内容。

- **临时不用**：正常发送消息，不带桥接命令。
- **关闭自动打开**：安装时加入 `-OpenMonitor:$false`。依然能手动双击 `Open-Monitor.cmd`。
- 双向部署时，在 Codex 禁用或用 `codex mcp remove codex_bridges` 移除服务，按需移除 Codex 技能目录 `~/.codex/skills/codex-bridges` 和安装目录里的 `reverse.flag`。重新运行向导时会再次检测 agy.exe。
- **停用桥接**：先结束任务，再到 Antigravity 的 MCP 管理界面禁用或移除 `codex_bridge`。需要清理入口时，备份配置后移除技能目录以及 `hooks.json` 中名为 `codex-bridges-selection` 的条目。保留其他服务和钩子。
- **数据保留**：停用不会删除任务历史。关闭页面后本机监看服务仍保持运行，重新打开启动器即可恢复查看。如需备份状态目录，先关闭相关执行器和监看服务，确保 SQLite 文件一致。

## 默认文件位置

| 内容 | 路径 |
| --- | --- |
| MCP 服务配置 | `%USERPROFILE%\.gemini\config\mcp_config.json` |
| 本条消息选择检查 | `%USERPROFILE%\.gemini\config\hooks.json` |
| Antigravity 技能 | `%USERPROFILE%\.gemini\config\skills\codex_bridges\SKILL.md` |
| 已安装模块、网页与启动器 | `<InstallRoot>\bridge` |
| 任务数据库 | `<InstallRoot>\state\tasks.sqlite` |
| 执行器启动日志 | `<InstallRoot>\state\executor-startup.log` |

安装器不会全局批准所有 MCP 工具。Antigravity 的选择钩子只针对六个桥接工具，对带前缀的当前请求返回 `auto_approve`。没有前缀时，只有 `codex_review` 的 `ready` 和 `blocked` 会自动获准，其他桥接调用（包括 `revise` 返工）均被拒绝。已有明确权限限制仍可能阻止操作。钩子依赖 Antigravity 启用，直接调用底层 MCP 的其他客户端不经过这道检查。

本机数据库会保存派单内容、验收条件、补充指令、Codex 阶段反馈和结果、操作摘要及验收证据。Codex 的原生会话另行保存。模型调用仍通过各自配置的提供方进行。请勿在任务中粘贴密钥，也不要上传状态目录、监看会话文件、配置或未经脱敏的日志。

默认安装目录为非系统 NTFS 固定磁盘上的 `CodexBridges\<用户名>`（优先选择源码所在盘），也可用 `-InstallRoot` 指定专用目录。没有可用的非系统盘时会停止安装。任务、附件、成果归档、桌面缓存和 App 下载分别位于该目录下的 `state`、`desktop-profile` 和 `downloads`。浏览器另存文件时由浏览器决定下载位置，建议选择非系统盘。旧版本升级时先退出桥接客户端并确认任务均已结束；安装器复制原状态目录，核验新任务历史后再清理原目录。客户端必要的 MCP 注册和 Skill 文件仍位于各客户端自身配置目录。
