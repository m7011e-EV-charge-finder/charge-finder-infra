# Charge Finder — Infrastructure (`charge-finder-infra`)

Kubernetes (K3s), Helm charts, and Argo CD GitOps configuration for the **Charge Finder** EV charging station web application (M7011E), plus k6 load-testing scripts and scalability analysis.

## Live Endpoints

- **Frontend:** https://group-12-m7011e-ltu.se/
- **Charger Data API:** https://group-12-m7011e-ltu.se/api/chargers
- **Charger Data API Docs (Swagger UI):** https://group-12-m7011e-ltu.se/api/chargers/docs
- **User API:** https://group-12-m7011e-ltu.se/api/users
- **User API Docs (Swagger UI):** https://group-12-m7011e-ltu.se/api/users/docs
- **Live Updates API:** https://group-12-m7011e-ltu.se/api/live/availability
- **Live Updates Stream (SSE):** https://group-12-m7011e-ltu.se/api/live/stream
- **Live Updates API Docs (Swagger UI):** https://group-12-m7011e-ltu.se/api/live/docs
- **Keycloak Auth:** https://group-12-m7011e-ltu.se/auth

## Architecture

```mermaid
flowchart LR
    Client["Client<br/>(Web Browser)"]

    subgraph K8s["Kubernetes Cluster (namespace: charge-finder)"]
        Ingress["Traefik Ingress<br/>TLS via cert-manager (Let's Encrypt Prod)<br/>Path routing: /, /auth, /api/users, /api/chargers, /api/live"]

        %% Deployed Services
        Keycloak["Keycloak<br/>Identity & Auth (OIDC)"]
        Frontend["Frontend<br/>React SPA (Nginx)"]
        ChargerSvc["Charger Data Microservice<br/>Node.js (NOBIL sync + Redis/MongoDB)"]
        UserSvc["User Microservice<br/>Profiles, Vehicles & Favourites"]
        LiveSvc["Live Updates Microservice<br/>NOBIL Real-time WS + Redis Pub/Sub + SSE"]

        %% StatefulSets / Data Stores
        KeycloakDB[("Keycloak DB<br/>PostgreSQL")]
        UserDB[("User DB<br/>PostgreSQL")]
        ChargerDB[("Charger DB<br/>MongoDB")]
        Redis[("Redis Cache & Pub/Sub")]

        %% Ingress routing
        Ingress -- "/auth" --> Keycloak
        Ingress -- "/" --> Frontend
        Ingress -- "/api/users" --> UserSvc
        Ingress -- "/api/chargers" --> ChargerSvc
        Ingress -- "/api/live" --> LiveSvc

        %% Auth & Data connections
        UserSvc -- "JWKS / JWT verify" --> Keycloak
        Keycloak --> KeycloakDB
        UserSvc --> UserDB
        ChargerSvc --> ChargerDB
        ChargerSvc --> Redis
        LiveSvc --> Redis
    end

    subgraph Mon["Kubernetes Cluster (namespace: monitoring)"]
        PromGrafana["kube-prometheus-stack<br/>Prometheus & Grafana (port-forward)"]
    end

    %% External Services
    NobilREST["NOBIL REST API<br/>(External)"]
    NobilRT["NOBIL Real-time WebSocket<br/>(External)"]

    Client -- "HTTPS / SSE" --> Ingress
    ChargerSvc -- "HTTPS" --> NobilREST
    LiveSvc -. "WSS (push deltas)" .-> NobilRT
    PromGrafana -. "metrics scrape" .-> K8s

    NobilRT ~~~ Spacer[" "]
    style Spacer fill:none,stroke:none

    %% Styling
    classDef deployed fill:#6d4c7d,stroke:#333,stroke-width:2px,color:#fff
    classDef auth fill:#e06666,stroke:#333,stroke-width:2px,color:#fff
    classDef db fill:#9fc5e8,stroke:#333,color:#000
    classDef external fill:#f1c232,stroke:#333,color:#000
    classDef monitoring fill:#45818e,stroke:#333,stroke-width:2px,color:#fff

    class Frontend,ChargerSvc,UserSvc,LiveSvc deployed
    class Keycloak auth
    class KeycloakDB,UserDB,ChargerDB,Redis db
    class NobilREST,NobilRT external
    class PromGrafana monitoring
```

