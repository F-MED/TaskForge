"""Check the Maven runtime tree against OSV, including indirect dependencies."""
import json
import time
import urllib.error
import urllib.request
from pathlib import Path


def packages(node):
    for child in node.get("children", []):
        yield (child["groupId"] + ":" + child["artifactId"], child["version"])
        yield from packages(child)


def query(batch):
    body = {"queries": [
        {"package": {"name": name, "ecosystem": "Maven"}, "version": version}
        for name, version in batch
    ]}
    request = urllib.request.Request("https://api.osv.dev/v1/querybatch",
                                     json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                return json.load(response)["results"]
        except (urllib.error.URLError, TimeoutError):
            if attempt == 3:
                raise
            time.sleep(2 ** attempt)


tree = json.loads(Path("target/deps.json").read_text())
dependencies = sorted(set(packages(tree)))
if not dependencies:
    raise RuntimeError("Missing runtime dependency graph")
findings = {}
for offset in range(0, len(dependencies), 50):
    chunk = dependencies[offset:offset+50]
    for (name, version), result in zip(chunk, query(chunk), strict=True):
        if result.get("vulns"):
            findings[f"{name}@{version}"] = result["vulns"]

report = json.dumps({"checked": len(dependencies), "findings": findings}, indent=2)
Path("maven-audit.json").write_text(report)
print(report)
if findings:
    raise SystemExit(1)
