param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('attack', 'recover')]
    [string]$Action,
    [string]$Context = 'kind-fulcrum-test',
    [string]$Workbench = 'http://127.0.0.1:8080',
    [int]$IncidentTimeoutSeconds = 90,
    [switch]$GrafanaOnly
)

$ErrorActionPreference = 'Stop'
$injectScript = Join-Path $PSScriptRoot '..\deploy\online-boutique-chaos\chaos-mesh\inject.ps1'
$storefronts = @('http://127.0.0.1:8081/', 'http://127.0.0.1:8082/')

function Get-HttpStatus {
    param([Parameter(Mandatory = $true)][string]$Url)
    try {
        return [int](Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 4 -ErrorAction Stop).StatusCode
    } catch {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return 0
    }
}

function Get-StorefrontStatuses {
    $values = @{}
    foreach ($url in $storefronts) {
        $values[$url] = Get-HttpStatus -Url $url
    }
    return $values
}

function Get-WebhookEventKey {
    param([Parameter(Mandatory = $true)]$Event)
    return '{0}|{1}|{2}|{3}|{4}' -f $Event.timestamp, $Event.status, $Event.incident_id, $Event.alert_name, $Event.fingerprint
}

function Get-CurrencyWebhookEvent {
    param([hashtable]$SeenEvents, [string[]]$Targets)
    $stats = Invoke-RestMethod -Uri "$Workbench/api/webhooks/grafana/status" -TimeoutSec 8
    foreach ($event in @($stats.events)) {
        if ($SeenEvents.ContainsKey((Get-WebhookEventKey -Event $event))) { continue }
        if ($event.namespace -ne 'boutique' -or $event.workload -notin $Targets) { continue }
        if ($event.alert_name -notin @('BoutiquePodRestarts', 'BoutiqueDeploymentUnavailable', 'BoutiquePodNotReady')) { continue }
        if ($event.status -ne 'firing' -or [string]::IsNullOrWhiteSpace($event.incident_id)) { continue }
        return $event
    }
    return $null
}

if (-not (Test-Path -LiteralPath $injectScript)) {
    throw "Chaos Mesh command script not found: $injectScript"
}

