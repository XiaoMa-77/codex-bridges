<p align="center"><img src="monitor/brand.svg" width="100" alt="AgentBridge One"></p>
<h1 align="center">AgentBridge One</h1>
<p align="center"><strong>One AI builds. Another checks. You decide.</strong></p>
<p align="center">Formerly Codex Bridges · Connect OpenAI Codex and Google Antigravity in a local, human-supervised coding workflow on Windows.</p>
<p align="center"><a href="https://github.com/XiaoMa-77/codex-bridges/releases/latest">Stable release</a> · <a href="https://github.com/XiaoMa-77/codex-bridges/archive/refs/heads/main.zip">Download main ZIP</a> · <a href="#quick-start">Quick start</a> · <a href="README.zh-CN.md">简体中文</a></p>
<p align="center">
  <a href="https://github.com/XiaoMa-77/codex-bridges/actions/workflows/ci.yml"><img src="https://github.com/XiaoMa-77/codex-bridges/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/XiaoMa-77/codex-bridges/releases/latest"><img src="https://img.shields.io/github/v/release/XiaoMa-77/codex-bridges" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-Windows-0078D6?logo=windows" alt="Windows">
  <img src="https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js" alt="Node.js 24+">
</p>

![AgentBridge One collaboration workbench, with the task progress, model records and execution timing](docs/images/v3.6/workspace-dark.png)

*v3.6.0, Chinese UI with synthetic data. [1280×800 light layout](docs/images/v3.6/workspace-light-1280.png) · [More menu](docs/images/v3.6/more.png).*

