using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Linq;
using System.Drawing;
using System.Drawing.Printing;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Security.Cryptography;
using System.Web.Script.Serialization;
using System.Reflection;

[assembly:AssemblyVersion("1.0.0.0")]
[assembly:AssemblyProduct("Mordomê Print")]

class Central : Form {
    const string Server = "https://mordome.jordaoconsultoria.com/api/integrations/";
    static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Mordome", "Print");
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { BaseAddress = new Uri(Server), Timeout = TimeSpan.FromSeconds(25) };
    readonly Label state = new Label { Left=24, Top=69, Width=420, Height=63 };
    readonly TextBox code = new TextBox { Left=24, Top=153, Width=140, MaxLength=6, Font=new Font("Segoe UI",16) };
    readonly Button link = new Button { Left=178, Top=153, Width=240, Height=38, Text="Vincular computador" };
    readonly NotifyIcon icon = new NotifyIcon { Icon=SystemIcons.Application, Text="Mordomê Print" };
    public class Job { public string id { get; set; } public string[] printers { get; set; } }
    public class Queue { public Job[] jobs { get; set; } public int uncertain { get; set; } public string unit { get; set; } }
    public class Part { public string printer { get; set; } public string payload { get; set; } }
    public class Ticket { public string claimId { get; set; } public Part[] parts { get; set; } }
    string token, pending, problem;
    bool exiting;
    int cycle;
    string[] printers = new string[0];

    [STAThread]
    static void Main(string[] args) {
        Application.EnableVisualStyles();
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        using (var mutex = new Mutex(false, @"Local\MordomePrintDesktop")) {
            bool acquired;
            try { acquired=mutex.WaitOne(0); } catch(AbandonedMutexException) { acquired=true; }
            if (!acquired) { MessageBox.Show("O Mordomê Print já está aberto junto ao relógio.", "Mordomê Print"); return; }
            try { Application.Run(new Central()); } finally { mutex.ReleaseMutex(); }
        }
    }

