# Al iniciar Windows (tarea «MisApps al iniciar Windows»): arranca Mis Apps y las apps de apps.json
# que tienen "AlIniciar": true. Las que ya estén en marcha se dejan como están.
# Se lanza desde Windows y no desde Claude: así un reinicio de la app de Claude no se las lleva (15/12/2026).
$strRaiz = "D:\REPOSITORIO CLAUDE"
$strLogs = Join-Path $PSScriptRoot "MisApps\Logs"
New-Item -ItemType Directory -Force $strLogs | Out-Null
$strRegistro = Join-Path $strLogs "arrancar_inicio.log"
function Escribir-Linea([string]$strTexto) { "$(Get-Date -Format 'dd/MM HH:mm:ss') $strTexto" | Add-Content -Encoding utf8 $strRegistro }

& (Join-Path $PSScriptRoot "arrancar.ps1") -SinNavegador
Escribir-Linea "Mis Apps (5050) en marcha"

$objApps = Get-Content (Join-Path $PSScriptRoot "MisApps\apps.json") -Raw -Encoding utf8 | ConvertFrom-Json
foreach ($app in $objApps.Apps | Where-Object { $_.AlIniciar -eq $true }) {
    $strCarpeta = Join-Path $strRaiz $app.Carpeta
    try {
        if ($app.Puerto -and $app.Comando) {
            if (Get-NetTCPConnection -State Listen -LocalPort $app.Puerto -ErrorAction SilentlyContinue) {
                Escribir-Linea "$($app.Nombre): ya estaba en marcha"; continue
            }
            $strLog = Join-Path $strLogs "$($app.Id).log"
            Start-Process cmd.exe -ArgumentList "/s /c `"$($app.Comando) >> `"$strLog`" 2>&1`"" -WorkingDirectory $strCarpeta -WindowStyle Hidden
            Escribir-Linea "$($app.Nombre): arrancada (puerto $($app.Puerto))"
        }
        elseif ($app.ScriptArrancar) {
            # Los scripts de arranque de servicios ya comprueban si están en marcha
            $strSalida = & (Join-Path $strCarpeta $app.ScriptArrancar) 2>&1 | Out-String
            Escribir-Linea "$($app.Nombre): $($strSalida.Trim())"
        }
    }
    catch { Escribir-Linea "$($app.Nombre): ERROR $($_.Exception.Message)" }
}
