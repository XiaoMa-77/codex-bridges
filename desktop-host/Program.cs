using System;
using System.Drawing;
using System.IO;
using System.Diagnostics;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Reflection.AssemblyTitle("Agent One")]
[assembly: System.Reflection.AssemblyProduct("Agent One")]
[assembly: System.Reflection.AssemblyVersion("4.0.0.0")]

internal static class Program {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd,int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    static string Caption(string root) {
        try {
            var path=Path.Combine(root,"bridge","monitor-config.json");
            var config=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(path));
            object preview;
            if(config.TryGetValue("preview",out preview) && preview is bool && (bool)preview)return "Agent One · 4.0 本机验收版";
        } catch {}
        return "Agent One";
    }
    [STAThread] static int Main(string[] args) {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch(EntryPointNotFoundException) {}
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string smoke=args.Length==2 && args[0]=="--smoke" ? Path.GetFullPath(args[1]) : null;
        string root=Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,".."));
        string caption=Caption(root);
        bool created;
        using(var single=new Mutex(true,"Local\\CodexBridges.Desktop."+root.ToLowerInvariant().GetHashCode().ToString("x8")+(smoke==null?"":".smoke"),out created)) {
            if(!created) {
                IntPtr h=FindWindow(null,caption);
                if(caption=="Agent One") {
                    if(h==IntPtr.Zero)h=FindWindow(null,"AgentBridge One");
                    if(h==IntPtr.Zero)h=FindWindow(null,"Codex Bridges");
                }
                if(h!=IntPtr.Zero){ShowWindowAsync(h,9);SetForegroundWindow(h);}
                return 0;
            }
            using(var window=new MonitorWindow(root,smoke,caption)) { Application.Run(window); return window.ExitCode; }
        }
    }
}
internal sealed class MonitorSession {
    public string origin {get;set;}
    public string token {get;set;}
}
internal sealed class MonitorWindow : Form {
    readonly string root,smoke;
    readonly WebView2 view=new WebView2();
    readonly Label status=new Label();
    readonly Button retry=new Button();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
    readonly HttpClient http=new HttpClient(new HttpClientHandler{UseProxy=false,AllowAutoRedirect=false});
    readonly JavaScriptSerializer json=new JavaScriptSerializer();
    MonitorSession current;
    bool ready,checking,closed;
    int missed;
    public int ExitCode {get;private set;}
    public MonitorWindow(string installRoot,string smokeDirectory,string caption){
        root=installRoot;smoke=smokeDirectory;
        Text=caption; Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode=AutoScaleMode.Dpi; StartPosition=FormStartPosition.CenterScreen;
        MinimumSize=new Size(720,540);
        Rectangle area=Screen.PrimaryScreen.WorkingArea;
        Size=new Size(Math.Min(1450,Math.Max(820,area.Width-90)),Math.Min(920,Math.Max(600,area.Height-90)));
        WindowState=FormWindowState.Maximized;
        BackColor=Color.FromArgb(241,245,250);
        view.Dock=DockStyle.Fill;view.Visible=false;Controls.Add(view);
        status.Dock=DockStyle.Fill;status.TextAlign=ContentAlignment.MiddleCenter;status.Font=new Font("Segoe UI",12f);
        status.Text="Agent One · 正在连接本机协作工作台";Controls.Add(status);
        retry.Text="重新连接";retry.Height=42;retry.Dock=DockStyle.Bottom;retry.Visible=false;
        retry.Click+=async delegate{await Connect();};Controls.Add(retry);retry.BringToFront();
        http.Timeout=TimeSpan.FromSeconds(2);
        timer.Interval=5000;timer.Tick+=async delegate{await CheckConnection();};
        Shown+=async delegate{await Initialize();};
        FormClosed+=delegate{closed=true;timer.Stop();http.Dispose();};
    }
    string State(string f){return Path.Combine(root,"state",f);}
    static string Hash(string s){using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-","").ToLowerInvariant();}
    MonitorSession ReadSession(){
        try {
            var s=json.Deserialize<MonitorSession>(File.ReadAllText(State("monitor-session.json")));
            Uri u;
            if(s!=null && Uri.TryCreate(s.origin,UriKind.Absolute,out u) && u.Scheme=="http" && u.Host=="127.0.0.1" && u.Port>0 && u.Port<=65535 && u.AbsolutePath=="/" && String.IsNullOrEmpty(u.Query) && String.IsNullOrEmpty(u.Fragment) && String.IsNullOrEmpty(u.UserInfo) && Regex.IsMatch(s.token??"","^[a-f0-9]{64}$")) return s;
        } catch {}
        return null;
    }
    async Task<MonitorSession> Healthy(){
        var s=ReadSession(); if(s==null)return null;
        try {
            using(var res=await http.GetAsync(s.origin+"/ping")){
                if(!res.IsSuccessStatusCode)return null;
                var ping=json.Deserialize<Dictionary<string,object>>(await res.Content.ReadAsStringAsync());
                // Do not reconnect to an older server after upgrading the shared workbench.
                string stamp=Path.Combine(root,"bridge","monitor-build.txt");
                object build;
                if(File.Exists(stamp) && (!ping.TryGetValue("build",out build) ||
                    !String.Equals(build as string,File.ReadAllText(stamp).Trim(),StringComparison.Ordinal)))return null;
                object proof;
                if(ping.TryGetValue("proof",out proof) && String.Equals(proof as string,Hash(s.token),StringComparison.Ordinal))return s;
            }
        } catch {}
        return null;
    }
    void StartMonitor(){
        string bridge=Path.Combine(root,"bridge");
        if(!File.Exists(Path.Combine(bridge,"monitor.mjs")))throw new IOException("未找到已安装的监看服务。请先运行 Install.cmd。");
        string node="node.exe";
        try {
            var pointer=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(bridge,"monitor-config.json")));
            var config=json.Deserialize<Dictionary<string,object>>(File.ReadAllText((string)pointer["configPath"]));
            var servers=(Dictionary<string,object>)config["mcpServers"];
            var entry=(Dictionary<string,object>)servers["codex_bridge"];
            var exe=entry["command"] as string;
            if(!String.IsNullOrWhiteSpace(exe) && Path.IsPathRooted(exe) && File.Exists(exe))node=exe;
        } catch {}
        using(var proc=Process.Start(new ProcessStartInfo{FileName=node,Arguments="monitor.mjs --no-browser",WorkingDirectory=bridge,UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden})){}
    }
    async Task Initialize(){
        try {
            string profile=Path.Combine(root,smoke==null?"desktop-profile":"desktop-smoke-profile");
            Directory.CreateDirectory(profile);
            var env=await CoreWebView2Environment.CreateAsync(null,profile);
            await view.EnsureCoreWebView2Async(env);
            if(closed)return;
            var core=view.CoreWebView2;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsWebMessageEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            Directory.CreateDirectory(Path.Combine(root,"downloads"));
            core.Profile.DefaultDownloadFolderPath=Path.Combine(root,"downloads");
            core.NavigationStarting+=(sender,e)=>{if(!LocalNavigation(e.Uri)){e.Cancel=true;if(e.IsUserInitiated)OpenCodex(e.Uri);}};
            core.NewWindowRequested+=(sender,e)=>{e.Handled=true;if(e.IsUserInitiated)OpenCodex(e.Uri);};
            core.NavigationCompleted+=async delegate{if(smoke!=null)await SmokeTest();};
            ready=true;
            await Connect();
            if(smoke==null)timer.Start();
        } catch(Exception e){Fail(e.Message);}
    }
    bool LocalNavigation(string value){
        Uri u, origin;
        return current!=null && Uri.TryCreate(value,UriKind.Absolute,out u) && Uri.TryCreate(current.origin,UriKind.Absolute,out origin)
            && u.Scheme=="http" && u.Host=="127.0.0.1" && u.Port==origin.Port && String.IsNullOrEmpty(u.UserInfo);
    }
    static void OpenCodex(string value){
        if(!Regex.IsMatch(value??"",@"^codex://threads/[a-fA-F0-9-]{36}(?:\?hostId=local)?$"))return;
        try{using(var p=Process.Start(new ProcessStartInfo{FileName=value,UseShellExecute=true})){} }catch{}
    }
    async Task Connect(){
        if(checking||!ready||closed)return;
        checking=true;retry.Visible=false;
        try {
            var found=await Healthy();
            if(found==null){
                StartMonitor();
                for(int i=0;i<24 && found==null && !closed;i++){await Task.Delay(250);found=await Healthy();}
            }
            if(closed)return;
            if(found==null)throw new IOException("本机监看服务连接失败。可点击重新连接。");
            bool changed=current==null || found.origin!=current.origin || found.token!=current.token;
            current=found;missed=0;
            view.Visible=true;status.Visible=false;view.BringToFront();
            if(changed || view.Source==null)view.CoreWebView2.Navigate(found.origin+"/#"+found.token);
        }catch(Exception e){Fail(e.Message);}finally{checking=false;}
    }
    async Task CheckConnection(){
        if(checking||closed||!ready)return;
        var found=await Healthy();
        if(found==null){if(++missed>=2)await Connect();}
        else if(current==null||found.origin!=current.origin||found.token!=current.token)await Connect();
        else missed=0;
    }
    void Fail(string reason){
        if(closed)return;
        if(smoke!=null){Directory.CreateDirectory(smoke);File.WriteAllText(Path.Combine(smoke,"error.txt"),reason);ExitCode=1;Close();return;}
        status.Text="Agent One\n\n"+reason;status.Visible=true;status.BringToFront();view.Visible=false;retry.Visible=true;retry.BringToFront();
    }
    async Task SmokeTest(){
        if(closed||current==null)return;
        try {
            Directory.CreateDirectory(smoke);
            string result="";
            for(int i=0;i<40;i++){
                result=await view.CoreWebView2.ExecuteScriptAsync("(function(){return {connected:document.body.classList.contains('connected'),brand:document.querySelector('img.bridge')?.getAttribute('src'),effects:!!document.getElementById('effects'),title:document.title,workbench:['composer','state','criteria','metadata','timings','modelBtn','modeSwitch','teamBegin','teamStop','newTeam','teamSetup'].every(id=>!!document.getElementById(id)),viewport:[innerWidth,innerHeight]}})()");
                if(result.Contains("\"connected\":true")&&result.Contains("brand.svg"))break;
                await Task.Delay(250);
            }
            if(!result.Contains("\"connected\":true")||!result.Contains("brand.svg")||!result.Contains("\"effects\":true")||!result.Contains("\"workbench\":true")||!result.Contains("Agent One"))throw new Exception("Monitor UI not initialized: "+result);
            File.WriteAllText(Path.Combine(smoke,"result.json"),result,Encoding.UTF8);
            File.WriteAllText(Path.Combine(smoke,"native-title.txt"),Text,Encoding.UTF8);
            using(var stream=File.Create(Path.Combine(smoke,"desktop-preview.png")))await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            // The smoke profile never creates a room or calls an assistant.
            string team=await view.CoreWebView2.ExecuteScriptAsync("(function(){document.querySelector('#modeSwitch [data-mode=team]').click();return document.body.dataset.mode==='team'&&!document.getElementById('newTeam').hidden;})()");
            if(team!="true")throw new Exception("Team switch not available.");
            await Task.Delay(900);
            using(var stream=File.Create(Path.Combine(smoke,"team-preview.png")))await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            await view.CoreWebView2.ExecuteScriptAsync("document.querySelector('#modeSwitch [data-mode=bridge]').click()");
            ExitCode=0;Close();
        }catch(Exception e){Fail(e.Message);}
    }
}