- **Solid arrows (`-->`)**: Synchronous HTTP / SSE / database calls (including JWT/JWKS verification).
- **Dashed arrows (`-.->`)**: Asynchronous upstream WebSocket delta ingestion or Prometheus metric scraping.

### C4 Model Mapping

- **Level 1 — System Context:** End users browse stations over HTTPS and subscribe to SSE live updates; external integrations include NOBIL REST (catalog metadata), NOBIL Real-time WebSocket (push-only availability deltas), and OpenStreetMap / Nominatim (client-side tiles and reverse geocoding).
- **Level 2 — Container View:** Represented by the components inside the charge-finder Kubernetes namespace: Traefik Ingress, Frontend (React SPA on Nginx), Charger Data Microservice, User Microservice, Live Updates Microservice, Keycloak (OIDC), MongoDB, Redis (cache-aside + Pub/Sub), and PostgreSQL (Keycloak and User databases).
- **Level 3 — Component Views:**

  - **Charger Data Microservice:** Express routes, cache-aside orchestration, 12-hour NOBIL metadata sync, MongoDB indexes, and Swagger UI.

  - **User Microservice:** Express routes, Keycloak JWKS verification, ownership-scoped Drizzle queries, and cascading deletes.

  - **Live Updates Microservice:** src/app.js (REST + SSE), src/services/aggregator.js (per-EVSE rollup), src/services/broadcaster.js (SSE fan-out + 25s heartbeats), src/services/nobilStream.js (token fetch + WSS reconnect/ping), and src/db/redis.js (live:station:<id> cache + Pub/Sub).

## TLS & Certificate Management

All external traffic to `group-12-m7011e-ltu.se` is encrypted via HTTPS terminated at the **Traefik** Ingress (`charts/cluster-infra/templates/ingress.yaml` and `charts/cluster-infra/values.yaml`):

- **Issuer:** `cert-manager` is configured via the Ingress annotation `cert-manager.io/cluster-issuer: letsencrypt-prod`.
- **Certificate storage:** The issued Let's Encrypt certificate and private key are stored in the `charge-finder-tls` Kubernetes `Secret` in the `charge-finder` namespace.
- **Automatic renewal:** `cert-manager` monitors certificate expiration and automatically renews `charge-finder-tls` via ACME before expiry without manual intervention or pod restarts.

## Privacy, GDPR & Ethical Considerations

- **Data Minimization:** Browsing and filtering EV charging stations works without creating an account or logging in. The Charger Data database stores only public station metadata from NOBIL—no user location history, search logs, or personal identifiers are persisted. When using the Find me feature, the browser reverse-geocodes coordinates client-side via OpenStreetMap Nominatim and sends only the resolved city name (e.g., Luleå) to /api/chargers. For signed-in users, user-service stores only the opaque Keycloak sub identifier along with preferences, vehicles, and favourite station IDs (no email, name, or password in PostgreSQL).
- **User Consent:** Location access is strictly opt-in via the browser's native `navigator.geolocation.getCurrentPosition` permission prompt when the user explicitly clicks **Find me**. Authentication via Keycloak (OIDC with PKCE `S256`) is optional for browsing and only initiated when the user clicks **Sign in**.
- **Right to Deletion of Account and Data:** Supports Delete my data (DELETE /api/users/me) and Delete my account (data deletion followed by Keycloak delete_account).
- **Upstream Coverage Note:** NOBIL Real-time is a push-only delta feed with opt-in per-operator coverage, so many stations lack recent live events; the UI separates No live data from 0 available now.
- **Ethical & Societal Considerations:** Keeping core charger discovery accessible without mandatory registration avoids unnecessary tracking and lowers barriers for EV drivers. Surfacing station access attributes (isCompanyOnly, open24h, connector types, and payment methods) helps drivers avoid arriving at restricted or incompatible stations, reducing range anxiety and wasted trips.

