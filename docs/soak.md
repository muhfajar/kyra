# M5 · KY-038 long-session resilience

Run from the repository root with the project Go toolchain, Redis 7+, OpenSSL, Bash, Git and Python 3. The harness starts the real HTTP and WebSocket handlers on loopback and a disposable Redis on a private Unix socket. It uses synthetic sessions and never targets a deployed server.

| Command | Traffic | Cleanup |
|---|---|---|
| `make soak-smoke` | Three rooms, one second apart | The host session is capped at eight seconds to exercise the earlier expiry rule. Allow about 12 seconds plus build time. |
| `make soak` | One new room per minute for four hours | Wait for the last 30-minute inactivity deadline. Allow about 4½ hours on an awake machine. |

Each six-player room goes through two host transfers and reconnects, two tied votes and two tied revotes. The sixth player pauses reads for both rounds, about 20 seconds in the full run, then must catch up to round three. The test checks revisions, host identity and the absence of eliminations. This exercises slow consumption without simulating a saturated network.

## Read the results

Each mode replaces its own evidence under `.local/soak/` or `.local/soak-smoke/`. Run one instance per mode. Inspect a live run with `python3 scripts/soak_report.py .local/soak`. The runner saves the final Markdown as `report.md`. The JSON files contain aggregate measurements and Git HEAD. Use a clean checkout for release evidence.

- `summary.json` records status, start, sampled peaks, latest readings and final room key count. A count of −1 means the scan is pending. A stopped process may leave a running snapshot.
- `trend.jsonl` records baseline, connected, disconnected and draining samples. Review median post-disconnect heap and goroutines in successive groups of 60 rooms. The Go heap includes the client driver and server after forced garbage collection.
- Redis memory includes sessions, rate limits and receipts. Those keys have independent lifetimes. Investigate sustained growth against a comparable run before treating it as a leak.

**Acceptance requires a passing full run.** Check 240 completed rooms, six peak sockets and subscriptions, zero of both after each disconnect, zero indexed rooms and zero remaining room keys. The harness checks Redis room, code and secret deadlines against the server expiry, monitors overdue entries and scans for leftover room, code, secret, presence and absence keys even if unindexed. Smoke evidence alone cannot close KY-038.

## Compare releases

Save the first passing full report on a reference release. Keep a copy outside the output directory before switching revisions. Use the same machine, toolchain, Redis version and race settings for the candidate.

```sh
# Reference checkout with the harness
make soak && cp .local/soak/summary.json .local/release-soak.json
# Candidate checkout
make soak SOAK_BASELINE=.local/release-soak.json
```

The runner rejects failed, incomplete or cross-mode references. The report shows candidate minus reference for peak and final heap and Redis bytes, final goroutines and peak sockets. Review these differences alongside both hourly trends. Memory deltas are advisory until repeated measurements establish normal variation. Preserve both reports with the release review. For a rehearsal use `soak-smoke` for both runs and save the reference under a separate name.

The push and pull request workflow runs smoke. For a full hosted run choose **Actions → KYRA four-hour soak → Run workflow**. The manual workflow uploads a standalone report and JSON evidence for 30 days. Download the summary for use as a local reference. Neither test publishes an image.
