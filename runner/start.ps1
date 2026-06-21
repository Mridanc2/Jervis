# start.ps1 — launch the Gabby server + a tunnel together, in one command.
#   Run from the runner folder:   .\start.ps1
# Reads .env for SERVE_PORT, TUNNEL (cloudflared|ngrok) and NGROK_DOMAIN.

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# --- load .env into a hashtable ---
$cfg = @{}
if (Test-Path .env) {
  Get-Content .env | ForEach-Object {
    if ($_ -match '^\s*([^#=][^=]*)=(.*)$') { $cfg[$matches[1].Trim()] = $matches[2].Trim() }
  }
}
$port   = if ($cfg.SERVE_PORT) { $cfg.SERVE_PORT } else { '8788' }
$tunnel = if ($cfg.TUNNEL)     { $cfg.TUNNEL }     else { 'cloudflared' }

# --- 1) start the agent server in its own window ---
Write-Host "Starting Gabby server (node serve.mjs) on port $port ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$PSScriptRoot'; node serve.mjs"
Start-Sleep -Seconds 2

# --- 2) start the tunnel in THIS window ---
if ($tunnel -eq 'ngrok') {
  $domain = $cfg.NGROK_DOMAIN
  if (-not $domain) {
    Write-Host "TUNNEL=ngrok but NGROK_DOMAIN is empty in .env." -ForegroundColor Yellow
    Write-Host "Reserve a free static domain at https://dashboard.ngrok.com (Domains), then put it in .env." -ForegroundColor Yellow
    exit 1
  }
  Write-Host ""
  Write-Host "STABLE URL  ->  https://$domain" -ForegroundColor Green
  Write-Host "Put that once into Gabby's settings (Machine URL). It never changes." -ForegroundColor Green
  Write-Host ""
  ngrok http $port --domain $domain
}
else {
  Write-Host "Using a Cloudflare quick tunnel (random URL each run)." -ForegroundColor Yellow
  if (Test-Path .\cloudflared.exe) { .\cloudflared.exe tunnel --url "http://localhost:$port" }
  else { cloudflared tunnel --url "http://localhost:$port" }
}
