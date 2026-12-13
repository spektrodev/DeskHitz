// DeskHitz - compatível com o compilador C# 5 do .NET Framework 4.x
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Projeto
{
    public string Caminho, Nome, Pasta, Versao = "", Erro, Titulo = "", Artista = "", Genero = "", Comentario = "";
    public long Tamanho;
    public DateTime Criado, Alterado, Acessado;
    public DateTime? Iniciado;
    public double Horas;
    public double? Bpm;
    public List<string> Plugins = new List<string>(), Samples = new List<string>();
    public Dictionary<string, object> Ficha = new Dictionary<string, object>();
    public string TomAuto = "";
    public string Tom() { return Campo("tom") != "" ? Campo("tom") : TomAuto; }
    public string Campo(string chave) { object v; return Ficha.TryGetValue(chave, out v) && v != null ? v.ToString() : ""; }
}

static class Log
{
    public static readonly string Arquivo = Path.Combine(Application.StartupPath, "deskhitz.log");
    static readonly object trava = new object();

    public static void Escrever(string texto)
    {
        try
        {
            lock (trava)
            {
                FileInfo f = new FileInfo(Arquivo);
                if (f.Exists && f.Length > 5242880)
                {
                    File.Copy(Arquivo, Arquivo + ".old", true);
                    File.Delete(Arquivo);
                }
                File.AppendAllText(Arquivo, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + texto + Environment.NewLine, Encoding.UTF8);
            }
        }
        catch (Exception) { }
    }
}

static class Dados
{
    static string ArquivoFicha(string flp) { return Path.ChangeExtension(flp, ".info.json"); }

