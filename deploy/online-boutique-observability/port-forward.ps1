# Port-forward Google Online Boutique, Prometheus, and Grafana to localhost.
# Stop with Ctrl+C (cleans up all background port-forward jobs).
$jobs = @(
    Start-Job { kubectl -n boutique port-forward --address 127.0.0.1 svc/frontend 8081:80 }
    Start-Job { kubectl -n monitoring port-forward --address 127.0.0.1 svc/prometheus 9090:9090 }
    Start-Job { kubectl -n monitoring port-forward --address 127.0.0.1 svc/grafana 3001:3000 }
)
Write-Host "Online Boutique : http://127.0.0.1:8081"
Write-Host "Prometheus      : http://127.0.0.1:9090"
Write-Host "Grafana         : http://127.0.0.1:3001 (admin / admin, anonymous viewer enabled)"
try {
    Wait-Job -Job $jobs | Receive-Job
} finally {
    Stop-Job -Job $jobs -ErrorAction SilentlyContinue
    Remove-Job -Job $jobs -Force -ErrorAction SilentlyContinue
}
