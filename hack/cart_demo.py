#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Independent cart outage for the local Fulcrum kind lab."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import urllib.error
import urllib.request
import urllib.parse
import uuid

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "deploy/cart-demo/fault.json"
NS = "boutique-cart-demo"
CONTEXT = "kind-fulcrum-test"
ISOLATED = ("redis-cart", "cartservice", "currencyservice", "checkoutservice", "frontend")
API = "http://127.0.0.1:8083/api"
URL = "http://127.0.0.1:8084/"
FAULT = "podchaos/fulcrum-cart-pod-failure"
MARKER = {"fulcrum.dev/lab": "cart"}


def kube(*args, namespace=NS, obj=None):
    cmd = ["kubectl", "--context", CONTEXT, "-n", namespace, *args]
    return subprocess.run(cmd, check=True, text=True, stdout=subprocess.PIPE,
                          input=json.dumps(obj) if obj else None).stdout


def route(addr):
    host, port = addr.split(":")
    return addr if host in ISOLATED else f"{host}.boutique.svc:{port}"


def check_lab(create=False):
    data = kube("get", "namespace", NS, "--ignore-not-found", "-o", "json")
    if not data and create:
        kube("create", "-f", "-", obj={"apiVersion": "v1", "kind": "Namespace",
            "metadata": {"name": NS, "labels": MARKER}})
    elif not data or json.loads(data)["metadata"].get("labels", {}).get("fulcrum.dev/lab") != "cart":
        raise SystemExit("Missing or unrelated namespace. Check the lab before running setup.")


def setup():
    check_lab(create=True)
    if kube("get", FAULT, "--ignore-not-found"):
        raise SystemExit("Run demo-cart recover before setup.")
    objects = []
    for name in ISOLATED:
        labels = {"app": name}
        meta = {"name": name, "namespace": NS, "labels": labels}
        deploy = json.loads(kube("get", "deployment", name, "-o", "json", namespace="boutique"))
        pod = deploy["spec"]["template"]["spec"]
        for key in ("serviceAccount", "serviceAccountName"):
            pod.pop(key, None)
        pod["automountServiceAccountToken"] = False
        for container in pod["containers"]:
            for env in container.get("env", []):
                if env["name"].endswith("_ADDR"):
                    env["value"] = route(env["value"])
        objects.append({"kind": "Deployment", "apiVersion": "apps/v1", "metadata": meta,
            "spec": {"replicas": 1, "selector": {"matchLabels": labels},
                     "template": {"metadata": {"labels": labels}, "spec": pod}}})
        svc = json.loads(kube("get", "svc", name, "-o", "json", namespace="boutique"))
        objects.append({"kind": "Service", "apiVersion": "v1", "metadata": meta,
                        "spec": {"ports": svc["spec"]["ports"], "selector": labels}})
    kube("apply", "-f", "-", obj={"apiVersion": "v1", "kind": "List", "items": objects})
    kube("wait", "--for=condition=Available", "deployments", "--all", "--timeout=150s")
    unit = "fulcrum-cart-store"
    if subprocess.run(["systemctl", "--user", "is-active", "--quiet", unit]).returncode:
        subprocess.run(["systemd-run", "--user", "--collect", "--unit", unit,
                        "--property=Restart=on-failure", "--property=RestartSec=2",
                        "--setenv=KUBECONFIG=" + os.environ["KUBECONFIG"],
                        shutil.which("kubectl"), "--context", CONTEXT, "-n", NS,
                        "port-forward", "--address", "127.0.0.1", "svc/frontend", "8084:80"], check=True)
    healthy()


def probe():
    try:
        with urllib.request.urlopen(URL, timeout=4) as resp:
            return resp.status, resp.read().decode(errors="replace")
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode(errors="replace")
    except (OSError, TimeoutError):
        return 0, ""


def failed(code, body):
    return code == 500 and "could not retrieve cart" in body


def healthy():
    good = 0
    for _ in range(240):
        code, body = probe()
        good = good + 1 if code == 200 and "hot-product-card-price" in body else 0
        if good == 2:
            print(URL, "HTTP 200 twice, catalogue visible")
            return
        time.sleep(0.5)
    raise SystemExit(f"Catalogue check failed ({code}). Check the 8084 forward.")