    public static Dictionary<string, object> LerFicha(string flp)
    {
        string arq = ArquivoFicha(flp);
        if (!File.Exists(arq)) return new Dictionary<string, object>();
        return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(arq, Encoding.UTF8));
    }

    public static void SalvarFicha(string flp, Dictionary<string, object> ficha)
    {
        File.WriteAllText(ArquivoFicha(flp), new JavaScriptSerializer().Serialize(ficha), new UTF8Encoding(false));
    }

    public static void LerFlp(Projeto p)
    {
        byte[] d = File.ReadAllBytes(p.Caminho);
        if (d.Length < 22 || Encoding.ASCII.GetString(d, 0, 4) != "FLhd") throw new InvalidDataException("não é um FLP válido");
        int pos = 8 + BitConverter.ToInt32(d, 4);
        if (pos < 0 || pos + 8 > d.Length || Encoding.ASCII.GetString(d, pos, 4) != "FLdt") throw new InvalidDataException("bloco de dados ausente");
        pos += 8;
        bool utf16 = true;
        string interno = "";
        List<int[]> notas = new List<int[]>();

        while (pos < d.Length)
        {
            int ev = d[pos++], tam = 0, classe = ev >> 6;
            if (ev == 172)
            {
                if (pos + 4 > d.Length) break;
                classe = (int)(BitConverter.ToUInt32(d, pos) >> 30);
                pos += 4;
                ev = -1;
            }
            if (classe < 3) tam = 1 << classe;
            else
            {
                int desl = 0;
                byte b;
                do
                {
                    if (pos >= d.Length || desl > 28) { tam = -1; break; }
                    b = d[pos++];
                    tam |= (b & 0x7F) << desl;
                    desl += 7;
                } while ((b & 0x80) != 0);
            }
            if (tam < 0 || tam > d.Length - pos) break;
            Func<string> texto = delegate { return (utf16 ? Encoding.Unicode : Encoding.Default).GetString(d, pos, tam).TrimEnd('\0'); };

            switch (ev)
            {
                case 199:
                    p.Versao = Encoding.ASCII.GetString(d, pos, tam).TrimEnd('\0');
                    Version versao;
                    if (Version.TryParse(p.Versao, out versao)) utf16 = versao >= new Version(11, 5);
                    break;
                case 156:
                    if (tam >= 4) p.Bpm = BitConverter.ToUInt32(d, pos) / 1000.0;
                    break;
                case 224:
                    for (int n = pos; n + 24 <= pos + tam; n += 24)
                        notas.Add(new[] { BitConverter.ToUInt16(d, n + 6), BitConverter.ToUInt16(d, n + 12) % 12, (int)Math.Min(BitConverter.ToUInt32(d, n + 8), 1000000u) });
                    break;
                case 66:
                    if (p.Bpm == null && tam >= 2) p.Bpm = BitConverter.ToUInt16(d, pos);
                    break;
                case 194: p.Titulo = texto(); break;
                case 195: p.Comentario = texto(); break;
                case 206: p.Genero = texto(); break;
                case 207: p.Artista = texto(); break;
                case 201: interno = texto(); break;
                case 203:
                    if (interno != "")
                    {
                        string nomePlugin = texto();
                        if (nomePlugin == "") nomePlugin = interno;
                        if (!p.Plugins.Contains(nomePlugin)) p.Plugins.Add(nomePlugin);
                        interno = "";
                    }
                    break;
                case 196:
                    string sample = texto();
                    if (sample != "" && !p.Samples.Contains(sample)) p.Samples.Add(sample);
                    break;
                case 237:
                    if (tam >= 16)
                    {
                        double inicio = BitConverter.ToDouble(d, pos);
                        if (inicio > 0 && inicio < 100000)
                        {
                            p.Iniciado = new DateTime(1899, 12, 30).AddDays(inicio);
                            p.Horas = BitConverter.ToDouble(d, pos + 8) * 24;
                        }
                    }
                    break;
            }
            pos += tam;
        }
        p.TomAuto = EstimarTom(notas);
    }

    static string EstimarTom(List<int[]> notas)
    {
        List<int[]> uteis = notas.GroupBy(n => n[0]).Where(g => g.Select(n => n[1]).Distinct().Count() > 1).SelectMany(g => g).ToList();
        double[] h = new double[12];
        foreach (int[] n in uteis) h[n[1]] += Math.Max(n[2], 1);
        if (uteis.Count < 8 || h.Count(x => x > 0) < 4) return "";

        double[][] perfis = {
            new[] { 6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88 },
            new[] { 6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17 }
        };
        string[] nomes = { "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B" };
        double melhor = double.MinValue, media = h.Average();
        string tom = "";
        for (int modo = 0; modo < 2; modo++)
        {
            double mp = perfis[modo].Average();
            double np = Math.Sqrt(perfis[modo].Sum(x => (x - mp) * (x - mp)));
            for (int t = 0; t < 12; t++)
            {
                double soma = 0;
                for (int i = 0; i < 12; i++) soma += (h[(i + t) % 12] - media) * (perfis[modo][i] - mp);
                if (np > 0 && soma / np > melhor)
                {
                    melhor = soma / np;
                    tom = "≈ " + nomes[t] + (modo == 0 ? " maior" : " menor");
                }
            }
        }
        return tom;
    }

    static string TomDoNome(string nome)
    {
        Match m = Regex.Match(nome, @"(?<![A-Za-z])([A-G](#|b)?) ?(minor|major|min|maj|m)(?![A-Za-z])", RegexOptions.IgnoreCase);
        return m.Success ? m.Groups[1].Value + (m.Groups[3].Value.StartsWith("maj", StringComparison.OrdinalIgnoreCase) ? " maior" : " menor") : "";
    }

    public static List<Projeto> Varrer(string raiz, bool backups)
    {
        List<Projeto> lista = new List<Projeto>();
        Stack<string> pilha = new Stack<string>();
        pilha.Push(raiz);
        while (pilha.Count > 0)
        {
            string dir = pilha.Pop();
            string[] arquivos;
            try
            {
                foreach (string sub in Directory.GetDirectories(dir))
                    if (backups || !Path.GetFileName(sub).Equals("Backup", StringComparison.OrdinalIgnoreCase)) pilha.Push(sub);
                arquivos = Directory.GetFiles(dir, "*.flp");
                Log.Escrever("Pasta " + dir + ": " + arquivos.Length + " arquivo(s) .flp");
            }
            catch (Exception e)
            {
                Log.Escrever("ERRO na pasta " + dir + ": " + e.Message);
                continue;
            }

            foreach (string arq in arquivos)
            {
                Projeto p = new Projeto { Caminho = arq, Nome = Path.GetFileNameWithoutExtension(arq), Pasta = dir.Substring(raiz.Length).TrimStart('\\') };
                try
                {
                    FileInfo fi = new FileInfo(arq);
                    p.Tamanho = fi.Length;
                    p.Criado = fi.CreationTime;
                    p.Alterado = fi.LastWriteTime;
                    p.Acessado = fi.LastAccessTime;
                    int atributos = (int)fi.Attributes;
                    bool nuvem = (atributos & (0x400000 | 0x1000)) != 0;
                    Log.Escrever("Lendo " + arq + " (" + fi.Length / 1024 + " KB" + (nuvem ? ", só na nuvem do OneDrive, o download pode demorar" : "") + ")");
                    LerFlp(p);
                    Log.Escrever("  lido: versão " + p.Versao + ", BPM " + p.Bpm + ", tom " + p.TomAuto + ", " + p.Plugins.Count + " plugins, " + p.Samples.Count + " samples");
                }
                catch (Exception e)
                {
                    p.Erro = e.Message;
                    Log.Escrever("ERRO ao ler " + arq + ": " + e);
                }
                if (p.Bpm.HasValue && (p.Bpm.Value < 10 || p.Bpm.Value > 999)) p.Bpm = null;
                string tomNome = TomDoNome(p.Nome);
                if (tomNome != "") p.TomAuto = tomNome;
                try { p.Ficha = LerFicha(arq) ?? p.Ficha; }
                catch (Exception e) { Log.Escrever("ERRO na ficha de " + arq + ": " + e.Message); }
                lista.Add(p);
            }
        }
        return lista;
    }
}

class JanelaPrincipal : Form
{
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    static extern uint RegisterWindowMessage(string lpString);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", SetLastError = true)]
    static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    const string MensagemUnica = "DeskHitz_RestaurarJanela_Mensagem_v1";
    static readonly uint WmRestaurar = RegisterWindowMessage(MensagemUnica);
    const int HwndBroadcast = 0xffff;

    readonly WebView2 web;
    readonly NotifyIcon bandeja;
    readonly string urlInicial;
    readonly Func<string, string> lerOpcao;
    readonly Action<string, string> salvarOpcao;
    bool encerrandoDefinitivo;

