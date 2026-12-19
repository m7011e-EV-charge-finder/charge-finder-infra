# Charge Finder — Infrastructure (`charge-finder-infra`)

Kubernetes (K3s), Helm charts, and Argo CD GitOps configuration for the **Charge Finder** EV charging station web application (M7011E).

## Live Endpoints

- **Frontend:** https://group-12-m7011e-ltu.se/
- **Charger Data API:** https://group-12-m7011e-ltu.se/api/chargers
- **Charger Data API Docs (Swagger UI):** https://group-12-m7011e-ltu.se/api/chargers/docs
- **User API:** https://group-12-m7011e-ltu.se/api/users
- **User API Docs (Swagger UI):** https://group-12-m7011e-ltu.se/api/users/docs
- **Keycloak Auth:** https://group-12-m7011e-ltu.se/auth

## Architecture

```mermaid
flowchart LR
    Client["Client<br/>(Web Browser)"]

    subgraph K8s["Kubernetes Cluster (namespace: charge-finder)"]
        Ingress["Traefik Ingress<br/>TLS via cert-manager (Let's Encrypt Prod)<br/>Path routing: /, /auth, /api/users, /api/chargers, /ws"]

        %% Deployed Services
        Keycloak["Keycloak<br/>Identity & Auth (OIDC)"]
        Frontend["Frontend<br/>React SPA (Nginx)"]
        ChargerSvc["Charger Data Microservice<br/>Node.js (NOBIL sync + Redis/MongoDB)"]
        UserSvc["User Microservice<br/>Profiles, Vehicles & Favourites"]

        %% Planned Services
        LiveSvc["Live Updates Microservice (Planned / Advanced feature)<br/>Real-time Availability"]

        %% StatefulSets / Data Stores
        KeycloakDB[("Keycloak DB<br/>PostgreSQL")]
        UserDB[("User DB<br/>PostgreSQL")]
        ChargerDB[("Charger DB<br/>MongoDB")]
        Redis[("Redis Cache")]

        %% Ingress routing (Solid = Sync HTTP, Dashed = Async WebSocket)
        Ingress -- "/auth" --> Keycloak
        Ingress -- "/" --> Frontend
        Ingress -- "/api/users" --> UserSvc
        Ingress -- "/api/chargers" --> ChargerSvc
        Ingress -. "/ws" .-> LiveSvc

        %% Auth & Data connections
        UserSvc -- "JWKS / JWT verify" --> Keycloak
        Keycloak --> KeycloakDB
        UserSvc --> UserDB
        ChargerSvc --> ChargerDB
        ChargerSvc --> Redis
        LiveSvc --> Redis
    end

    %% External Services
    NobilAPI["NOBIL REST API<br/>(External)"]
    EnovaWS["Enova WebSocket<br/>(External)"]

    Client -- "HTTPS" --> Ingress
    Client -. "WSS" .-> Ingress
    ChargerSvc -- "HTTPS" --> NobilAPI
    LiveSvc -. "WSS" .-> EnovaWS

    EnovaWS ~~~ Spacer[" "]
    style Spacer fill:none,stroke:none

    %% Styling (Solid border = Deployed, Dashed border = Planned)
    classDef deployed fill:#6d4c7d,stroke:#333,stroke-width:2px,color:#fff
    classDef auth fill:#e06666,stroke:#333,stroke-width:2px,color:#fff
    classDef planned fill:#6d4c7d,stroke:#333,stroke-width:2px,stroke-dasharray: 5 5,color:#fff,opacity:0.8
    classDef db fill:#9fc5e8,stroke:#333,color:#000
    classDef external fill:#f1c232,stroke:#333,color:#000

    class Frontend,ChargerSvc,UserSvc deployed
    class Keycloak auth
    class LiveSvc planned
    class KeycloakDB,UserDB,ChargerDB,Redis db
    class NobilAPI,EnovaWS external
```

- **Solid arrows (`-->`)**: Synchronous HTTP / database calls (including JWT/JWKS verification).
- **Dashed arrows (`-.->`)**: Asynchronous WebSocket streams.
- **Solid vs. dashed borders**: Solid = currently deployed in K3s; dashed = planned.

### C4 Model Mapping

