"""Demo de Mis Apps con datos inventados (apps_demo.json).

Sirve la página de MisApps/wwwroot e IMITA la API de Program.cs con los estados en memoria.
No arranca, para ni abre nada de verdad.   Uso:  python demo/servidor_demo.py
"""
import json
import threading
import time
from datetime import datetime, timedelta
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

I_PUERTO = 5251
RUTA_DEMO = Path(__file__).resolve().parent
RUTA_WEB = RUTA_DEMO.parent / "MisApps" / "wwwroot"

# Los mismos campos que la clase App de GestorApps.cs, con sus valores por defecto.
# SoloLocal y AlIniciar están en el JSON, pero el programa real tampoco los devuelve.
CAMPOS_APP = {
    "Id": "", "Nombre": "", "Descripcion": "", "Icono": "📦", "Color": "#6366f1", "Categoria": "Otras",
    "Tecnologia": "", "Tipo": "web", "Carpeta": "", "Comando": "", "ScriptArrancar": "", "ScriptParar": "",
    "ProcesoContiene": "", "Log": "", "Puerto": 0, "Url": "", "Requiere": [], "Ajustes": [],
}
CAMPOS_AJUSTE = ["Id", "Nombre", "Descripcion", "ScriptEstado", "ScriptActivar", "ScriptDesactivar", "Admin"]

lstApps = json.loads((RUTA_DEMO / "apps_demo.json").read_text(encoding="utf-8"))["Apps"]
dicApps = {a["Id"]: a for a in lstApps}
cerrojo = threading.RLock()

# Estado en memoria de cada app
dicEstado = {a["Id"]: a["_demo"]["estado"] for a in lstApps}
dicArrancada = {}
dicListaEn = {}          # segundo en el que la app terminará de arrancar (o se caerá)
dicLog = {}
dicAjustes = {(a["Id"], x["Id"]): i == 0 for a in lstApps for i, x in enumerate(a.get("Ajustes", []))}

for i, a in enumerate(lstApps):
    if a["_demo"]["estado"] == "enMarcha":
        dicArrancada[a["Id"]] = datetime.now() - timedelta(hours=2, minutes=17 * i)
        dicLog[a["Id"]] = [f"[{dicArrancada[a['Id']]:%d/%m/%Y %H:%M:%S}] Arrancando: arrancar.ps1", "Lista."]


def FuncionMinuscula(strClave):
    """Id -> id, como hace ASP.NET al pasar a JSON."""
    return strClave[:1].lower() + strClave[1:]


def FuncionAjuste(ajuste):
    return {FuncionMinuscula(c): ajuste.get(c, "") for c in CAMPOS_AJUSTE}


def FuncionApp(app):
    dicSalida = {FuncionMinuscula(c): app.get(c, v) for c, v in CAMPOS_APP.items()}
    dicSalida["ajustes"] = [FuncionAjuste(x) for x in app.get("Ajustes", [])]
    return dicSalida


def FuncionEstado(strId):
    """Estado actual; de paso termina los arranques a los que ya les toca."""
    with cerrojo:
        if dicEstado[strId] == "arrancando" and time.time() >= dicListaEn[strId]:
            if dicApps[strId]["_demo"].get("cae"):
                dicEstado[strId] = "parada"
                dicLog[strId] += ["Traceback (most recent call last):", '  File "app.py", line 12, in <module>',
                                  "ModuleNotFoundError: No module named 'subtitulos'"]
            else:
                dicEstado[strId] = "enMarcha"
                dicLog[strId].append(f"Escuchando en el puerto {dicApps[strId].get('Puerto') or '(sin puerto)'}")
        return dicEstado[strId]


def FuncionEstados():
    lstSalida = []
    for app in lstApps:
        strId = app["Id"]
        strEstado = FuncionEstado(strId)
        dtArrancada = dicArrancada.get(strId)
        strCarpeta = "C:\\" + app["Carpeta"] if app.get("Carpeta") else ""
        lstSalida.append({
            "app": FuncionApp(app), "strEstado": strEstado,
            "dtArrancada": dtArrancada.isoformat() if dtArrancada and strEstado != "parada" else None,
            "strCarpetaCompleta": strCarpeta, "bCarpetaExiste": strCarpeta != "" and "error" not in app["_demo"],
        })
    return lstSalida


