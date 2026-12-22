using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.Sockets;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MisApps.Servicios;

/// <summary>Una app tal como viene en apps.json.</summary>
public class App
{
    public string Id { get; set; } = "";
    public string Nombre { get; set; } = "";
    public string Descripcion { get; set; } = "";
    public string Icono { get; set; } = "📦";
    public string Color { get; set; } = "#6366f1";
    public string Categoria { get; set; } = "Otras";
    public string Tecnologia { get; set; } = "";
    /// <summary>web, servicio, base o enlace.</summary>
    public string Tipo { get; set; } = "web";
    public string Carpeta { get; set; } = "";
    public string Comando { get; set; } = "";
    public string ScriptArrancar { get; set; } = "";
    public string ScriptParar { get; set; } = "";
    public string ProcesoContiene { get; set; } = "";
    public string Log { get; set; } = "";
    public int Puerto { get; set; }
    public string Url { get; set; } = "";
    public List<string> Requiere { get; set; } = new();
    /// <summary>Interruptores de configuración de la app (botón ⚙).</summary>
    public List<Ajuste> Ajustes { get; set; } = new();
}

/// <summary>
/// Un interruptor de configuración: un script dice si está activo (escribe "si" o "no")
/// y otros dos lo activan o desactivan. Con Admin se lanzan con permisos de administrador (UAC).
/// </summary>
public class Ajuste
{
    public string Id { get; set; } = "";
    public string Nombre { get; set; } = "";
    public string Descripcion { get; set; } = "";
    public string ScriptEstado { get; set; } = "";
    public string ScriptActivar { get; set; } = "";
    public string ScriptDesactivar { get; set; } = "";
    public bool Admin { get; set; }
}

/// <summary>Un ajuste con su estado leído ahora mismo.</summary>
public record EstadoAjuste(Ajuste ajuste, bool bActivo);

/// <summary>Lo que la página necesita saber de cada app en cada momento.</summary>
public record EstadoApp(App app, string strEstado, DateTime? dtArrancada, string strCarpetaCompleta, bool bCarpetaExiste);

/// <summary>
/// Lee apps.json, mira qué apps están en marcha (puerto abierto o proceso vivo)
/// y las arranca o para. Cada app se lanza con cmd /c y su salida va a Logs\{Id}.log,
/// así sigue viva aunque se cierre MisApps.
/// </summary>
public class GestorApps
{
    private readonly string strRepositorio;
    private readonly string strFicheroApps;
    private readonly string strCarpetaLogs;

    // Procesos lanzados desde aquí (para poder pararlos aunque aún no tengan el puerto abierto)
    private readonly ConcurrentDictionary<string, Process> dicProcesos = new();
    private readonly ConcurrentDictionary<string, DateTime> dicArrancadas = new();

    // La consulta de procesos por línea de comandos es lenta: se guarda unos segundos
    private (DateTime dtLeido, string strLineas) cacheProcesos = (DateTime.MinValue, "");

    public GestorApps(IConfiguration configuracion, IWebHostEnvironment entorno)
    {
        strRepositorio = configuracion["CarpetaRepositorio"] ?? @"D:\REPOSITORIO CLAUDE";
        strFicheroApps = Path.Combine(entorno.ContentRootPath, "apps.json");
        strCarpetaLogs = Path.Combine(entorno.ContentRootPath, "Logs");
        Directory.CreateDirectory(strCarpetaLogs);
    }