- **Level 1 — System Context:** Shows the end user's browser interacting with the Charge Finder system over HTTPS/WSS, and the system integrating with external data providers (NOBIL REST API for Swedish station metadata and Enova WebSocket for planned live availability) and OpenStreetMap / Nominatim (client-side tiles and reverse geocoding).
- **Level 2 — Container View:** Represented by the components inside the charge-finder Kubernetes namespace: Traefik Ingress, Frontend (React SPA on Nginx), Charger Data Microservice (Node.js/Express), User Microservice (Node.js/Express), Keycloak (OIDC), MongoDB, Redis, PostgreSQL (dedicated instances for Keycloak and the User service), and the planned Live Updates service.
- **Level 3 — Component View (Charger Data Microservice):** Internally structured into src/app.js (Express routes, query validation, cache-aside orchestration, Swagger UI), src/services/nobil.js (NOBIL v3 payload normalization), src/services/sync.js (batched bulkWrite upsert and 12-hour background sync), src/db/mongo.js (connection and index management), and src/db/redis.js (cache reads/writes with graceful fallback).
- **Level 3 - Component View (User Microservice):** Internally structured into src/app.js (Express routes, input validation, Swagger UI), src/middleware/auth.js (Keycloak JWKS JWT verification and realm role check), src/db/postgres.js (ownership-scoped Drizzle queries and startup migrations), and src/db/schema.js (users, vehicles, and favourite_chargers with cascading deletes).

## TLS & Certificate Management

All external traffic to `group-12-m7011e-ltu.se` is encrypted via HTTPS terminated at the **Traefik** Ingress (`charts/cluster-infra/templates/ingress.yaml` and `charts/cluster-infra/values.yaml`):

- **Issuer:** `cert-manager` is configured via the Ingress annotation `cert-manager.io/cluster-issuer: letsencrypt-prod`.
- **Certificate storage:** The issued Let's Encrypt certificate and private key are stored in the `charge-finder-tls` Kubernetes `Secret` in the `charge-finder` namespace.
- **Automatic renewal:** `cert-manager` monitors certificate expiration and automatically renews `charge-finder-tls` via ACME before expiry without manual intervention or pod restarts.

## Privacy, GDPR & Ethical Considerations

- **Data Minimization:** Browsing and filtering EV charging stations works without creating an account or logging in. The Charger Data database stores only public station metadata from NOBIL—no user location history, search logs, or personal identifiers are persisted. When using the Find me feature, the browser reverse-geocodes coordinates client-side via OpenStreetMap Nominatim and sends only the resolved city name (e.g., Luleå) to /api/chargers. For signed-in users, user-service stores only the opaque Keycloak sub identifier along with preferences, vehicles, and favourite station IDs (no email, name, or password in PostgreSQL).
- **User Consent:** Location access is strictly opt-in via the browser's native `navigator.geolocation.getCurrentPosition` permission prompt when the user explicitly clicks **Find me**. Authentication via Keycloak (OIDC with PKCE `S256`) is optional for browsing and only initiated when the user clicks **Sign in**.
- **Right to Deletion of Account and Data:** Users can remove their saved preferences, vehicles, and favourites independently via Delete my data (DELETE /api/users/me, cascading in PostgreSQL), or delete both their application data and their Keycloak login via Delete my account (data deletion followed by Keycloak's delete_account action).
- **Ethical & Societal Considerations:** Keeping core charger discovery accessible without mandatory registration avoids unnecessary tracking and lowers barriers for EV drivers. Surfacing station access attributes (isCompanyOnly, open24h, connector types, and payment methods) helps drivers avoid arriving at restricted or incompatible stations, reducing range anxiety and wasted trips.

## Repository Structure

```text
argocd/
  root-app.yaml          # App-of-Apps entry point (syncs argocd/apps/)
  apps/                  # Argo CD Application manifests (auto-sync + prune + selfHeal)
charts/
  charge-finder-service/ # Reusable Helm chart for frontend & backend microservices
  cluster-infra/         # Shared ConfigMap (charge-finder-config) and Traefik Ingress
  keycloak/              # Keycloak 26 Deployment & Service
  keycloak-postgresql/   # Dedicated PostgreSQL StatefulSet for Keycloak
  mongodb/               # MongoDB 7 StatefulSet (EV charger data)
  postgresql/            # PostgreSQL 16 StatefulSet (user profiles, vehicles, favourites)
  redis/                 # Redis 8 StatefulSet (API & real-time cache)
local/
  docker-compose.yml     # Local development stack (MongoDB, Redis, PostgreSQL, Keycloak)
```

## GitOps Deployment (Argo CD)

All cluster resources in the `charge-finder` namespace are reconciled automatically from `main` via `argocd/root-app.yaml`. Service CI workflows build and push container images to GHCR and open a PR updating `image.tag` in `argocd/apps/`. Merging that PR triggers an automatic Argo CD sync.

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
