# Start the workbench with a pinned, read-only graph source.
param(
    [string]$Context = 'kind-fulcrum-test',
    [string]$Namespace = 'boutique',
    [string]$PrometheusUrl,
    [string]$GrafanaUrl,
    [string]$GeminiEnvPath,
    [string]$Address = '127.0.0.1:8083'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$previousKey = $env:GEMINI_API_KEY
$previousContext = $env:FULCRUM_GRAPH_KUBE_CONTEXT
$previousNamespace = $env:FULCRUM_GRAPH_NAMESPACE
$previousProm = $env:PROMETHEUS_URL
$previousGraf = $env:GRAFANA_URL
Push-Location $root
try {
    if ($GeminiEnvPath) {
        $entry = Get-Content -LiteralPath $GeminiEnvPath | Where-Object { $_ -match '^\s*GEMINI_API_KEY\s*=' } | Select-Object -Last 1
        if (-not $entry) { throw 'GEMINI_API_KEY missing from the requested environment file.' }
        $env:GEMINI_API_KEY = ($entry -split '=', 2)[1].Trim().Trim('"').Trim("'")
    }
    $env:FULCRUM_GRAPH_KUBE_CONTEXT = $Context
    $env:FULCRUM_GRAPH_NAMESPACE = $Namespace
    if ($PrometheusUrl) { $env:PROMETHEUS_URL = $PrometheusUrl }
    if ($GrafanaUrl) { $env:GRAFANA_URL = $GrafanaUrl }
    if (-not (Test-Path -LiteralPath 'ui/dist/index.html')) {
        npm.cmd --prefix ui run build
        if ($LASTEXITCODE -ne 0) { throw 'UI build failed.' }
    }
    go run ./cmd/fulcrum workbench -addr $Address -ui-dir ui/dist -model gemini-2.5-flash
} finally {
    $env:GEMINI_API_KEY = $previousKey
    $env:FULCRUM_GRAPH_KUBE_CONTEXT = $previousContext
    $env:FULCRUM_GRAPH_NAMESPACE = $previousNamespace
    $env:PROMETHEUS_URL = $previousProm
    $env:GRAFANA_URL = $previousGraf
    Pop-Location
}