    public JanelaPrincipal(string url, Icon iconeApp, Func<string, string> lerOp, Action<string, string> salvarOp)
    {
        urlInicial = url;
        lerOpcao = lerOp;
        salvarOpcao = salvarOp;

        Text = "DeskHitz";
        Name = "DeskHitzMainWindow";
        ShowInTaskbar = true;
        StartPosition = FormStartPosition.Manual;
        MinimumSize = new Size(640, 480);
        BackColor = Color.FromArgb(19, 25, 34);
        Icon = iconeApp != null ? (Icon)iconeApp.Clone() : (Icon)SystemIcons.Application.Clone();

        web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(19, 25, 34) };
        Controls.Add(web);

        ContextMenuStrip menu = new ContextMenuStrip();
        menu.Items.Add("Abrir DeskHitz", null, delegate { RestaurarJanela(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Sair", null, delegate { EncerrarApp(); });

        bandeja = new NotifyIcon
        {
            Text = "DeskHitz",
            Icon = iconeApp != null ? (Icon)iconeApp.Clone() : (Icon)SystemIcons.Application.Clone(),
            ContextMenuStrip = menu,
            Visible = true
        };
        bandeja.DoubleClick += delegate { RestaurarJanela(); };

        AplicarModoJanela();
        AplicarCorBarra(lerOpcao("barraCor"));
        Load += async delegate { await IniciarWebView(); };
        FormClosing += AoFechar;
    }

    public static void SinalizarInstanciaAtiva()
    {
        uint mensagem = RegisterWindowMessage(MensagemUnica);
        if (mensagem == 0) return;

        // O primeiro processo pode ainda estar criando a janela. A procura curta
        // evita perder a mensagem nesse intervalo, inclusive quando a janela está oculta.
        for (int i = 0; i < 30; i++)
        {
            IntPtr hwnd = FindWindow(null, "DeskHitz");
            if (hwnd != IntPtr.Zero && PostMessage(hwnd, mensagem, IntPtr.Zero, IntPtr.Zero))
            {
                Log.Escrever("Segunda instância sinalizou a janela existente");
                return;
            }
            Thread.Sleep(100);
        }

        // Último recurso: a mensagem é exclusiva do DeskHitz e não afeta outras janelas.
        PostMessage(new IntPtr(HwndBroadcast), mensagem, IntPtr.Zero, IntPtr.Zero);
        Log.Escrever("Sinal de restauração enviado por broadcast");
    }

    protected override void WndProc(ref Message m)
    {
        if (WmRestaurar != 0 && m.Msg == (int)WmRestaurar)
        {
            if (!IsDisposed && IsHandleCreated) RestaurarJanela();
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
    }

    async Task IniciarWebView()
    {
        try
        {
            string pastaDados = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DeskHitz", "WebView2");
            CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, pastaDados);
            await web.EnsureCoreWebView2Async(env);
            web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            web.CoreWebView2.Settings.IsStatusBarEnabled = false;
            web.CoreWebView2.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
            {
                e.Handled = true;
                try { Process.Start(e.Uri); } catch (Exception) { }
            };
            web.Source = new Uri(urlInicial);
            Log.Escrever("WebView2 inicializado com sucesso");
        }
        catch (Exception ex)
        {
            Log.Escrever("ERRO ao inicializar WebView2: " + ex);
            MessageBox.Show(this, "Não foi possível carregar a interface do DeskHitz (WebView2).\n\nDetalhes: " + ex.Message, "DeskHitz", MessageBoxButtons.OK, MessageBoxIcon.Error);
            EncerrarApp();
        }
    }

    public void AplicarCorBarra(string hexCor)
    {
        if (InvokeRequired) { BeginInvoke(new Action<string>(AplicarCorBarra), hexCor); return; }
        try
        {
            if (string.IsNullOrWhiteSpace(hexCor)) return;
            Color c = ColorTranslator.FromHtml(hexCor.Trim());
            int colorRef = c.R | (c.G << 8) | (c.B << 16);
            int atributoCorLegenda = 35;
            int resultado = DwmSetWindowAttribute(Handle, atributoCorLegenda, ref colorRef, sizeof(int));
            Log.Escrever("Cor da barra superior aplicada: " + hexCor + " (HRESULT " + resultado + ")");
        }
        catch (Exception ex)
        {
            Log.Escrever("AVISO ao aplicar cor da barra superior (" + hexCor + "): " + ex.Message);
        }
    }

    public void AplicarModoJanela()
    {
        if (InvokeRequired) { BeginInvoke(new Action(AplicarModoJanela)); return; }
        string modo = lerOpcao("janelaModo");
        if (string.IsNullOrEmpty(modo)) modo = "maximizada";
        int largura = LerInteiro(lerOpcao("janelaLargura"), 1180, 640, 7680);
        int altura = LerInteiro(lerOpcao("janelaAltura"), 760, 480, 4320);

        SuspendLayout();
        if (modo == "fullscreen")
        {
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Rectangle tela = Screen.FromControl(this).Bounds;
            SetBounds(tela.Left, tela.Top, tela.Width, tela.Height);
            Log.Escrever("Modo de janela aplicado: fullscreen (" + Width + "x" + Height + ")");
        }
        else if (modo == "personalizada")
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            WindowState = FormWindowState.Normal;
            Rectangle area = Screen.FromControl(this).WorkingArea;
            int w = Math.Min(largura, area.Width);
            int h = Math.Min(altura, area.Height);
            int x = area.Left + Math.Max(0, (area.Width - w) / 2);
            int y = area.Top + Math.Max(0, (area.Height - h) / 2);
            SetBounds(x, y, w, h);
            Log.Escrever("Modo de janela aplicado: personalizada (" + w + "x" + h + ")");
        }
        else
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            WindowState = FormWindowState.Maximized;
            Log.Escrever("Modo de janela aplicado: maximizada");
        }
        ResumeLayout(true);
        PerformLayout();
        Refresh();
    }

