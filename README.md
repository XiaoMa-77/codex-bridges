<p align="center"><img src="src/monitor/brand.svg" width="88" alt="Agent One"></p>
<h1 align="center">Agent One</h1>

<p align="center">A shared Windows workspace for Codex, Antigravity and you. You decide when a result is ready.</p>

<p align="center">
  <a href="https://github.com/XiaoMa-77/Agent-One/actions/workflows/ci.yml"><img alt="Windows CI" src="https://github.com/XiaoMa-77/Agent-One/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="https://github.com/XiaoMa-77/Agent-One/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/XiaoMa-77/Agent-One?color=2563eb"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-00876c"></a>
  <a href="docs/setup.md"><img alt="Windows" src="https://img.shields.io/badge/platform-Windows-0078d4"></a>
  <a href="docs/setup.md"><img alt="Node.js 24+" src="https://img.shields.io/badge/Node.js-24%2B-43853d"></a>
  <a href="docs/setup.md"><img alt="PowerShell 7+" src="https://img.shields.io/badge/PowerShell-7%2B-535bb3"></a>
</p>

[简体中文](README.zh-CN.md) · [Stable Windows releases](https://github.com/XiaoMa-77/Agent-One/releases/latest) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/XiaoMa-77/Agent-One/issues)

**Agent One 4.0** offers two ways to work. In **Team mode**, start a conversation directly in Agent One. In **Bridge mode**, delegate from an existing Codex or Antigravity chat. Both let you join the discussion, inspect the evidence and decide when to accept the work.

**Live progress.** Watch public replies appear as the assistants send them. Expand command summaries for timing and outcomes. Some assistants return whole paragraphs. Private reasoning and raw command output stay out of these summaries.

**Full access is optional.** Use it only in trusted Team rooms. Either assistant acting as executor can run commands without additional prompts, access the network and change files outside the project. Automatic revisions inherit this setting. Planning, discussion and review remain read-only. [Permissions and recovery](docs/team.md).

![Agent One Team workspace with project, assistant selection and composer](docs/images/team-start.png)

[Welcome](docs/images/team-welcome.png) · [New conversation](docs/images/team-modal.png) · [Team guide in Chinese](docs/team.md) · [Bridge workspace](docs/images/workspace-light.png) · [Dark theme](docs/images/workspace-dark.png) · [Execution events](docs/images/event-log.png)

## Start in Agent One

1. Open **Team 模式 → 新建会话** in the app or browser. Select an authorized project or create a subfolder.
2. Confirm models, reasoning effort, roles and permissions. Antigravity leads and Codex executes by default. New rooms start read-only. Choose workspace write access when you want to save changes.
3. Send a message. An unaddressed message goes to the room default, or to the active worker during execution.

| Address | Behavior |
| --- | --- |
| `@Team` | Plan, execute, run an independent read-only review, then wait for your approval. |
| `@Codex` or `@Antigravity` | Ask one assistant to answer or work. No second reviewer runs. |
| `@全部` or `@讨论` | Get independent answers or have the second assistant respond to the first. |
| `@分工` or `@互审` | Divide read-only analysis and synthesize the findings, or request independent answers, cross-review and a summary. |

Try `@Team Check the installation steps against this project's README. List missing paths with evidence. Do not edit any files.` You can attach materials, interrupt a run, resume from a saved checkpoint, or send a new request. Automated rework is limited to one retry by default, configurable from zero to two. Parallel analysis is read-only. One worker owns edits. Calls use your signed-in accounts' quotas.

## Repository layout

- `src/`: bridge, Team, storage, model adapters and the shared web UI (`src/monitor/`).
- `desktop-host/`: Windows desktop wrapper; `codex-client/` and `codex_bridges/`: separate assistant skills.
- `docs/`: guides and screenshots; `test/` and `scripts/`: regression tests and synthetic fixtures, excluded from release archives.
- Root installer commands remain stable; installed runtime paths and existing user data are unchanged.

## Install or upgrade

1. Use Windows with PowerShell 7+, Node.js 24+, Antigravity and a signed-in native Codex CLI with `app-server` support. Install and sign in to `agy.exe` for two-assistant Team mode and bidirectional Bridge mode. The desktop host also needs .NET Framework 4.8 and WebView2 Runtime.
2. Use a working copy matching this guide. For a published build, check the version and verify the ZIP with `Get-FileHash <file>.zip -Algorithm SHA256` against its matching checksum before extracting.
3. Run [Install-Full.cmd](Install-Full.cmd) for the browser and desktop app, or [Install.cmd](Install.cmd) for browser access only. Grant access only to your project folders. The desktop installer fetches the pinned WebView2 SDK and builds the host locally. No npm install is needed.
4. Reconnect both AI clients for Bridge mode. Launch **Agent One** from the desktop or run [Open-Monitor.cmd](Open-Monitor.cmd). Both load the same installed UI and task database. Theme, drafts and other local preferences may differ between browser profiles.

**Upgrading from Codex Bridges or AgentBridge One** — Finish active tasks, close the app and monitor tabs, run the full installer, then reconnect both clients. Existing skill names, the `CodexBridges.exe` file name and the data directory stay compatible. For an existing Git clone, run `git remote set-url origin https://github.com/XiaoMa-77/Agent-One.git`.

## Start in a native client with Bridge mode

Choose one entry point in an authorized project containing a README.

| Start in | Example |
| --- | --- |
| Antigravity | `/codex_bridges Ask Codex to read the first heading of README.md. Verify it yourself and wait for my approval. No edits.` |
| Codex | `$codex-bridges Ask Antigravity to check the first heading of README.md. Verify it and wait for my approval. No edits.` |

New sessions wait for your model, reasoning effort and role selection. Antigravity leads and Codex executes by default. You can swap roles. Later changes take effect on the next round. The available models depend on each installed CLI.

![Role and reasoning controls for both assistants](docs/images/models.png)

## Working together

- **Participate.** Use the composer to address an assistant, add an attachment or ask both for feedback. Press Enter to send and Shift+Enter for a new line. A draft or attachment disables the separate approval button.
- **Check the evidence.** Review progress, individual commands, file versions and independent feedback. A completed run can still be waiting for your decision. For eligible Bridge tasks, the local monitor may start one read-only CLI review after two minutes of inactivity. Model calls use your accounts' quotas.
- **Continue research.** Record parameters, seeds and checkpoints, compare rounds and export discussion notes. Resumption depends on the actual scripts and saved files. The bridge cannot restore process memory.

![Chat composer with pending edits](docs/images/composer.png)

## Storage and scope

The installer reuses the existing non-system drive or picks a fixed non-system NTFS volume, preferring the source drive. With no suitable default it stops. Under `CodexBridges\<username>`, `state` stores SQLite records and task archives, `desktop-profile` stores WebView2 data and `downloads` holds app downloads. Client registrations stay in the clients’ configuration folders. Browser downloads use browser settings. Project edits stay in the authorized workspace.

The monitor listens on loopback. Keep the session URL and local state files private. Only provided context, authorized files and bridge messages are shared. Each client retains its private conversations. Model requests still go to the configured providers.

[Architecture](docs/images/architecture.svg) · [Setup](docs/setup.md) · [Usage](docs/usage.md) · [Research and file management](docs/room.md) · [Troubleshooting](docs/troubleshooting.md) · [Desktop host](desktop-host/README.md)

## Development and license

Clone the repository for the Node and Playwright [regression tests](CONTRIBUTING.md). Tests and synthetic fixtures are excluded from the Windows ZIP and runtime. The release includes a SHA-256 checksum for integrity verification. The locally built Windows executable is unsigned.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Security policy](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)
