param(
    [Parameter(Mandatory=$true)]
    [ValidateSet("attack","currency-down","pod-kill","network-delay","partition","cpu-stress","http-abort","dns-fail","recover")]
    [string]$Experiment,
    [string]$Context = "kind-fulcrum-test",
    [string]$RunId = [guid]::NewGuid().ToString(),
    [string]$Workbench = 'http://127.0.0.1:8080',
    [switch]$GrafanaOnly,
    [switch]$DemoRecovery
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
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    $urls = @('http://127.0.0.1:8081/')
    if ($DemoRecovery) {
        $urls += 'http://127.0.0.1:8082/'
        $resources = @('podchaos', 'online-boutique-currency-pod-failure')
    } else {
        $resources = @('podchaos,networkchaos,stresschaos,httpchaos,dnschaos', '-l', 'chaos.fulcrum.dev/suite=true')
    }
    Write-Host '==> Removing the Chaos Mesh fault and checking the storefront...'
    kubectl --context $Context -n boutique delete @resources --ignore-not-found --wait=false --request-timeout=15s
    if ($LASTEXITCODE -ne 0) { throw "Failed to request Chaos Mesh cleanup in boutique." }
    Publish-BoutiqueNotice -Phase recovering -RunId $RunId

    # A ready storefront can serve traffic while Kubernetes drains an old replica.
    $probeTimer = [Diagnostics.Stopwatch]::StartNew()
    $restarted = $false
    $healthyRounds = 0
    $codes = @{}
    while ($probeTimer.Elapsed.TotalSeconds -lt 100) {
        foreach ($url in $urls) { $codes[$url] = Get-StorefrontCode -Url $url }
        if (@($urls | Where-Object { $codes[$_] -ne 200 }).Count -eq 0) {
            $healthyRounds++
            if ($healthyRounds -ge 2) {
                Publish-BoutiqueNotice -Phase recovered -RunId $RunId
                foreach ($url in $urls) { Write-Host "    $url -> HTTP 200" }
                Write-Host "==> Storefront recovered in $($elapsed.ElapsedMilliseconds) ms (two successful checks)." -ForegroundColor Green
                return
            }
        } else {
            $healthyRounds = 0
        }

        # A missing port-forward is not a reason to restart a healthy deployment.
        if (-not $restarted -and $probeTimer.Elapsed.TotalSeconds -ge 5 -and
            @($urls | Where-Object { $codes[$_] -lt 500 }).Count -eq 0) {
            Write-Host '==> Storefront still failing. Restarting currencyservice once...'
            kubectl --context $Context -n boutique rollout restart deployment/currencyservice --request-timeout=10s | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Could not restart currencyservice. Inspect deployment and pod events.' }
            $restarted = $true
        }
        if ($probeTimer.Elapsed.TotalSeconds -ge 12 -and $codes.Values -contains 0) {
            throw 'No response from a storefront port. Check the frontend port-forward before retrying recovery.'
        }
        Start-Sleep -Milliseconds 350
    }
    $summary = ($urls | ForEach-Object { "$_ -> $($codes[$_])" }) -join ', '
    throw "Recovery unconfirmed ($summary). Zero means no HTTP response. Check port-forwards, PodChaos and currencyservice readiness."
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
$currencyDemo = $Experiment -in @('attack', 'currency-down')
$elapsed = [Diagnostics.Stopwatch]::StartNew()
if ($currencyDemo) {
    if ((Get-StorefrontCode) -ne 200) { throw 'Port 8081 must return HTTP 200 before attack. Check the forward or run recover.' }
}
Write-Host "==> Applying Chaos Mesh experiment: $file"
# Recovery normally leaves no experiment behind. Avoid a separate delete in that case.
function New-BoutiqueExperiment {
    $ErrorActionPreference = 'Continue'
    $result = kubectl --context $Context create -f $file 2>&1
    if ($LASTEXITCODE -eq 0) { return }
    if ("$result" -notmatch 'AlreadyExists') { throw "Failed to create experiment: $result" }
    kubectl --context $Context delete -f $file --ignore-not-found | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to reset $file." }
    kubectl --context $Context create -f $file | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Failed to create $file." }
}
New-BoutiqueExperiment

if ($currencyDemo) {
    Publish-BoutiqueNotice -Phase started -RunId $RunId
    Write-Host "==> Waiting for http://127.0.0.1:8081/ to return HTTP 500..."
    $code = 0
    $deadline = $elapsed.Elapsed.TotalSeconds + 45
    while ($elapsed.Elapsed.TotalSeconds -lt $deadline) {
        $code = Get-StorefrontCode
        if ($code -eq 500) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($code -ne 500) { throw "Expected HTTP 500 on port 8081, got $code. Check PodChaos and run recover." }
    Publish-BoutiqueNotice -Phase outage -RunId $RunId
    $detectedMs = $elapsed.ElapsedMilliseconds
    Write-Host "==> Storefront http://127.0.0.1:8081/ -> HTTP $code after $detectedMs ms"
    if (-not $GrafanaOnly) {
        # Submit one measured outage per run. Grafana continues independently.
        $body = @{
            alert_name = 'BoutiqueStorefrontHTTP500'
            namespace = 'boutique'
            workload = 'currencyservice'
            severity = 'critical'
            prompt = 'The local Online Boutique homepage on port 8081 went from HTTP 200 to 500 during a currencyservice PodChaos experiment. Check frontend logs, pod readiness and Kubernetes events to identify the cause.'
            extra_alerts = @("source=storefront-probe", "demo_run=$RunId", 'GET http://127.0.0.1:8081/ HTTP 500')
        } | ConvertTo-Json -Compress
        try {
            $record = Invoke-RestMethod -Method Post -Uri "$Workbench/api/incidents/trigger" -ContentType 'application/json' -Body $body -TimeoutSec 8
            if (-not $record.id) { throw 'Missing incident ID' }
        } catch {
            throw "Storefront is down. Could not confirm incident creation. Check Incidents before retrying and run recover. $_"
        }
        Publish-BoutiqueNotice -Phase linked -RunId $RunId -IncidentId $record.id
        Write-Host "==> Fulcrum incident $($record.id) confirmed $($elapsed.ElapsedMilliseconds - $detectedMs) ms after HTTP 500" -ForegroundColor Green
    }
    return
}

kubectl --context $Context get podchaos,networkchaos,stresschaos,httpchaos,dnschaos -n boutique 2>$null