def FuncionArrancar(strId):
    app = dicApps[strId]
    # Primero lo que necesita, esperando a que conteste (igual que el programa real)
    for strOtra in app.get("Requiere", []):
        if FuncionEstado(strOtra) == "parada":
            FuncionArrancar(strOtra)
            while FuncionEstado(strOtra) == "arrancando":
                time.sleep(0.2)
    if FuncionEstado(strId) != "parada":
        return f"{app['Nombre']} ya estaba en marcha."
    if app["_demo"].get("error"):
        raise ValueError(app["_demo"]["error"])
    with cerrojo:
        dicEstado[strId] = "arrancando"
        dicArrancada[strId] = datetime.now()
        dicListaEn[strId] = time.time() + 4
        dicLog[strId] = [f"[{datetime.now():%d/%m/%Y %H:%M:%S}] Arrancando: arrancar.ps1", "Preparando…"]
    return f"Arrancando {app['Nombre']}…"


def FuncionParar(strId):
    time.sleep(0.8)
    with cerrojo:
        dicEstado[strId] = "parada"
        dicArrancada.pop(strId, None)
    return f"{dicApps[strId]['Nombre']} parada."


class Manejador(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(RUTA_WEB), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def FuncionResponder(self, datos, iCodigo=200, strTipo="application/json"):
        cuerpo = (json.dumps(datos, ensure_ascii=False) if strTipo == "application/json" else datos).encode("utf-8")
        self.send_response(iCodigo)
        self.send_header("Content-Type", strTipo + "; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def do_GET(self):
        partes = [unquote(p) for p in urlparse(self.path).path.strip("/").split("/")]
        if partes == ["api", "apps"]:
            return self.FuncionResponder(FuncionEstados())
        if partes[0] == "abrir":
            return self.FuncionResponder("<!doctype html><meta charset=utf-8><title>Demo</title>"
                                         "<p style='font:20px sans-serif;margin:3em'>Aquí se abriría la app.</p>", 200, "text/html")
        if len(partes) == 4 and partes[:2] == ["api", "apps"]:
            strId = partes[2]
            if partes[3] == "log":
                strTexto = "\n".join(dicLog.get(strId, [])) or "Todavía no hay log: la app no se ha arrancado desde aquí."
                return self.FuncionResponder(strTexto if strId in dicApps else "", 200, "text/plain")
            if partes[3] == "ajustes":
                if strId not in dicApps:
                    return self.FuncionResponder({"strMensaje": f"No existe la app {strId}"}, 400)
                time.sleep(0.4)
                return self.FuncionResponder([{"ajuste": FuncionAjuste(x), "bActivo": dicAjustes[(strId, x["Id"])]}
                                              for x in dicApps[strId].get("Ajustes", [])])
        super().do_GET()

    def do_POST(self):
        if self.headers.get("X-MisApps") != "1":
            self.send_response(403)
            self.send_header("Content-Length", "0")
            return self.end_headers()
        partes = [unquote(p) for p in urlparse(self.path).path.strip("/").split("/")]
        try:
            if len(partes) < 4 or partes[2] not in dicApps:
                raise ValueError("No existe la app")
            strId, strOrden = partes[2], partes[3]
            if strOrden == "arrancar":
                strMensaje = FuncionArrancar(strId)
            elif strOrden == "parar":
                strMensaje = FuncionParar(strId)
            elif strOrden == "carpeta":
                strMensaje = "Carpeta abierta."
            elif strOrden == "ajustes" and len(partes) == 6 and partes[5] in ("activar", "desactivar"):
                ajuste = next((x for x in dicApps[strId].get("Ajustes", []) if x["Id"] == partes[4]), None)
                if ajuste is None:
                    raise ValueError(f"No existe el ajuste {partes[4]}")
                time.sleep(0.6)
                dicAjustes[(strId, partes[4])] = partes[5] == "activar"
                strMensaje = f"{ajuste['Nombre']}: {'activado' if partes[5] == 'activar' else 'desactivado'}."
            else:
                raise ValueError("Orden no válida")
            self.FuncionResponder({"strMensaje": strMensaje})
        except ValueError as ex:
            self.FuncionResponder({"strMensaje": str(ex)}, 400)


if __name__ == "__main__":
    print(f"Demo de Mis Apps en http://127.0.0.1:{I_PUERTO}  (Ctrl+C para salir)")
    ThreadingHTTPServer(("127.0.0.1", I_PUERTO), Manejador).serve_forever()
