# Contributing / 参与贡献

欢迎报告问题、改进文档、增加测试或提交代码。项目目标是让 Antigravity 与 Codex 在已授权的本机工作区双向协作，同时保留明确的执行、验收和回传记录。

## 开发准备

- Windows、PowerShell 7 和 Node.js 24+。
- 需要真实双向联调时，请使用自己的 Codex CLI 和 Antigravity CLI 登录状态；网页或桌面验证还需要 Edge WebView2 Runtime 和 .NET Framework 4.8。
- 克隆仓库后，运行 `node --test` 检查离线测试，包括安装器资产清单。
- 安装开发测试依赖后运行真实浏览器回归：`python -m pip install playwright`、`python -m playwright install chromium`、`python test/ui-browser.py`。也可在 PowerShell 设置 `$env:AGENTBRIDGE_BROWSER_CHANNEL = "msedge"` 使用已安装的 Edge。测试在临时目录创建合成会话和随机环回端口；不会访问实际桥接数据、登录态或模型。
- 如需完整本机部署，参阅 [安装说明](docs/setup.md)。使用专门的测试工作区，不要在生产目录运行有副作用的实验。

## 提交 PR

1. 说明问题、预期行为、复现步骤以及受影响的平台。
2. 保持变更范围清晰；网页和桌面共用 monitor 前端，不复制 UI 或任务数据库。
3. 对涉及协议、状态、附件、验收或恢复逻辑的修复补充自动化测试。
4. 确认 node --test、相关语法检查及实际入口验证结果；未运行的真实模型测试请明确说明。
5. 如果改变安装或使用方式，同时更新 README 和相关文档。

不要提交任务数据库、用户附件、绝对个人路径、账户令牌、SDK 缓存、安装产物或包含真实聊天的截图；优先使用演示数据。通过提交 PR，您同意贡献内容按本仓库的 [MIT License](LICENSE) 授权。
