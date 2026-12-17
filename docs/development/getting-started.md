# Local development

## Prerequisites

| Tool                | Supported baseline                                                          |
| ------------------- | --------------------------------------------------------------------------- |
| Docker + Compose v2 | Current stable; required for the complete environment and integration tests |
| Java                | 21                                                                          |
| Maven               | 3.9+                                                                        |
| Node.js             | 22.12+ (Node 24 is also supported)                                          |
| npm                 | 10+                                                                         |
| Playwright browsers | Chromium + WebKit via `npx playwright install chromium webkit` (one-time, for end-to-end tests) |

## Configure the environment

Copy `.env.example` to `.env` and set a unique, local-only `POSTGRES_PASSWORD`. `.env` is ignored and must never be committed. No production credential belongs in this file.

| Variable            | Purpose                                                   |
| ------------------- | --------------------------------------------------------- |
| `POSTGRES_DB`       | Local database name; example default `vouchwire` (PostgreSQL schema remains `nexora` per `ADR-0008`) |
| `POSTGRES_USER`     | Local database user; example default `vouchwire`          |
| `POSTGRES_PASSWORD` | Required local-only database password; no committed value |
| `API_PORT`          | Host API port; example default `8080`                     |
| `WEB_PORT`          | Host port of the production frontend container; example default `5173` |
| `WEB_DEV_PORT`      | Host port of the Compose Vite dev server (`dev` profile); example default `5174` |
| `POSTGRES_PORT`     | Host PostgreSQL port; example default `5432`              |
| `VITE_API_PROXY_TARGET` | API origin for Vite dev/preview proxies; default `http://localhost:8080` |

The API and worker read `DATABASE_URL`, `DATABASE_USERNAME`, and `DATABASE_PASSWORD` at runtime. Compose supplies these from the values above. Never log environment files or command output containing secrets.

## Start and stop with Docker

```bash
docker compose --env-file .env up --build -d
docker compose --env-file .env ps
```

- Web: http://localhost:5173 — the production nginx container serves the built SPA and proxies `/api/v1` to the API; with `--profile dev`, the Vite dev server runs in its own container on `${WEB_DEV_PORT:-5174}`
- API readiness: http://localhost:8080/actuator/health/readiness
- API liveness: http://localhost:8080/actuator/health/liveness

The Compose API healthcheck gates reported service health. The worker intentionally has no HTTP listener. Inspect logs without exposing environment variables:

```bash
docker compose logs api
docker compose logs delivery-worker
docker compose logs frontend
```

Stop while retaining PostgreSQL data:

```bash
docker compose down
```

To destroy the local database volume permanently:

```bash
docker compose down -v
```

## Host-based backend

Start PostgreSQL and export `DATABASE_URL`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`, then run:

```bash
mvn -f backend/pom.xml -pl api -am spring-boot:run
mvn -f backend/pom.xml -pl delivery-worker -am spring-boot:run
```

Use separate terminals. Flyway applies pending migrations during startup (`V1`–`V13`). Browser-session cookies require HTTPS by default; Compose runs the API with `SPRING_PROFILES_ACTIVE=local`, which relaxes the cookie `Secure` flag for plain-http development. For the synthetic *Meridian Commerce Sandbox*, see [Isolated demo environment](demo-guide.md).

## Host-based frontend

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

Vite listens on port 5173 and proxies `/api` and `/actuator` to `http://localhost:8080`. Set `VITE_API_PROXY_TARGET` to another origin when `API_PORT` is overridden in `.env` (for example `http://localhost:18080`). `npm run preview` (port 4173) uses the same proxy and is what the end-to-end suite exercises. The Compose default stack instead runs the built frontend behind the production nginx container (headers + `/api/v1` proxy, per `frontend/Dockerfile`), and `docker compose --profile dev` adds a containerized Vite dev server on `${WEB_DEV_PORT:-5174}`.

## Quality checks

```bash
mvn -B -ntp -f backend/pom.xml clean verify
npm --prefix frontend run check
docker compose --env-file .env config --quiet
```

Backend `verify` includes unit tests, Testcontainers PostgreSQL integration tests, Spotless formatting checks, and Maven Enforcer rules. Frontend `check` includes Prettier, ESLint, TypeScript, Vitest (including accessibility checks), and a production build. `npm --prefix frontend run audit` performs the dependency audit separately so its result remains visible.

## Browser end-to-end tests

Playwright runs against the Vite **preview** build (port 4173), which proxies `/api` to the running stack; set `E2E_BASE_URL` (for example `http://localhost:5173`) to exercise the production nginx frontend instead. Start Compose (or a host API) first, then:

```bash
npm --prefix frontend ci
npx --prefix frontend playwright install chromium webkit   # one-time
docker compose --env-file .env up -d --build
npm --prefix frontend run test:e2e
```

Set `VITE_API_PROXY_TARGET` to the API origin when it differs from `http://localhost:8080` (e.g. `http://localhost:18080` with the local `.env` overrides). Suites: `e2e/core-flow.spec.ts` (lifecycle, tenant isolation, accessible error surfaces) and `e2e/accessibility.spec.ts` (axe-core on public and protected routes, theme control, mobile navigation). Tests create accounts with an `e2e` prefix and unique suffixes; clean them afterwards without touching other data:

```bash
docker compose exec -T postgres psql -U "${POSTGRES_USER:-vouchwire}" -d "${POSTGRES_DB:-vouchwire}" \
  -c "DELETE FROM nexora.user_account WHERE username LIKE 'e2e%' OR username LIKE 'probe%';"
```

Formatting fixes:

```bash
mvn -f backend/pom.xml spotless:apply
npm --prefix frontend run format
```

## Troubleshooting

- **Database authentication failed:** recreate the local Compose environment after changing PostgreSQL credentials; the existing volume retains its original initialization.
- **Integration tests cannot find Docker:** start Docker Desktop and ensure the current user can access the Docker engine.
- **Port already allocated:** change `WEB_PORT`, `API_PORT`, or `POSTGRES_PORT` in `.env`.
- **Frontend reports API unavailable:** check `/actuator/health/readiness`; the UI does not simulate a healthy response.
