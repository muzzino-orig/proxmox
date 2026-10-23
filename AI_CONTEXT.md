# AI Context Blueprint — Proxmox Control Center

## 1. Project Overview & Governance
- **Project Name:** `proxmox_manager` (Proxmox Control Center)
- **Repository:** `muzzino-orig/proxmox` (MuzziStudioDev)
- **Architecture Standard:** Master System Instructions v5.12
- **Architecture Paradigm:** Dual-Sided Distributed System:
  1. *Web Control Plane:* Containerized Next.js management web application deployed on Unraid host.
  2. *Host Hypervisor Plane:* Bare-metal shell orchestrator (`proxmox/vm-boot-menu.sh`) executing on the physical Proxmox VE host at system boot.
- **CI/CD Pipeline:** Cloud Build & PullOps via GitHub Container Registry (`ghcr.io/muzzino-orig/proxmox:latest`).
- **Target Host:** Unraid OS behind reverse proxy (HAProxy / NPM / Traefik) on host port `3008:3000`.
- **Core Documentation Suite:**
  - [`README.md`](file:///c:/Users/muzzino/Documents/antigravity/proxmox/README.md): Project overview, features, quick start, and environment specifications.
  - [`ARCHITECTURE.md`](file:///c:/Users/muzzino/Documents/antigravity/proxmox/ARCHITECTURE.md): Deep-dive distributed system architecture, dual-plane model, IOMMU passthrough arbitration, and network security.
  - [`MASTER_SYSTEM_INSTRUCTIONS.md`](file:///c:/Users/muzzino/Documents/antigravity/proxmox/MASTER_SYSTEM_INSTRUCTIONS.md): Authoritative non-negotiable directives, engineering standards, and ready-to-use LLM system prompt block.
  - [`GEMINI.md`](file:///c:/Users/muzzino/Documents/antigravity/proxmox/GEMINI.md): Native Antigravity (AGY) project rules and operational guidelines.
  - [`AI_CONTEXT.md`](file:///c:/Users/muzzino/Documents/antigravity/proxmox/AI_CONTEXT.md): Continuous memory blueprint and architectural changelog.

## 2. Repository Layout & Separation of Concerns
```text
├── app/                             # Next.js App Router (UI, layouts, API endpoints)
│   ├── api/proxmox/boot-profile/    # Bi-directional boot staging endpoint
│   └── ...                          # Auth, diagnostics, telemetry routes
├── components/                      # React UI presentation & interactive modals
│   ├── BootProfileModal.tsx         # Pre-boot hardware selection modal
│   └── ...
├── lib/                             # Core business logic, auth, memory loggers
│   ├── bootProfile.ts               # In-memory volatile profile staging (TTL: 10m)
│   └── ...
├── proxmox/                         # Host-Side Bare-Metal Scripts (PVE Hypervisor)
│   └── vm-boot-menu.sh              # Early-boot resource orchestrator & HTTP state puller
├── scripts/                         # Container-internal DB & migration scripts
│   ├── init-db.js
│   ├── migrate.js
│   └── seed-admin.js
├── src/
│   └── env.ts                       # Fail-fast Zod environment schema
├── Dockerfile                       # Lean multi-stage build (<220MB standalone, ignores /proxmox)
├── docker-compose.yml               # Generic Linux / Unraid deployment
├── proxmox.xml                      # Native Unraid Community Apps template
├── README.md                        # Project landing & quickstart guide
├── ARCHITECTURE.md                  # Comprehensive system architecture specifications
├── MASTER_SYSTEM_INSTRUCTIONS.md    # Master AI and developer governance instructions
└── GEMINI.md                        # Native AGY system rules and directives
```

## 3. Docker Architecture: Lean Multi-Stage Standalone Runner & Non-Root Security
* **Ultra-Lean Standalone Architecture:** Leverages Next.js native standalone output tracing to eliminate container bloat, reducing image size from 1.2GB down to sub-220MB.
* **Stage 1 (builder):**
  * Base: `node:lts-alpine` (strictly LTS; latest is forbidden).
  * Executes `npm ci` with cache mounts and compiles Next.js standalone application (`npm run build`).
  * Ensures `/app/public` exists prior to build.
* **Stage 2 (runner):**
  * Base: `node:lts-alpine`.
  * **Zero-Trust Non-Root Security (CISO Alert):** Creates system group `nodejs` (GID 1001) and user `nextjs` (UID 1001). Drops root privileges by executing CMD under `USER nextjs`.
  * **Surgical Standalone Script Injection (Architect Alert):** Copies Next.js build artifacts (`.next/standalone`, `.next/static`, `public`, `scripts`, `src`, `drizzle`) from `builder`. Surgically copies only `drizzle-orm` and `bcryptjs` from `builder` into `./node_modules` to ensure CLI scripts (`scripts/migrate.js`, `scripts/init-db.js`, `scripts/seed-admin.js`) execute reliably without dragging in the massive 600MB unbundled `node_modules` tree. Host-only files in `/proxmox` are strictly excluded from the container runtime.
* **Single Package Manager Rule:** Exclusively uses NPM. `bun`, `yarn`, and `pnpm` are strictly forbidden.
* **Entrypoint:** `entrypoint.sh` executes synchronously as `nextjs`:
  1. `node scripts/init-db.js` (DB Auto-Creation)
  2. `node scripts/migrate.js` (Native Migrations)
  3. `node scripts/seed-admin.js` (Admin Zero-Touch Provisioning)
  4. `node server.js` (Next.js Standalone Runner)

## 4. Universal PullOps & Automated Custom App Store
* **Artifact 1: `docker-compose.yml` (Generic Linux Docker):**
  * Uses image `ghcr.io/muzzino-orig/proxmox:latest`.
  * Injects runtime secrets via host-only path `/mnt/user0/appdata/_secrets/progetti.env`.
  * Native container healthcheck via Node fetch (`/api/health`).
* **Artifact 2: Dynamic Template `{PROJECT_NAME}.xml` (`proxmox.xml`):**
  * Dynamically named `proxmox.xml` (matching repository name) to prevent collision bugs in public Community Applications template repositories.
  * Located cleanly in root `/proxmox.xml` per Root-Only Path Rule (no duplicate directories).
  * Direct integration with Unraid Docker Manager and Community Applications store.
  * Exposes WebUI port `3008:3000` (Multi-project safeness: avoids default 3000 collision).
  * Environment Configuration Sync: All 15 configuration variables from `.env.example` mapped to native `<Config>` tags with appropriate mask and display attributes.

## 5. GitOps Cloud Pipeline & Root-Only Path Rule
* **Workflow (`.github/workflows/docker-publish.yml`):**
  * **TASK 1 (Cloud Image Build):**
    * Triggers on push to `main`, tags `v*.*.*`, and manual `workflow_dispatch`.
    * Logs into `ghcr.io` using `secrets.GITHUB_TOKEN`.
    * GitHub Actions cache enabled (`docker/setup-buildx-action@v3`, `cache-from: type=gha`, `cache-to: type=gha,mode=max`) for ultra-fast cloud builds.
  * **TASK 2 (Cross-Repository Template Publishing):**
    * **ROOT-ONLY PATH RULE (v5.12 Enforced):** Pushes `proxmox.xml` EXCLUSIVELY to the root directory (`/`) of the public external Unraid template repository (`unraid-templates`).
    * Creating subfolders (such as `/templates`) or duplicating the file is strictly forbidden, eliminating CI/CD duplication bugs and template lookup failures in Unraid CA.
    * Authenticated via dedicated secret `secrets.UNRAID_TEMPLATES_PAT`.

## 6. Dual-Sided Interface Contract: Web App <-> Proxmox Host
* **The Contractual Bridge:** The Web Control Center and the Proxmox boot orchestrator (`proxmox/vm-boot-menu.sh`) MUST remain strictly synchronized on profile definitions, numeric keys, and hardware expectations.
* **Strict Profile Mapping Contract:**
  | Profile Key | Contract Label | VM 100 Allocation | VM 105 Allocation | Host PCIe / USB Mapping |
  | --- | --- | --- | --- | --- |
  | **`1`** (Default) | Windows Stable Exclusive | 16 vCPUs, 54GB RAM (`-vga none`) | Detached / Stopped | GPU NVIDIA RTX 5070 Ti + USB Bluetooth to VM 100 |
  | **`2`** | Windows Stable & Gaming Dual VM | 4 vCPUs, 8GB RAM (`-vga virtio`) | 12 vCPUs, 46GB RAM (`-vga none`) | GPU NVIDIA RTX 5070 Ti + USB Bluetooth to VM 105 |
  | **`3`** | Desktop Linux Host GUI | Detached / Stopped | Detached / Stopped | LightDM graphical environment started on physical monitor |
  | **`4`** | Shell Proxmox CLI Only | Detached / Stopped | Detached / Stopped | Pure terminal access; no VMs, no display manager |
  | **`5`** | Shutdown / Clean Stop | Invia ACPI shutdown a tutte le VM attive | Invia ACPI shutdown a tutte le VM attive | Releases all PCI/USB attachments |
* **State-Pull Synchronization Protocol:**
  1. *Staging (Web App):* Administrator triggers `POST /api/proxmox/boot-profile` with `{ profile: "X", sendWol: true }`. The profile is held in RAM (`lib/bootProfile.ts`) with a 10-minute TTL.
  2. *Hardware Ignition:* A multi-destination UDP Magic Packet (ports 7 and 9) is transmitted to the motherboard MAC address.
  3. *Early Boot Query (Proxmox):* Physical host executes `proxmox/vm-boot-menu.sh` on TTY. The script performs a fast 3-second non-blocking probe to `http://${WEBAPP_HOST}:${WEBAPP_PORT}/api/proxmox/boot-profile?consume=true`.
  4. *Atomic Consumption & Fast Boot:* If a profile key is returned, the Web App immediately consumes and deletes it from memory (preventing replay on subsequent reboots). The script bypasses the 15-second timeout and executes the matching `qm` routine.
  5. *Fail-Safe Graceful Fallback:* If Unraid is unreachable, the network is initializing, or the physical power button was pressed manually, the script times out silently and falls back to local Option `1`.

## 7. Proxmox VE Integration & Resolution of HTTP 501
* **Fast Probe Connectivity:** `checkProxmoxPublicStatus()` probes `GET /` to verify server reachability in 2–8ms, avoiding the 3000ms anti-bruteforce delay of unauthenticated `/api2/json/version`.
* **Proxmox pveproxy HTTP 501 Fix:** Strict `Content-Length` header calculation in `proxmoxFetch` for all POST/PUT requests to prevent chunked transfer encoding (`Transfer-Encoding: chunked`) rejected by pveproxy.
* **Dual Authentication Support:**
  * Ticket Session: `POST /access/ticket` with automated `@pam` realm suffix.
  * API Token: `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET` automatically detected when user contains `!`.
* **Universal Cluster Query:** `/cluster/resources?type=vm` retrieves all QEMU VMs and LXC containers regardless of node name discrepancies, with fallback to node discovery (`/nodes`).
* **Live Diagnostics Console:** In-memory rolling log buffer (`/api/proxmox/logs`) and interactive diagnostic modal (`components/DiagnosticsModal.tsx`) with real-time HTTP trace.
* **Clean Administrator Access, Lockout & Auto-Access:**
  * **Preview Authentication Graceful Fallback:** Prioritizes mock credentials (`aaa@aaa.it` / `12345678`) in development/preview to bypass mock database bcrypt collisions.
  * **12-Hour Login Lockout Protection (Brute-Force Shield):** Triggers if **6 failed login attempts** occur within a **5-minute sliding window**. Locks login for **12 hours** in-memory.
  * **Auto-Access Credential Memorization Flag:** Checkbox *"Memorizza credenziali per auto-accesso"* (enabled by default) grants 90-day sliding window JWT cookies and client-side credential persistence.
  * **In-Memory Only Application Logging (Zero Disk Persistence & 1-Hour TTL):** All operational traces are stored **strictly in RAM** with a hard limit of **1-hour retention depth (TTL: 3,600,000 ms)**. Zero writes to disk.
  * **Pre-Login Phase (Unauthenticated):** Displays strictly and exclusively the essential server power state indicator ("Server Acceso" or "Server Spento").
  * **Post-Login Phase (Authenticated):** Unlocks full technical telemetry, VM status list, node metrics, WoL profile staging, and ACPI shutdown controls.

## 8. Master System Instructions Compliance & PWA Optimization
* **Pillar 1: Valid Manifest:** `app/manifest.ts` with `display: 'standalone'` and 192x192, 512x512, maskable icons.
* **Pillar 2: Physical Service Worker:** `public/sw.js` with physical `fetch` listener for Chrome/PWA criteria, accompanied by native `/api/health` Node probe.
* **Pillar 3: Idle SW Registration (Perf Alert):** `components/SWRegister.tsx` defers registration via `requestIdleCallback` (with Safari `setTimeout` fallback).
* **Pillar 4: No Subsystem Wake-Up:** Strict media deferral (`preload="none"` on media) and non-aggressive link prefetching.
* **Pillar 5: Aggressive Lazy Loading:** Heavy modal components (`ShutdownConfirmationModal`, `NodeDetailsModal`, `DiagnosticsModal`, `BootProfileModal`) are dynamically imported via `next/dynamic` (`{ ssr: false }`).
* **Hardened Stateless Auth & Sliding Window Sessions:** Cryptographically signed JWT via `AUTH_SECRET`, persistent cookies with 90-day expiration for remembered sessions, and sliding window expiration refresh on active interaction.
* **Standardized Route Authentication Guard (`lib/auth.ts`):** `requireAuthSession()` centralizes session authentication across all protected API routes (`/vms`, `/node-stats`, `/wol`, `/shutdown`, `/logs`, `/boot-profile`), adhering to DRY principles without altering business rules.
* **Bounded Refactoring & Codebase Hardening (v5.12):**
  - **Shared Utilities (`lib/utils.ts`, `lib/formatters.ts`, `lib/bootProfile.ts`):** Extracted `getErrorMessage()` for type-safe unknown error extraction across all Server Actions and API routes, extracted `getClientIp()` for uniform proxy IP resolution, extracted `formatRemainingTime()` into centralized formatters, declared constant `AUTO_CREDENTIALS_STORAGE_KEY` to eliminate magic strings between `LoginCard` and `page.tsx`, and exported `VALID_BOOT_PROFILE_IDS` for input validation.
  - **Node Details & LoadAvg Defense (Resolution of 'e.toFixed is not a function' & 502):**
    - Added `formatLoadAvg(loadavg: unknown): string` to `lib/formatters.ts` to defend against Proxmox VE API string arrays (e.g. `["0.15", "0.20", "0.18"]`), scalar strings, or malformed data, preventing runtime unhandled type errors.
    - Updated `components/NodeDetailsModal.tsx` to handle loading, error (502 / network unreachable), and populated states with retry mechanisms (`onRefresh`), avoiding blank modals or React unmount crashes.
    - Enhanced `getProxmoxNodeStatus()` in `lib/proxmox.ts` with auto-discovery fallback (`discoverProxmoxNodes()`) if target node name does not match `env.PROXMOX_NODE`, plus number parsing for `loadavg` and diagnostic log reporting.
    - Added `handleOpenNodeDetails` in `app/page.tsx` with dedicated loading and error state management to guarantee seamless UX even when Proxmox API is slow or temporarily unreachable.
  - **Dead Code & Unused Imports Elimination:** Removed obsolete imports (`LOG_TTL_MS` in `proxmox.ts`, `ShieldCheck` in `DiagnosticsModal.tsx`, `Cpu` and `formatCpuPercent` in `NodeDetailsModal.tsx`, `formatCpuPercent` in `VMList.tsx`, unused `pveCsrf` in `diagnostics/route.ts`), and eliminated the redundant read-only notice banner in `VMList.tsx`.
  - **Import Organization & Type Safety:** Consolidated mid-file imports in `lib/proxmox.ts` to top-level, replaced loose `any` casts with `unknown` and `getErrorMessage()`, updated `ProxmoxPublicStatus.lastChecked` to `string | null` to eliminate `null as any` casts.
  - **Styles & Performance:** Synced `app/globals.css` with `@import "tw-animate-css";` in full compliance with Master Instructions v5.12, ensuring valid animation support.
* **VM Lifecycle & Workload Orchestration (v5.12):**
  - **Direct VM Boot Profile Execution:** Added ability to launch VM combinations directly when the Proxmox node is online and all VMs are stopped (`runningCount === 0`), without sending redundant Wake-on-LAN packets.
  - **Adaptive `BootProfileModal`:** Dynamically alters headers, status badges, and action buttons depending on whether the node is online (direct API execution) or offline (Wake-on-LAN magic packet dispatch).
  - **Graceful Shutdown of All VMs (`ShutdownAllVMsModal`):** Implemented an Amber warning action allowing users to send ACPI shutdown to all running VMs/containers while explicitly keeping the Proxmox host node powered on and reachable.
  - **Button Order & UX Hierarchy Architecture in `ServerStatusBar`:**
    1. `[ Diagnostica Rete ]` (Utility / Non-destructive)
    2. `[ Dettagli Nodo ]` (Inspection / Hardware Telemetry)
    3. `[ Avvia VM (Scegli Profilo) ]` (Emerald constructive action, prominent when node is online and all VMs are off)
    4. `[ Spegni Tutte le VM ]` (Amber warning action, active when `runningCount > 0`, safely stops guest workloads without host impact)
    5. `[ Arresto Remoto (ACPI) ]` (Rose danger action, far right, complete hardware shutdown)
  - **Backend Endpoints:**
    - `POST /api/proxmox/boot-profile` with `{ sendWol: false, applyNow: true }` calling `applyBootProfileVMs()`.
    - `POST /api/proxmox/vms/shutdown-all` calling `shutdownAllProxmoxVMs()`.
    - Maintained full simulation support in `lib/proxmox.ts` (`simulatedVms` attached to `globalThis`) for instant preview testing and feedback across Next.js API route boundaries.
  - **Resolution of "Unexpected token '<', <!doctype..." in VM Shutdown:**
    - Fixed preview detection in `shutdownAllProxmoxVMs` and `applyBootProfileVMs` to trigger simulation when `NODE_ENV !== 'production'`, preventing connection timeouts to unreachable private LAN IPs (192.168.1.248) from cloud sandboxes.
    - Attached `simulatedServerState` and `simulatedVms` to `globalThis` to preserve mutated virtual machine state across distinct Next.js App Router API route bundles.
    - Replaced HTTP 502 with HTTP 500 on catch in `/api/proxmox/vms/shutdown-all/route.ts` to prevent intermediate edge proxies/reverse proxies from intercepting responses with custom HTML Bad Gateway error pages.
    - Hardened frontend fetch handlers in `app/page.tsx` (`handleShutdownAllVms`, `handleStartVmsWithProfile`, `handleSendWoLWithProfile`, `handleShutdownNode`) with `contentType.includes('application/json')` guards to safely parse server errors without throwing JSON syntax exceptions.
* **Zod Validation (`src/env.ts`):** Resilient fallbacks in development/build; fail-fast validation in strict production (`STRICT_ENV_VALIDATION=true`).
* **Dual-Mode Operation & Google AI Studio Mandate:** In local development and production, the system connects directly to live homelab resources (Proxmox VE, PostgreSQL, LAN WoL). However, when executed or previewed within **Google AI Studio**, `ENABLE_SIMULATION=true` MUST be set to prevent TCP timeouts to unreachable RFC1918 private LAN endpoints and to activate the in-memory simulation engine.
* **No Secrets in Git:** `.env.example` serves as Configuration as Code documentation. No `.env` committed.
