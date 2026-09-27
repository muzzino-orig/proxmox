# AI Context Blueprint — Proxmox Control Center (v4.14 Enterprise Hardened)

## 1. Project Overview & Role
- **Project Name:** `proxmox_manager` (Proxmox Control Center)
- **Repository:** `MuzziStudioDev/proxmox_manager`
- **Architecture Standard:** Google AI Studio Master System Instructions v4.14 (Unraid Enterprise Hardened)
- **CI/CD Pipeline:** Cloud Build & PullOps via GitHub Container Registry (`ghcr.io/muzzistudiodev/proxmox_manager:latest`).
- **Target Host:** Unraid OS behind reverse proxy (HAProxy / NPM / Traefik) on port `3008:3000`.

## 2. CI/CD & PullOps Pipeline (v4.14)
- **No Local Runners:** `deploy.sh` and local runner workflows are completely eliminated.
- **Workflow:** `.github/workflows/docker-publish.yml` triggered on push to `main` or tags:
  - Uses `runs-on: ubuntu-latest`.
  - Authenticates to GHCR via native `secrets.GITHUB_TOKEN`.
  - Secretless build using `docker/build-push-action@v6`.
  - Pushes images tagged `latest`, branch, and semantic version.
- **Runtime Execution (Unraid):** `docker-compose.yml` pulls the ready-built image from GHCR and injects local secrets via `/mnt/user0/appdata/_secrets/progetti.env`.
- **Healthcheck:** Native Node Fetch (`/api/health`) without `wget` dependency.

## 3. Database Architecture & Provisioning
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

## 4. Proxmox VE Integration & Performance
- **Fast Probe Connectivity:** `checkProxmoxPublicStatus()` probes `GET /` to verify server reachability in 2–8ms, avoiding the 3000ms anti-bruteforce delay of unauthenticated `/api2/json/version`.
- **Dual Authentication Support:**
  - Ticket Session: `POST /access/ticket` with automated `@pam` realm suffix.
  - API Token: `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET` automatically detected when user contains `!`.
- **Universal Cluster Query:** `/cluster/resources?type=vm` retrieves all QEMU VMs and LXC containers regardless of node name discrepancies, with fallback to node discovery (`/nodes`).
- **Live Diagnostics Console:** In-memory rolling log buffer (`/api/proxmox/logs`) and interactive diagnostic modal (`components/DiagnosticsModal.tsx`) with real-time HTTP trace.

## 5. Security & Environment (Secretless Build & DLP)
- **Zod Validation (`src/env.ts`):** Resilient fallbacks in development/build; fail-fast validation in strict production (`STRICT_ENV_VALIDATION=true`).
- **No Secrets in Git:** `.env.example` serves as Configuration as Code documentation. No `.env` committed.
- **PWA Compliance:** Valid manifest (`app/manifest.ts`), physical Service Worker (`public/sw.js`), and registration root (`components/SWRegister.tsx`).
