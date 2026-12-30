<p align="center"><img src="src/monitor/brand.svg" width="88" alt="Agent One"></p>
<h1 align="center">Agent One</h1>

<p align="center">让 Codex 和 Antigravity 在同一个工作台协作。你可以随时加入讨论，最终由你确认验收。</p>

<p align="center">
  <a href="https://github.com/XiaoMa-77/Agent-One/actions/workflows/ci.yml"><img alt="Windows CI" src="https://github.com/XiaoMa-77/Agent-One/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/XiaoMa-77/Agent-One/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/XiaoMa-77/Agent-One?color=2563eb"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-00876c"></a>
  <a href="docs/setup.md"><img alt="Windows" src="https://img.shields.io/badge/platform-Windows-0078d4"></a>
  <a href="docs/setup.md"><img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-43853d"></a>
  <a href="docs/setup.md"><img alt="PowerShell 7+" src="https://img.shields.io/badge/PowerShell-7%2B-535bb3"></a>
</p>

[English](README.md) · [已发布的稳定版](https://github.com/XiaoMa-77/Agent-One/releases/latest) · [更新日志](CHANGELOG.md) · [反馈问题](https://github.com/XiaoMa-77/Agent-One/issues)

**Agent One 4.0** 在同一个工作台提供两种入口。选择 **Team 模式** 可以直接在 Agent One 发消息。选择 **桥接模式** 可以继续从 Antigravity 或 Codex 的原生会话派单。两种模式都支持你随时补充要求，最终由你确认验收。

**实时进度**　两位助手返回的公开文字会逐步显示，点击命令摘要可查看时间和结果。部分模型一次返回整段。摘要不包含内部推理和终端原始输出。

**完整访问**　仅在可信 Team 会话中开启。两位助手担任执行方时都能直接运行命令、联网和修改项目外的文件，自动返工沿用这项授权。规划、讨论和复核保持只读。[了解权限和断点续作](docs/team.md)。

![Agent One Team 工作台，包含接收方、分工、模型和输入框](docs/images/team-start.png)

[首次打开](docs/images/team-welcome.png) · [创建会话](docs/images/team-modal.png) · [Team 详细用法](docs/team.md) · [桥接会话](docs/images/workspace-light.png) · [深色界面](docs/images/workspace-dark.png) · [执行事件](docs/images/event-log.png)

## 在 Agent One 里直接发起任务

1. 打开应用或网页，选择左侧 **Team 模式 → 新建会话**。选择已授权的项目目录，也可以在其中新建子目录。
2. 选择双方模型、思考强度、角色和权限，再点「创建会话」。默认 Antigravity 指挥、Codex 执行，默认权限为只读。保存代码或报告前，请选择工作区可写。
3. 在下方输入消息。直接发送给默认接收方，或在本条消息开头指定对象。

| 输入 | 效果 |
| --- | --- |
| `@Team 只读检查 README 的安装步骤，列出失效路径并给出依据。` | 制定方案 → 执行 → 独立复核 → 等你验收 |
| `@Codex` 或 `@Antigravity` | 只让指定助手回答或执行 |
| `@全部` 或 `@讨论` | 两位助手分别作答，或先后接力讨论 |
| `@分工` 或 `@互审` | 分头分析再汇总，或独立回答、交叉评审再汇总 |

发送后可以继续补充、上传附件、停止任务或断点续作。自动返工默认最多 1 次，可选 0 到 2 次。单助手没有独立复核。并行讨论始终只读，写文件由一位执行方负责。每次调用使用对应账号额度。[查看可直接复制的科研示例和上下文边界](docs/team.md)。

## 仓库结构

- `src/`：桥接、Team、任务存储、模型适配及共享网页（`src/monitor/`）。
- `desktop-host/`：Windows 桌面壳；`codex-client/` 与 `codex_bridges/`：两端各自的技能。
- `docs/`：使用说明和截图；`test/` 与 `scripts/`：回归测试及合成样例，不打入发布包。
- 根目录保留安装入口；已安装的运行路径和用户数据不变。

## 安装和升级

1. 准备 Windows、PowerShell 7+、Node.js 24+、Antigravity 和支持 `app-server` 的原生 Codex CLI。先完成登录。双助手 Team 和双向派单还需要安装并登录 `agy.exe`。桌面端需要 WebView2 Runtime 和 .NET Framework 4.8。
2. 使用与本说明匹配的工作副本。若使用正式版 ZIP，请先确认版本，并用 `Get-FileHash 包文件名.zip -Algorithm SHA256` 与同版校验文件核对后完整解压。
3. 双击 [Install-Full.cmd](Install-Full.cmd) 安装桥接、网页和桌面 App。只使用网页可选 [Install.cmd](Install.cmd)。按提示授权项目文件夹。桌面安装器会下载指定版本的 WebView2 SDK 并在本机编译，不需要运行 `npm install`。
4. 使用桥接模式前重新打开两个 AI 客户端。双击桌面 **Agent One** 或运行 [Open-Monitor.cmd](Open-Monitor.cmd)。两个入口加载同一套已安装界面，共用会话、文件和验收状态。主题、草稿等偏好由各自的浏览器环境保存。

**从旧版升级**　先等当前任务结束，退出桌面端，关闭旧监看页，再运行完整安装器并重连两个客户端。原 Codex Bridges 和 AgentBridge One 的技能命令、`CodexBridges.exe` 和数据目录保留。已有 Git 克隆可运行 `git remote set-url origin https://github.com/XiaoMa-77/Agent-One.git` 更新地址。

**存储位置**　优先复用已有的非系统盘安装目录。首次安装优先选择源码所在的非系统固定 NTFS 盘，找不到可用盘会停止安装。可通过 [`-InstallRoot`](docs/setup.md) 指定位置。

| 内容 | 默认位置 |
| --- | --- |
| 数据库、附件与成果归档 | `<非系统盘>:\CodexBridges\<用户名>\state` |
| 桌面缓存、App 下载 | 同一安装目录的 `desktop-profile` 和 `downloads` |
| 项目文件 | 你授权的工作区 |
| MCP、技能和钩子 | 两个客户端各自要求的配置目录 |
| 网页手动下载 | 浏览器的下载目录，建议在浏览器中选择非系统盘 |

## 模型与角色设置

每个新会话都会等你确认双方的模型、思考强度和分工。默认 Antigravity 指挥、Codex 执行，也可以交换。可选型号由本机 CLI 提供。点击右上角「角色与模型」调整设置，下一轮生效。本轮记录在右侧「协作模型」中保留。

![选择指挥方、执行方、模型与思考强度](docs/images/models.png)

从 Codex 发起时，在当前项目里选择技能并输入 `$codex-bridges 让 Antigravity 只读提取 README.md 的第一个标题，你再核对原文，等我验收。`

## 第一次使用 Antigravity 派单

首次部署请先[准备运行环境](docs/setup.md#准备环境)，完整解压项目，双击 [Install-Full.cmd](Install-Full.cmd) 完整安装（仅网页可选 [Install.cmd](Install.cmd)），按提示选择允许访问的项目目录。已安装的用户可以直接从第 1 步开始。

### 1. 检查连接

在 Antigravity 新建本机会话。即使底部显示 `No Project`，也可以在输入框发送以下整行。

```text
/codex_bridges 只用 codex_recent 查询最近 5 条任务，列出执行和验收状态。不要派新任务。
```

**成功信号**是 `codex_recent` 返回列表，空列表也正常。这一步读本地记录，不调用 Codex 模型。历史里有 `failed` 表示某次任务失败，不能据此判断本次连接失败。

### 2. 确认真能派单

选择 `This Computer`，点击 `No Project` 选择一个[已授权的本地项目](docs/setup.md#调整允许的项目目录)。在本仓库或其他根目录有 `README.md` 的项目中试一次只读任务。

```text
/codex_bridges 请让 Codex 只读提取当前项目 README.md 的第一个一级标题。你再独立读取原文件核对，提交复核意见并等我确认，告诉我标题和核对结果。不要修改文件。
```

首次派单先到工作台确认角色与模型。这一步会使用模型额度。预期看到 `codex_send`、必要时的 `codex_wait` 和最后的 `codex_review`。`completed` 表示这一轮执行结束，**`completed` 和 `accept` 同时出现才表示执行结束且验收通过**。

### 3. 决定下一条消息由谁处理

| 在 Antigravity 输入 | 预期行为 |
| --- | --- |
| `解释一下刚才那个标题。` | Antigravity 独立回答 |
| `/codex_bridges 继续刚才的任务，列出 README 的二级标题并逐项核对。` | 尝试复用上次的 Codex 会话 |
| `/codex_bridges 另开任务，只读检查当前项目有哪些测试。` | 发起独立任务 |

斜杠命令是复数 `/codex_bridges`，后面留一个空格。工具列表里的 MCP 服务名是单数 `codex_bridge`。不需要另开桌面工具、手抄任务 ID 或更换 Antigravity 模型。

## 加入讨论和确认验收

在桌面端或浏览器中，选中会话，在中间对话区底部输入意见。Enter 发送，Shift + Enter 换行。执行中的消息会发给执行方，执行结束后继续发消息会在同一会话开启下一轮，沿用原有权限。指挥方可从 `userMessages` 获取消息。

**继续讨论**　输入修改意见后，「确认验收」会变灰。点击「发送」即可继续同一会话，原来的验收请求随即失效。

![输入修改意见后，确认验收变灰，发送按钮可用](docs/images/composer.png)

**通过本轮**　收到验收请求后，点击「确认验收」，或在桥接聊天框单独输入「行」「可以了」「验收通过」等明确答复。输入这些答复时，按钮会显示「发送并验收」。确认仅对当前轮生效，未回复时不会自动通过。

**桥接模式下，指挥方没有继续跟进时**，本机监看服务会在等待 2 分钟后，尝试用同一助手的 CLI 新开只读会话复核一次。该操作会使用模型额度，结果标记为「自动复核」。旧版遗留的待复核任务可在「任务进度」里手动请求复核。[查看复核条件与断线恢复](docs/usage.md#断开后怎样继续)

## 实时监看

**双击 [Open-Monitor.cmd](Open-Monitor.cmd)**，默认浏览器会打开本机协作页面。也可以在安装时加 `-OpenMonitor`，让新派单自动打开。已安装旧版本的用户请先[更新本机副本](docs/setup.md#更新与停用)。

| 想看什么 | 到哪里看 |
| --- | --- |
| Antigravity 下发了什么，Codex 回了什么 | 左侧选会话，中间看「交流记录」 |
| 正在执行什么，命令是否成功 | 切换「执行事件」，查看状态、退出码和变更路径 |
| 为什么退回，改完有没有通过 | 同一会话中按轮次查看验收证据、修改要求和返工结果 |
| 任务用的模型、权限、耗时和验收条件 | 右侧详情，小窗口下在交流记录下方 |
| Codex 原生对话 | 会话建立后点「在 Codex 打开」，由 Windows 交给已注册的 Codex 应用 |

在监看页按 `/` 搜索会话，按 `T` 切换明暗主题，按 `P` 暂停或恢复刷新。暂停刷新不会中断任务。

页面约每秒检查一次本机记录。它显示**经过桥接的指令和反馈**，不包含助手内部推理、完整终端输出或 Antigravity 私有聊天。旧记录可能只剩派单摘要。原生窗口的实时同步取决于 Codex 客户端，持续监看请使用本页。[了解刷新、隐私和原生跳转](docs/usage.md#使用实时监看页)。

## 常用入口

- [写一条可验收的任务，允许改代码或只读分析](docs/usage.md#让任务可以验收)
- [查看进度、补充要求、停止或找回任务](docs/usage.md#执行中如何干预)
- [理解 failed、incomplete、pending 和 revise](docs/usage.md#如何读任务记录)
- [添加第二个项目，保留原有授权](docs/setup.md#调整允许的项目目录)
- [排查命令不显示、目录不允许、额度耗尽、连接中断](docs/troubleshooting.md)

## 科研工具与文件

点击项目标题旁的「科研工具」查看实验复现记录、对比各轮验收证据、补录随机种子和检查点，或导出讨论纪要。断点续作依赖项目脚本和实际保存的权重，无法恢复进程内存。

[讨论、定时任务与版本恢复](docs/room.md) · [共享资料、附件和读取证据](docs/sharing.md)。助手只获得通过桥接提供的上下文和授权资料，完整私人聊天不会自动互传。监看服务只监听本机地址。请勿分享带令牌的链接、任务数据库或客户端配置。

## 后端与接口

![Agent One 双向派单、人工验收和统一监看](docs/images/architecture.svg)

[查看原始 SVG 高清矢量图](docs/images/architecture.svg)。图中 Codex 与 Antigravity 标识使用仓库已有的图标资源，许可见 [图标许可](src/monitor/LICENSE-lobe-icons.txt)。

[技能](codex_bridges/SKILL.md)描述分工，[选择检查](src/selection.mjs)检查当前用户消息。工具发现由 [MCP 代理](src/desktop-proxy.mjs)直接响应。首次工具调用才连接或启动[本机执行器](src/bridge.mjs)，派单时再启动或复用 [Codex App Server](src/app-server.mjs)。[任务存储](src/store.mjs)保存执行、投递和验收记录。[后台复核](src/supervision.mjs)处理等待过久的复核请求。[协议定义](src/protocol.mjs)列出完整参数。

从 Codex 发起时，[Codex 技能](codex-client/codex-bridges/SKILL.md)使用对应的 `agy_` 工具。`agy_steer` 在当前原生轮次结束后续接。两个方向的 `send` 和 `steer` 都支持 `attachments` 和 `context`。

| 工具 | 用法 |
| --- | --- |
| `codex_send` | 新任务传 `projectDir` 和 `prompt`。建议附 `criteria` 与唯一 `requestId`。继续时传 `conversationId`，按本次任务重新选择权限。 |
| `codex_wait` | 用 `taskId` 读取状态、进度、结果或错误。一次等待结束后，任务仍可能处于 `running`。 |
| `codex_recent` | 按确切的 `projectDir` 或 `conversationId` 筛选。默认返回 12 条，`limit` 允许 1 至 60。`pendingOnly` 只看运行中或最新待验收轮次。 |
| `codex_steer` | `canSteer=true` 时，用 `taskId` 和 `prompt` 补充要求。确认收到后仍需核实效果。 |
| `codex_interrupt` | 请求停止当前执行器管理的任务，随后用 `codex_wait` 确认终态。 |
| `codex_review` | 提交 `taskId`、`decision` 和 `evidence`。`revise` 还需要 `feedback`，会自动返回新的返工任务。 |

## 开发与许可

请通过 Git 克隆获取[自动化测试和运行说明](CONTRIBUTING.md)。Windows 部署包和已安装程序不包含测试、模拟会话或 CI 文件。SHA-256 用于核对文件完整性，本机编译的 Windows 程序没有代码签名。

[MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md) · [安全政策](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)