def api(path, body=None, timeout=12):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(API + path, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.load(resp)


def recover():
    check_lab()
    kube("delete", FAULT, "--ignore-not-found", "--wait=false")
    print("Removing the cart fault. Waiting for cart readiness and two catalogue checks.", flush=True)
    if kube("get", FAULT, "--ignore-not-found"):
        kube("wait", "--for=delete", FAULT, "--timeout=90s")
    healthy()
    kube("rollout", "status", "deployment/cartservice", "--timeout=90s")
    print(kube("get", "deploy", "cartservice", "frontend", "currencyservice"))


def show(record):
    for step in record["steps"]:
        if step["tool"] == "prometheus_query_range":
            print("PromQL", json.loads(step["args"])["query"])
            try:
                snapshot = json.loads(step["output"])
                for series in snapshot["series"]:
                    print(series["labels"]["deployment"], "available", series["latest"])
            except (ValueError, KeyError):
                print("No Prometheus data yet")
        else:
            print(step["timestamp"], step["tool"], step["output"])
    usage = record["usage"]
    print("Gemini calls", usage["model_calls"], "input", usage["input_tokens"], "output", usage["output_tokens"])
    for cause in record["root_causes"] or []:
        print(cause["summary"])
    for gap in record["data_gaps"] or []:
        print(gap)


def await_cart_sample():
    # Distinguish measurements for this fault from the last healthy scrape.
    started = time.time()
    query = 'kube_deployment_status_replicas_available{namespace="boutique-cart-demo",deployment="cartservice"}[30s]'
    url = "http://127.0.0.1:9090/api/v1/query?" + urllib.parse.urlencode({"query": query})
    print("Waiting up to 18 seconds for a new Prometheus sample...", flush=True)
    while time.time() - started < 18:
        try:
            with urllib.request.urlopen(url, timeout=1) as resp:
                series = json.load(resp)["data"]["result"]
            for item in series:
                timestamp, value = item["values"][-1]
                if timestamp >= started and float(value) == 0:
                    print("Prometheus observed 0 available cart replicas at",
                          time.strftime("%H:%M:%S UTC", time.gmtime(timestamp)), flush=True)
                    return
        except (OSError, KeyError, IndexError, ValueError):
            break
        time.sleep(0.6)
    print("No fresh zero sample yet. See the recorded readiness and frontend log.")


def investigate(send_pr):
    for _ in range(45):
        code, body = probe()
        if failed(code, body):
            break
        time.sleep(0.45)
    else:
        raise RuntimeError(f"Expected a cart-specific HTTP 500, got {code}")
    print(URL, "HTTP 500 · could not retrieve cart", flush=True)
    print(kube("get", "deployment", "frontend", "cartservice", "currencyservice"), flush=True)
    await_cart_sample()
    if not failed(*probe()):
        raise RuntimeError("Cart error cleared before investigation")
    row = api("/incidents/trigger", {
        "alert_name": "BoutiqueCartHomepageHTTP500", "namespace": NS,
        "workload": "cartservice", "severity": "critical",
        "prompt": "Check the cart error on the isolated storefront, frontend logs and replica availability.",
        "extra_alerts": ["source=storefront-probe", "demo_run=" + str(uuid.uuid4()), "GET " + URL + " HTTP 500"],
    })
    if row.get("scenario_id") != NS:
        raise RuntimeError("Workbench did not recognize the cart scenario")
    case = "/incidents/" + row["id"]
    print("http://127.0.0.1:8080/?workspace=investigations&incident=" + row["id"], flush=True)
    for _ in range(100):
        row = api(case)
        if row["status"] != "investigating":
            break
        time.sleep(0.25)
    if row["status"] != "completed":
        raise RuntimeError("Investigation incomplete. Review the incident in Fulcrum.")
    show(row)
    if send_pr and row.get("verdict") == "action_required" and row.get("root_causes"):
        print("Opening the cart fallback PR for review...", flush=True)
        result = api(case + "/send-pr", {"actor": "demo-cart"}, timeout=60)
        print("GitHub PR", result["pull_request"]["url"])
    elif send_pr:
        print("No PR opened. Review evidence and diagnosis.")
    return row


def attack(send_pr):
    check_lab()
    state = api("/state")
    if not state.get("cart_demo"):
        raise SystemExit("The running Workbench needs the cart playbook and Gemini configured.")
    if send_pr and (not state["forge_live"] or state["github_repo"] != "shree1071/online-boutique-chaos"):
        raise SystemExit("Check the GitHub App and target repository, or run attack --no-pr.")
    if kube("get", FAULT, "--ignore-not-found"):
        raise SystemExit("Run demo-cart recover first.")
    healthy()
    print("Applying a five-minute cart fault on port 8084 only.", flush=True)
    kube("create", "-f", str(MANIFEST))
    try:
        investigate(send_pr)
    except BaseException:
        recover()
        raise
    print("Run demo-cart recover after showing the error.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "status", "attack", "recover"],
                        help="attack opens a review PR after a confirmed diagnosis")
    parser.add_argument("--no-pr", action="store_true", help="leave PR creation to Send PR")
    args = parser.parse_args()
    os.environ.setdefault("KUBECONFIG", str(Path.home()/".cache/fulcrum-lab/kubeconfig"))
    if args.action == "setup":
        setup()
    elif args.action == "status":
        check_lab()
        print(kube("get", "deployment,podchaos"))
        print(URL, "HTTP", probe()[0])
    elif args.action == "recover":
        recover()
    else:
        attack(not args.no_pr)


if __name__ == "__main__":
    main()