    static int LerInteiro(string texto, int padrao, int min, int max)
    {
        int n;
        if (!int.TryParse(texto, out n)) return padrao;
        return Math.Max(min, Math.Min(max, n));
    }

    public void RestaurarJanela()
    {
        if (InvokeRequired) { BeginInvoke(new Action(RestaurarJanela)); return; }
        if (IsDisposed) return;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        AplicarModoJanela();
        AplicarCorBarra(lerOpcao("barraCor"));
        if (!Visible) Show();
        Activate();
        TopMost = true;
        TopMost = false;
        BringToFront();
        Log.Escrever("Janela restaurada e trazida para frente");
    }

    void AoFechar(object sender, FormClosingEventArgs e)
    {
        if (!encerrandoDefinitivo && e.CloseReason == CloseReason.UserClosing && lerOpcao("minimizarBandeja") == "1")
        {
            e.Cancel = true;
            Hide();
            Log.Escrever("Janela ocultada na bandeja do sistema");
            return;
        }
        bandeja.Visible = false;
        bandeja.Dispose();
    }

    public void EncerrarApp()
    {
        if (encerrandoDefinitivo) return;
        encerrandoDefinitivo = true;
        Log.Escrever("Encerrando DeskHitz");
        bandeja.Visible = false;
        bandeja.Dispose();
        Close();
        Application.Exit();
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11)
        {
            string atual = lerOpcao("janelaModo");
            string proximo = atual == "fullscreen" ? "maximizada" : "fullscreen";
            salvarOpcao("janelaModo", proximo);
            AplicarModoJanela();
            AplicarCorBarra(lerOpcao("barraCor"));
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }
}

