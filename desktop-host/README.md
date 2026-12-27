# AgentBridge One Desktop

原生 Windows 窗口通过 [Microsoft Edge WebView2](https://learn.microsoft.com/en-us/microsoft-edge/webview2/) 直接加载同一套本机监看页面；不复制 HTML、CSS、JS，也不另建任务数据库。窗口适配高 DPI、大小调整、深浅主题、文件下载和动态特效。关闭桌面窗口不会停止模型任务。

## 安装

先执行仓库根目录的 Install.cmd 安装桥接，再双击 Install-Desktop.cmd。需要 Windows WebView2 Runtime、.NET Framework 4.8、PowerShell 7、Node.js 24+。脚本下载固定版本的 Microsoft WebView2 SDK，核对 SHA-256 后编译，应用、缓存、下载文件保存在非系统盘桥接安装根目录中；桌面快捷方式使用正式 The Span 图标。

只更新桌面程序而不创建快捷方式时，可执行 pwsh -File desktop-host/install-desktop.ps1。新版 WebView2 SDK 来自 [NuGet 官方包](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50)。

## 验证

CodexBridges.exe --smoke <E盘测试目录> 检查真实内嵌页面是否连接到本机监看服务、显示正式标识和动态特效控件。普通启动不执行任何模型任务。只有本机已验证的环回地址可以在窗口内导航；打开 Codex 原会话使用受限的系统调用。
