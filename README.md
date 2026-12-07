# Charge Finder — Infrastructure (`charge-finder-infra`)

Kubernetes (K3s), Helm charts, and Argo CD GitOps configuration for the **Charge Finder** EV charging station web application (M7011E).

## Live Endpoints

- **Frontend:** `[https://group-12-m7011e-ltu.se/](https://group-12-m7011e-ltu.se/)`
- **Charger Data API:** `[https://group-12-m7011e-ltu.se/api/chargers](https://group-12-m7011e-ltu.se/api/chargers)`
- **User API (Planned):** `[https://group-12-m7011e-ltu.se/api/users](https://group-12-m7011e-ltu.se/api/users)`
- **Keycloak Auth:** `[https://group-12-m7011e-ltu.se/auth](https://group-12-m7011e-ltu.se/auth)`

HTTPS is terminated at the **Traefik** Ingress using **cert-manager** with the `letsencrypt-prod` `ClusterIssuer` (`charge-finder-tls` secret) and automatic renewal.

## Architecture

```mermaid
flowchart LR
    Client["Client<br/>(Web Browser)"]

    subgraph K8s["Kubernetes Cluster (namespace: charge-finder)"]
        Ingress["Traefik Ingress<br/>TLS via cert-manager (Let's Encrypt Prod)<br/>Path routing: /, /auth, /api/users, /api/chargers, /ws"]

        %% Deployed Services
        Keycloak["Keycloak<br/>Identity & Auth (OIDC)"]
        Frontend["Frontend<br/>React SPA (Nginx)"]
        ChargerSvc["Charger Data Microservice<br/>Node.js (NOBIL stub deployed)"]

        %% Planned Services
        UserSvc["User Microservice (Planned)<br/>Profiles, Vehicles & Favourites"]
        LiveSvc["Live Updates Microservice (Planned / Grade 4)<br/>Real-time Availability"]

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

    class Frontend,ChargerSvc deployed
    class Keycloak auth
    class UserSvc,LiveSvc planned
    class KeycloakDB,UserDB,ChargerDB,Redis db
    class NobilAPI,EnovaWS external
```

- **Solid arrows (`-->`)**: Synchronous HTTP / database calls (including JWT/JWKS verification).
- **Dashed arrows (`-.->`)**: Asynchronous WebSocket streams.
- **Solid vs. dashed borders**: Solid = currently deployed in K3s; dashed = planned.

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

All cluster resources in the `charge-finder` namespace are reconciled automatically from `main` via `argocd/root-app.yaml`. Service CI workflows build and push container images to GHCR and update the `image.tag` parameter in `argocd/apps/`, triggering an automatic Argo CD sync.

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
