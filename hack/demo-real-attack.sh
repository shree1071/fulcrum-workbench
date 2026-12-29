#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-}"
CTX="${FULCRUM_GRAPH_KUBE_CONTEXT:-kind-fulcrum-test}"
WORKBENCH="${FULCRUM_WORKBENCH_URL:-http://127.0.0.1:8080}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
EXP="$REPO_ROOT/deploy/online-boutique-chaos/chaos-mesh/experiments/07-currency-pod-failure.yaml"
NOTICE="$REPO_ROOT/ui/dist/boutique-notice.json"
S1="http://127.0.0.1:8081/"
S2="http://127.0.0.1:8082/"

export PATH="/Applications/Docker.app/Contents/Resources/bin:/opt/homebrew/bin:$PATH"

if [[ "$ACTION" != "attack" && "$ACTION" != "recover" ]]; then
  echo "Usage: $0 <attack|recover>" >&2
  exit 1
fi

http_code() {
  curl -sS --max-time 4 -o /dev/null -w "%{http_code}" "$1" 2>/dev/null || echo "000"
}

now_ms() {
  node -e "console.log(Date.now())"
}

publish_notice() {
  local phase="$1" run_id="$2" inc_id="${3:-}"
  [[ -f "$NOTICE" ]] || return 0
  node -e "
    const fs=require('fs');
    const obj={phase:process.argv[1], at:Date.now(), runId:process.argv[2]};
    if (process.argv[3]) obj.incidentId=process.argv[3];
    const tmp=process.argv[4]+'.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, process.argv[4]);
  " "$phase" "$run_id" "$inc_id" "$NOTICE"
}

RUN_ID="$(uuidgen 2>/dev/null || node -e "console.log(require('crypto').randomUUID())")"

if [[ "$ACTION" == "attack" ]]; then
  c1="$(http_code "$S1")"; c2="$(http_code "$S2")"
  if [[ "$c1" != "200" || "$c2" != "200" ]]; then
    echo "ERROR: Expected HTTP 200 on both $S1 ($c1) and $S2 ($c2). Check port-forwards or run recover first." >&2
    exit 1
  fi
  echo "==> Baseline: 8081=$c1 8082=$c2"
  echo "==> Applying Chaos Mesh experiment: $EXP"
  kubectl --context "$CTX" delete -f "$EXP" --ignore-not-found >/dev/null 2>&1 || true
  kubectl --context "$CTX" create -f "$EXP"
  publish_notice "started" "$RUN_ID"

  start_ms="$(now_ms)"
  deadline=$((start_ms + 45000))
  code="200"
  while [[ "$(now_ms)" -lt "$deadline" ]]; do
    code="$(http_code "$S1")"
    [[ "$code" == "500" ]] && break
    sleep 0.25
  done
  if [[ "$code" != "500" ]]; then
    echo "ERROR: Expected HTTP 500 on $S1, got $code. Run '$0 recover'." >&2
    exit 1
  fi
  detected_ms=$(( $(now_ms) - start_ms ))
  publish_notice "outage" "$RUN_ID"
  code2="$(http_code "$S2")"
  echo "==> Outage confirmed after ${detected_ms} ms: 8081=$code 8082=$code2"

  payload="$(node -e "
    console.log(JSON.stringify({
      alert_name: 'BoutiqueStorefrontHTTP500',
      namespace: 'boutique',
      workload: 'currencyservice',
      severity: 'critical',
      prompt: 'The local Online Boutique homepage on port 8081 went from HTTP 200 to 500 during a currencyservice PodChaos experiment. Check frontend logs, pod readiness and Kubernetes events to identify the cause.',
      extra_alerts: ['source=storefront-probe', 'demo_run=' + process.argv[1], 'GET http://127.0.0.1:8081/ HTTP 500']
    }));
  " "$RUN_ID")"
  inc_id="$(curl -sS --max-time 8 -X POST "$WORKBENCH/api/incidents/trigger" \
    -H "Content-Type: application/json" -d "$payload" \
    | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.id||'');")"
  if [[ -z "$inc_id" ]]; then
    echo "ERROR: Storefront is down, but incident ID was missing. Check $WORKBENCH/?workspace=investigations and run recover." >&2
    exit 1
  fi
  publish_notice "outage" "$RUN_ID" "$inc_id"
  echo "==> Fulcrum incident $inc_id opened (${WORKBENCH}/?workspace=investigations)"
  exit 0
fi

# recover
rec_start="$(now_ms)"
deadline=$((rec_start + 100000))
echo "==> Removing Chaos Mesh fault and checking both storefront ports..."
kubectl --context "$CTX" -n boutique delete podchaos online-boutique-currency-pod-failure --ignore-not-found --wait=false --request-timeout=15s
publish_notice "recovering" "$RUN_ID"

healthy=0
restarted=0
while [[ "$(now_ms)" -lt "$deadline" ]]; do
  r1="$(http_code "$S1")"; r2="$(http_code "$S2")"
  if [[ "$r1" == "200" && "$r2" == "200" ]]; then
    healthy=$((healthy + 1))
    if [[ "$healthy" -ge 2 ]]; then
      publish_notice "recovered" "$RUN_ID"
      echo "    $S1 -> HTTP 200"
      echo "    $S2 -> HTTP 200"
      echo "==> Storefront recovered in $(( $(now_ms) - rec_start )) ms (two consecutive checks)."
      exit 0
    fi
  else
    healthy=0
    elapsed=$(( $(now_ms) - rec_start ))
    if [[ "$restarted" -eq 0 && "$elapsed" -ge 5000 && "$r1" -ge 500 && "$r2" -ge 500 ]]; then
      echo "==> Storefront still failing after 5s — restarting currencyservice once..."
      kubectl --context "$CTX" -n boutique rollout restart deployment/currencyservice --request-timeout=10s >/dev/null
      restarted=1
    fi
    if [[ "$elapsed" -ge 12000 && ( "$r1" == "000" || "$r2" == "000" ) ]]; then
      echo "ERROR: No response from a storefront port (8081=$r1 8082=$r2). Check port-forwards." >&2
      exit 1
    fi
  fi
  sleep 0.35
done
echo "ERROR: Recovery unconfirmed (8081=$(http_code "$S1") 8082=$(http_code "$S2"))." >&2
exit 1
