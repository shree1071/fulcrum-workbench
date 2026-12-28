param(
    [Parameter(Mandatory=$true)]
    [ValidateSet("attack","currency-down","pod-kill","network-delay","partition","cpu-stress","http-abort","dns-fail","recover")]
    [string]$Experiment,
    [string]$Context = "kind-fulcrum-test",
    [string]$RunId = [guid]::NewGuid().ToString()
)

$ErrorActionPreference = "Stop"
$expDir = Join-Path $PSScriptRoot "experiments"
. (Join-Path $PSScriptRoot 'notice.ps1')

function Get-StorefrontCode {
    param([string]$Url = "http://127.0.0.1:8081/")
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 -Uri $Url -ErrorAction Stop
        return [int]$r.StatusCode
    } catch {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return 0
    }
}

if ($Experiment -eq "recover") {
    Write-Host "==> Clearing all Chaos Mesh experiments in namespace 'boutique'..."
    kubectl --context $Context -n boutique delete podchaos,networkchaos,stresschaos,httpchaos,dnschaos --all --ignore-not-found
    if ($LASTEXITCODE -ne 0) { throw "Failed to clear Chaos Mesh experiments in boutique." }
    Write-Host "==> Restarting currencyservice for fast recovery..."
    kubectl --context $Context -n boutique rollout restart deployment/currencyservice | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to restart currencyservice." }
    kubectl --context $Context -n boutique rollout status deployment/currencyservice --timeout=90s
    if ($LASTEXITCODE -ne 0) { throw "Could not confirm currencyservice rollout. Check the deployment before retrying." }
    $code = 0
    for ($i = 1; $i -le 12; $i++) {
        $code = Get-StorefrontCode
        if ($code -eq 200) { break }
        Start-Sleep -Seconds 2
    }
    if ($code -ne 200) { throw "Storefront recovery unconfirmed. Port 8081 returned $code (0 means no HTTP response)." }
    Publish-BoutiqueNotice -Phase recovered -RunId $RunId
    Write-Host "==> Recovered. Storefront http://127.0.0.1:8081/ -> HTTP $code"
    exit 0
}

$map = @{
    "attack"        = "07-currency-pod-failure.yaml"
    "currency-down" = "07-currency-pod-failure.yaml"
    "pod-kill"      = "01-payment-pod-kill.yaml"
    "network-delay" = "02-checkout-payment-network-delay.yaml"
    "partition"     = "03-shipping-network-partition.yaml"
    "cpu-stress"    = "04-redis-cart-cpu-stress.yaml"
    "http-abort"    = "05-frontend-http-abort.yaml"
    "dns-fail"      = "06-currency-dns-chaos.yaml"
}

$file = Join-Path $expDir $map[$Experiment]
Write-Host "==> Resetting & applying Chaos Mesh experiment: $file"
kubectl --context $Context delete -f $file --ignore-not-found | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Failed to reset $file." }
kubectl --context $Context apply -f $file
if ($LASTEXITCODE -ne 0) { throw "Failed to apply $file." }

if ($Experiment -in @("attack", "currency-down")) {
    Publish-BoutiqueNotice -Phase started -RunId $RunId
    Write-Host "==> Waiting for http://127.0.0.1:8081/ to return HTTP 500..."
    $code = 0
    for ($i = 1; $i -le 15; $i++) {
        $code = Get-StorefrontCode
        if ($code -eq 500) { break }
        Start-Sleep -Seconds 2
    }
    if ($code -ne 500) { throw "Expected HTTP 500 on port 8081, got $code. Check PodChaos and run recover." }
    Publish-BoutiqueNotice -Phase outage -RunId $RunId
    Write-Host "==> Attack active. Storefront http://127.0.0.1:8081/ -> HTTP $code"
}

kubectl --context $Context get podchaos,networkchaos,stresschaos,httpchaos,dnschaos -n boutique 2>$null
