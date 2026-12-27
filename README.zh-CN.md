<p align="center"><img src="monitor/brand.svg" alt="AgentBridge One — The Span" width="112"></p>

# AgentBridge One

> 原 Codex Bridges，双向 MCP、技能名称、历史数据和原仓库链接保持兼容。

<p align="center"><strong>一个 AI 执行，另一个 AI 独立复核，最终由你决定。</strong></p>

<p align="center"><a href="README.md">English</a> · <a href="https://github.com/XiaoMa-77/codex-bridges/releases/latest">正式版</a> · <a href="https://github.com/XiaoMa-77/codex-bridges/archive/refs/heads/main.zip">下载 main 源码包</a></p>

[![CI](https://github.com/XiaoMa-77/codex-bridges/actions/workflows/ci.yml/badge.svg)](https://github.com/XiaoMa-77/codex-bridges/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/XiaoMa-77/codex-bridges?color=0969da)](https://github.com/XiaoMa-77/codex-bridges/releases)
[![Node.js 24+](https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Platform Windows](https://img.shields.io/badge/Platform-Windows-0078D6?logo=windows&logoColor=white)](docs/setup.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Desktop WebView2](https://img.shields.io/badge/Desktop-WebView2-0078D6)](desktop-host/README.md)
[![GitHub stars](https://img.shields.io/github/stars/XiaoMa-77/codex-bridges)](https://github.com/XiaoMa-77/codex-bridges/stargazers)
[![Release downloads](https://img.shields.io/github/downloads/XiaoMa-77/codex-bridges/total)](https://github.com/XiaoMa-77/codex-bridges/releases)

一个助手负责编写代码，另一个助手独立检查，发现问题就退回修改，最终由你确认验收。AgentBridge One 将 Codex 与 Antigravity 的本地 CLI 双向连接起来，让你保留原生客户端，并通过同一个网页或桌面 App 掌握协作进程。

![AgentBridge One 三方协作、任务进度、完整模型记录和运行耗时](docs/images/v3.6/workspace-dark.png)

*v3.6.0 实际监看页，模拟数据。[1280×800 浅色布局](docs/images/v3.6/workspace-light-1280.png) · [更多菜单](docs/images/v3.6/more.png)。*

**[下载 Windows 正式版 v3.6.0](https://github.com/XiaoMa-77/codex-bridges/releases/download/v3.6.0/codex-bridges-v3.6.0.zip)** · [SHA-256 校验文件](https://github.com/XiaoMa-77/codex-bridges/releases/download/v3.6.0/SHA256SUMS.txt) · [安装条件](docs/setup.md)

**v3.6.0 正式更名为 AgentBridge One**，重构双主题工作台，顶栏只保留五个主要控件，低频操作收进「更多」。右侧统一概览、验收和执行时间线，下一轮与本轮模型信息独立显示。保留动态模型强度和角色、批量删除与恢复、实验复现、断点续作、讨论纪要等功能。完整解压到非系统盘后，双击 `Install.cmd` 安装网页端，或双击 `Install-Full.cmd` 同时安装桌面 App。

| 发起端 | 在新会话里输入 | 执行端 |
| --- | --- | --- |
| Antigravity | `/codex_bridges 只读检查当前项目 README，核实安装步骤。` | Codex |
| Codex | `$codex-bridges 让 Antigravity 只读检查当前项目 README，你再核对原文。` | Antigravity CLI |

**三方群聊** · 打开监看页，在底部选择接收方，或输入 `@全部 请分别评议这个方案`。指挥方与执行方会用各自的本机 CLI 只读回复。通过右上角「更多 → 协作设置」切换项目模式、管理用量提醒和导出记录。「更多 → 文件版本」可以比较和恢复单个文件。[群聊、审批、上传和版本指南](docs/room.md)

## 模型与角色设置

新会话先选择 Codex 与 Antigravity 各自的具体模型和思考强度，默认 Antigravity 指挥、Codex 执行。旧会话也可点击右上角 **角色与模型 → 保存设置**，随时交换角色或更换模型及强度；新设置下一轮执行生效，不中断当前工作。右侧同步显示下一轮两端设置和本轮历史记录。

<p align="center"><img src="docs/images/v3.6/models.png" width="92%" alt="模型、思考强度与角色设置，使用模拟数据"></p>

## 科研工具

在项目标题旁点击 **科研工具**。以上图为例，收到准确率后，你可以先追问随机种子和复现命令。点击回复里的 **实验记录**，就能直接核对这一轮的数据，再决定是否验收。

<p align="center">
  <a href="docs/images/research/experiment.png"><img src="docs/images/research/experiment.png" width="48%" alt="实验复现，展示环境、命令、参数、随机种子和检查点"></a>
  <a href="docs/images/research/minutes.png"><img src="docs/images/research/minutes.png" width="48%" alt="讨论纪要，按来源列出共识、风险和后续建议"></a>
</p>

| 想做什么 | 在监看页怎么操作 |
| --- | --- |
| 复现实验 | 在 **实验复现** 选择轮次，分别核对系统记录、助手报告和人工补录。切换工具或轮次会保留窗口内的补录草稿，刷新页面或导出 JSON 前请先保存。 |
| 从中断处继续 | 任务失败或中断后，打开 **断点续作**，核对进度、执行方和权限，再确认发起新一轮。要从某一步继续训练，实验本身需要保留可用的检查点。 |
| 留下讨论纪要 | **讨论纪要** 在本机从共享发言中摘录用户决定、共识线索、分歧和后续建议，排除定向讨论。可按消息编号核对原文，导出 Markdown。 |
| 对照结果、交叉复核 | 打开 **验收对比** 比较前后两轮。在聊天框输入 `@互审` 可让双方独立回答、互相复核，共 4 次只读调用。最终仍由你验收。 |
| 重复使用检查流程 | 在 **项目记忆** 保存已确认的依据，在 **任务模板** 复用提示词。**定时任务** 可安排只读检查，需要本机监看服务运行，并会使用模型额度。 |

[实验记录、续作和纪要指南](docs/room.md#实验复现断点续作和讨论纪要) · [引用、只读分支与定时任务](docs/room.md#科研工具与定时任务)

**会话管理** · 左侧「批量」支持多选、全选、批量移入回收站；回收站支持多选、全选及批量恢复。左侧会话「⋯」仍支持单条重命名、置顶、收藏、归档或删除。彻底删除默认只清理桥接副本，勾选已关联的原生会话才会同步删除。[删除范围与恢复](docs/room.md#删除与恢复)

<p align="center"><img src="docs/images/v3.5/bulk.png" width="48%" alt="批量选择（模拟数据）"><img src="docs/images/v3.5/recycle.png" width="48%" alt="回收站批量恢复（模拟数据）"></p>

桥接器不设单轮执行时限。监看页关闭后本机服务继续运行。聊天附件需要发起端能读取并明确传入。未选中的私人对话不会同步。

[安装与项目授权](docs/setup.md) · [双向共享指南](docs/sharing.md) · [使用手册与指令示例](docs/usage.md) · [故障排查](docs/troubleshooting.md) · [后端与接口](#后端与接口)

## v3.3.0 协作演示

![三方讨论与等待人工验收](docs/images/v3.3/acceptance.png)
*真实 v3.3.0 界面，使用模拟任务数据。*

![30 秒功能演示](docs/images/v3.3/workflow-tour.gif)
*模拟任务的界面操作演示，非模型实时运行录像。*

## 页面展示

**三方讨论与人工验收 · 浅色主题**

在这个计算器示例中，Antigravity 派单后，你在底部聊天框补充了手机端的测试要求。Codex 回报结果，Antigravity 复核后询问你是否满意。此时任务仍显示 **等你确认**，你可以继续提意见，也可以点击 **确认验收**。

![三方交流记录，包含用户头像、手机端测试反馈、底部聊天框、确认验收和发送按钮](docs/images/discussion.png)

[查看聊天框操作说明](#加入讨论和确认验收) · [查看桌面端宽屏截图](docs/images/desktop-discussion.png) · [品牌图标 SVG](monitor/brand.svg) · [Windows ICO](monitor/brand.ico)

**执行事件 · 深色主题**

切换到右侧「执行」可查看文件变更、测试起止时间和退出码。聊天框仍在底部，你可以对照测试结果直接追问。

![深色执行时间线，展示桌面和移动端测试耗时，以及底部聊天框](docs/images/events-discussion.png)

## 完整安装：网页 + 桌面 App

首次使用推荐完整安装。Windows 机器需提前装好 PowerShell 7、Node.js 24+、Codex CLI、Antigravity（双向委派还需 agy.exe），在自己的账号中登录两边软件；桌面 App 需要 .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。至少有一个可写的非系统 NTFS 固定盘。

1. 下载[最新正式版 ZIP](https://github.com/XiaoMa-77/codex-bridges/releases/latest)，完整解压到非系统盘的新目录。升级时请先等现有任务完成，安装向导中重新选择所有需要保留授权的项目目录。
2. 在解压后的仓库根目录运行：

    .\Install-Full.cmd

3. 安装向导选择允许访问的项目目录，确认安装。完成后从桌面快捷方式打开 AgentBridge One，或双击 Open-Monitor.cmd 打开浏览器监看。
4. 重新打开 Antigravity 和 Codex 会话，分别使用 /codex_bridges 与 $codex-bridges 测试。分别调用 `codex_recent` 和 `agy_recent` 检查双向连接，返回空列表也正常；这一步无须消耗模型额度。确认桌面快捷方式和 `Open-Monitor.cmd` 均能打开监看界面。

网页和桌面端共享同一个本机任务数据库，同时打开也不会重复执行任务。若只要网页，仍可运行 Install.cmd；若只为已有桥接补装 App，则运行 Install-Desktop.cmd。

## Windows 独立桌面端

安装基础桥接后，双击 [Install-Desktop.cmd](Install-Desktop.cmd)。安装器生成独立的 CodexBridges.exe 和带正式图标的桌面快捷方式；程序、缓存和下载文件位于非系统盘安装目录。

桌面端使用 [Microsoft Edge WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/) 直接复用网页的同一套资源与任务数据库，而不是重写页面。支持窗口缩放、高 DPI、深浅主题、实时交流记录、附件卡片、光标拖尾、聚光和一键关闭特效。关闭窗口不会停止模型任务；监看连接断开时会尝试重新连接。

[桌面端安装及验证说明](desktop-host/README.md)。

**独立桌面端实测（早期演示任务，宽屏布局）**

![Windows 桌面端同时显示三方讨论、底部聊天框、执行时间线和等待用户确认的验收请求](docs/images/desktop-discussion.png)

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

这一步会使用 Codex 模型。预期看到 `codex_send`、必要时的 `codex_wait` 和最后的 `codex_review`。`completed` 表示这一轮执行结束，**`completed` 和 `accept` 同时出现才表示执行结束且验收通过**。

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

![深色聊天框特写，输入横屏测试要求后，确认验收变灰，发送按钮可用](docs/images/composer.png)

**通过本轮**　收到验收请求后，点击「确认验收」，或在桥接聊天框单独输入「行」「可以了」「验收通过」等明确答复。输入这些答复时，按钮会显示「发送并验收」。确认仅对当前轮生效，未回复时不会自动通过。

**指挥方没有继续跟进时**，本机监看服务会在等待 2 分钟后，尝试用同一助手的 CLI 新开只读会话复核一次。该操作会使用模型额度，结果标记为「自动复核」。旧版遗留的待复核任务可在「任务进度」里手动请求复核。[查看复核条件与断线恢复](docs/usage.md#断开后怎样继续)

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

## 后端与接口

![AgentBridge One 系统架构：双向任务派发、原生执行、任务档案和网页与桌面端统一监看](docs/images/architecture.png)

[查看原始 SVG 高清矢量图](docs/images/architecture.svg)。图中 Codex 与 Antigravity 标识使用仓库已有的图标资源，许可见 [图标许可](monitor/LICENSE-lobe-icons.txt)。

[技能](codex_bridges/SKILL.md)描述分工，[选择检查](selection.mjs)检查当前用户消息。工具发现由 [MCP 代理](desktop-proxy.mjs)直接响应。首次工具调用才连接或启动[本机执行器](bridge.mjs)，派单时再启动或复用 [Codex App Server](app-server.mjs)。[任务存储](store.mjs)保存执行、投递和验收记录。[后台复核](supervision.mjs)处理等待过久的复核请求。[协议定义](protocol.mjs)列出完整参数。

从 Codex 发起时，[Codex 技能](codex-client/codex-bridges/SKILL.md)使用对应的 `agy_` 工具。`agy_steer` 在当前原生轮次结束后续接。两个方向的 `send` 和 `steer` 都支持 `attachments` 和 `context`。

| 工具 | 用法 |
| --- | --- |
| `codex_send` | 新任务传 `projectDir` 和 `prompt`。建议附 `criteria` 与唯一 `requestId`。继续时传 `conversationId`，按本次任务重新选择权限。 |
| `codex_wait` | 用 `taskId` 读取状态、进度、结果或错误。一次等待结束后，任务仍可能处于 `running`。 |
| `codex_recent` | 按确切的 `projectDir` 或 `conversationId` 筛选。默认返回 12 条，`limit` 允许 1 至 60。`pendingOnly` 只看运行中或最新待验收轮次。 |
| `codex_steer` | `canSteer=true` 时，用 `taskId` 和 `prompt` 补充要求。确认收到后仍需核实效果。 |
| `codex_interrupt` | 请求停止当前执行器管理的任务，随后用 `codex_wait` 确认终态。 |
| `codex_review` | 提交 `taskId`、`decision` 和 `evidence`。`revise` 还需要 `feedback`，会自动返回新的返工任务。 |

在仓库根目录运行以下命令。Node 离线测试覆盖双向协议、模型、验收、回收站、数据一致性和安装器前端资产清单。Playwright 使用真实浏览器、合成会话和临时环回服务验证响应式布局、主题切换、键盘选择、角色保存、批量恢复、验收与科研工具，不消耗模型额度。

```powershell
node --test
python -m pip install playwright
python -m playwright install chromium
python test/ui-browser.py
```

测试源码：[Node 测试](test/) · [浏览器测试](test/ui-browser.py) · [合成数据服务](scripts/ui-fixture.mjs) · [CI 流程](.github/workflows/ci.yml)。正常安装使用不要求 Playwright。

### 监看动效

支持跟随光标的卡片聚光、短暂拖尾、按钮点击光环；右上角星形按钮可关闭装饰效果，遵循系统减少动态效果设置。拖尾只在移动时绘制，固定池复用，不持续占用刷新循环。默认非系统 NTFS 盘安装与存储，详见[安装说明](docs/setup.md)。

## 开源与社区

本项目按 [MIT License](LICENSE) 开源。欢迎通过 [Issue](https://github.com/XiaoMa-77/codex-bridges/issues) 反馈问题或提出功能建议。

[贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [安全政策](SECURITY.md) · [更新日志](CHANGELOG.md)。安全报告和截图请勿包含账号凭据或真实任务资料，桌面 App 不宣称经过商业代码签名。
