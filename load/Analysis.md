# Load Testing & Scalability Analysis — Phase 1 (Pre-Scaling)

## 1. Scope & Status
This report documents **Phase 1** load-testing results for Charge-Finder (`charger-data-service` and `user-service`) against `https://group-12-m7011e-ltu.se`. Phase 1 establishes baseline, spike, and stress behavior prior to horizontal/vertical scaling experiments (Phase 2).

- **Cluster Configuration (Phase 1 baseline, namespace `charge-finder`):** `charger-data-service` at 1 replica (`req 50m/64Mi`, `lim 500m/1Gi`); `user-service` at 1 replica (`req 50m/64Mi`, `lim 250m/256Mi`).
- **Observed pod usage snapshot (`kubectl top pods`):** `charger-data-service-56cc56f4ff-fslc2` (`2m`, `65Mi`), `user-service-86d48b4b9f-224dg` (`1m`, `59Mi`), `mongodb-0` (`8m`, `250Mi`), `redis-0` (`4m`, `23Mi`).
- **Backing stores:** Shared Redis cache-aside (default TTL `3600s`, `allkeys-lru`) and MongoDB (`chargers` collection) for charger reads; external NOBIL sync isolated outside the request path.

## 2. Workload & Authentication Methodology
- **Tool & Profiles:** Grafana k6 (`load/system-load.js`) running `baseline` (ramp up to 30 charger VUs + 3 user VUs), `spike` (bursty ramps up to 100 charger VUs + 6 user VUs), and `stress` (sustained ramps up to 100 charger VUs + 6 user VUs).
- **Realistic Traffic Model:** Weighted charger reads (`/facets`, city lookups, common filters, and randomized uncached `minPower` queries), jittered think times, and authenticated `user-service` cycles (`GET /me`, `/vehicles`, `/favourites`, plus `POST -> PATCH -> DELETE` vehicle cleanup and favourite add/delete toggles).
- **Auth Trade-Off (`client_credentials` vs. Human/Password Grants):** Uses a single `k6-load-test` Keycloak client with `client_credentials` and Direct Access Grants disabled. This preserves security posture and avoids client sprawl, while accepting a key realism limit: all authenticated VUs share a service-account subject (`service-account-k6-load-test`) rather than distinct human sessions.
- **Artifact Hygiene:** Raw tokens are redacted (`token: "[REDACTED]"`) in saved JSON summaries before archiving.
- **Summaries:** load/results/phase1-{baseline,spike,stress}-summary.json

## 3. Quantitative Results (Baseline vs. Spike vs. Stress)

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

## 4. Observations & Bottleneck Clues
- **Cache-aside shields `charger-data-service`:** Redis absorbed ~87–92% of source-recorded charger reads, keeping `p(95)` tightly bounded (`53.0–55.8 ms`) up to 106 max VUs.
- **No saturation knee hit yet:** All configured thresholds passed; `user-service` `p(95)` peaked in `baseline` (`85.3 ms`) before settling to `65.8 ms` in `spike` and `59.3 ms` in `stress`, indicating run-to-run tail noise rather than monotonic saturation.
- **Isolated transient failure in `spike`:** `user-service` recorded 1 failed HTTP request (`0.12%` service, `0.03%` overall) with 0 check failures, consistent with a transient edge/ingress hiccup rather than a systemic breakdown.
- **Constant blocked-time tail:** `http_req_blocked` max remained near `5.07–5.09 s` across all three runs while `p(95)` stayed `<= 1.58 ms`, pointing to an isolated connection/TLS/pool stall rather than sustained VU queuing.

## 5. Threats to Validity & Data Hygiene Notes
- **Identity & session realism:** Authenticated requests use a single `client_credentials` service account rather than distinct human sessions, so multi-tenant row contention, login flows, and WebSocket live updates are not exercised in Phase 1.
- **Artifact integrity:** Archived k6 summaries are validated as single-JSON documents with bearer tokens redacted prior to storage.

## 6. Phase 2 Plan (Grade 5 Scaling Evidence)
- **Saturation & scaling runs:** Execute higher-intensity profiles across controlled replica counts and CPU/memory limits, pairing each run with pod resource snapshots (`kubectl top`).
- **Tail-latency & failure triage:** Correlate `user-service` and ingress logs across runs to isolate transient request failures and connection-blocking outliers.
