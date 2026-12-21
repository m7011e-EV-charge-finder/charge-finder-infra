# Load Testing & Scalability Analysis — Phase 1 & Phase 2

## 1. Scope & Status
This report documents **Phase 1** (pre-scaling baseline) and **Phase 2** (live-updates integration, scaling, and saturation) load-testing results for Charge-Finder (`charger-data-service`, `user-service`, and `live-updates-service`) against `https://group-12-m7011e-ltu.se`.

- **Cluster Configuration (Phase 1 baseline, namespace `charge-finder`):** `charger-data-service` at 1 replica (`req 50m/64Mi`, `lim 500m/1Gi`); `user-service` at 1 replica (`req 50m/64Mi`, `lim 250m/256Mi`).
- **Observed pod usage snapshot (`kubectl top pods`, Phase 1):** `charger-data-service-56cc56f4ff-fslc2` (`2m`, `65Mi`), `user-service-86d48b4b9f-224dg` (`1m`, `59Mi`), `mongodb-0` (`8m`, `250Mi`), `redis-0` (`4m`, `23Mi`).
- **Phase 2 Additions:** Added `live-updates-service` traffic (`/api/live/availability?ids=...` snapshot polling and optional `/api/live/stream?ids=...` SSE holds), a `saturation` profile (up to 515 VUs), and controlled `1r` vs. `3r` replica comparisons (`SCALE_LABEL`).
- **Cluster Configuration (Phase 2 `3r`):** Scaled deployments to 3 replicas with the same per-pod CPU/memory requests and limits as `1r`. *(Live `kubectl top pods` snapshot during `3r` / `saturation-1r` was not captured.)*
- **Backing stores:** Shared Redis cache-aside (default TTL `3600s`, `allkeys-lru`) and MongoDB (`chargers` collection) for charger reads; Redis-backed live availability cache fed by NOBIL Real-time WebSocket deltas isolated outside the request path.

## 2. Workload & Authentication Methodology
- **Tool & Profiles:** Grafana k6 (`load/system-load.js`) executed via Docker (`grafana/k6`).
  - **Phase 1:** `baseline` (up to 30 charger VUs + 3 user VUs), `spike` (bursty ramps up to 100 charger VUs + 6 user VUs), and `stress` (sustained ramps up to 100 charger VUs + 6 user VUs).
  - **Phase 2:** `baseline` at `1r` and `3r` (48 max VUs, adding 15 `live_snapshots` VUs), `saturation` at `1r` (515 max VUs: 350 charger + 150 live snapshot + 15 user VUs), and `stress` at `3r` with `ENABLE_LIVE_STREAM=true` (161 max VUs: 100 charger + 40 live snapshot + 15 SSE stream + 6 user VUs).
- **Realistic Traffic Model:** Weighted charger reads (`/facets`, city lookups, common filters, and randomized uncached `minPower` queries), 12–15 station `SWE_*` live availability snapshot batches matching frontend page behavior, optional 15-second SSE stream holds, jittered think times, and authenticated `user-service` cycles (`GET /me`, `/vehicles`, `/favourites`, plus `POST -> PATCH -> DELETE` vehicle cleanup and favourite add/delete toggles).
- **Auth Trade-Off (`client_credentials` vs. Human/Password Grants):** Uses a single `k6-load-test` Keycloak client with `client_credentials` and Direct Access Grants disabled. This preserves security posture and avoids client sprawl, while accepting a realism limit: all authenticated VUs share a service-account subject (`service-account-k6-load-test`) rather than distinct human sessions.
- **Artifact Hygiene:** Raw tokens are redacted (`token: "[REDACTED]"`) in saved JSON summaries before archiving.
- **Summaries:**
  - Phase 1: `load/results/phase1-{baseline,spike,stress}-summary.json`
  - Phase 2: `load/results/phase2-{baseline-1r,baseline-3r,saturation-1r,stress-3r}-summary.json`
  - **Table reproduction:** `node load/gen-table.mjs load/results/phase2-{baseline-1r,baseline-3r,saturation-1r,stress-3r}-summary.json` (run with no arguments for Phase 1 defaults).

## 3. Phase 1 Quantitative Results (Pre-Scaling Baseline)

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

## 4. Phase 2 Quantitative Results (Live Updates, Scaling & Saturation)