**[Download v3.6.0 for Windows](https://github.com/XiaoMa-77/codex-bridges/releases/download/v3.6.0/codex-bridges-v3.6.0.zip)** · [SHA-256](https://github.com/XiaoMa-77/codex-bridges/releases/download/v3.6.0/SHA256SUMS.txt) · [Install or upgrade](#quick-start)

**v3.6.0 introduces AgentBridge One:** a redesigned chat-first workbench, five primary toolbar controls, a compact collaboration chain, explicit next-round and recorded model settings, keyboard-operable custom selectors, synchronized light/dark themes, and a single execution timeline. The existing bidirectional MCP tools, skills, data format and installation commands stay compatible. Live role/model switching, bulk conversation management and research tools remain available.

## Why AgentBridge One?

A single coding agent can miss its own mistakes. AgentBridge One lets you ask one assistant to implement a task and the other to review it against your acceptance criteria. If review finds a problem, the task can go back for another round. **You retain the final acceptance decision.**

- **Two-way delegation:** Start from Codex or Antigravity without switching away from your preferred native client.
- **Independent review:** Require a separate read-only review of files and results; return feedback for revision.
- **Human supervision:** Join the shared discussion, choose when work can proceed, and accept only when satisfied.
- **Local-first:** Uses your own signed-in CLIs, authorized project folders and shared local task database. No additional hosted bridge account or API server required.

## See it in action

![30-second tour of the v3.3.0 interface with demonstration data](docs/images/v3.3/workflow-tour.gif)

*This 30-second tour shows the v3.3.0 interface using demo records.*

1. Set your task and acceptance criteria.
2. Antigravity (or Codex) delegates through MCP.
3. Codex (or Antigravity) implements the task.
4. The selected commander independently reviews the result.
5. You accept, or return it for another round.

The web monitor and native Windows desktop app share the same local service and data. The right-hand inspector contains Overview, Acceptance and Execution tabs; the bottom shortcut opens the appropriate next view. Closing either window does not stop running bridge tasks.

## What you can do

| Capability | How it helps |
| --- | --- |
| Three-party discussion | Ask either assistant or both; get independent opinions alongside the task. |
| Live assistant status | See handoff, startup, execution, review and acceptance states. |
| File version comparison | Compare before/after changes, download versions, or restore individual files with confirmation. |
| Five workflows | Fast execution, plan first, independent analysis, strict supervision, or read-only discussion. |
| Attachments | Share up to 8 files per message, 24 MB total, with local archiving and delivery status. |
| Token and loop guard | Track reported usage and pause further automatic dispatch when a configured limit or repeat guard is reached. |
| Task center | Search, pin, star, archive and export conversations; move selected conversations to Trash or restore several at once. |
| Role and model settings | Choose each assistant’s local CLI model and reasoning effort; change roles without leaving an existing bridge conversation. |

### Change the models or roles at any time

New conversations wait for confirmation of both models and their reasoning effort. Antigravity commands and Codex executes by default. In an existing conversation, open **角色与模型** (Roles & Models), adjust either model, reasoning effort or swap roles, and save. The next execution round uses the new settings; the current round continues unchanged. The right panel displays both assistants’ next-round settings separately from historical execution records. Native chat settings are unaffected.

<p align="center"><img src="docs/images/v3.6/models.png" width="92%" alt="Role, model and reasoning-effort selector with demonstration data"></p>

*The two images below illustrate the original file-version and workflow panels (v3.3).*

<p align="center">
  <img src="docs/images/v3.3/versions.png" width="48%" alt="File version diff">
  <img src="docs/images/v3.3/settings.png" width="48%" alt="Workflow settings and usage reminders">
</p>

## Research tools

Open **科研工具** in the compact top bar. Secondary actions, including file versions, collaboration settings, theme and pause refresh, are grouped under **⋯** (More). In the example above, you ask for the seed and command before accepting a result. Click **实验记录** in the reply to open that particular round.

<p align="center">
  <a href="docs/images/research/experiment.png"><img src="docs/images/research/experiment.png" width="48%" alt="Run details with environment, command, seed, parameters and checkpoint"></a>
  <a href="docs/images/research/minutes.png"><img src="docs/images/research/minutes.png" width="48%" alt="Discussion minutes with references to shared messages"></a>
</p>

| Goal | How to do it |
| --- | --- |
| Reproduce a run | In **实验复现**, check system metadata, the assistant's report and your own notes separately. Save edits before exporting JSON. Drafts survive switching rounds and tools within the dialog. |
| Continue interrupted work | In **断点续作**, check the last progress message, worker and permissions. Confirm to start a new round. Training can resume from a particular step only if the experiment saved a usable checkpoint. |
| Keep a record of the discussion | **讨论纪要** extracts confirmed decisions, possible agreements, risks and follow-ups from shared messages locally. It excludes directed discussions. Check the references and export Markdown. |
| Compare or challenge results | Use **验收对比** to compare rounds. Type `@互审` for two independent answers and two cross-reviews. This uses four read-only model calls. You still decide whether to accept. |
| Repeat a check | Save project notes in **项目记忆**, reuse a prompt from **任务模板** or set a read-only check in **定时任务**. Scheduled checks require the local monitor service and use model quota. |

**Manage conversations.** Quote a message or start a read-only branch from it. Use **批量** (Bulk management) in the sidebar to select individual conversations or select all eligible visible conversations, then move them to Trash. Open Trash to select and restore multiple conversations together. The **⋯** menu still supports individual actions. Permanent deletion defaults to bridge data only; linked native sessions must be selected individually. Project files stay in place.

<p align="center"><img src="docs/images/v3.5/bulk.png" width="48%" alt="Bulk conversation selection (demo)"><img src="docs/images/v3.5/recycle.png" width="48%" alt="Bulk Trash recovery (demo)"></p>

[Full feature walkthrough (Chinese)](docs/room.md) · [Architecture diagram](docs/images/architecture.png)

## Quick start

**Requirements:** Windows with a writable non-system NTFS fixed drive; PowerShell 7; Node.js 24+; signed-in Codex CLI and Antigravity; a supported signed-in agy.exe for bidirectional delegation. The desktop app also requires .NET Framework 4.8 and Microsoft Edge WebView2 Runtime.

1. Download the versioned ZIP from the [latest release](https://github.com/XiaoMa-77/codex-bridges/releases/latest). Extract the entire archive into a new folder on a non-system drive.
2. Run `Install-Full.cmd` and select the project folders you authorize. It installs the bridge, web monitor and native desktop app.
3. Reopen your AI clients. Open the **AgentBridge One** desktop shortcut (the executable remains CodexBridges.exe), or run `Open-Monitor.cmd` for the browser.

For upgrades, wait for active tasks to finish, run the installer from the extracted folder and select all project folders that should remain authorized. No npm install required. For a web-only install, run `Install.cmd`. See the [full setup guide](docs/setup.md).

### Try a read-only task

In **Antigravity**:

```text
/codex_bridges Use Codex to read the first heading in the current project's README.md, then independently verify it yourself. Do not modify files. Wait for my acceptance.
```

In **Codex**:

```text
$codex-bridges Ask Antigravity to read the first heading in the current project's README.md, then independently verify it yourself. Do not modify files. Wait for my acceptance.
```

Start with a project you explicitly authorized. To test connectivity without spending model tokens, ask Antigravity to call `codex_recent` or Codex to call `agy_recent`, without dispatching a task. An empty history is normal.

### Ask your AI to deploy it for you

Copy this into your own AI coding assistant:

> Help me install and verify AgentBridge One on my Windows PC from https://github.com/XiaoMa-77/codex-bridges/releases/latest. Check prerequisites, use a writable non-system NTFS drive, install with Install-Full.cmd, and use only the project directories I explicitly authorize. Preserve my existing Codex and Antigravity accounts and configuration. Register both MCP integrations if supported, verify codex_recent and agy_recent without dispatching tasks, and confirm the web monitor and desktop shortcut both open the same local task workspace. Ask me before authentication or any additional project authorization.

## Tests and development

The repository includes the full offline Node.js test suite, installer asset and compatibility checks, and an isolated Playwright browser regression for the actual monitor. The browser test uses synthetic tasks only and never calls either live model.

```powershell
node --test
python -m pip install playwright
python -m playwright install chromium
python test/ui-browser.py
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [Node tests](test/), [browser fixture](scripts/ui-fixture.mjs) and [CI](.github/workflows/ci.yml). Installing the product itself does not require Python Playwright or npm packages.

## How it works

![AgentBridge One architecture](docs/images/architecture.png)

The MCP bridge starts on demand and routes delegation through native local CLI execution. Task records and review evidence live in a local SQLite database. Only selected bridge messages and attachments are shared; unrelated private native-chat histories are not synchronized. Token tracking is limited to usage explicitly reported by the assistants. Model execution and review use your existing accounts' quotas.

See [technical documentation in Chinese](README.zh-CN.md#后端与接口), [setup](docs/setup.md), [usage](docs/usage.md), [troubleshooting](docs/troubleshooting.md), and [desktop host](desktop-host/README.md).

## Contributing

AgentBridge One is open source under the [MIT license](LICENSE). If a supervised two-agent workflow is useful to you, a GitHub star helps other developers discover it. Issues and reproducible feedback are welcome.

[Report an issue](https://github.com/XiaoMa-77/codex-bridges/issues) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)