    Central() {
        Text="Mordomê Print"; ClientSize=new Size(460,295); FormBorderStyle=FormBorderStyle.FixedDialog;
        Font=new Font("Segoe UI",10); BackColor=Color.White; MaximizeBox=false; StartPosition=FormStartPosition.CenterScreen;
        Controls.AddRange(new Control[] {
            new Label { Text="Mordomê Print", Font=new Font("Segoe UI",18,FontStyle.Bold), Left=20, Top=16, Width=390, Height=44, ForeColor=Color.DarkSlateGray },
            state, code, link,
            new Label { Text="Código de seis dígitos", Left=24, Top=130, Width=290 },
            new Label { Text="No Mordomê, abra Configurações → Impressoras.\nFechar esta janela mantém a central ativa junto ao relógio.", Left=24, Top=213, Width=420, Height=65 }
        });
        AcceptButton=link;
        Directory.CreateDirectory(Folder);
        token=Read("device"); pending=Read("pending");
        state.Text="Computador: "+Environment.MachineName;
        icon.ContextMenuStrip=new ContextMenuStrip();
        icon.ContextMenuStrip.Items.Add("Abrir central",null,(s,e)=>Open());
        icon.ContextMenuStrip.Items.Add("Sair",null,(s,e)=>{ exiting=true; Close(); });
        icon.DoubleClick+=(s,e)=>Open(); icon.Visible=true;
        FormClosing+=(s,e)=>{ if (!exiting && e.CloseReason==CloseReason.UserClosing) { e.Cancel=true; Hide(); } };
        FormClosed+=(s,e)=>{ icon.Dispose(); http.Dispose(); };
        link.Click+=async (s,e)=>await Pair();
        Shown+=async (s,e)=>{ if(token!=null && pending==null) Hide(); await Loop(); };
    }
    void Open() { Show(); WindowState=FormWindowState.Normal; Activate(); }
    static string Read(string key) {
        try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(Path.Combine(Folder,key)),null,DataProtectionScope.CurrentUser)); }
        catch { return null; }
    }
    static void Save(string key,string value) {
        var path=Path.Combine(Folder,key);
        var bytes=ProtectedData.Protect(Encoding.UTF8.GetBytes(value),null,DataProtectionScope.CurrentUser);
        File.WriteAllBytes(path+".tmp",bytes);
        if(File.Exists(path)) File.Replace(path+".tmp",path,null); else File.Move(path+".tmp",path);
    }
    static string[] Names() {
        return PrinterSettings.InstalledPrinters.Cast<string>()
          .Where(n=>!n.StartsWith("Microsoft Print to PDF") && !n.StartsWith("Microsoft XPS") && !n.StartsWith("OneNote") && n!="Fax")
          .OrderBy(n=>n).Take(200).ToArray();
    }
    async Task<string> Request(string secret,object body=null,string path="kitchen-print") {
        using(var message=new HttpRequestMessage(body==null?HttpMethod.Get:HttpMethod.Post,path)) {
            message.Headers.Authorization=new AuthenticationHeaderValue("Bearer",secret);
            if(body!=null) message.Content=new StringContent(json.Serialize(body),Encoding.UTF8,"application/json");
            using(var response=await http.SendAsync(message)) {
                if(response.StatusCode==HttpStatusCode.Unauthorized) return null;
                response.EnsureSuccessStatusCode();
                return await response.Content.ReadAsStringAsync();
            }
        }
    }
    async Task Pair() {
        if(code.Text.Length!=6 || !code.Text.All(Char.IsDigit)) { state.Text="Digite os seis dígitos exibidos no Mordomê."; return; }
        link.Enabled=false;
        try {
            var queues=await Task.Run(()=>Names());
            if(queues.Length==0) { state.Text="Instale uma impressora no Windows antes de vincular."; return; }
            var bytes=new byte[32];
            using(var rng=RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            var secret=BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant();
            if(await Request(secret,new { code=code.Text, computer=Environment.MachineName, printers=queues },"mordome-print")==null) throw new IOException();
            Save("pending",secret); pending=secret; code.Clear();
            state.Text="Confirme "+Environment.MachineName+" no painel e salve a impressora.";
        } catch { state.Text="Não foi possível vincular. Verifique a internet e gere outro código no painel."; }
        finally { link.Enabled=true; }
    }
    async Task Loop() {
        int delay=3000;
        while(!exiting) {
            try {
                if (pending!=null) {
                    var candidate=pending;
                    if (await Request(candidate)!=null && candidate==pending) {
                        Save("device",candidate); token=candidate; pending=null;
                        File.Delete(Path.Combine(Folder,"pending")); cycle=0;
                    } else if(File.GetLastWriteTimeUtc(Path.Combine(Folder,"pending")).AddMinutes(11)<DateTime.UtcNow) {
                        pending=null; File.Delete(Path.Combine(Folder,"pending")); state.Text="Código expirado. Gere outro no painel.";
                    } else state.Text="Confirme "+Environment.MachineName+" no painel e salve a impressora.";
                }
                if(token!=null) await Poll();
                delay=3000;
            } catch { state.Text="Sem confirmação da central. Tentando reconectar…"; delay=Math.Min(delay*2,60000); }
            await Task.Delay(delay);
        }
    }
    async Task Poll() {
        var ack=Read("ack");
        if(ack!=null && ack.StartsWith(token.Substring(0,16)+":")) {
            var fields=ack.Split(':');
            if(fields.Length==3 && await Request(token,new { action="ACK",jobId=fields[1],claimId=fields[2] })!=null) File.Delete(Path.Combine(Folder,"ack"));
        }
        var response=await Request(token);
        if(response==null) { if(pending==null) state.Text="Vínculo inativo. Gere um novo código no painel."; return; }
        var queue=json.Deserialize<Queue>(response);
        var refresh=cycle++%10==0 || queue.jobs.Length>0;
        if(refresh) printers=await Task.Run(()=>Names());
        string issue=null;
        foreach(var job in queue.jobs) {
            var missing=job.printers.FirstOrDefault(n=>!printers.Contains(n));
            if(missing!=null) { issue="Impressora indisponível: "+missing; continue; }
            var claimed=await Request(token,new { action="CLAIM", jobId=job.id, printers=job.printers });
            if(claimed==null) break;
            var ticket=json.Deserialize<Ticket>(claimed);
            try {
                if(ticket.parts==null || ticket.parts.Length==0) throw new IOException();
                await Task.Run(()=>{ foreach(var part in ticket.parts) Print(part); });
            } catch { issue="Confira o papel e a fila do Windows. Envio sem confirmação."; continue; }
            Save("ack",token.Substring(0,16)+":"+job.id+":"+ticket.claimId);
            if(await Request(token,new { action="ACK",jobId=job.id,claimId=ticket.claimId })==null) break;
            File.Delete(Path.Combine(Folder,"ack"));
        }
        if(queue.uncertain>0 && issue==null) issue="Há impressões sem confirmação. Confira o histórico.";
        if(refresh || issue!=problem) await Request(token,new { action="STATUS",printers,problem=issue });
        problem=issue;
        if(pending==null) state.Text=queue.unit+" · "+Environment.MachineName+"\n"+(issue??"Conectado. Aguardando impressões.");
    }

    static void Print(Part part) {
        if(String.IsNullOrEmpty(part.printer) || !Names().Contains(part.printer)) throw new IOException();
        var bytes=Convert.FromBase64String(part.payload);
        var content=new StringBuilder();
        for(int i=0;i<bytes.Length;i++) {
            if(bytes[i]==27 || bytes[i]==29) { i+=bytes[i+1]==64?1:2; continue; }
            if(bytes[i]==10 || bytes[i]>=32) content.Append((char)bytes[i]);
        }
        var lines=content.ToString().TrimEnd().Split('\n');
        int index=0;
        using(var document=new PrintDocument()) {
            document.PrinterSettings.PrinterName=part.printer;
            if(!document.PrinterSettings.IsValid || document.PrinterSettings.PrinterName!=part.printer) throw new IOException();
            document.DocumentName="Mordomê Print";
            document.PrintController=new StandardPrintController();
            document.PrintPage+=(s,e)=>{
                var width=Math.Min(310f,e.PageSettings.PrintableArea.Width-6);
                var height=e.PageSettings.PrintableArea.Height-8;
                if(width<90 || height<50) throw new IOException();
                float y=3;
                using(var font=new Font("Consolas",Math.Min(9f,width*0.026f),FontStyle.Bold)) {
                    while(index<lines.Length) {
                        var text=lines[index].Length==0?" ":lines[index];
                        float h=Math.Max(12,e.Graphics.MeasureString(text,font,(int)width).Height);
                        if(y+h>height) { if(y==3) throw new IOException(); break; }
                        e.Graphics.DrawString(text,font,Brushes.Black,new RectangleF(3,y,width,h+1));
                        index++; y+=h;
                    }
                }
                e.HasMorePages=index<lines.Length;
            };
            document.Print();
        }
    }
}