    /// <summary>Lee apps.json cada vez: así basta con editarlo para añadir apps, sin reiniciar.</summary>
    public List<App> FuncionLeerApps()
    {
        string strJson = File.ReadAllText(strFicheroApps);
        var opciones = new JsonSerializerOptions { PropertyNameCaseInsensitive = true, ReadCommentHandling = JsonCommentHandling.Skip };
        using var documento = JsonDocument.Parse(strJson, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip });
        return documento.RootElement.GetProperty("Apps").Deserialize<List<App>>(opciones) ?? new();
    }

    public App? FuncionBuscar(string strId) => FuncionLeerApps().FirstOrDefault(a => a.Id == strId);

    /// <summary>Estado de todas las apps (en paralelo, para que la página no espere).</summary>
    public async Task<List<EstadoApp>> FuncionEstadosAsync()
    {
        var lstApps = FuncionLeerApps();
        var lstTareas = lstApps.Select(async a =>
        {
            string strEstado = await FuncionEstadoAsync(a);
            string strCarpeta = a.Carpeta == "" ? "" : Path.Combine(strRepositorio, a.Carpeta);
            DateTime? dtArrancada = dicArrancadas.TryGetValue(a.Id, out var dt) && strEstado != "parada" ? dt : null;
            return new EstadoApp(a, strEstado, dtArrancada, strCarpeta, strCarpeta != "" && Directory.Exists(strCarpeta));
        });
        return (await Task.WhenAll(lstTareas)).ToList();
    }

    /// <summary>"enMarcha", "arrancando", "parada" o "enlace".</summary>
    public async Task<string> FuncionEstadoAsync(App app)
    {
        if (app.Tipo == "enlace") return "enlace";

        bool bViva;
        if (app.Tipo == "servicio") bViva = FuncionProcesoVivo(app.ProcesoContiene);
        else bViva = await FuncionPuertoAbiertoAsync(app.Puerto);
        if (bViva) return "enMarcha";

        // Lanzada desde aquí y todavía compilando / arrancando
        if (dicProcesos.TryGetValue(app.Id, out var proceso) && !proceso.HasExited) return "arrancando";

        // Servicio recién arrancado por script (el script ya acabó): unos segundos de margen
        // y sin caché, que la lista de procesos guardada puede ser de antes de arrancarlo
        if (app.Tipo == "servicio" && dicArrancadas.TryGetValue(app.Id, out var dtArranque) && (DateTime.Now - dtArranque).TotalSeconds < 15)
        {
            cacheProcesos = (DateTime.MinValue, "");
            return "arrancando";
        }
        return "parada";
    }

    /// <summary>Intenta conectar al puerto en localhost (IPv4 y, si falla, IPv6).</summary>
    public static async Task<bool> FuncionPuertoAbiertoAsync(int iPuerto)
    {
        if (iPuerto <= 0) return false;
        foreach (string strHost in new[] { "127.0.0.1", "::1" })
        {
            try
            {
                using var cliente = new TcpClient(strHost.Contains(':') ? AddressFamily.InterNetworkV6 : AddressFamily.InterNetwork);
                using var cancelar = new CancellationTokenSource(400);
                await cliente.ConnectAsync(strHost, iPuerto, cancelar.Token);
                return true;
            }
            catch { }
        }
        return false;
    }

    /// <summary>Mira si hay un proceso cuya línea de comandos encaja con el patrón (con * como comodín).</summary>
    private bool FuncionProcesoVivo(string strPatron)
    {
        if (strPatron == "") return false;
        if ((DateTime.Now - cacheProcesos.dtLeido).TotalSeconds > 8)
        {
            string strSalida = FuncionEjecutar("powershell", "-NoProfile -Command \"Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }\"");
            cacheProcesos = (DateTime.Now, strSalida);
        }
        var regex = new Regex(Regex.Escape(strPatron).Replace("\\*", ".*"), RegexOptions.IgnoreCase);
        return cacheProcesos.strLineas.Split('\n').Any(l => regex.IsMatch(l));
    }

    /// <summary>Arranca la app (y antes lo que necesite). Devuelve un texto para enseñar.</summary>
    public async Task<string> FuncionArrancarAsync(string strId, HashSet<string>? hsVisitadas = null)
    {
        var app = FuncionBuscar(strId) ?? throw new Exception($"No existe la app {strId}");
        hsVisitadas ??= new();
        if (!hsVisitadas.Add(strId)) return "";

        // Primero las dependencias (p. ej. la web de peritos necesita su servidor y su MySQL)
        foreach (string strDependencia in app.Requiere)
        {
            var dependencia = FuncionBuscar(strDependencia);
            if (dependencia == null) continue;
            if (await FuncionEstadoAsync(dependencia) == "parada")
            {
                await FuncionArrancarAsync(strDependencia, hsVisitadas);
                await FuncionEsperarPuertoAsync(dependencia, 90);
            }
        }

        if (await FuncionEstadoAsync(app) != "parada") return $"{app.Nombre} ya estaba en marcha.";

        string strCarpeta = Path.Combine(strRepositorio, app.Carpeta);
        if (!Directory.Exists(strCarpeta)) throw new Exception($"No encuentro la carpeta {strCarpeta}");

        string strOrden = app.ScriptArrancar != ""
            ? $"powershell -NoProfile -ExecutionPolicy Bypass -File \"{Path.Combine(strCarpeta, app.ScriptArrancar)}\""
            : app.Comando;
        string strLog = Path.Combine(strCarpetaLogs, app.Id + ".log");
        File.WriteAllText(strLog, $"[{DateTime.Now:dd/MM/yyyy HH:mm:ss}] Arrancando: {strOrden}{Environment.NewLine}");

        // cmd /s /c "orden >> log 2>&1": el log lo escribe cmd, no nosotros, así la app no depende de MisApps
        var info = new ProcessStartInfo("cmd.exe", $"/s /c \"{strOrden} >> \"{strLog}\" 2>&1\"")
        {
            WorkingDirectory = strCarpeta,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        var proceso = Process.Start(info) ?? throw new Exception("Windows no dejó lanzar el proceso");
        dicProcesos[app.Id] = proceso;
        dicArrancadas[app.Id] = DateTime.Now;
        return $"Arrancando {app.Nombre}…";
    }

    /// <summary>Espera a que la app responda (puerto abierto o proceso vivo) hasta iSegundos.</summary>
    private async Task FuncionEsperarPuertoAsync(App app, int iSegundos)
    {
        for (int i = 0; i < iSegundos; i++)
        {
            cacheProcesos = (DateTime.MinValue, "");
            if (await FuncionEstadoAsync(app) == "enMarcha") return;
            await Task.Delay(1000);
        }
    }

    /// <summary>Para la app: su script de parar si lo tiene; si no, el árbol de procesos lanzado y lo que escuche en su puerto.</summary>
    public async Task<string> FuncionPararAsync(string strId)
    {
        var app = FuncionBuscar(strId) ?? throw new Exception($"No existe la app {strId}");
        string strCarpeta = Path.Combine(strRepositorio, app.Carpeta);

        if (app.ScriptParar != "")
            FuncionEjecutar("powershell", $"-NoProfile -ExecutionPolicy Bypass -File \"{Path.Combine(strCarpeta, app.ScriptParar)}\"");

        if (dicProcesos.TryRemove(app.Id, out var proceso))
        {
            try { if (!proceso.HasExited) proceso.Kill(entireProcessTree: true); } catch { }
        }

        // Si la arrancó otro (Claude, Visual Studio, a mano...), se para lo que escucha en el puerto
        foreach (int iPid in FuncionPidsEnPuerto(app.Puerto))
        {
            try { Process.GetProcessById(iPid).Kill(entireProcessTree: true); } catch { }
        }

        cacheProcesos = (DateTime.MinValue, "");
        await Task.Delay(800);
        dicArrancadas.TryRemove(app.Id, out _);
        return await FuncionEstadoAsync(app) == "parada" ? $"{app.Nombre} parada." : $"{app.Nombre} sigue respondiendo; mira el log.";
    }

    /// <summary>PIDs que escuchan en el puerto (netstat -ano).</summary>
    private static List<int> FuncionPidsEnPuerto(int iPuerto)
    {
        var lstPids = new List<int>();
        if (iPuerto <= 0) return lstPids;
        string strSalida = FuncionEjecutar("netstat", "-ano -p tcp") + FuncionEjecutar("netstat", "-ano -p tcpv6");
        foreach (string strLinea in strSalida.Split('\n'))
        {
            var partes = strLinea.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (partes.Length < 5 || !partes[3].Contains("LISTEN", StringComparison.OrdinalIgnoreCase)) continue;
            if (!partes[1].EndsWith(":" + iPuerto)) continue;
            if (int.TryParse(partes[4], out int iPid) && iPid > 4 && iPid != Environment.ProcessId) lstPids.Add(iPid);
        }
        return lstPids.Distinct().ToList();
    }

    /// <summary>Últimas líneas del log de la app (el suyo propio si lo tiene, si no el que escribe MisApps).</summary>
    public string FuncionLeerLog(string strId, int iLineas = 80)
    {
        var app = FuncionBuscar(strId);
        if (app == null) return "";
        string strLog = app.Log != "" ? Path.Combine(strRepositorio, app.Carpeta, app.Log) : Path.Combine(strCarpetaLogs, app.Id + ".log");
        if (!File.Exists(strLog)) return "Todavía no hay log: la app no se ha arrancado desde aquí.";
        using var lector = new StreamReader(new FileStream(strLog, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
        var lstLineas = lector.ReadToEnd().Split('\n');
        return string.Join('\n', lstLineas.TakeLast(iLineas));
    }

    /// <summary>Abre la carpeta de la app en el Explorador de Windows.</summary>
    public void FuncionAbrirCarpeta(string strId)
    {
        var app = FuncionBuscar(strId) ?? throw new Exception($"No existe la app {strId}");
        string strCarpeta = Path.Combine(strRepositorio, app.Carpeta);
        if (Directory.Exists(strCarpeta)) Process.Start(new ProcessStartInfo("explorer.exe", $"\"{strCarpeta}\"") { UseShellExecute = true });
    }

    /// <summary>Lee el estado real de cada ajuste de la app ejecutando su script de estado.</summary>
    public async Task<List<EstadoAjuste>> FuncionAjustesAsync(string strId)
    {
        var app = FuncionBuscar(strId) ?? throw new Exception($"No existe la app {strId}");
        string strCarpeta = Path.Combine(strRepositorio, app.Carpeta);
        var lstTareas = app.Ajustes.Select(a => Task.Run(() =>
        {
            string strSalida = FuncionEjecutar("powershell", $"-NoProfile -ExecutionPolicy Bypass -File \"{Path.Combine(strCarpeta, a.ScriptEstado)}\"");
            return new EstadoAjuste(a, strSalida.Trim().Equals("si", StringComparison.OrdinalIgnoreCase));
        }));
        return (await Task.WhenAll(lstTareas)).ToList();
    }

    /// <summary>Activa o desactiva un ajuste. Si pide administrador, Windows enseña la ventana de UAC y se espera a que acabe.</summary>
    public async Task<string> FuncionCambiarAjusteAsync(string strId, string strAjuste, bool bActivar)
    {
        var app = FuncionBuscar(strId) ?? throw new Exception($"No existe la app {strId}");
        var ajuste = app.Ajustes.FirstOrDefault(a => a.Id == strAjuste) ?? throw new Exception($"No existe el ajuste {strAjuste}");
        string strCarpeta = Path.Combine(strRepositorio, app.Carpeta);
        string strScript = Path.Combine(strCarpeta, bActivar ? ajuste.ScriptActivar : ajuste.ScriptDesactivar);
        if (!File.Exists(strScript)) throw new Exception($"No encuentro {strScript}");

        var info = new ProcessStartInfo("powershell.exe", $"-NoProfile -ExecutionPolicy Bypass -File \"{strScript}\"")
        {
            WorkingDirectory = strCarpeta,
            UseShellExecute = ajuste.Admin,
            Verb = ajuste.Admin ? "runas" : "",
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
        };
        try
        {
            using var proceso = Process.Start(info) ?? throw new Exception("Windows no dejó lanzar el script");
            await proceso.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(60));
            if (proceso.ExitCode != 0) return $"El script terminó con error ({proceso.ExitCode}).";
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            return "Cancelado: no se cambió nada.";
        }
        return $"{ajuste.Nombre}: {(bActivar ? "activado" : "desactivado")}.";
    }

    /// <summary>Ejecuta una orden corta y devuelve lo que escribe.</summary>
    private static string FuncionEjecutar(string strPrograma, string strArgumentos)
    {
        try
        {
            using var proceso = Process.Start(new ProcessStartInfo(strPrograma, strArgumentos)
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
            });
            if (proceso == null) return "";
            string strSalida = proceso.StandardOutput.ReadToEnd();
            proceso.WaitForExit(15000);
            return strSalida;
        }
        catch { return ""; }
    }
}
