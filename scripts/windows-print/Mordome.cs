using System;
using System.Drawing;
using System.Drawing.Printing;
using System.Linq;
using System.Net;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Mordome : ApplicationContext {
    const string Origin = "https://mordome.jordaoconsultoria.com";
    const string Url = "http://127.0.0.1:19327/";
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly HttpListener server = new HttpListener();
    readonly Form owner = new Form { ShowInTaskbar = false, Width = 420, Height = 600 };
    NotifyIcon tray;
    public class Job { public string printer {get;set;} public string html {get;set;} }

    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        var app = new Mordome();
        var handle = app.owner.Handle;
        app.owner.BeginInvoke((Action)(async () => {
            try {
                if (args.Length == 2 && args[0] == "--test-pdf") {
                    await app.Render(new Job { html = "<html><body>Teste Mordomê</body></html>" }, args[1]);
                    app.ExitThread();
                    return;
                }
                await app.Start();
            } catch (Exception ex) {
                Environment.ExitCode = 1;
                if (args.Length == 0) MessageBox.Show("Não foi possível abrir o conector. Confira se ele já está aberto. " + ex.Message, "Mordomê");
                app.ExitThread();
            }
        }));
        Application.Run(app);
        app.owner.Dispose();
        if (app.tray != null) app.tray.Dispose();
        app.server.Close();
    }

    async Task Start() {
        server.Prefixes.Add(Url);
        server.Start();
        var menu = new ContextMenuStrip();
        menu.Items.Add("Sair", null, (s,e) => ExitThread());
        tray = new NotifyIcon { Icon = SystemIcons.Application, Text = "Mordomê • Impressoras", ContextMenuStrip = menu, Visible = true };
        tray.ShowBalloonTip(4000, "Mordomê", "Conector ativo. Use Buscar impressoras na tela do Mordomê.", ToolTipIcon.Info);
        while (server.IsListening) {
            var ctx = await server.GetContextAsync();
            try { await Handle(ctx); }
            catch { try { ctx.Response.StatusCode = 500; } catch {} }
            finally { try { ctx.Response.Close(); } catch {} }
        }
    }

    async Task Handle(HttpListenerContext ctx) {
        var r = ctx.Request;
        var res = ctx.Response;
        res.StatusCode = 403;
        if (!r.IsLocal || r.Headers["Origin"] != Origin || r.UserHostName != "127.0.0.1:19327") return;
        res.Headers["Access-Control-Allow-Origin"] = Origin;
        res.Headers["Access-Control-Allow-Methods"] = "POST";
        res.Headers["Access-Control-Allow-Headers"] = "Content-Type";
        res.Headers["Access-Control-Allow-Private-Network"] = "true";
        res.Headers["Cache-Control"] = "no-store";
        if (r.HttpMethod == "OPTIONS") { res.StatusCode = 204; return; }
        if (r.HttpMethod != "POST" || r.ContentType != "application/json" || r.ContentLength64 < 1 || r.ContentLength64 > 1000000) return;
        var names = PrinterSettings.InstalledPrinters.Cast<string>().Where(n => !n.StartsWith("Microsoft Print to PDF") && !n.StartsWith("Microsoft XPS") && !n.StartsWith("OneNote") && n != "Fax").OrderBy(n => n).ToArray();
        string output;
        if (r.RawUrl == "/printers") output = json.Serialize(new { printers = names });
        else if (r.RawUrl == "/print") {
            Job job;
            using (var reader = new StreamReader(r.InputStream, Encoding.UTF8))
                job = json.Deserialize<Job>(await reader.ReadToEndAsync());
            if (job == null || !names.Contains(job.printer) || String.IsNullOrWhiteSpace(job.html)) { res.StatusCode = 409; return; }
            await Render(job, null);
            output = "{\"ok\":true}";
        } else return;
        var bytes = Encoding.UTF8.GetBytes(output);
        res.StatusCode = 200;
        res.ContentType = "application/json; charset=utf-8";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes, 0, bytes.Length);
    }

    async Task Render(Job job, string pdf) {
        using (var view = new WebView2 { Dock = DockStyle.Fill }) {
            owner.Controls.Add(view);
            var handle = view.Handle;
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Mordome", "PrintWebView");
            await view.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, folder));
            var core = view.CoreWebView2;
            core.Settings.IsScriptEnabled = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += (s,e) => { if (e.Uri != "about:blank" && !e.Uri.StartsWith("data:text/html")) e.Cancel = true; };
            core.NewWindowRequested += (s,e) => e.Handled = true;
            core.DownloadStarting += (s,e) => e.Cancel = true;
            var loaded = new TaskCompletionSource<bool>();
            core.NavigationCompleted += (s,e) => loaded.TrySetResult(e.IsSuccess);
            core.NavigateToString("<!doctype html><meta charset=utf-8><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data: https://api.qrserver.com; base-uri 'none'\">" + job.html);
            if (await Task.WhenAny(loaded.Task, Task.Delay(20000)) != loaded.Task || !await loaded.Task) throw new IOException();
            await Task.Yield();
            var settings = core.Environment.CreatePrintSettings();
            settings.ShouldPrintBackgrounds = true;
            settings.ShouldPrintHeaderAndFooter = false;
            settings.MarginTop = settings.MarginBottom = settings.MarginLeft = settings.MarginRight = 0;
            if (pdf != null) {
                if (!await core.PrintToPdfAsync(pdf, settings)) throw new IOException();
                return;
            }
            settings.PrinterName = job.printer;
            if (await core.PrintAsync(settings) != CoreWebView2PrintStatus.Succeeded) throw new IOException();
        }
    }
}