## Repository Structure

```text
argocd/
  root-app.yaml          # App-of-Apps entry point (syncs argocd/apps/)
  apps/                  # Argo CD Application manifests (auto-sync + prune + selfHeal)
    monitoring-app.yaml  # kube-prometheus-stack (Prometheus + Grafana, no Ingress)
charts/
  charge-finder-service/ # Reusable Helm chart for frontend & backend microservices
  cluster-infra/         # Shared ConfigMap (charge-finder-config) and Traefik Ingress
  keycloak/              # Keycloak 26 Deployment & Service
  keycloak-postgresql/   # Dedicated PostgreSQL StatefulSet for Keycloak
  mongodb/               # MongoDB 7 StatefulSet (EV charger data)
  postgresql/            # PostgreSQL 16 StatefulSet (user profiles, vehicles, favourites)
  redis/                 # Redis 8 StatefulSet (API cache, live cache & Pub/Sub)
load/
  system-load.js         # k6 Phase 1 & Phase 2 load/saturation/SSE script
  gen-table.mjs          # Markdown summary table generator
  Analysis.md            # Phase 1 & Phase 2 scalability report
  results/               # Redacted k6 summary JSON artifacts
local/
  docker-compose.yml     # Local development stack (MongoDB, Redis, PostgreSQL, Keycloak)
```

## Monitoring (Argo CD + `port-forward`)

Cluster and workload observability is managed via GitOps using `argocd/apps/monitoring-app.yaml` (`kube-prometheus-stack` in the `monitoring` namespace, with Alertmanager and control-plane scrapers disabled for a lean K3s footprint). Grafana is intentionally kept off the public Ingress and uses `grafana-admin-credentials` (`admin.existingSecret`).

```bash
kubectl --kubeconfig ~/.kube/config -n argocd get app monitoring
kubectl --kubeconfig ~/.kube/config -n monitoring get pods
kubectl --kubeconfig ~/.kube/config -n monitoring port-forward svc/monitoring-grafana 3005:80
```

*(Note: verify the exact Grafana `Service` name once the release is up—`kube-prometheus-stack` often names it `monitoring-grafana`, though release naming can vary slightly depending on chart defaults.)*

## GitOps Deployment (Argo CD) & Load Testing

Cluster resources in charge-finder renew automatically from main via `argocd/root-app.yaml`, with CI opening PRs to update image.tag in `argocd/apps/`.

Run Phase 2 k6 tests via Docker (`grafana/k6`), optionally adding `-e ENABLE_LIVE_STREAM=true` to include SSE stream holds:

```bash
docker run --rm -i --user "$(id -u):$(id -g)" \
  --env-file .env \
  -e PHASE=phase2 \
  -e PROFILE=baseline \
  -e SCALE_LABEL=1r \
  -v "$(pwd)/load:/load" \
  grafana/k6 run /load/system-load.js
```

- Env file is for specifying keycloak client id and client secret for the created load-test keycloak client. It requires auth for maintaining high security.

- PHASE value can be changed between phase1 and phase2. 

- PROFILE can be changed between baseline, spike and stress for phase1 and baseline, saturation and stress for phase2. 

- SCALE_LABEL can be changed between 1r and 3r (1 or 3 replicas). Only for phase2.


> **Secrets:** Database, Redis, Keycloak, and NOBIL API credentials are stored as Kubernetes `Secret` objects in the `charge-finder` namespace and are never committed to Git.

## Local Development

Start the local databases and Keycloak instance:

```bash
docker compose -f local/docker-compose.yml up -d
```

Stop the local stack:

```bash
docker compose -f local/docker-compose.yml down
```