static class Programa
{
    static readonly string Config = Path.Combine(Application.StartupPath, "deskhitz.config.json");
    static readonly string ConfigAntiga = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".flp_explorer.json");
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
    static readonly object travaDialogo = new object(), travaVarredura = new object();
    static Dictionary<string, string> opc = new Dictionary<string, string>();
    static volatile Dictionary<string, Projeto> indice = new Dictionary<string, Projeto>();
    static JanelaPrincipal janelaPrincipal;
    const string NomeMutex = @"Local\DeskHitz_SingleInstance_Mutex_v1";

    static string Op(string k)
    {
        lock (opc)
        {
            string v;
            return opc.TryGetValue(k, out v) ? v : "";
        }
    }

    static void Gravar(string k, string v)
    {
        lock (opc)
        {
            opc[k] = v;
            File.WriteAllText(Config, Json.Serialize(opc), new UTF8Encoding(false));
        }
        Log.Escrever("Configuração salva em " + Config + ": " + k + " = " + v);
    }

    [STAThread]
    static void Main()
    {
        bool primeiraInstancia;
        Mutex mutex;
        try { mutex = new Mutex(true, NomeMutex, out primeiraInstancia); }
        catch (Exception ex)
        {
            Log.Escrever("ERRO ao criar mutex de instância única: " + ex);
            MessageBox.Show("Não foi possível verificar se o DeskHitz já está aberto.\n\n" + ex.Message, "DeskHitz", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        if (!primeiraInstancia)
        {
            JanelaPrincipal.SinalizarInstanciaAtiva();
            mutex.Close();
            return;
        }

        try { Executar(); }
        finally
        {
            try { mutex.ReleaseMutex(); } catch (ApplicationException) { }
            mutex.Close();
        }
    }

    // Migração única dos nomes usados antes do DeskHitz. Pode ser removida
    // depois que todos os computadores tiverem aberto a versão nova uma vez.
    static void MigrarNomesAntigos()
    {
        const string antigo = "FLHub";
        List<string> avisos = new List<string>();
        Action<string, string> mover = delegate(string de, string para)
        {
            try
            {
                if (File.Exists(de) && !File.Exists(para)) File.Move(de, para);
                else if (Directory.Exists(de) && !Directory.Exists(para)) Directory.Move(de, para);
            }
            catch (Exception e) { avisos.Add("AVISO ao migrar " + de + ": " + e.Message); }
        };

        string app = Application.StartupPath;
        mover(Path.Combine(app, antigo.ToLowerInvariant() + ".log"), Log.Arquivo);
        mover(Path.Combine(app, antigo.ToLowerInvariant() + ".log.old"), Log.Arquivo + ".old");
        mover(Path.Combine(app, antigo.ToLowerInvariant() + ".config.json"), Config);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        mover(Path.Combine(local, antigo), Path.Combine(local, "DeskHitz"));

        try
        {
            using (RegistryKey chave = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
            {
                if (chave != null && chave.GetValue(antigo) != null)
                {
                    chave.SetValue("DeskHitz", "\"" + Application.ExecutablePath + "\"", RegistryValueKind.String);
                    chave.DeleteValue(antigo, false);
                }
            }
        }
        catch (Exception e) { avisos.Add("AVISO ao migrar a inicialização com o Windows: " + e.Message); }

        foreach (string aviso in avisos) Log.Escrever(aviso);
    }

    static void Executar()
    {
        try
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            MigrarNomesAntigos();
            Log.Escrever("===== DeskHitz iniciado. Windows " + Environment.OSVersion.Version + ", pasta do app " + Application.StartupPath);
            AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e) { Log.Escrever("ERRO FATAL " + e.ExceptionObject); };

            if (!VerificarWebView2Runtime()) return;

            try
            {
                string origem = File.Exists(Config) ? Config : ConfigAntiga;
                if (File.Exists(origem))
                {
                    Dictionary<string, string> lida = Json.Deserialize<Dictionary<string, string>>(File.ReadAllText(origem, Encoding.UTF8));
                    if (lida != null) opc = lida;
                }
                if (!opc.ContainsKey("iniciarWindows"))
                {
                    opc["iniciarWindows"] = VerificarInicializacaoWindows() ? "1" : "0";
                    File.WriteAllText(Config, Json.Serialize(opc), new UTF8Encoding(false));
                }
                else AplicarInicializacaoWindows(opc["iniciarWindows"] == "1");
                Log.Escrever("Configuração lida de " + origem + ": " + Json.Serialize(opc));
            }
            catch (Exception e) { Log.Escrever("ERRO ao ler a configuração: " + e); }

            TcpListener sonda = new TcpListener(IPAddress.Loopback, 0);
            sonda.Start();
            int porta = ((IPEndPoint)sonda.LocalEndpoint).Port;
            sonda.Stop();
            string token = Guid.NewGuid().ToString("N");
            string url = "http://localhost:" + porta + "/?t=" + token + "&v=" + DateTime.UtcNow.Ticks;
            HttpListener servidor = new HttpListener();
            servidor.Prefixes.Add("http://localhost:" + porta + "/");
            servidor.Start();
            Log.Escrever("Servidor interno na porta " + porta);

            Thread loopHttp = new Thread(delegate()
            {
                while (true)
                {
                    try
                    {
                        HttpListenerContext ctx = servidor.GetContext();
                        Thread t = new Thread(delegate() { Tratar(ctx, token); });
                        t.IsBackground = true;
                        t.SetApartmentState(ApartmentState.STA);
                        t.Start();
                    }
                    catch (Exception e) { Log.Escrever("ERRO no loop HTTP: " + e.Message); }
                }
            });
            loopHttp.IsBackground = true;
            loopHttp.Start();

            Icon iconeApp = CarregarIcone();
            janelaPrincipal = new JanelaPrincipal(url, iconeApp, Op, Gravar);
            // Força a criação do HWND antes de entrar no loop; a segunda instância
            // consegue localizar a janela mesmo se ela ainda não foi exibida.
            IntPtr hwndPrincipal = janelaPrincipal.Handle;
            Log.Escrever("Janela principal criada. HWND=" + hwndPrincipal);
            Application.Run(janelaPrincipal);
            if (iconeApp != null) iconeApp.Dispose();
            servidor.Stop();
        }
        catch (Exception e)
        {
            Log.Escrever("ERRO FATAL " + e);
            MessageBox.Show(e.Message, "DeskHitz", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    static Icon CarregarIcone()
    {
        try
        {
            // Primeiro usa o ícone associado ao próprio EXE (recurso /win32icon do csc).
            Icon incorporado = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (incorporado != null)
            {
                Log.Escrever("Ícone carregado dos recursos do DeskHitz.exe");
                return (Icon)incorporado.Clone();
            }

            string caminhoIco = Path.Combine(Application.StartupPath, "deskhitz.ico");
            if (File.Exists(caminhoIco))
            {
                Log.Escrever("Ícone carregado de " + caminhoIco);
                return new Icon(caminhoIco);
            }
        }
        catch (Exception e) { Log.Escrever("AVISO ao carregar ícone: " + e.Message); }
        return (Icon)SystemIcons.Application.Clone();
    }

    static bool VerificarWebView2Runtime()
    {
        try
        {
            string versao = CoreWebView2Environment.GetAvailableBrowserVersionString();
            if (!string.IsNullOrEmpty(versao))
            {
                Log.Escrever("WebView2 Runtime detectado: versão " + versao);
                return true;
            }
        }
        catch (Exception e) { Log.Escrever("WebView2 Runtime não detectado: " + e.Message); }

        string instaladorLocal = Path.Combine(Application.StartupPath, "MicrosoftEdgeWebview2Setup.exe");
        if (File.Exists(instaladorLocal))
        {
            DialogResult resp = MessageBox.Show(
                "O DeskHitz precisa do Microsoft Edge WebView2 Runtime para exibir a interface.\n\nO instalador foi encontrado na pasta do programa. Deseja instalar agora?",
                "DeskHitz - Componente necessário", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (resp == DialogResult.Yes)
            {
                try
                {
                    Log.Escrever("Executando instalador local do WebView2: " + instaladorLocal);
                    Process proc = Process.Start(new ProcessStartInfo(instaladorLocal, "/install") { UseShellExecute = true });
                    if (proc != null) proc.WaitForExit();
                    string versaoPos = CoreWebView2Environment.GetAvailableBrowserVersionString();
                    if (!string.IsNullOrEmpty(versaoPos))
                    {
                        Log.Escrever("WebView2 Runtime instalado com sucesso: " + versaoPos);
                        return true;
                    }
                }
                catch (Exception ex) { Log.Escrever("ERRO ao executar instalador do WebView2: " + ex); }
            }
            return false;
        }

        DialogResult abrirSite = MessageBox.Show(
            "O Microsoft Edge WebView2 Runtime não está instalado neste computador.\n\nEle é necessário para abrir a janela do DeskHitz. Deseja abrir a página oficial da Microsoft para baixar e instalar?",
            "DeskHitz - WebView2 não encontrado", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
        if (abrirSite == DialogResult.Yes)
        {
            try { Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703"); }
            catch (Exception) { }
        }
        return false;
    }

    static bool VerificarInicializacaoWindows()
    {
        try
        {
            using (RegistryKey chave = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
            {
                object val = chave != null ? chave.GetValue("DeskHitz") : null;
                return val != null && val.ToString().IndexOf(Application.ExecutablePath, StringComparison.OrdinalIgnoreCase) >= 0;
            }
        }
        catch (Exception) { return false; }
    }

    static void AplicarInicializacaoWindows(bool ativar)
    {
        try
        {
            using (RegistryKey chave = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
            {
                if (chave == null) throw new Exception("chave Run indisponível no registro");
                if (ativar) chave.SetValue("DeskHitz", "\"" + Application.ExecutablePath + "\"", RegistryValueKind.String);
                else if (chave.GetValue("DeskHitz") != null) chave.DeleteValue("DeskHitz", false);
            }
            Log.Escrever("Inicialização com o Windows " + (ativar ? "ativada (" + Application.ExecutablePath + ")" : "desativada"));
        }
        catch (Exception e)
        {
            Log.Escrever("ERRO ao alterar inicialização com o Windows: " + e.Message);
            throw new Exception("não foi possível alterar a inicialização com o Windows: " + e.Message);
        }
    }

    static void Tratar(HttpListenerContext ctx, string token)
    {
        string rota = ctx.Request.Url.AbsolutePath;
        bool anotar = rota != "/api/ping" && rota != "/api/erro" && rota != "/api/lerlog";
        Stopwatch relogio = Stopwatch.StartNew();
        if (anotar) Log.Escrever("Pedido " + rota + " recebido");
        try
        {
            Atender(ctx, token, rota);
            if (anotar) Log.Escrever("Pedido " + rota + " concluído em " + relogio.ElapsedMilliseconds + " ms");
        }
        catch (Exception e)
        {
            Log.Escrever("ERRO em " + rota + ": " + e);
            try { Responder(ctx, 500, "text/plain", e.Message); } catch (Exception) { }
        }
    }

    static void Responder(HttpListenerContext ctx, int codigo, string tipo, string texto)
    {
        byte[] b = Encoding.UTF8.GetBytes(texto);
        ctx.Response.StatusCode = codigo;
        ctx.Response.ContentType = tipo + "; charset=utf-8";
        ctx.Response.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate";
        ctx.Response.OutputStream.Write(b, 0, b.Length);
        ctx.Response.Close();
    }

    static void Atender(HttpListenerContext ctx, string token, string rota)
    {
        if (rota == "/")
        {
            string arqUi = Path.Combine(Application.StartupPath, "ui.html");
            if (!File.Exists(arqUi)) arqUi = Path.Combine(Application.StartupPath, "ui.html");
            Responder(ctx, 200, "text/html", File.ReadAllText(arqUi, Encoding.UTF8));
            return;
        }
        if (rota.StartsWith("/ui/", StringComparison.OrdinalIgnoreCase))
        {
            string rel = rota.Substring(4).TrimStart('/', '\\').Replace('/', Path.DirectorySeparatorChar);
            string uiBase = Path.GetFullPath(Path.Combine(Application.StartupPath, "ui"));
            string uiBaseSlash = uiBase.EndsWith(Path.DirectorySeparatorChar.ToString()) ? uiBase : uiBase + Path.DirectorySeparatorChar;
            string fullAsset = Path.GetFullPath(Path.Combine(uiBaseSlash, rel));
            if (!fullAsset.StartsWith(uiBaseSlash, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullAsset))
            {
                Responder(ctx, 404, "text/plain", "Icone nao encontrado na pasta ui");
                return;
            }
            string ext = Path.GetExtension(fullAsset).ToLowerInvariant();
            string mime = ext == ".svg" ? "image/svg+xml"
                        : ext == ".png" ? "image/png"
                        : ext == ".jpg" || ext == ".jpeg" ? "image/jpeg"
                        : ext == ".webp" ? "image/webp"
                        : ext == ".ico" ? "image/x-icon"
                        : "application/octet-stream";
            byte[] assetBytes = File.ReadAllBytes(fullAsset);
            ctx.Response.StatusCode = 200;
            ctx.Response.ContentType = mime;
            ctx.Response.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate";
            ctx.Response.OutputStream.Write(assetBytes, 0, assetBytes.Length);
            ctx.Response.Close();
            return;
        }
        if (rota == "/i18n-locales-v2.js")
        {
            string arqI18n = Path.Combine(Application.StartupPath, "i18n-locales-v2.js");
            if (!File.Exists(arqI18n)) { Responder(ctx, 404, "text/plain", "i18n-locales-v2.js nao encontrado"); return; }
            Responder(ctx, 200, "application/javascript", File.ReadAllText(arqI18n, Encoding.UTF8));
            return;
        }
        if (rota == "/icon.png" || rota == "/icon.svg" || rota == "/icon.jpg" || rota == "/icon.webp")
        {
            string nomeArq = rota.TrimStart('/');
            string arqImg = Path.Combine(Application.StartupPath, nomeArq);
            if (!File.Exists(arqImg)) { Responder(ctx, 404, "text/plain", nomeArq + " nao encontrado"); return; }
            string mime = rota.EndsWith(".svg") ? "image/svg+xml"
                        : rota.EndsWith(".jpg") ? "image/jpeg"
                        : rota.EndsWith(".webp") ? "image/webp"
                        : "image/png";
            byte[] bytes = File.ReadAllBytes(arqImg);
            ctx.Response.StatusCode = 200;
            ctx.Response.ContentType = mime;
            ctx.Response.Headers["Cache-Control"] = "no-store, no-cache, must-revalidate";
            ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
            ctx.Response.Close();
            return;
        }
        if (ctx.Request.QueryString["t"] != token) { Responder(ctx, 403, "text/plain", "negado"); return; }

        Dictionary<string, object> corpo;
        using (StreamReader r = new StreamReader(ctx.Request.InputStream, Encoding.UTF8))
            corpo = Json.Deserialize<Dictionary<string, object>>(r.ReadToEnd()) ?? new Dictionary<string, object>();
        object resposta = true;
        bool encerrarDepoisResponder = false;
        Projeto p = null;
        if (corpo.ContainsKey("p") && !indice.TryGetValue((string)corpo["p"], out p)) throw new Exception("projeto não encontrado, clique em Atualizar");

        switch (rota)
        {
            case "/api/dados":
                resposta = Estado();
                break;
            case "/api/sair":
                Log.Escrever("Encerramento solicitado pelo botão Sair da interface");
                encerrarDepoisResponder = true;
                break;
            case "/api/pasta":
                ComJanela("Selecionar pasta", delegate(IWin32Window dono)
                {
                    using (FolderBrowserDialog dlg = new FolderBrowserDialog { SelectedPath = Op("pasta"), Description = "Pasta dos seus projetos do FL Studio" })
                    {
                        if (dlg.ShowDialog(dono) == DialogResult.OK) Gravar("pasta", dlg.SelectedPath);
                        else Log.Escrever("Seleção de pasta cancelada");
                    }
                });
                resposta = Estado();
                break;
            case "/api/config":
                string k = (string)corpo["k"];
                string v = corpo["v"] != null ? corpo["v"].ToString() : "";
                if (k == "ui" || k == "backups" || k == "janelaModo" || k == "janelaLargura" || k == "janelaAltura" || k == "minimizarBandeja" || k == "iniciarWindows" || k == "barraCor")
                {
                    if (k == "iniciarWindows") AplicarInicializacaoWindows(v == "1");
                    Gravar(k, v);
                    if ((k == "janelaModo" || k == "janelaLargura" || k == "janelaAltura") && janelaPrincipal != null)
                        janelaPrincipal.AplicarModoJanela();
                    if (k == "barraCor" && janelaPrincipal != null)
                        janelaPrincipal.AplicarCorBarra(v);
                }
                break;
            case "/api/abrir":
                if (!File.Exists(Op("fl")) && !AcharFL()) EscolherFL();
                if (!File.Exists(Op("fl"))) throw new Exception("escolha o FL64.exe em Personalizar para abrir projetos");
                Log.Escrever("Abrindo " + p.Caminho + " com " + Op("fl"));
                Process proc = Process.Start(new ProcessStartInfo(Op("fl"), "\"" + p.Caminho + "\"") { WorkingDirectory = Path.GetDirectoryName(Op("fl")) });
                Log.Escrever("FL Studio iniciado" + (proc != null ? ", processo " + proc.Id : ""));
                resposta = Op("fl");
                break;
            case "/api/revelar":
                Process.Start("explorer.exe", "/select,\"" + p.Caminho + "\"");
                break;
            case "/api/fl":
                EscolherFL();
                resposta = Op("fl");
                break;
            case "/api/log":
                Process.Start("notepad.exe", "\"" + Log.Arquivo + "\"");
                break;
            case "/api/pastaapp":
                Process.Start("explorer.exe", "\"" + Application.StartupPath + "\"");
                break;
            case "/api/lerlog":
                string tudo = File.Exists(Log.Arquivo) ? File.ReadAllText(Log.Arquivo, Encoding.UTF8) : "";
                resposta = tudo.Length > 150000 ? tudo.Substring(tudo.Length - 150000) : tudo;
                break;
            case "/api/erro":
                Log.Escrever("Interface: " + (corpo.ContainsKey("m") ? corpo["m"] : "erro sem mensagem"));
                break;
            case "/api/ficha":
                Dictionary<string, object> ficha = Dados.LerFicha(p.Caminho) ?? new Dictionary<string, object>();
                Dictionary<string, object> alteracoes = (Dictionary<string, object>)corpo["ficha"];
                foreach (KeyValuePair<string, object> kv in alteracoes) ficha[kv.Key] = kv.Value;
                Dados.SalvarFicha(p.Caminho, ficha);
                Log.Escrever("Ficha salva de " + p.Caminho + ": " + Json.Serialize(ficha));
                resposta = p.Ficha = ficha;
                break;
        }
        Responder(ctx, 200, "application/json", Json.Serialize(resposta));
        if (encerrarDepoisResponder && janelaPrincipal != null && !janelaPrincipal.IsDisposed)
        {
            try { janelaPrincipal.BeginInvoke(new Action(janelaPrincipal.EncerrarApp)); }
            catch (Exception ex) { Log.Escrever("ERRO ao encerrar pelo botão Sair: " + ex.Message); }
        }
    }

    static void ComJanela(string nome, Action<IWin32Window> acao)
    {
        if (!Monitor.TryEnter(travaDialogo)) throw new Exception("já há uma janela de seleção aberta");
        try
        {
            if (janelaPrincipal != null && !janelaPrincipal.IsDisposed)
            {
                janelaPrincipal.Invoke(new Action(delegate
                {
                    janelaPrincipal.RestaurarJanela();
                    Log.Escrever("Diálogo '" + nome + "' aberto");
                    acao(janelaPrincipal);
                    Log.Escrever("Diálogo '" + nome + "' fechado");
                }));
            }
            else
            {
                using (Form dono = new Form { Text = "DeskHitz: " + nome, StartPosition = FormStartPosition.CenterScreen }) acao(dono);
            }
        }
        finally { Monitor.Exit(travaDialogo); }
    }

    static bool AcharFL()
    {
        string raiz = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Image-Line");
        Log.Escrever("Procurando o FL64.exe em " + raiz);
        string exe = Directory.Exists(raiz)
            ? Directory.GetDirectories(raiz, "FL Studio*").Select(delegate(string d) { return Path.Combine(d, "FL64.exe"); }).Where(File.Exists).OrderByDescending(File.GetLastWriteTime).FirstOrDefault()
            : null;
        if (exe == null) { Log.Escrever("FL64.exe não encontrado automaticamente"); return false; }
        UsarFL(exe);
        return true;
    }

    static void EscolherFL()
    {
        ComJanela("Escolher FL Studio", delegate(IWin32Window dono)
        {
            using (OpenFileDialog dlg = new OpenFileDialog { Title = "Onde está o FL Studio? (FL64.exe)", Filter = "FL Studio ou atalho|*.exe;*.lnk" })
            {
                if (dlg.ShowDialog(dono) == DialogResult.OK) UsarFL(dlg.FileName);
                else Log.Escrever("Escolha do FL cancelada");
            }
        });
    }

    static void UsarFL(string exe)
    {
        Gravar("fl", exe);
        try
        {
            Type tipo = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(tipo);
            object atalho = tipo.InvokeMember("CreateShortcut", System.Reflection.BindingFlags.InvokeMethod, null, shell,
                new object[] { Path.Combine(Application.StartupPath, "FL Studio.lnk") });
            atalho.GetType().InvokeMember("TargetPath", System.Reflection.BindingFlags.SetProperty, null, atalho, new object[] { exe });
            atalho.GetType().InvokeMember("Save", System.Reflection.BindingFlags.InvokeMethod, null, atalho, null);
            Log.Escrever("Atalho 'FL Studio.lnk' criado");
        }
        catch (Exception e) { Log.Escrever("ERRO ao criar atalho: " + e.Message); }
    }

    static object Estado()
    {
        lock (travaVarredura)
        {
            string raiz = Op("pasta");
            Log.Escrever("Varredura iniciada em '" + raiz + "' (existe: " + (Directory.Exists(raiz) ? "sim" : "não") + ")");
            List<Projeto> lista = Directory.Exists(raiz) ? Dados.Varrer(raiz, Op("backups") == "1") : new List<Projeto>();
            indice = lista.ToDictionary(x => x.Caminho);
            Log.Escrever("Varredura terminada: " + lista.Count + " projeto(s), " + lista.Count(x => x.Erro != null) + " com erro");
            if (!File.Exists(Op("fl"))) AcharFL();
            return new
            {
                pasta = raiz,
                fl = Op("fl"),
                ui = Op("ui"),
                backups = Op("backups"),
                janelaModo = string.IsNullOrEmpty(Op("janelaModo")) ? "maximizada" : Op("janelaModo"),
                janelaLargura = string.IsNullOrEmpty(Op("janelaLargura")) ? "1180" : Op("janelaLargura"),
                janelaAltura = string.IsNullOrEmpty(Op("janelaAltura")) ? "760" : Op("janelaAltura"),
                minimizarBandeja = Op("minimizarBandeja") == "1" ? "1" : "0",
                iniciarWindows = Op("iniciarWindows") == "1" ? "1" : "0",
                barraCor = string.IsNullOrEmpty(Op("barraCor")) ? "#08090b" : Op("barraCor"),
                projetos = lista.Select(x => new
                {
                    id = x.Caminho,
                    nome = x.Nome,
                    pasta = x.Pasta,
                    bpm = x.Bpm,
                    tomAuto = x.TomAuto,
                    versao = x.Versao,
                    mb = x.Tamanho / 1048576.0,
                    criado = (x.Iniciado ?? x.Criado).ToString("s"),
                    alterado = x.Alterado.ToString("s"),
                    horas = x.Horas,
                    erro = x.Erro,
                    plugins = x.Plugins,
                    ficha = x.Ficha,
                    samples = x.Samples.Select(s => new { nome = s, falta = s.Length > 2 && s[1] == ':' && !File.Exists(s) }).ToList()
                }).ToList()
            };
        }
    }
}
