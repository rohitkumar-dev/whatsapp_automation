# setup-startup.ps1
# Registers start-agent.bat as a Windows Task Scheduler task that runs at login.
# Run this script once as Administrator (or as your own user — /rl HIGHEST handles elevation).

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Definition
$BatPath   = Join-Path $ScriptDir "start-agent.bat"

if (-not (Test-Path $BatPath)) {
    Write-Error "start-agent.bat not found at: $BatPath"
    exit 1
}

$TaskName = "WhatsAppOllamaAgent"
$Command  = "cmd /c `"$BatPath`""

Write-Host "Registering Task Scheduler task '$TaskName'..."
Write-Host "  BAT path : $BatPath"
Write-Host "  User     : $env:USERNAME"

$result = schtasks /create `
    /tn  "$TaskName" `
    /tr  "$Command" `
    /sc  onlogon `
    /ru  "$env:USERNAME" `
    /f `
    /rl  HIGHEST 2>&1

if ($LASTEXITCODE -eq 0) {
    Write-Host ""
    Write-Host "SUCCESS: Task '$TaskName' registered." -ForegroundColor Green
    Write-Host "The agent will start automatically on every login."
    Write-Host ""
    Write-Host "Useful commands:"
    Write-Host "  Run now  : schtasks /run /tn `"$TaskName`""
    Write-Host "  Delete   : schtasks /delete /tn `"$TaskName`" /f"
    Write-Host "  Status   : schtasks /query /tn `"$TaskName`""
} else {
    Write-Error "FAILED to register task. schtasks output:`n$result"
    exit 1
}
