[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$dataDir = Join-Path $env:LOCALAPPDATA 'ForgeLinkUniversalConnector'
$statusFile = Join-Path $dataDir 'status.json'
$activePasswordFile = Join-Path $dataDir 'active-authorization-password.txt'
if (-not (Test-Path -LiteralPath $statusFile)) { Remove-Item -LiteralPath $activePasswordFile -Force -ErrorAction SilentlyContinue; Write-Output 'No connector status file exists.'; exit 0 }
$s = Get-Content -Raw -LiteralPath $statusFile | ConvertFrom-Json
$stopped = @()
$node = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$s.serverPid)" -ErrorAction SilentlyContinue
if ($node -and $node.Name -match '^node(\.exe)?$' -and $node.CommandLine -like "*$($s.serverPath)*") {
    try {
        $expected = [DateTime]::Parse($s.serverStartedAtUtc).ToUniversalTime()
        $actual = (Get-Process -Id $node.ProcessId -ErrorAction Stop).StartTime.ToUniversalTime()
        if ([Math]::Abs(($actual - $expected).TotalSeconds) -lt 5) { Stop-Process -Id $node.ProcessId -Force; $stopped += 'OAuth MCP server' }
    } catch {}
}
$tokenFile = [string]($s.tunnelTokenFile)
if (-not $tokenFile) { $tokenFile = Join-Path $dataDir 'cloudflare-tunnel-token.txt' }
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue | Where-Object {
    ($_.CommandLine -like "*--token-file*$tokenFile*") -or ($_.CommandLine -like "*--url http://127.0.0.1:$([int]$s.port)*")
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $stopped += 'Cloudflare tunnel' }
$launcher = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$s.tunnelLauncherPid)" -ErrorAction SilentlyContinue
if ($launcher -and $s.tunnelLauncherCommand -and $launcher.CommandLine -eq $s.tunnelLauncherCommand) { Stop-Process -Id $launcher.ProcessId -Force -ErrorAction SilentlyContinue; $stopped += 'Tunnel launcher' }
Remove-Item -LiteralPath $statusFile -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $activePasswordFile -Force -ErrorAction SilentlyContinue
Write-Output ('Stopped: ' + $(if ($stopped.Count) { $stopped -join ', ' } else { 'no matching owned processes were running' }))
Write-Output 'The fixed hostname, Cloudflare token, and OAuth password remain saved in the protected local connector directory.'