| Metric | Baseline (`1r`) | Baseline (`3r`) | Saturation (`1r`) | Stress (`3r` + SSE) |
| --- | --- | --- | --- | --- |
| Duration | 86.9 s | 87.4 s | 147.9 s | 110.1 s |
| Max VUs | 48 | 48 | 515 | 161 |
| Total requests (rate) | 1,679 (19.3 req/s) | 1,655 (18.9 req/s) | 28,478 (192.6 req/s) | 6,267 (56.9 req/s) |
| Overall error rate | 0% (0/1,679) | 0% (0/1,655) | 0.03% (9/28,478) | 1.45% (91/6,267)* |
| Overall `p(95)` / `max` | 54.5 ms / 518.4 ms | 54.7 ms / 375.5 ms | 52.2 ms / 989.2 ms | 52.3 ms / 15,001.8 ms* |
| Charger `p(95)` / `max` | 53.3 ms / 122.1 ms | 53.6 ms / 208.0 ms | 52.0 ms / 192.2 ms | 51.5 ms / 125.6 ms |
| Charger error rate | 0% (0/947) | 0% (0/930) | 0% (0/19,636) | 0% (0/3,994) |
| Redis hits / Mongo misses | 856 / 91 (9.6% miss) | 848 / 82 (8.8% miss) | 18,329 / 1,307 (6.7% miss) | 3,840 / 154 (3.9% miss) |
| User service `p(95)` / `max` | 128.6 ms / 518.4 ms | 98.9 ms / 375.5 ms | 107.0 ms / 989.2 ms | 95.3 ms / 428.5 ms |
| User service error rate | 0% (0/429) | 0% (0/432) | 0.24% (9/3,732) | 0.09% (1/1,074) |
| Vehicle CRUD (`POST`/`PATCH`/`DELETE`) | 21/21/21 | 18/18/18 | 186/186/186 | 55/55/55 |
| Favourite cycles (add/delete) | 15/15 | 12/12 | 141/141 | 42/42 |
| Live availability `p(95)` / `max` | 29.8 ms / 34.1 ms | 29.1 ms / 31.9 ms | 29.5 ms / 49.6 ms | 28.6 ms / 35.2 ms |
| Live availability error rate | 0% (0/302) | 0% (0/292) | 0% (0/5,109) | 0% (0/1,108) |
| Live stations returned (rate) | 2,384 (27.4/s) | 2,224 (25.5/s) | 41,324 (279.5/s) | 8,976 (81.5/s) |
| Live stream TTFB `p(95)` / `max` | — | — | — | 36.8 ms / 39.5 ms |
| Max `http_req_blocked` | 5099.5 ms | 5069.0 ms | 5064.6 ms | 5063.8 ms |

*\*In `Stress (3r + SSE)`, 90 of the 91 `http_req_failed` entries and the `15,001.8 ms` overall max duration are intentional 15-second client-side cutoffs from `liveStreams()` holding open SSE connections in stock k6 (excluding those, `expected_response:true` `p(95)` was `51.5 ms` and `max` was `428.5 ms`). `live_stream_ttfb` (`36.8 ms` `p(95)`) only reflects this SSE-enabled run.*

## 5. Observations & Bottleneck Analysis
- **Cache-aside keeps `charger-data-service` flat up to 515 VUs:** Across both phases, Redis absorbed ~87–96% of charger reads. Even in `saturation-1r` at **192.6 req/s (515 max VUs)** on 1 replica, `charger-data-service` held `52.0 ms` `p(95)` with **0% errors** (`0/19,636`).
- **`live-updates-service` adds minimal overhead:** Snapshot reads (`/api/live/availability`) stayed tightly bounded at `28.6–29.8 ms` `p(95)` with **0% errors** across all four Phase 2 runs, including 5,109 snapshot calls in `saturation-1r`. Under 15 concurrent SSE streams (`stress-3r`), `live_stream_ttfb` remained `36.8 ms` `p(95)` (`39.5 ms` max).
- **Scaling effect (`1r` vs. `3r`):** Because `charger-data-service` and `live-updates-service` did not hit a CPU or concurrency knee even at 1 replica, their `p(95)` remained virtually identical between `1r` and `3r`. The clearest improvement at `3r` appeared on `user-service` tail latency: `baseline` `p(95)` dropped from `128.6 ms` (`518.4 ms` max) at `1r` to `98.9 ms` (`375.5 ms` max) at `3r`, and `stress-3r` held `95.3 ms` `p(95)`.
- **Shared-account contention in `user-service`:** `user-service` recorded `9` failed HTTP requests in `saturation-1r` (`0.24%`) and `1` in `stress-3r` (`0.09%`), while **100% of k6 `check()` assertions passed** across all runs. Because all VUs share one `client_credentials` account and toggle the same two `FAVOURITE_IDS`, concurrent add/delete calls occasionally collide and return `409 Conflict` or `404 Not Found`—expected outcomes accepted by the test checks, though counted by k6's default `http_req_failed` metric.
- **Constant ~5.07 s `http_req_blocked` outlier:** Across every Phase 1 and Phase 2 run, `http_req_blocked` stayed near zero at `p(95)` (`<= 1.58 ms` in Phase 1, `<= 0.002 ms` in Phase 2) while `max` remained pinned near `5.06–5.10 s`, indicating an isolated initial DNS/TCP/TLS connection stall rather than sustained server queuing.

## 6. Threats to Validity, Upstream Limitations & Data Hygiene
- **Identity & session realism:** Authenticated requests use a single `client_credentials` service account rather than distinct human sessions, which introduces artificial favourite-toggle collisions under high VU concurrency and does not exercise Keycloak login screens or multi-tenant row contention.
- **Stock k6 SSE measurement limitation:** Standard k6 `http.get` blocks until a client-side `timeout` rather than streaming events asynchronously; `liveStreams()` therefore validates connection establishment (`live_stream_ttfb`) and concurrent open-socket hold behavior, while intentional 15s cutoffs appear in aggregate `http_req_failed`.
- **Upstream NOBIL Real-time coverage (non-bug):** Separate stream diagnostics confirmed that `SWE_*` IDs match verbatim between `/api/chargers` and `/api/live/stream` and that the ingestion/SSE pipeline is healthy. However, NOBIL Real-time is a push-only delta feed (no initial full-network snapshot) with opt-in per-operator OCPI coverage, so only a small subset of Swedish catalog stations emit live updates in any given window. The frontend explicitly distinguishes `No live data` (cache miss) from `0 available now` to reflect this upstream constraint accurately.
- **Artifact integrity:** Archived k6 summaries are validated as single-JSON documents with bearer tokens redacted prior to storage.
