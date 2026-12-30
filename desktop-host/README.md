# Agent One Desktop

Windows 桌面端与网页共享 **Team 模式** 和 **桥接模式**。打开左侧「Team 模式 → 新建会话」可直接派单。[使用说明](../docs/team.md)。

原生 Windows 窗口通过 [Microsoft Edge WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/) 直接加载同一套本机监看页面；不复制 HTML、CSS、JS，也不另建任务数据库。窗口适配高 DPI、大小调整、深浅主题、文件下载和动态特效。关闭桌面窗口不会停止模型任务。

## 安装

先执行仓库根目录的 Install.cmd 安装桥接，再双击 Install-Desktop.cmd。需要 Windows WebView2 Runtime、.NET Framework 4.8、PowerShell 7、Node.js 24+。脚本下载固定版本的 Microsoft WebView2 SDK，核对 SHA-256 后编译，应用、缓存、下载文件保存在非系统盘桥接安装根目录中；桌面快捷方式使用正式 The Span 图标。

只更新桌面程序而不创建快捷方式时，可执行 pwsh -File desktop-host/install-desktop.ps1。新版 WebView2 SDK 来自 [NuGet 官方包](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50)。

## 验证

运行 `CodexBridges.exe --smoke <非系统盘测试目录>`，检查 WebView2 能否连接本机工作台、加载应用标识和特效控件、切换至 Team 模式。独立测试配置会生成 `result.json`、`desktop-preview.png` 和 `team-preview.png`。截图可能含本地会话，请妥善保管。验证过程不会新建会话或发送指令。窗口内只加载已验证的本机服务。
