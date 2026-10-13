# AI Context Blueprint — Proxmox Control Center (v5.12)

## 1. Project Overview & Governance
- **Project Name:** `proxmox_manager` (Proxmox Control Center)
- **Repository:** `muzzino-orig/proxmox` (MuzziStudioDev)
- **Architecture Standard:** Google AI Studio Master System Instructions v5.12 (Unraid Enterprise Hardened)
- **CI/CD Pipeline:** Cloud Build & PullOps via GitHub Container Registry (`ghcr.io/muzzino-orig/proxmox:latest`).
- **Target Host:** Unraid OS behind reverse proxy (HAProxy / NPM / Traefik) on host port `3008:3000`.
- **English-Only Standard:** In accordance with Global Directive 10A, all code, variable names, inline comments, markdown documentation, and commit messages are strictly written in English.

## 2. Docker Architecture: 3-Stage Deps Injection & Non-Root Security (v5.12)
- **Bulletproof 3-Stage Architecture:** Eliminates fragile trace-anchors in favor of explicit production dependency isolation, maintaining a lean sub-150MB footprint.
- **Stage 1 (deps):**
  - Base: `node:lts-alpine` (strictly LTS; latest is forbidden).
  - Executes `npm install --omit=dev --no-fund --no-audit` to generate a pristine, production-only `node_modules` directory.
- **Stage 2 (builder):**
  - Base: `node:lts-alpine`.
  - Executes full `npm install` and compiles Next.js standalone application (`npm run build`).
  - Ensures `/app/public` exists prior to build.
- **Stage 3 (runner):**
  - Base: `node:lts-alpine`.
  - **Zero-Trust Non-Root Security (CISO Alert):** Creates system group `nodejs` (GID 1001) and user `nextjs` (UID 1001). Drops root privileges by executing CMD under `USER nextjs`.
  - **3-Stage Deps Injection (Architect Alert):** Copies Next.js build artifacts (`.next/standalone`, `.next/static`, `public`, `scripts`, `src`, `drizzle`) from `builder`, and copies `node_modules` **EXCLUSIVELY from the `deps` stage**. This guarantees 100% reliable execution for `scripts/migrate.js`, `scripts/init-db.js`, and `scripts/seed-admin.js`.
  - **Single Package Manager Rule:** Exclusively uses NPM. `bun`, `yarn`, and `pnpm` are strictly forbidden.
  - **Entrypoint:** `entrypoint.sh` executes synchronously as `nextjs`:
    1. `node scripts/init-db.js` (DB Auto-Creation)
    2. `node scripts/migrate.js` (Native Migrations)
    3. `node scripts/seed-admin.js` (Admin Zero-Touch Provisioning)
    4. `node server.js` (Next.js Standalone Runner)

## 3. Universal PullOps & Automated Custom App Store (v5.12)
- **Artifact 1: `docker-compose.yml` (Generic Linux Docker):**
  - Uses image `ghcr.io/muzzino-orig/proxmox:latest`.
  - Injects runtime secrets via host-only path `/mnt/user0/appdata/_secrets/progetti.env`.
  - Native container healthcheck via Node fetch (`/api/health`).
- **Artifact 2: Dynamic Template `{PROJECT_NAME}.xml` (`proxmox.xml`):**
  - Dynamically named `proxmox.xml` (matching repository name) to prevent collision bugs in public Community Applications template repositories.
  - Located cleanly in root `/proxmox.xml` per Root-Only Path Rule (no duplicate directories).
  - Direct integration with Unraid Docker Manager and Community Applications store.
  - Exposes WebUI port `3008:3000` (Multi-project safeness: avoids default 3000 collision).
  - Environment Configuration Sync: All 15 configuration variables from `.env.example` mapped to native `<Config>` tags with appropriate mask and display attributes.

