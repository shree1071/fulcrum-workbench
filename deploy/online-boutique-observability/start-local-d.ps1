# Start native Windows Prometheus (D:\prometheus-3.17.0.windows-amd64) + Grafana (D:\grafana)
# scraping Google Online Boutique inside kind-fulcrum-test via kubectl proxy.
# Keeps CPU/RAM usage minimal (no Prometheus or Grafana containers inside kind!).
$ErrorActionPreference = 'Stop'

$promDir = 'D:\prometheus-3.17.0.windows-amd64'
$grafDir = Get-ChildItem 'D:\grafana' -Directory | Select-Object -First 1 -ExpandProperty FullName
if (-not $grafDir) { throw 'Grafana folder not found under D:\grafana' }

Write-Host "Starting kubectl proxy (:8001)..."
$proxy = Start-Process -FilePath 'kubectl' -ArgumentList 'proxy','--address=127.0.0.1','--port=8001' -PassThru -WindowStyle Minimized

Write-Host "Starting Prometheus on :9090 ($promDir)..."
$prom = Start-Process -FilePath (Join-Path $promDir 'prometheus.exe') `
    -WorkingDirectory $promDir `
    -ArgumentList '--config.file=prometheus-boutique.yml','--storage.tsdb.path=data','--storage.tsdb.retention.time=24h','--web.listen-address=127.0.0.1:9090','--web.enable-lifecycle' `
    -PassThru -WindowStyle Minimized

Write-Host "Starting Grafana on :3001 ($grafDir)..."
$env:GF_SERVER_HTTP_PORT = '3001'
$env:GF_SERVER_HTTP_ADDR = '127.0.0.1'
$env:GF_AUTH_ANONYMOUS_ENABLED = 'true'
$env:GF_AUTH_ANONYMOUS_ORG_ROLE = 'Viewer'
$env:GF_USERS_ALLOW_SIGN_UP = 'false'
$graf = Start-Process -FilePath (Join-Path $grafDir 'bin\grafana-server.exe') `
    -WorkingDirectory $grafDir `
    -ArgumentList '--homepath',$grafDir,'--config',(Join-Path $grafDir 'conf\custom.ini') `
    -PassThru -WindowStyle Minimized

Write-Host ""
Write-Host "Running natively on D:\"
Write-Host "  kubectl proxy : http://127.0.0.1:8001  (PID $($proxy.Id))"
Write-Host "  Prometheus    : http://127.0.0.1:9090  (PID $($prom.Id))"
Write-Host "  Grafana       : http://127.0.0.1:3001  (PID $($graf.Id), admin/admin, anonymous viewer enabled)"
Write-Host "  Fulcrum       : http://127.0.0.1:8080"
