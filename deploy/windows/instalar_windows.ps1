# Registra la tarea programada que arranca UniRaite al iniciar sesión en Windows (no requiere administrador).
# Uso:  powershell -ExecutionPolicy Bypass -File deploy\windows\instalar_windows.ps1
# Para quitarla:  Unregister-ScheduledTask -TaskName UniRaite -Confirm:$false
$script = Join-Path $PSScriptRoot 'iniciar_uniraite.ps1'

$accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$disparador = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable

Register-ScheduledTask -TaskName 'UniRaite' -Action $accion -Trigger $disparador -Settings $ajustes `
  -Description 'API de UniRaite + Cloudflare Tunnel (125630.xyz)' -Force | Out-Null
Start-ScheduledTask -TaskName 'UniRaite'
Write-Output 'Tarea "UniRaite" registrada e iniciada.'
