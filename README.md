<p align="center"><img src="monitor/brand.svg" width="88" alt="Agent One"></p>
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

[简体中文](README.zh-CN.md) · [Download for Windows](https://github.com/XiaoMa-77/Agent-One/releases/latest) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/XiaoMa-77/Agent-One/issues)

Start a task in either AI client. Pick a lead to set the acceptance criteria and a worker to execute the task. Follow their progress, attach evidence or request another pass. **Only you can approve the result.** Leave the bridge unselected to use each client independently.

![Agent One showing a review request, chat composer and four-part progress panel](docs/images/workspace-light.png)

*Version 3.7.0 with synthetic research data and a Chinese interface. [Dark theme](docs/images/workspace-dark.png) · [Execution events](docs/images/event-log.png)*

## Install or upgrade

1. Use Windows with PowerShell 7+, Node.js 24+, Antigravity and a signed-in native Codex CLI with `app-server` support. Install and sign in to `agy.exe` to delegate in both directions. The desktop host also needs .NET Framework 4.8 and WebView2 Runtime.
2. Download **Agent-One-v3.7.0-Windows.zip** and **SHA256SUMS.txt** from [v3.7.0](https://github.com/XiaoMa-77/Agent-One/releases/tag/v3.7.0). Compare `Get-FileHash .\Agent-One-v3.7.0-Windows.zip -Algorithm SHA256` with the published digest. Extract the ZIP before running the installer.
3. Run [Install-Full.cmd](Install-Full.cmd) for the browser and desktop app, or [Install.cmd](Install.cmd) for browser access only. Grant access only to your project folders. The desktop installer fetches the pinned WebView2 SDK and builds the host locally. No npm install is needed.
4. Reopen both AI clients. Launch **Agent One** from the desktop or run [Open-Monitor.cmd](Open-Monitor.cmd). Both load the same installed UI and task database. Theme, drafts and other local preferences may differ between browser profiles.

**Upgrading from Codex Bridges or AgentBridge One** — Finish active tasks, close the app and monitor tabs, run the full installer, then reconnect both clients. Existing skill names, the `CodexBridges.exe` file name and the data directory stay compatible. For an existing Git clone, run `git remote set-url origin https://github.com/XiaoMa-77/Agent-One.git`.

## First task

Choose one entry point in an authorized project containing a README.

| Start in | Example |
| --- | --- |
| Antigravity | `/codex_bridges Ask Codex to read the first heading of README.md. Verify it yourself and wait for my approval. No edits.` |
| Codex | `$codex-bridges Ask Antigravity to check the first heading of README.md. Verify it and wait for my approval. No edits.` |

New sessions wait for your model, reasoning effort and role selection. Antigravity leads and Codex executes by default. You can swap roles. Later changes take effect on the next round. The available models depend on each installed CLI.

![Role and reasoning controls for both assistants](docs/images/models.png)

## Working together

- **Participate.** Use the composer to address an assistant, add an attachment or ask both for feedback. Press Enter to send and Shift+Enter for a new line. A draft or attachment disables the separate approval button.
- **Check the evidence.** Review progress, individual commands, file versions and independent feedback. A completed run can still be waiting for your decision. With an eligible pending task, the local monitor may start one read-only CLI review after two minutes of inactivity. Model calls use your accounts' quotas.
- **Continue research.** Record parameters, seeds and checkpoints, compare rounds and export discussion notes. Resumption depends on the actual scripts and saved files. The bridge cannot restore process memory.

![Chat composer with pending edits](docs/images/composer.png)

## Storage and scope

The installer reuses the existing non-system drive or picks a fixed non-system NTFS volume, preferring the source drive. With no suitable default it stops. Under `CodexBridges\<username>`, `state` stores SQLite records and task archives, `desktop-profile` stores WebView2 data and `downloads` holds app downloads. Client registrations stay in the clients’ configuration folders. Browser downloads use browser settings. Project edits stay in the authorized workspace.

The monitor listens on loopback. Keep the session URL and local state files private. Only provided context, authorized files and bridge messages are shared. Each client retains its private conversations. Model requests still go to the configured providers.

[Architecture](docs/images/architecture.svg) · [Setup](docs/setup.md) · [Usage](docs/usage.md) · [Research and file management](docs/room.md) · [Troubleshooting](docs/troubleshooting.md) · [Desktop host](desktop-host/README.md)

## Development and license

Clone the repository for the Node and Playwright [regression tests](CONTRIBUTING.md). Tests and synthetic fixtures are excluded from the Windows ZIP and runtime. The release includes a SHA-256 checksum for integrity verification. The locally built Windows executable is unsigned.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Security policy](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)
