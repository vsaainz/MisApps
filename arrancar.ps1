# Arranca Mis Apps (si no está ya en marcha) y abre la página en el navegador.
# Con -SinNavegador solo arranca el servidor (lo usa la tarea "MisApps al iniciar Windows").
param([switch]$SinNavegador)

$strProyecto = Join-Path $PSScriptRoot "MisApps"
$bEnMarcha = Get-NetTCPConnection -State Listen -LocalPort 5050 -ErrorAction SilentlyContinue
if (-not $bEnMarcha) {
    Start-Process -FilePath "dotnet" -ArgumentList "run --no-launch-browser --launch-profile MisApps" -WorkingDirectory $strProyecto -WindowStyle Hidden
    for ($i = 0; $i -lt 60; $i++) {
        if (Get-NetTCPConnection -State Listen -LocalPort 5050 -ErrorAction SilentlyContinue) { break }
        Start-Sleep -Seconds 1
    }
}
if (-not $SinNavegador) { Start-Process "http://localhost:5050" }
