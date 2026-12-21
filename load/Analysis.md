# Load Testing & Scalability Analysis — Phase 1 & Phase 2

## 1. Scope & Status
This write-up covers **Phase 1** (pre-scaling baseline) and **Phase 2** (live-updates integration, scaling, saturation, and the Grade 5 `1r` vs. `3r` evaluation) for Charge-Finder (`charger-data-service`, `user-service`, and `live-updates-service`) against `https://group-12-m7011e-ltu.se`.

- **Cluster config (Phase 1 baseline, namespace `charge-finder`):** `charger-data-service` at 1 replica (`req 50m/64Mi`, `lim 500m/1Gi`); `user-service` at 1 replica (`req 50m/64Mi`, `lim 250m/256Mi`).
- **Pod usage snapshot (`kubectl top pods`, Phase 1):** `charger-data-service-56cc56f4ff-fslc2` (`2m`, `65Mi`), `user-service-86d48b4b9f-224dg` (`1m`, `59Mi`), `mongodb-0` (`8m`, `250Mi`), `redis-0` (`4m`, `23Mi`).
- **What changed in Phase 2:** Added `live-updates-service` traffic (`/api/live/availability?ids=...` polling and optional `/api/live/stream?ids=...` SSE holds), a `saturation` profile (up to 515 VUs), repeated `baseline` runs (`n = 3`), and `1r` vs. `3r` replica comparisons (`SCALE_LABEL`).
- **Scaling & revert (`3r` → `1r`):** The three stateless backends were scaled to 3 replicas via Argo CD GitOps (`replicaCount: "3"` in `argocd/apps/{charger-data,live-updates,user}-app.yaml`), leaving StatefulSets and `frontend` at `1r`. After the `3r` runs, the overrides were reverted to `1r` before running `stress-1r`.
  - Post-`3r` check: `3/3` READY, `0` restarts on the scaled pods, `m7011e-vm-12` at `12%` CPU (`497m`) / `63%` memory (`5074Mi`).
  - Post-revert check: `1/1` READY, `m7011e-vm-12` at `10%` CPU (`403m`) / `61%` memory (`4855Mi`).
- **Per-pod resources & pinned tags (from repo manifests):** `charger-data-service` (`lim 1Gi / 500m`, tag `f14145897b5df00f2c1f072eeac723d82d69f1ad`), `live-updates-service` (`lim 512Mi / 500m`, tag `6878fc19c249829136eefb7b8d42814baacc6bd0`), and `user-service` (`lim 256Mi / 250m` via Helm chart defaults—no override in `user-app.yaml`, tag `5cfeea6716278ae55803f9177fe51d1c6356a069`).
- **Run metadata & windows:** All `baseline` (`run1`–`run3` at `1r`/`3r`) and `3r` `saturation`/`stress` summaries were captured in the earlier afternoon batch (Dec 21, ~15:17–18:17), while `stress-1r` was captured afterward post-revert.
- **Backing stores:** Shared Redis cache-aside (default TTL `3600s`, `allkeys-lru`) and MongoDB (`chargers` collection) for charger reads; Redis-backed live availability cache fed by NOBIL Real-time WebSocket deltas outside the request path.

## 2. Workload & Auth Setup
- **Tool & profiles:** Grafana k6 (`load/system-load.js`) run via Docker (`grafana/k6`).
  - **Phase 1:** `baseline` (up to 30 charger + 3 user VUs), `spike` (bursts up to 100 charger + 6 user VUs), and `stress` (sustained up to 100 charger + 6 user VUs).
  - **Phase 2:** `baseline` at `1r` and `3r` (48 max VUs, `n = 3` each), `saturation` at `1r` and `3r` (515 max VUs: 350 charger + 150 live snapshot + 15 user VUs, `n = 1`), and `stress` at `1r` and `3r` with `ENABLE_LIVE_STREAM=true` (161 max VUs: 100 charger + 40 live snapshot + 15 SSE stream + 6 user VUs, `n = 1`).
- **Traffic model:** Weighted charger reads (`/facets`, city lookups, common filters, and randomized uncached `minPower` queries), `SWE_*` live availability snapshot batches, optional 15-second SSE stream holds, jittered think times, and authenticated `user-service` cycles (`GET /me`, `/vehicles`, `/favourites`, plus `POST → PATCH → DELETE` vehicle cleanup and favourite add/delete toggles).
- **Auth trade-off:** Uses a single `k6-load-test` Keycloak client with `client_credentials` and Direct Access Grants disabled. That keeps security posture intact, though every authenticated VU shares `service-account-k6-load-test` instead of acting as separate human sessions.
- **Artifact hygiene:** Raw bearer tokens are redacted (`token: "[REDACTED]"`) before archiving JSON summaries.
- **Saved summaries:**
  - Phase 1: `load/results/phase1-{baseline,spike,stress}-summary.json`
  - Phase 2 repeated baselines: `load/results/phase2-baseline-{1r,3r}-run{1,2,3}-summary.json`
  - Phase 2 paired boundary runs: `load/results/phase2-saturation-{1r,3r}-summary.json`, `load/results/phase2-stress-{1r,3r}-summary.json`
  - **Table reproduction:** `node load/gen-table.mjs load/results/phase2-*.json` (see Section 4 for the exact 10-file command; run with no arguments for Phase 1 defaults).