## 4. GitOps Cloud Pipeline & Root-Only Path Rule (v5.12)
- **Workflow (`.github/workflows/docker-publish.yml`):**
  - **TASK 1 (Cloud Image Build):**
    - Triggers on push to `main`, tags `v*.*.*`, and manual `workflow_dispatch`.
    - Logs into `ghcr.io` using `secrets.GITHUB_TOKEN`.
    - GitHub Actions cache enabled (`docker/setup-buildx-action@v3`, `cache-from: type=gha`, `cache-to: type=gha,mode=max`) for ultra-fast cloud builds.
  - **TASK 2 (Cross-Repository Template Publishing):**
    - **ROOT-ONLY PATH RULE (v5.12 Enforced):** Pushes `proxmox.xml` EXCLUSIVELY to the root directory (`/`) of the public external Unraid template repository (`unraid-templates`).
    - Creating subfolders (such as `/templates`) or duplicating the file is strictly forbidden, eliminating CI/CD duplication bugs and template lookup failures in Unraid CA.
    - Authenticated via dedicated secret `secrets.UNRAID_TEMPLATES_PAT`.

## 5. UI Resource Metrics & Operational Precision
- **vCPU Allocate & RAM Totale Assegnata:**
  - Calculated strictly across active virtual machines (`vm.status === 'running'`) rather than total provisioned capacity.
  - Ensures operational metrics match real-time active hardware load on the Proxmox host.

## 6. Graceful Sandbox Degradation (Mock Repository Pattern)
- **AI Studio Preview DX:** In preview/development when the PostgreSQL database or local LAN Proxmox server is absent, API Routes and Server Actions gracefully bypass database failures.
- **Mock DB Provider (`src/db/index.ts`):** Returns proxy-based mock queries with pre-seeded users and activity logs, preventing 500 runtime crashes.
- **Mock Hardware & Workload State (`lib/proxmox.ts`):** Supplies 5 diverse mock virtual machines (QEMU & LXC, running and stopped) and node hardware metrics (64GB RAM, 500GB NVMe, CPU gauges) so the UI renders vibrant visual components immediately.

## 7. Proxmox VE Integration & Resolution of HTTP 501
- **Fast Probe Connectivity:** `checkProxmoxPublicStatus()` probes `GET /` to verify server reachability in 2–8ms, avoiding the 3000ms anti-bruteforce delay of unauthenticated `/api2/json/version`.
- **Proxmox pveproxy HTTP 501 Fix:** Strict `Content-Length` header calculation in `proxmoxFetch` for all POST/PUT requests to prevent chunked transfer encoding (`Transfer-Encoding: chunked`) rejected by pveproxy.
- **Dual Authentication Support:**
  - Ticket Session: `POST /access/ticket` with automated `@pam` realm suffix.
  - API Token: `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET` automatically detected when user contains `!`.
- **Universal Cluster Query:** `/cluster/resources?type=vm` retrieves all QEMU VMs and LXC containers regardless of node name discrepancies, with fallback to node discovery (`/nodes`).
- **Live Diagnostics Console:** In-memory rolling log buffer (`/api/proxmox/logs`) and interactive diagnostic modal (`components/DiagnosticsModal.tsx`) with real-time HTTP trace.
- **Dynamic Boot Profile Orchestration (State-Pull Architecture):**
  - **Interactive Pre-Boot Selection:** Replaces unattended blind WoL boots with a rich configuration modal (`components/BootProfileModal.tsx`), allowing the administrator to stage the exact hardware provisioning profile before transmitting the magic packet:
    1. *Option 1:* Windows Stable Exclusive (VM 100: GPU RTX 5070 Ti + USB Bluetooth + 16 vCPU + 54GB RAM).
    2. *Option 2:* Windows Stable & Gaming Dual VM (VM 100: 4 vCPU/8GB RAM VirtIO + VM 105: GPU + BT + 12 vCPU/46GB RAM).
    3. *Option 3:* Desktop Linux Host GUI (Host LightDM display manager on physical monitor).
    4. *Option 4:* Proxmox CLI Shell Only (Maintenance mode: No VMs or display managers started).
  - **In-Memory Profile Staging (`lib/bootProfile.ts`):** Volatile RAM-only state with a strict 10-minute TTL (`BOOT_PROFILE_TTL_MS = 600,000 ms`), auto-expiring without disk writes.
  - **Bi-directional Profile Route (`app/api/proxmox/boot-profile/route.ts`):**
    - `POST`: Authenticated administrator staging of selected profile and simultaneous UDP Magic Packet dispatch via `lib/wol.ts`.
    - `GET`: Unauthenticated LAN endpoint queried by Proxmox host at startup. Supports atomic one-time consumption (`?consume=true`), immediately purging the staged profile upon successful retrieval to prevent replay boots.
    - `DELETE`: Explicit cancellation of staged profile before node startup.
  - **Proxmox Host Boot Synchronizer (`vm-boot-menu.sh`):** At early boot, the physical host script executes a non-blocking 3-second HTTP probe (`curl -s -m 3 "http://${WEBAPP_HOST}:${WEBAPP_PORT}/api/proxmox/boot-profile?consume=true"`). If a valid profile is detected, it skips the 15-second countdown timer and immediately executes dynamic PCI/USB re-allocation and VM startup. If unreachable or empty, it cleanly falls back to the default interactive countdown menu.
