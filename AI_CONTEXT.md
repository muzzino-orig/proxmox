# AI Context Blueprint — Proxmox Control Center (v5.0 Enterprise Hardened)

## 1. Project Overview & Role
- **Project Name:** `proxmox_manager` (Proxmox Control Center)
- **Repository:** `muzzino-orig/proxmox` (MuzziStudioDev)
- **Architecture Standard:** Google AI Studio Master System Instructions v5.0 (Unraid Enterprise Hardened)
- **CI/CD Pipeline:** Cloud Build & PullOps via GitHub Container Registry (`ghcr.io/muzzino-orig/proxmox:latest`).
- **Target Host:** Unraid OS behind reverse proxy (HAProxy / NPM / Traefik) on port `3008:3000`.
- **English-Only Standard:** In accordance with v5.0 Global Directive 10A, all code, variable names, inline comments, markdown documentation, and commit messages are strictly written in English.

## 2. Dockerfile Micro-Footprint Multi-Stage Pattern (v5.0)
- **Stage 1 (Deps):** Base `node:lts-alpine`. Runs `npm install --omit=dev --no-fund --no-audit` isolating solely production packages.
- **Stage 2 (Builder):** Base `node:lts-alpine`. Runs full `npm install` and compiles Next.js standalone output (`npm run build`). Ensures `/app/public` exists before copying.
- **Stage 3 (Runner):** Base `node:lts-alpine`.
  - **Standalone Scripting Rule:** Copies `node_modules` strictly from Stage 1 (`COPY --from=deps /app/node_modules ./node_modules`), entirely excluding TypeScript, Tailwind compiler, and devDependencies from the production image.
  - **Drizzle Context Rule:** Copies `src/` and SQL migrations (`drizzle/`) from Stage 2 (`builder`) to enable standalone script and migration execution.
  - **Minimal Attack Surface:** Eliminates unused binaries, CLI tools, and development artifacts in production.
  - **Single Package Manager Rule:** Exclusively uses NPM. `bun`, `yarn`, and `pnpm` are strictly forbidden. Native packages authorized via `"allowScripts"` in `package.json`.

## 3. CI/CD & Cloud Build with Advanced Caching
- **Cloud Buildx Caching:** `.github/workflows/docker-publish.yml` includes `docker/setup-buildx-action@v3` and `docker/build-push-action@v6` with GitHub Actions caching (`cache-from: type=gha`, `cache-to: type=gha,mode=max`) to drastically reduce cloud build times.
- **PullOps Execution (Unraid):** `docker-compose.yml` pulls pre-built image from GHCR and injects local runtime secrets via `/mnt/user0/appdata/_secrets/progetti.env`.
- **Path Clarity Policy:** The host path `/mnt/user0/...` is strictly confined to `docker-compose.yml`. Application code reads secrets strictly via `process.env`.
- **Healthcheck:** Native Node Fetch (`/api/health`) without `wget` dependency.

## 4. Graceful Sandbox Degradation (Mock Repository Pattern)
- **AI Studio Preview DX:** In preview/development when the PostgreSQL database or local LAN Proxmox server is absent, API Routes and Server Actions gracefully bypass database failures.
- **Mock DB Provider (`src/db/index.ts`):** Returns proxy-based mock queries with pre-seeded users and activity logs, preventing 500 runtime crashes.
- **Mock Hardware & Workload State (`lib/proxmox.ts`):** Supplies 5 diverse mock virtual machines (QEMU & LXC, running and stopped) and node hardware metrics (64GB RAM, 500GB NVMe, CPU gauges) so the UI renders vibrant visual components immediately.

## 5. Database Architecture & Provisioning
- **Database Engine:** PostgreSQL (Host instance on Unraid).
- **ORM & Migrations:** Drizzle ORM (`drizzle-orm`, `drizzle-kit`).
- **Connection Pool Limit:** Strict connection pool limit (`max: 10` in web app, `max: 5` in scripts) with dynamic database interpolation (`${DATABASE_URL}${PROJECT_DB_NAME}`).
- **Native Enterprise Migrator:** `scripts/migrate.js` executes native `migrate` from `drizzle-orm/node-postgres/migrator` and closes the pool cleanly in `finally`.
- **Zero-Touch Admin Seeding:** `scripts/seed-admin.js` runs idempotently (`ON CONFLICT (email) DO NOTHING`) with `bcryptjs` hashed passwords.
- **Container Entrypoint:** `entrypoint.sh` executes synchronously:
  1. `node scripts/init-db.js` (DB Auto-Creation)
  2. `node scripts/migrate.js` (Native Migrations)
  3. `node scripts/seed-admin.js` (Admin Zero-Touch Provisioning)
  4. `node server.js` (Next.js Standalone Runner)

## 6. Proxmox VE Integration & Resolution of HTTP 501
- **Fast Probe Connectivity:** `checkProxmoxPublicStatus()` probes `GET /` to verify server reachability in 2–8ms, avoiding the 3000ms anti-bruteforce delay of unauthenticated `/api2/json/version`.
- **Proxmox pveproxy HTTP 501 Resolution:**
  - *Root Cause:* Node.js `https.request` defaults to chunked transfer encoding (`Transfer-Encoding: chunked`) when sending request bodies without an explicit `Content-Length` header. The Perl AnyEvent::HTTPD server inside Proxmox's `pveproxy` does not implement chunked request parsing and explicitly responds with `HTTP 501 Not Implemented`.
  - *Fix:* `proxmoxFetch` now strictly computes `Content-Length: Buffer.byteLength(body, 'utf-8')` for all POST/PUT requests and sends `Content-Length: 0` for bodyless POST/PUT requests.
  - *Outcome:* Seamless authentication with `/access/ticket`, reliable node shutdown, and immediate cluster/VM resource queries across both production and diagnostic flows.
- **Dual Authentication Support:**
  - Ticket Session: `POST /access/ticket` with automated `@pam` realm suffix.
  - API Token: `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET` automatically detected when user contains `!`.
- **Universal Cluster Query:** `/cluster/resources?type=vm` retrieves all QEMU VMs and LXC containers regardless of node name discrepancies, with fallback to node discovery (`/nodes`).
- **Live Diagnostics Console:** In-memory rolling log buffer (`/api/proxmox/logs`) and interactive diagnostic modal (`components/DiagnosticsModal.tsx`) with real-time HTTP trace.

## 7. Security & Environment (Secretless Build & DLP)
- **Zod Validation (`src/env.ts`):** Resilient fallbacks in development/build; fail-fast validation in strict production (`STRICT_ENV_VALIDATION=true`).
- **No Secrets in Git:** `.env.example` serves as Configuration as Code documentation. No `.env` committed.
- **PWA Compliance:** Valid manifest (`app/manifest.ts`), physical Service Worker (`public/sw.js`), and registration root (`components/SWRegister.tsx`).