## 3. Phase 1 Results (Pre-Scaling Baseline)
| Metric | Baseline | Spike | Stress |
| --- | --- | --- | --- |
| Duration | 85.8 s | 86.8 s | 106.9 s |
| Max VUs | 33 | 106 | 106 |
| Total requests (rate) | 1,368 (15.9 req/s) | 3,434 (39.6 req/s) | 4,999 (46.8 req/s) |
| Overall error rate | 0% (0/1,368) | 0.03% (1/3,434) | 0% (0/4,999) |
| Overall `p(95)` / `max` | 57.9 ms / 326.1 ms | 55.1 ms / 319.0 ms | 53.2 ms / 360.2 ms |
| Charger `p(95)` / `max` | 55.8 ms / 249.3 ms | 54.1 ms / 122.9 ms | 53.0 ms / 108.2 ms |
| Redis hits / Mongo misses | 807 / 119 (12.9% miss) | 2,321 / 250 (9.7% miss) | 3,641 / 308 (7.8% miss) |
| User service `p(95)` / `max` | 85.3 ms / 326.1 ms | 65.8 ms / 319.0 ms | 59.3 ms / 360.2 ms |
| User service error rate | 0% (0/441) | 0.12% (1/862) | 0% (0/1,049) |
| Vehicle CRUD (`POST`/`PATCH`/`DELETE`) | 26/26/26 | 41/41/41 | 52/52/52 |
| Favourite cycles (add/delete) | 21/21 | 35/35 | 25/25 |
| Max `http_req_blocked` | 5087.6 ms | 5066.9 ms | 5068.0 ms |

## 4. Phase 2 Results (Live Updates, Scaling & Saturation)
| Metric | Baseline `1r` (`run1`–`run3`) | Baseline `3r` (`run1`–`run3`) | Saturation `1r` | Saturation `3r` | Stress `1r` + SSE | Stress `3r` + SSE |
| --- | --- | --- | --- | --- | --- | --- |
| Duration | 86.9–87.2 s | 86.9–87.7 s | 147.9 s | 148.2 s | 110.1 s | 110.1 s |
| Max VUs | 48 | 48 | 515 | 515 | 161 | 161 |
| Total requests | 1,586–1,680 | 1,655–1,670 | 28,478 | 28,464 | 6,056 | 6,224 |
| Overall error rate | 0.00% | 0.00%–0.06% | 0.03% (9) | 0.004% (1) | 1.50% (91)* | 1.45% (90)* |
| Overall `p(95)` | 52.1–53.7 ms | 56.3–71.0 ms | 52.2 ms | 52.5 ms | 192.8 ms | 55.9 ms |
| Charger `p(95)` | 52.0–53.2 ms | 53.9–55.2 ms | 52.0 ms | 52.2 ms | 51.6 ms | 52.9 ms |
| User `p(95)` / `max` | 67.3–85.4 / 325.0–1,100.5 ms | 95.1–123.8 / 404.9–756.1 ms | 107.0 / 989.2 ms | 116.8 / 1,762.3 ms | 661.2 / 2,381.0 ms | 117.7 / 718.0 ms |
| Live avail. `p(95)` | 29.2–29.5 ms | 30.2–31.1 ms | 29.5 ms | 30.7 ms | 28.6 ms | 29.8 ms |
| Live stream TTFB `p(95)` | — | — | — | — | 39.8 ms | 43.8 ms |

*\*In both `stress` runs, failures and `max` `http_req_duration` (~15,001 ms) come from intentional 15-second client-side SSE timeouts in `liveStreams()`.*

- **Reproduce with `gen-table.mjs`:**
  ```bash
  node load/gen-table.mjs \
    load/results/phase2-baseline-1r-run1-summary.json \
    load/results/phase2-baseline-1r-run2-summary.json \
    load/results/phase2-baseline-1r-run3-summary.json \
    load/results/phase2-baseline-3r-run1-summary.json \
    load/results/phase2-baseline-3r-run2-summary.json \
    load/results/phase2-baseline-3r-run3-summary.json \
    load/results/phase2-saturation-1r-summary.json \
    load/results/phase2-saturation-3r-summary.json \
    load/results/phase2-stress-1r-summary.json \
    load/results/phase2-stress-3r-summary.json
  ```

