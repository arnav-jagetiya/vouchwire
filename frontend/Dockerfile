# Development image: containerized Vite dev server (HMR + API proxy).
# Selected via the "dev" compose profile: docker compose --profile dev up frontend-dev
# Expects repository-root build context (`context: .`, `dockerfile: frontend/Dockerfile`).
FROM node:24-bookworm-slim AS dev
WORKDIR /app/frontend
RUN chown -R node:node /app
COPY --chown=node:node frontend/package.json frontend/package-lock.json ./
USER node
RUN npm ci
COPY --chown=node:node scripts/generate-evidence-manifest.mjs scripts/generate-evidence-manifest.d.mts /app/scripts/
COPY --chown=node:node docs/quality/evidence-manifest.source.json /app/docs/quality/evidence-manifest.source.json
COPY --chown=node:node docs/quality/verification.md /app/docs/quality/verification.md
COPY --chown=node:node docs/architecture/adr/README.md /app/docs/architecture/adr/README.md
COPY --chown=node:node docs/security/threat-model.md /app/docs/security/threat-model.md
COPY --chown=node:node backend/api/src/main/resources/db/migration /app/backend/api/src/main/resources/db/migration
COPY --chown=node:node .github/workflows/ci.yml /app/.github/workflows/ci.yml
COPY --chown=node:node frontend/ .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# Build stage: static production bundle with the locked toolchain and explicit provenance args.
FROM node:24-bookworm-slim AS build
WORKDIR /app/frontend
ARG VOUCHWIRE_GIT_SHA=""
ARG VOUCHWIRE_GIT_COMMIT_ISO=""
ARG VOUCHWIRE_GIT_DIRTY=""
ENV VOUCHWIRE_GIT_SHA=${VOUCHWIRE_GIT_SHA} \
    VOUCHWIRE_GIT_COMMIT_ISO=${VOUCHWIRE_GIT_COMMIT_ISO} \
    VOUCHWIRE_GIT_DIRTY=${VOUCHWIRE_GIT_DIRTY} \
    VOUCHWIRE_BUILD_MODE=docker-build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY scripts/generate-evidence-manifest.mjs scripts/generate-evidence-manifest.d.mts /app/scripts/
COPY docs/quality/evidence-manifest.source.json /app/docs/quality/evidence-manifest.source.json
COPY docs/quality/verification.md /app/docs/quality/verification.md
COPY docs/architecture/adr/README.md /app/docs/architecture/adr/README.md
COPY docs/security/threat-model.md /app/docs/security/threat-model.md
COPY backend/api/src/main/resources/db/migration /app/backend/api/src/main/resources/db/migration
COPY .github/workflows/ci.yml /app/.github/workflows/ci.yml
COPY frontend/ .
RUN npm run build

# Production image: unprivileged nginx (non-root) serves only the built assets and
# proxies /api and /actuator to the backend (see nginx.conf). Listens on 8080.
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY frontend/nginx.conf /etc/nginx/nginx.conf
COPY frontend/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
