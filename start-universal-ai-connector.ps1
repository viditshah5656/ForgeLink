[CmdletBinding()]
param([string]$Root = 'C:\Coding', [int]$Port = 24026, [int]$DashboardPort = 24027, [int]$TunnelWaitSeconds = 90)
$ErrorActionPreference = 'Stop'
$ProjectRoot = $PSScriptRoot
$DevelopmentServerScript = Join-Path $ProjectRoot 'server.mjs'
$PackagedServerScript = Join-Path $ProjectRoot 'backend-entry.mjs'
$ServerScript = if (Test-Path -LiteralPath $DevelopmentServerScript) { $DevelopmentServerScript } elseif (Test-Path -LiteralPath $PackagedServerScript) { $PackagedServerScript } else { throw 'ForgeLink backend entry was not found beside this script.' }
$DataDir = Join-Path $env:LOCALAPPDATA 'ForgeLinkUniversalConnector'
$StatusFile = Join-Path $DataDir 'status.json'
$PublicConfigFile = Join-Path $DataDir 'public-endpoint.json'
$TunnelTokenFile = Join-Path $DataDir 'cloudflare-tunnel-token.txt'
$PasswordFile = Join-Path $DataDir 'authorization-password.txt'
$ActivePasswordFile = Join-Path $DataDir 'active-authorization-password.txt'
$EnvFile = Join-Path $DataDir '.env'
$TunnelOut = Join-Path $DataDir 'cloudflared.out.log'
$TunnelErr = Join-Path $DataDir 'cloudflared.err.log'
$ServerOut = Join-Path $DataDir 'server.out.log'
$ServerErr = Join-Path $DataDir 'server.err.log'
function Get-Listener([int]$p) { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 }
function Protect-File([string]$FilePath, [string]$Identity) {
    & icacls.exe $FilePath '/inheritance:r' '/grant:r' ($Identity + ':(F)') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Could not protect connector file: $([IO.Path]::GetFileName($FilePath))" }
}
if (-not (Test-Path -LiteralPath $ServerScript)) { throw 'ForgeLink backend entry was not found beside this script.' }
if (-not (Test-Path -LiteralPath $PublicConfigFile)) { throw 'A fixed public endpoint is not configured. Open ForgeLink > AI Connectors and save your HTTPS hostname and Cloudflare named-tunnel token first.' }
if (-not (Test-Path -LiteralPath $TunnelTokenFile)) { throw 'The Cloudflare named-tunnel token is missing. Open ForgeLink > AI Connectors and save it first.' }
$publicConfig = Get-Content -Raw -LiteralPath $PublicConfigFile | ConvertFrom-Json
$publicUri = $null
if (-not [Uri]::TryCreate([string]$publicConfig.publicUrl, [UriKind]::Absolute, [ref]$publicUri)) { throw 'The saved public endpoint URL is invalid.' }
if ($publicUri.Scheme -ne 'https' -or $publicUri.UserInfo -or $publicUri.Query -or $publicUri.Fragment -or $publicUri.AbsolutePath -ne '/' -or $publicUri.Host -match '\.trycloudflare\.com$' -or $publicUri.Host -match '^(localhost|127\.0\.0\.1)$') {
    throw 'The fixed public endpoint must be an HTTPS hostname you control. Temporary trycloudflare.com URLs are not accepted.'
}
$publicUrl = $publicUri.GetLeftPart([UriPartial]::Authority).TrimEnd('/')
$TunnelToken = (Get-Content -Raw -LiteralPath $TunnelTokenFile).Trim()
if ($TunnelToken.Length -lt 30 -or $TunnelToken -match '\s') { throw 'The saved Cloudflare tunnel token does not look valid. Save the full token from Cloudflare Zero Trust > Networks > Tunnels.' }
$ResolvedRoot = (Resolve-Path -LiteralPath $Root).Path
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
if (Test-Path -LiteralPath $StatusFile) { throw 'A connector status file already exists. Stop the existing connector from ForgeLink first, then retry.' }
foreach ($p in @($Port, $DashboardPort)) { if (Get-Listener $p) { throw "Port $p is already in use. The existing service was left untouched." } }
Remove-Item -LiteralPath $TunnelOut, $TunnelErr, $ServerOut, $ServerErr -Force -ErrorAction SilentlyContinue
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
& icacls.exe $DataDir '/inheritance:r' '/grant:r' ($identity + ':(OI)(CI)F') | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not protect the connector data directory.' }
$password = ''
if (Test-Path -LiteralPath $PasswordFile) { $password = (Get-Content -Raw -LiteralPath $PasswordFile).Trim() }
if (-not $password) {
    $bytes = [byte[]]::new(32)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $password = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
    Set-Content -LiteralPath $PasswordFile -Value $password -NoNewline -Encoding utf8
}
if ($password.Length -lt 12 -or $password -match '[\r\n]') { throw 'The saved OAuth password must contain at least 12 characters and no line breaks.' }
Protect-File $PasswordFile $identity
Protect-File $TunnelTokenFile $identity
@('# Private connector runtime. Keep credentials private.', "ALLOWED_ROOT=$ResolvedRoot", "PORT=$Port", "DASHBOARD_PORT=$DashboardPort", "PUBLIC_URL=$publicUrl", "OAUTH_LOGIN_PASSWORD=$password", 'NO_AUTH=0') | Set-Content -LiteralPath $EnvFile -Encoding utf8
Protect-File $EnvFile $identity
$Tunnel = $null
$Server = $null
try {
    $env:MCP_DATA_DIR = $DataDir
    $env:MCP_ASSET_DIR = $ProjectRoot
    $env:PORT = [string]$Port
    $env:DASHBOARD_PORT = [string]$DashboardPort
    $env:PUBLIC_URL = $publicUrl
    $env:ALLOWED_ROOT = $ResolvedRoot
    $env:OAUTH_LOGIN_PASSWORD = $password
    $env:NO_AUTH = '0'
    # Quote both arguments because the installed Windows profile path contains a space.
    $nodeArguments = '"{0}" "--public-url={1}"' -f $ServerScript, $publicUrl
    $Server = Start-Process -FilePath (Get-Command 'node.exe' -ErrorAction Stop).Source -ArgumentList $nodeArguments -WorkingDirectory $ProjectRoot -RedirectStandardOutput $ServerOut -RedirectStandardError $ServerErr -WindowStyle Hidden -PassThru
    $listenDeadline = (Get-Date).AddSeconds(20)
    while ((Get-Date) -lt $listenDeadline -and -not (Get-Listener $Port)) {
        if ($Server.HasExited) { throw "OAuth MCP server exited. Check $ServerErr." }
        Start-Sleep -Milliseconds 300
    }
    if (-not (Get-Listener $Port)) { throw "OAuth MCP server did not open port $Port." }
    $npx = (Get-Command 'npx.cmd' -ErrorAction Stop).Source
    # A named/remote-managed tunnel preserves its configured hostname across connector restarts.
    $tunnelArguments = '--yes cloudflared tunnel --no-autoupdate run --token-file "{0}"' -f $TunnelTokenFile
    $Tunnel = Start-Process -FilePath $npx -ArgumentList $tunnelArguments -WorkingDirectory $ProjectRoot -RedirectStandardOutput $TunnelOut -RedirectStandardError $TunnelErr -WindowStyle Hidden -PassThru
    $resourceMetaUrl = "$publicUrl/.well-known/oauth-protected-resource"
    $authorizationMetaUrl = "$publicUrl/.well-known/oauth-authorization-server"
    $verified = $false
    $verifyDeadline = (Get-Date).AddSeconds([Math]::Max(30, $TunnelWaitSeconds))
    while ((Get-Date) -lt $verifyDeadline) {
        if ($Tunnel.HasExited) { throw "Cloudflare named tunnel exited early. Check $TunnelErr." }
        if ($Server.HasExited) { throw "OAuth MCP server exited. Check $ServerErr." }
        try {
            $resourceResponse = Invoke-WebRequest -UseBasicParsing -Uri $resourceMetaUrl -TimeoutSec 4
            $authorizationResponse = Invoke-WebRequest -UseBasicParsing -Uri $authorizationMetaUrl -TimeoutSec 4
            $resourceMetadata = $resourceResponse.Content | ConvertFrom-Json -ErrorAction Stop
            $authorizationMetadata = $authorizationResponse.Content | ConvertFrom-Json -ErrorAction Stop
            $expectedOrigin = [Uri]$publicUrl
            $resourceUri = [Uri]$resourceMetadata.resource
            $issuerCandidates = @($resourceMetadata.authorization_servers)
            $issuerUri = if ($issuerCandidates.Count -gt 0) { [Uri]$issuerCandidates[0] } else { $null }
            $resourceMatches = $resourceResponse.StatusCode -eq 200 -and $resourceUri.AbsolutePath.TrimEnd('/') -eq '/mcp' -and $resourceUri.Scheme -eq 'https' -and $resourceUri.Host -eq $expectedOrigin.Host
            $issuerMatches = $null -ne $issuerUri -and $issuerUri.Scheme -eq 'https' -and $issuerUri.GetLeftPart([UriPartial]::Authority) -eq $expectedOrigin.GetLeftPart([UriPartial]::Authority)
            $endpointMetadataValid = $true
            foreach ($field in @('authorization_endpoint', 'token_endpoint', 'registration_endpoint')) {
                $endpointValue = [string]$authorizationMetadata.$field
                $endpointUri = $null
                if (-not [Uri]::TryCreate($endpointValue, [UriKind]::Absolute, [ref]$endpointUri) -or $endpointUri.Scheme -ne 'https' -or $endpointUri.GetLeftPart([UriPartial]::Authority) -ne $expectedOrigin.GetLeftPart([UriPartial]::Authority)) {
                    $endpointMetadataValid = $false
                    break
                }
            }
            $supportsPkce = @($authorizationMetadata.code_challenge_methods_supported) -contains 'S256'
            $supportsRequiredScopes = @($authorizationMetadata.scopes_supported) -contains 'files:read' -and @($authorizationMetadata.scopes_supported) -contains 'files:write'
            $issuerMetadataMatches = [string]$authorizationMetadata.issuer -and ([Uri]$authorizationMetadata.issuer).GetLeftPart([UriPartial]::Authority) -eq $expectedOrigin.GetLeftPart([UriPartial]::Authority)
            if ($resourceMatches -and $issuerMatches -and $endpointMetadataValid -and $supportsPkce -and $supportsRequiredScopes -and $issuerMetadataMatches -and $authorizationResponse.StatusCode -eq 200) { $verified = $true; break }
        } catch {}
        Start-Sleep -Milliseconds 750
    }
    if (-not $verified) { throw "The fixed endpoint $publicUrl did not pass full OAuth readiness verification. Confirm the Cloudflare published-application route points to http://127.0.0.1:$Port and that resource metadata, OAuth discovery, dynamic client registration, PKCE S256, and the required scopes are reachable over HTTPS." }
    Set-Content -LiteralPath $ActivePasswordFile -Value $password -NoNewline -Encoding utf8
    Protect-File $ActivePasswordFile $identity
    $serverProcess = Get-Process -Id $Server.Id -ErrorAction SilentlyContinue
    $tunnelProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$($Tunnel.Id)" -ErrorAction SilentlyContinue
    [ordered]@{
        endpoint="$publicUrl/mcp"
        publicUrl=$publicUrl
        root=$ResolvedRoot
        port=$Port
        serverPid=$Server.Id
        serverStartedAtUtc=$(if ($serverProcess) { $serverProcess.StartTime.ToUniversalTime().ToString('o') } else { $null })
        serverPath=$ServerScript
        tunnelLauncherPid=$Tunnel.Id
        tunnelLauncherCommand=$(if ($tunnelProcess) { $tunnelProcess.CommandLine } else { $null })
        tunnelTokenFile=$TunnelTokenFile
        startedAtUtc=[DateTime]::UtcNow.ToString('o')
        oauthVerified=$true
    } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $StatusFile -Encoding utf8
    Write-Output 'READY'
    Write-Output "MCP_ENDPOINT=$publicUrl/mcp"
    Write-Output "ALLOWED_ROOT=$ResolvedRoot"
    Write-Output "STATUS_FILE=$StatusFile"
}
catch {
    Remove-Item -LiteralPath $ActivePasswordFile -Force -ErrorAction SilentlyContinue
    if ($Server -and -not $Server.HasExited) { Stop-Process -Id $Server.Id -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*--token-file*$TunnelTokenFile*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    if ($Tunnel -and -not $Tunnel.HasExited) { Stop-Process -Id $Tunnel.Id -Force -ErrorAction SilentlyContinue }
    throw
}