### Baseline Runs (1r vs. 3r)
| Run | Duration | Requests | Overall `p(95)` | User `p(95)` / `max` | Checks (`pass`/`fail`) |
| --- | --- | --- | --- | --- | --- |
| `baseline-1r` run1 | 87.2 s | 1,586 | 53.7 ms | 83.8 / 1,100.5 ms | 1,585 / 0 |
| `baseline-1r` run2 | 86.9 s | 1,643 | 52.1 ms | 67.3 / 542.7 ms | 1,642 / 0 |
| `baseline-1r` run3 | 87.0 s | 1,680 | 52.2 ms | 85.4 / 325.0 ms | 1,679 / 0 |
| `baseline-3r` run1 | 86.9 s | 1,659 | 56.3 ms | 95.1 / 756.1 ms | 1,658 / 0 |
| `baseline-3r` run2 | 87.7 s | 1,670 | 58.6 ms | 105.3 / 404.9 ms | 1,669 / 0 |
| `baseline-3r` run3 | 87.2 s | 1,655 | 71.0 ms | 123.8 / 729.7 ms | 1,654 / 0 |


## 5. Takeaways & Bottlenecks
- **Cache-aside keeps `charger-data-service` flat:** Redis handles most charger reads across every profile, keeping `p(95)` around `51–55 ms` even at 515 max VUs.
- **`live-updates-service` overhead stays low:** Snapshot `p(95)` stayed between `28.6–31.1 ms`, and SSE TTFB `p(95)` stayed around `39.8–43.8 ms`.
- **Where `3r` actually helped:** Under steady-state `baseline` (`n = 3`), `3r` didn't show a clear `p(95)` improvement over `1r`. Under `stress` + SSE (`n = 1` per scale), however, `user-service` tail latency was noticeably lower at `3r` (`117.7 ms` `p(95)`, `718.0 ms` max) than at `1r` (`661.2 ms` `p(95)`, `2,381.0 ms` max).
- **Noise & outliers:** Occasional `user-service` failures are rare and largely reflect favourite-toggle contention on the shared service account, while `http_req_blocked` still shows an isolated `~5.06–5.09 s` `max` connection stall. In `saturation` (`n = 1` per scale), `3r` reduced overall errors (`0.004%` / 1 vs. `0.03%` / 9) even though `user-service` `p(95)` / `max` ticked up (`116.8 / 1,762.3 ms` vs. `107.0 / 989.2 ms`).

## 6. Limitations
- **Shared service-account auth:** Using `client_credentials` introduces artificial favourite-toggle collisions and skips interactive login flows.
- **k6 SSE behavior:** Standard `http.get` blocks until timeout, so expected 15-second stream cutoffs show up in `http_req_failed`.
- **Upstream NOBIL coverage:** The push-only delta feed only covers a subset of Swedish stations; the UI separates `No live data` from `0 available now`.
- **Timing & check gaps:** `baseline` (`n = 3`) and the `3r` `saturation`/`stress` runs ran in an earlier window, while `stress-1r` ran post-revert. `kubectl` checks were taken after both `saturation-3r` and `stress-3r` rather than in between.
- **Single-VM boundary:** Because all replicas run on one VM (`m7011e-vm-12`), these results cannot show survival against VM or host loss.
- **Alternative explanations for `stress-1r` vs. `stress-3r`:** The `661.2 ms` vs. `117.7 ms` `user-service` `p(95)` difference could also be a sign of post-revert timing drift, shared-VM CPU/memory contention (`m7011e-vm-12`), Redis/TLS variance, or `user-service` not overriding the chart's `256Mi` memory limit.

## 7. Scientific Evaluation Summary
- **5.1 Question & hypothesis:** Does scaling stateless backends from `1r` to `3r` lower `p(95)` latency or failure rates under repeated `baseline` trials (`n = 3`) and paired `saturation`/`stress` checks? Expected effect: little change under `baseline`, with lower `user-service` tail latency under SSE `stress`. Success criterion: keep interactive browsing/API `p(95)` well under 1 s (and `user-service` under 1.5 s) with `0` failed `check()` assertions and transparent variance.
- **5.2 Method & harness:** Driven by `load/system-load.js` (with ramp warm-ups and jittered think times) and Argo CD GitOps rollouts/rollbacks on `argocd/apps/{charger-data,live-updates,user}-app.yaml`. Reset policy: revert `replicaCount` via PR to `main`, wait for `1/1` READY, then run post-revert checks.
- **5.3 Results:** See Section 4, backed by `load/results/` and reproducible with `load/gen-table.mjs`.
- **5.4 Conclusion:** Horizontal scaling mainly acted as a tail-latency buffer for `user-service` under the single SSE `stress` run (`n = 1`) rather than speeding up cached reads—and as noted in Section 6, single-VM replicas don't establish host-level resilience.
