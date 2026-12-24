"""Run on a disposable Compose stack with demo mode off. Stops one worker."""
import json
import subprocess
import time
import urllib.error
import urllib.request


def request(path, data=None):
    url = "http://127.0.0.1:8080/api/" + path
    body = json.dumps(data).encode() if data is not None else None
    headers = {"Content-Type": "application/json", "X-TaskForge": "dashboard"}
    with urllib.request.urlopen(urllib.request.Request(url, body, headers), timeout=5) as response:
        return json.load(response)


def wait(path, predicate, seconds=60):
    deadline = time.monotonic() + seconds
    last = None
    while time.monotonic() < deadline:
        try:
            last = request(path)
            if predicate(last):
                return last
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            last = str(exc)
        time.sleep(0.25)
    raise TimeoutError(f"Timed out waiting for {path}: {str(last)[:500]}")


def enqueue(**options):
    data = dict(name="Recoverable job", kind="NUMBERS", payload="1, 4, 7",
                maxAttempts=3, failFirst=0, delaySeconds=0, repeatSeconds=0)
    return "tasks/" + request("tasks", data | options)["id"]


def await_status(path, state):
    print("Waiting for", path, state, flush=True)
    return wait(path, lambda d: d["job"]["status"] == state)


def workers_ready(snapshot):
    return snapshot["mode"] == "Distributed" and snapshot["workers"] == ["alpha-1", "beta-1"]


if __name__ == "__main__":
    wait("overview", workers_ready)
    assert request("queue/pause", {})["paused"]
    pending = enqueue()
    time.sleep(1)
    assert request(pending)["job"]["status"] == "QUEUED"
    assert request(pending + "/cancel", {})["status"] == "CANCELLED"
    assert not request("queue/resume", {})["paused"]
    retried = await_status(enqueue(failFirst=1), "SUCCEEDED")
    assert retried["job"]["attempts"] == 2 and "Sum: 12" in retried["job"]["result"]
    failed = enqueue(maxAttempts=1, failFirst=1)
    await_status(failed, "DEAD")
    request(failed + "/redrive", {})
    assert await_status(failed, "SUCCEEDED")["job"]["failFirst"] == 0
    task = enqueue()
    worker = await_status(task, "RUNNING")["job"]["worker"]
    assert worker in {"alpha-1", "beta-1"}
    service = "alpha" if worker == "alpha-1" else "beta"
    subprocess.run(["docker", "compose", "kill", "-s", "SIGKILL", service], check=True)
    recovered = await_status(task, "SUCCEEDED")
    assert recovered["job"]["worker"] != worker and recovered["job"]["attempts"] == 2
    assert any("lease expired" in e["detail"] for e in recovered["events"])
    subprocess.run(["docker", "compose", "start", service], check=True)
    subprocess.run(["docker", "compose", "restart", "api"], check=True)
    wait("overview", workers_ready)
    assert request(task) == recovered
    print("Worker failover and persisted history verified.")
