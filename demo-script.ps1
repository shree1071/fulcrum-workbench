param(
    [Parameter(Position=0)]
    [ValidateSet("start","fault","recover","status")]
    [string]$Action = "status"
)

$ErrorActionPreference = "Stop"
$workbench = "http://127.0.0.1:8080"
$boutique  = "http://127.0.0.1:3000"

switch ($Action) {
    "status" {
        Write-Host "==> Checking Online Boutique (Kubernetes svc/frontend @ $boutique)" -ForegroundColor Cyan
        try {
            $r = Invoke-WebRequest -UseBasicParsing $boutique -TimeoutSec 5
            Write-Host "    Online Boutique HTTP $($r.StatusCode) (Healthy, $($r.Content.Length) bytes)" -ForegroundColor Green
        } catch {
            Write-Host "    Online Boutique UNHEALTHY / DOWN: $($_.Exception.Message)" -ForegroundColor Red
        }
        Write-Host "==> Checking Fulcrum Workbench (@ $workbench)" -ForegroundColor Cyan
        $st = Invoke-RestMethod "$workbench/api/state"
        $ch = Invoke-RestMethod "$workbench/api/chaos/status"
        Write-Host "    Model: $($st.gemini_model) ($($st.mode)) | Repo: $($st.github_repo) | Slack: $($st.slack_live)"
        Write-Host "    Chaos Mesh: fault=$($ch.active_fault) | healthy=$($ch.healthy) | total_rps=$($ch.total_rps)"
    }

    "start" {
        Write-Host "==> Verifying Kubernetes Online Boutique pods (namespace: boutique)..." -ForegroundColor Cyan
        kubectl get pods -n boutique
        Write-Host "==> Starting port-forward http://127.0.0.1:3000 -> boutique/svc/frontend:80 in new background job..."
        Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile","-Command","while (`$true) { kubectl port-forward -n boutique svc/frontend 3000:80 --address 127.0.0.1; Start-Sleep 1 }"
        Start-Sleep -Seconds 2
        & $PSCommandPath status
    }

    "fault" {
        Write-Host "==> [Step 2] Injecting Chaos Mesh fault into Online Boutique & triggering Gemini RCA + Slack alert..." -ForegroundColor Yellow
        # Apply real Chaos Mesh PodChaos CRDs (breaks checkout paymentservice + makes storefront show HTTP 500):
        kubectl apply --validate=false -f (Join-Path $PSScriptRoot "deploy\online-boutique-chaos\chaos-mesh\experiments\01-payment-pod-kill.yaml")
        kubectl apply --validate=false -f (Join-Path $PSScriptRoot "deploy\online-boutique-chaos\chaos-mesh\experiments\07-currency-pod-failure.yaml")
        $res = Invoke-RestMethod -Method Post -Uri "$workbench/api/chaos/inject" -ContentType "application/json" -Body '{"fault":"pod-kill","auto_trigger":true}'
        Write-Host "    Active Chaos CRD: $($res.chaos.active_kind) ($($res.chaos.active_crd)) | Origin: $($res.chaos.origin_service)" -ForegroundColor Red
        if ($res.incident) {
            Write-Host "    Incident Opened: $($res.incident.id) | Alert: $($res.incident.alert_name)" -ForegroundColor Cyan
        }
        Write-Host "==> Waiting 5s for Chaos Mesh PodChaos to disrupt Boutique pods, then probing ($boutique):"
        Start-Sleep -Seconds 5
        try {
            $r = Invoke-WebRequest -UseBasicParsing $boutique -TimeoutSec 5
            Write-Host "    HTTP $($r.StatusCode)"
        } catch {
            Write-Host "    Storefront FAILED as expected: $($_.Exception.Message)" -ForegroundColor Red
        }
        Write-Host ""
        Write-Host "NEXT LIVE DEMO STEPS:" -ForegroundColor Green
        Write-Host "  1. Refresh $boutique in browser -> show Online Boutique failing."
        Write-Host "  2. Open Slack (#C0CRJ6MEQ8K) -> show live outage alert."
        Write-Host "  3. Open $workbench -> Incidents -> show Live Service Map & Heatmap red."
        Write-Host "  4. Scroll to Fulcrum Incident Copilot -> Bot asks 'Would you like me to write the fix & PR?'"
        Write-Host "  5. Type 'yes' (or click 'Yes — Write Fix & Open PR') -> click PR link -> click 'Approve & Merge PR'."
        Write-Host "  6. Watch Online Boutique ($boutique) & Live Service Map turn green again!"
    }

    "recover" {
        Write-Host "==> Clearing all Chaos Mesh experiments in namespace 'boutique'..." -ForegroundColor Green
        $null = Invoke-RestMethod -Method Post -Uri "$workbench/api/chaos/inject" -ContentType "application/json" -Body '{"fault":"recover","auto_trigger":false}'
        kubectl delete -n boutique podchaos,networkchaos,stresschaos,httpchaos,dnschaos --all --ignore-not-found
        Start-Sleep -Seconds 2
        & $PSCommandPath status
    }
}
