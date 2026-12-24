"""Write measured coverage to the Actions job summary."""
import csv
import json
from pathlib import Path

with Path("target/site/jacoco/jacoco.csv").open() as source:
    classes = list(csv.DictReader(source))
ui = json.loads(Path("coverage/coverage-summary.json").read_text())["total"]


def java(metric):
    covered = sum(int(c[metric + "_COVERED"]) for c in classes)
    missed = sum(int(c[metric + "_MISSED"]) for c in classes)
    return f"{100 * covered / (covered + missed):.2f}%"


print("| Production code | Lines | Branches |")
print("| --- | ---: | ---: |")
print(f"| Java (JaCoCo) | {java('LINE')} | {java('BRANCH')} |")
print(f"| React (V8) | {ui['lines']['pct']}% | {ui['branches']['pct']}% |")
