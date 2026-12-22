# Abre Mis Apps y todas sus apps web a la red de casa (para verlas desde el iPhone), sin tocar las apps.
# Cada app escucha solo en localhost:PUERTO; Windows redirige IP_DEL_PC:PUERTO+1 -> 127.0.0.1:PUERTO.
# Mis Apps: http://IP_DEL_PC:5051 . Necesita administrador. Victor, 14/12/2026.
# Para cerrarlo todo: .\abrir_red_local.ps1 -Cerrar
param([switch]$Cerrar)

$strApps = Join-Path $PSScriptRoot "MisApps\apps.json"
$lstPuertos = @(5050)
$lstPuertos += (Get-Content $strApps -Raw -Encoding UTF8 | ConvertFrom-Json).Apps |
    Where-Object { $_.Tipo -eq "web" -and $_.Puerto -and -not $_.SoloLocal } | ForEach-Object { [int]$_.Puerto }
$strRegla = "Mis Apps (red local)"

foreach ($iPuerto in $lstPuertos | Sort-Object -Unique) {
    $iFuera = $iPuerto + 1
    netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=$iFuera | Out-Null
    if (-not $Cerrar) {
        netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=$iFuera connectaddress=127.0.0.1 connectport=$iPuerto | Out-Null
    }
}
Get-NetFirewallRule -DisplayName $strRegla -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-NetFirewallRule -DisplayName "Panel CanalReddit (red local 5131)" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if (-not $Cerrar) {
    # Solo desde la red de casa (perfil privado y misma subred), nunca desde internet
    New-NetFirewallRule -DisplayName $strRegla -Direction Inbound -Protocol TCP `
        -LocalPort ($lstPuertos | ForEach-Object { $_ + 1 }) -Action Allow -Profile Private,Domain `
        -RemoteAddress LocalSubnet | Out-Null
    Set-Service iphlpsvc -StartupType Automatic
    Start-Service iphlpsvc
}
netsh interface portproxy show v4tov4
