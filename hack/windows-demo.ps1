param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('setup', 'workbench', 'gateway', 'forward', 'status')]
    [string]$Action,
    [switch]$Live
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$lab = Join-Path $env:LOCALAPPDATA 'FulcrumDemo'
$binary = Join-Path $lab 'fulcrum.exe'
$context = 'kind-fulcrum-test'
$ui = Join-Path $repo 'ui\dist'
$accountUi = Join-Path $repo 'ui\dist-accounts'

function Invoke-DemoCommand {
    param([string]$Executable)
    & $Executable @args
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed (exit $LASTEXITCODE). See the output above." }
}

if ($Action -eq 'forward') {
    Invoke-DemoCommand kubectl --context $context -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80 8082:80
    return
}
if ($Action -eq 'gateway') {
    $gatewayFile = Join-Path $repo 'ui\server\start.mjs'
    if (!(Test-Path "$accountUi\index.html")) { throw 'Run setup first.' }
    $env:FULCRUM_ACCOUNT_ORIGIN = 'http://127.0.0.1:8080'
    $env:FULCRUM_WORKBENCH_BACKEND = 'http://127.0.0.1:8083'
    Push-Location (Join-Path $repo 'ui')
    try { Invoke-DemoCommand node --env-file-if-exists=.env --env-file-if-exists=.env.local --env-file-if-exists=.env.accounts.local $gatewayFile } finally { Pop-Location }
    return
}
if ($Action -eq 'workbench') {
    if (!(Test-Path $binary) -or !(Test-Path "$ui\boutique-notice.json") -or !(Test-Path "$accountUi\index.html")) { throw 'Run setup first.' }
    $options = @('workbench', '-addr', '127.0.0.1:8083', '-ui-dir', $ui)
    if ($Live) {
        if (!$env:GEMINI_API_KEY) { throw 'Set GEMINI_API_KEY in this terminal to use -Live.' }
    } else {
        $options += '-offline'
    }
    $env:FULCRUM_GRAPH_KUBE_CONTEXT = $context
    $env:FULCRUM_GRAPH_NAMESPACE = 'boutique'
    Push-Location $lab
    try { Invoke-DemoCommand $binary @options } finally { Pop-Location }
    return
}
if ($Action -eq 'status') {
    Invoke-DemoCommand kubectl --context $context -n boutique get deployment frontend currencyservice
    Invoke-DemoCommand kubectl --context $context -n chaos-mesh get pods
    foreach ($endpoint in '8080/account/config', '8080/account/status', '8080/boutique-notice.json', '8083/api/incidents', '8081/', '8082/') {
        $url = "http://127.0.0.1:$endpoint"
        $response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 6
        if ($response.StatusCode -ne 200) { throw "Unexpected response from $url" }
        if ($endpoint -like '8080/account/config') {
            $configuration = $response.Content | ConvertFrom-Json
            if (!$configuration.clerkKey) { throw 'Clerk is not configured. Set VITE_CLERK_PUBLISHABLE_KEY in ui/.env.local and rebuild accounts.' }
        }
        Write-Host "$url -> HTTP 200"
    }
    return
}

$missing = @('git','go','node','npm.cmd','docker','kind','kubectl','helm') |
    Where-Object { !(Get-Command $_ -ErrorAction SilentlyContinue) }
if ($missing) { throw "Install these tools and reopen PowerShell: $($missing -join ', ')" }
$engine = Invoke-DemoCommand docker info --format '{{.OSType}}'
if ($engine -ne 'linux') { throw 'Start Docker Desktop with Linux containers.' }
New-Item -Path $lab -ItemType Directory -Force | Out-Null
Push-Location $repo
try {
    Invoke-DemoCommand npm.cmd --prefix ui ci
    Invoke-DemoCommand npm.cmd --prefix ui run build
    Invoke-DemoCommand npm.cmd --prefix ui run accounts:build
    Invoke-DemoCommand go build -p 2 -o $binary ./cmd/fulcrum
} finally { Pop-Location }

$clusters = @(Invoke-DemoCommand kind get clusters)
if ('fulcrum-test' -notin $clusters) {
    $previous = Invoke-DemoCommand kubectl config view -o 'jsonpath={.current-context}'
    try {
        Invoke-DemoCommand kind create cluster --name fulcrum-test --wait 180s
    } finally {
        if ($previous) { Invoke-DemoCommand kubectl config use-context $previous }
    }
}
Invoke-DemoCommand kubectl --context $context wait --for=condition=Ready node --all --timeout=180s
$frontend = Invoke-DemoCommand kubectl --context $context -n boutique get deployment frontend --ignore-not-found -o name
if (!$frontend) {
    # Fetch the release used for this lab into a separate, versioned checkout.
    $revision = '82ad3b627445ec0dcf1b1660a0712552581a8c06'
    $boutique = Join-Path $lab "boutique-$revision"
    if (!(Test-Path "$boutique\.git")) {
        Invoke-DemoCommand git clone --no-checkout https://github.com/shree1071/online-boutique-chaos.git $boutique
    }
    Invoke-DemoCommand git -C $boutique checkout --detach $revision
    $manifest = Join-Path $boutique 'release\kubernetes-manifests.yaml'
    if (!(Test-Path $manifest)) { throw "Missing $manifest" }
    if (!(Invoke-DemoCommand kubectl --context $context get namespace boutique --ignore-not-found -o name)) {
        Invoke-DemoCommand kubectl --context $context create namespace boutique
    }
    Invoke-DemoCommand kubectl --context $context -n boutique apply -f $manifest
}
$controller = Invoke-DemoCommand kubectl --context $context -n chaos-mesh get deployment chaos-controller-manager --ignore-not-found -o name
if (!$controller) {
    Invoke-DemoCommand helm install chaos-mesh chaos-mesh --repo https://charts.chaos-mesh.org --version 2.8.9 --kube-context $context -n chaos-mesh --create-namespace --set chaosDaemon.runtime=containerd --set chaosDaemon.socketPath=/run/containerd/containerd.sock --set controllerManager.replicaCount=1 --set dashboard.create=false --wait --timeout 10m
    Invoke-DemoCommand kubectl --context $context -n chaos-mesh set env deployment/chaos-controller-manager ENABLE_LEADER_ELECTION=false
}
Invoke-DemoCommand kubectl --context $context -n chaos-mesh rollout status deployment/chaos-controller-manager --timeout=300s
Invoke-DemoCommand kubectl --context $context -n chaos-mesh rollout status daemonset/chaos-daemon --timeout=300s
Invoke-DemoCommand kubectl --context $context get crd podchaos.chaos-mesh.org
foreach ($deployment in 'currencyservice','frontend','productcatalogservice','cartservice') {
    Invoke-DemoCommand kubectl --context $context -n boutique rollout status "deployment/$deployment" --timeout=300s
}
Write-Host 'Setup complete. Start workbench, gateway and forward in three terminals.'
