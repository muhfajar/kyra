"""Render the latest complete KY-038 snapshot using only aggregate metrics."""

import json
import sys
from pathlib import Path
from statistics import median

directory = Path(sys.argv[1] if len(sys.argv) > 1 else ".local/soak")
summary = json.loads((directory / "summary.json").read_text())
start, end = summary["Start"], summary["End"]
cycles = end["Cycles"]
print(f'## KY-038 · {summary["Mode"]} · {summary["Status"]}\n')
print(f'Git HEAD `{summary["Revision"]}`  ')
print(f'UTC from {start["At"]} through {end["At"]}\n')
print(f'{cycles} completed rooms, {4*cycles} tied ballots, '
      f'{2*cycles} host transfers and {2*cycles} reconnects.\n')
keys = summary["RemainingRoomKeys"]
print(f'Final room key scan — {keys if keys >= 0 else "pending"}\n')
print("| Resource | Start | Sampled peak | Latest |")
print("|---|---:|---:|---:|")
for key, label in [
    ("Sockets", "Sockets"), ("Subscriptions", "Subscriptions"),
    ("IndexedRooms", "Indexed rooms"), ("Goroutines", "Goroutines"),
    ("HeapBytes", "Post-GC Go heap (bytes)"), ("RedisBytes", "Redis (bytes)"),
]:
    values = [f"{point[key]:,}" for point in (start, summary["Peak"], end)]
    print("|", label, "|", " | ".join(values), "|")

print("\n### Median after disconnect\n")
print("| Rooms | Go heap (bytes) | Redis (bytes) | Goroutines |")
print("|---|---:|---:|---:|")
points = []
with (directory / "trend.jsonl").open() as stream:
    for line in stream:
        if not line.endswith("\n"):
            break
        point = json.loads(line)
        if point["Phase"] == "disconnected" and point["Cycles"] <= cycles:
            points.append(point)
for offset in range(0, len(points), 60):
    batch = points[offset:offset + 60]
    values = [f"{median(p[key] for p in batch):,.1f}"
              for key in ("HeapBytes", "RedisBytes", "Goroutines")]
    print(f"| {offset+1}–{offset+len(batch)} |", " | ".join(values), "|")

baseline = summary.get("Baseline")
if baseline:
    print(f'\n### Change from `{baseline["Revision"]}`\n')
    for metric, delta in baseline.items():
        if metric != "Revision":
            print(f"- {metric} {delta:+,}")
else:
    print("\nNo completed baseline comparison for this run.")