if ($Action -eq 'attack') {
    if (-not $GrafanaOnly) {
        # The injector handles the 8081 baseline and opens the incident on the first failure.
        if ((Get-HttpStatus -Url $storefronts[1]) -ne 200) { throw 'Check the port 8082 forward or run recover before attack.' }
        & $injectScript attack -Context $Context -Workbench $Workbench
        $secondary = Get-HttpStatus -Url $storefronts[1]
        if ($secondary -ne 500) { throw "Port 8081 failed but port 8082 returned $secondary. Check the forward and run recover." }
        Write-Host "    $($storefronts[1]) -> HTTP 500"
        Write-Host "    Open the dashboard: $Workbench/?workspace=investigations"
        return
    }
    $baseline = Get-StorefrontStatuses
    foreach ($url in $storefronts) {
        if ($baseline[$url] -ne 200) { throw "Start with a healthy storefront. $url returned $($baseline[$url]) (0 means no response)." }
        Write-Host "    Baseline $url -> HTTP 200"
    }
    # A previous pod's restart alert can repeat after a rollout. Match only this run's targets.
    $pods = kubectl --context $Context -n boutique get pods -l app=currencyservice -o json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or -not $pods.items) { throw "No currencyservice pods found in boutique on $Context." }
    $targets = @('currencyservice') + @($pods.items | ForEach-Object { $_.metadata.name })
    Write-Host "    Watching $($targets -join ', ')"
    $before = Invoke-RestMethod -Uri "$Workbench/api/webhooks/grafana/status" -TimeoutSec 8
    $seenEvents = @{}
    foreach ($event in @($before.events)) {
        $seenEvents[(Get-WebhookEventKey -Event $event)] = $true
    }
    Write-Host '==> Applying a real Chaos Mesh currencyservice pod failure...' -ForegroundColor Cyan
    $runId = [guid]::NewGuid().ToString()
    & $injectScript attack -Context $Context -RunId $runId -GrafanaOnly
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "Chaos Mesh attack failed with exit code $LASTEXITCODE" }

    $codes = Get-StorefrontStatuses
    foreach ($url in $storefronts) {
        if ($codes[$url] -ne 500) { throw "Expected HTTP 500 at $url, got $($codes[$url]). Run recover." }
    }
    Write-Host '==> Real storefront failure confirmed:' -ForegroundColor Yellow
    foreach ($url in $storefronts) { Write-Host "    $url -> HTTP $($codes[$url])" }

    Write-Host "==> Waiting up to $IncidentTimeoutSeconds seconds for Grafana to send the firing alert to Fulcrum..." -ForegroundColor Cyan
    $deadline = [DateTimeOffset]::UtcNow.AddSeconds($IncidentTimeoutSeconds)
    $incident = $null
    $matchedEvent = $null
    while ([DateTimeOffset]::UtcNow -lt $deadline) {
        $matchedEvent = Get-CurrencyWebhookEvent -SeenEvents $seenEvents -Targets $targets
        if ($matchedEvent) {
            $list = Invoke-RestMethod -Uri "$Workbench/api/incidents" -TimeoutSec 8
            $incident = @($list.incidents | Where-Object { $_.id -eq $matchedEvent.incident_id } | Select-Object -First 1)
            if ($incident.Count -gt 0) { break }
        }
        Start-Sleep -Seconds 2
    }
    if (-not $matchedEvent -or -not $incident -or $incident.Count -eq 0) {
        $stats = Invoke-RestMethod -Uri "$Workbench/api/webhooks/grafana/status" -TimeoutSec 8
        throw "The site is down, but no matching currencyservice incident reached Fulcrum within $IncidentTimeoutSeconds seconds. Grafana received $($stats.received) webhooks and opened $($stats.opened) incidents. Check Monitors, the Grafana webhook URL, and the incident API."
    }

    $record = $incident[0]
    . (Join-Path (Split-Path -Parent $injectScript) 'notice.ps1')
    Publish-BoutiqueNotice -Phase linked -RunId $runId -IncidentId $record.id
    Write-Host "==> Fulcrum received the real alert and shows it in Incidents: $($record.id)" -ForegroundColor Green
    Write-Host "    Alert: $($matchedEvent.alert_name) ($($matchedEvent.action)) at $($matchedEvent.timestamp)"
    Write-Host "    Source: $($matchedEvent.namespace)/$($matchedEvent.workload) | fingerprint: $($matchedEvent.fingerprint)"
    Write-Host "    Workload: $($record.namespace)/$($record.workload) | status: $($record.status)"
    Write-Host "    Open the dashboard: $Workbench/?workspace=investigations"
    exit 0
}

Write-Host '==> Clearing Chaos Mesh and restoring currencyservice...' -ForegroundColor Cyan
& $injectScript recover -Context $Context
if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "Chaos Mesh recovery failed with exit code $LASTEXITCODE" }

$deadline = [DateTimeOffset]::UtcNow.AddSeconds(45)
$codes = @{}
do {
    $codes = Get-StorefrontStatuses
    $healthy = @($storefronts | Where-Object { $codes[$_] -ne 200 }).Count -eq 0
    if ($healthy) { break }
    Start-Sleep -Seconds 2
} while ([DateTimeOffset]::UtcNow -lt $deadline)

foreach ($url in $storefronts) { Write-Host "    $url -> HTTP $($codes[$url])" }
if (-not $healthy) { throw 'Recovery command finished, but both storefronts did not return HTTP 200.' }
$list = Invoke-RestMethod -Uri "$Workbench/api/incidents" -TimeoutSec 8
Write-Host "==> Storefront recovered. Fulcrum retains $(@($list.incidents).Count) incident record(s) for review." -ForegroundColor Green
