# Arranca UniRaite en Windows (sin WSL): API Node.js + Cloudflare Tunnel hacia el dominio.
# Lo ejecuta la tarea programada "UniRaite" al iniciar sesión (ver instalar_windows.ps1).
# Si la API o el túnel se caen, los vuelve a levantar. Bitácoras en %LOCALAPPDATA%\UniRaite\logs.
$ErrorActionPreference = 'Stop'

$Raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$Datos = Join-Path $env:LOCALAPPDATA 'UniRaite'
$Logs = Join-Path $Datos 'logs'
$Cloudflared = Join-Path $Datos 'bin\cloudflared.exe'
$ConfigTunel = Join-Path $Datos 'cloudflared\config.yml'
New-Item -ItemType Directory -Force $Logs | Out-Null

# Una sola instancia aunque la tarea se dispare dos veces.
$mutex = New-Object System.Threading.Mutex($false, 'Global\UniRaiteServidor')
if (-not $mutex.WaitOne(0)) { exit 0 }

# Configuración de producción. Tiene prioridad sobre backend\.env (dotenv no sobrescribe variables ya definidas),
# así `npm start` en desarrollo sigue usando la base `uniraite` y este servidor usa `uniraite_prod`.
$env:NODE_ENV = 'production'
$env:DB_NAME = 'uniraite_prod'
$env:PORT = '3080'
$env:WEB_DIR = Join-Path $Raiz 'publico'

function Write-Bitacora([string]$texto) {
  Add-Content -Path (Join-Path $Logs 'servidor.log') -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $texto" -Encoding utf8
}

function Start-Proceso([string]$nombre, [string]$exe, [string[]]$argumentos, [string]$carpeta) {
  $out = Join-Path $Logs "$nombre.log"
  $err = Join-Path $Logs "$nombre.err.log"
  foreach ($f in @($out, $err)) {
    if ((Test-Path $f) -and (Get-Item $f).Length -gt 5MB) { Move-Item -Force $f "$f.anterior" }
  }
  Write-Bitacora "Iniciando $nombre"
  # Start-Process no permite agregar al final del archivo; se usa cmd para redirigir con >>.
  $linea = "`"$exe`" $($argumentos -join ' ') >> `"$out`" 2>> `"$err`""
  # /s + comillas externas: cmd las quita y conserva intactas las de las rutas.
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/s', '/c', "`"$linea`"" -WorkingDirectory $carpeta -WindowStyle Hidden -PassThru
}

$node = (Get-Command node.exe).Source
$procesos = @{}

Write-Bitacora "Arranque (raíz: $Raiz)"
while ($true) {
  if (-not $procesos.api -or $procesos.api.HasExited) {
    $procesos.api = Start-Proceso 'api' $node @('src\server.js') (Join-Path $Raiz 'backend')
    Start-Sleep -Seconds 3
  }
  if (-not $procesos.tunel -or $procesos.tunel.HasExited) {
    $procesos.tunel = Start-Proceso 'tunel' $Cloudflared @('--no-autoupdate', 'tunnel', '--config', "`"$ConfigTunel`"", 'run') $Datos
  }
  Start-Sleep -Seconds 10
}