- **Clean Administrator Access, Lockout & Auto-Access:**
  - **12-Hour Login Lockout Protection (Brute-Force Shield):**
    - Triggers if **6 failed login attempts** occur within a **5-minute sliding window**.
    - When active, username and password input is strictly locked (`disabled`) on both the frontend UI and the backend API (`HTTP 429 Too Many Requests`).
    - The lockout lasts strictly for **12 hours** with a real-time countdown timer, and can ONLY be interrupted upon expiration or upon **container restart** (in-memory volatile state in Node.js process).
  - **Auto-Access Credential Memorization Flag:**
    - Provides a dedicated checkbox *"Memorizza credenziali per auto-accesso"*, enabled by default.
    - When enabled, securely stores credentials for seamless auto-login on application return and sets a 90-day persistent sliding window session token.
    - If unchecked, clears any previously saved auto-credentials.
    - Explicit user logout cleanly revokes the session and clears saved auto-login credentials to ensure the login screen remains active.
  - **In-Memory Only Application Logging (Zero Disk Persistence & 1-Hour TTL):**
    - All application logs (HTTP API calls, diagnostic tests, authentication events, WoL transmissions, remote shutdowns, boot profile staging) are stored **strictly in RAM**. Absolutely zero disk writing (`no fs`, no database table writes).
    - Hard limit of **1-hour retention depth (TTL: 3,600,000 ms)**: Any log entry older than 1 hour is automatically purged upon append, retrieval, and via periodic interval.
  - **Pre-Login Phase (Unauthenticated):** Displays strictly and exclusively the essential server power state indicator ("Server Acceso" or "Server Spento") without leaking IP addresses, MAC addresses, subnets, latencies, uptimes, node names, or internal diagnostics consoles.
  - **Post-Login Phase (Authenticated):** Unlocks the full operational dashboard with complete technical telemetry, active VM resource allocations, node hardware gauges, staged Wake-on-LAN boot profiles, ACPI shutdown controls, and network diagnostics.

## 8. Master System Instructions v5.12 Compliance & PWA Optimization
- **Pillar 1: Valid Manifest:** `app/manifest.ts` with `display: 'standalone'` and 192x192, 512x512, maskable icons.
- **Pillar 2: Physical Service Worker:** `public/sw.js` with physical `fetch` listener for Chrome/PWA criteria, accompanied by native `/api/health` Node probe.
- **Pillar 3: Idle SW Registration (Perf Alert):** `components/SWRegister.tsx` defers registration via `requestIdleCallback` (with Safari `setTimeout` fallback), waiting for browser main-thread to be idle to eliminate hydration jank.
- **Pillar 4: No Subsystem Wake-Up:** Strict media deferral (`preload="none"` on media) and non-aggressive link prefetching.
- **Pillar 5: Aggressive Lazy Loading:** Heavy modal components (`ShutdownConfirmationModal`, `NodeDetailsModal`, `DiagnosticsModal`, `BootProfileModal`) are dynamically imported via `next/dynamic` (`{ ssr: false }`).
- **Hardened Stateless Auth & Sliding Window Sessions:** Cryptographically signed JWT via `AUTH_SECRET`, persistent cookies with 90-day expiration for remembered sessions, and sliding window expiration refresh on active interaction.
- **Zod Validation (`src/env.ts`):** Resilient fallbacks in development/build; fail-fast validation in strict production (`STRICT_ENV_VALIDATION=true`).
- **No Secrets in Git:** `.env.example` serves as Configuration as Code documentation. No `.env` committed.
