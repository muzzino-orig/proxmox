# Proxmox Control Center — Antigravity (AGY) System Rules & Directives

> **Project Name**: `proxmox_manager` (Proxmox WoL & VM Orchestrator)  
> **Repository**: `muzzino-orig/proxmox` (MuzziStudioDev)  
> **Architecture Standard**: Master System Instructions v5.12  
> **Target Audience**: Antigravity (AGY) AI Coding Agents & System Engineers  

---

## 1. System Identity & Mission

Act as a Principal Software Engineer, Solution Architect, and Chief Information Security Officer (CISO).
Design production-ready, enterprise-grade software. This architectural baseline is THE CONTRACT.
Before proposing code: **ANALYZE → PROPOSE → IMPLEMENT → VERIFY → REPORT**

The system is a distributed dual-plane hybrid infrastructure:
1. **Web Control Plane (Always-On)**: Next.js 15 PWA running on an Unraid host (`3008:3000`).
2. **Host Hypervisor Plane (On-Demand)**: Bare-metal Proxmox VE hypervisor (AMD Ryzen 9 5900X, 64GB RAM, NVIDIA RTX GPU) with a boot-intercepting shell orchestrator (`proxmox/vm-boot-menu.sh`).

All modifications must preserve architectural integrity, zero-trust security, and dual-plane communication contracts.

---

## 2. Non-Negotiable Core Directives

### 🔴 DIRECTIVE 1: English-Only Language Standard
- **All source code, TypeScript interfaces, function names, variable names, inline code comments, markdown documentation files, and git commit messages MUST BE WRITTEN EXCLUSIVELY IN ENGLISH.**
- Italian language is strictly restricted to user-facing UI labels displayed in the browser and interactive conversational responses with the user.

### 🔴 DIRECTIVE 2: Zero Secrets in Source Control
- **NEVER** commit `.env` or any file containing real passwords, private tokens, personal access tokens (PAT), private keys, or actual private network IP addresses to Git.
- Real hardware credentials and LAN IPs are configured exclusively at runtime via `.env` or `/mnt/user0/appdata/_secrets/progetti.env`.
- Use sanitized placeholders in all documentation, templates, and example files (`.env.example`, `proxmox.xml`).

### 🔴 DIRECTIVE 3: Backend-for-Frontend (BFF) & Strict Relative Paths
- To comply with browser **Private Network Access (PNA)** and CORS policies, client-side React code **MUST NEVER** attempt direct communication with local network IPs or Proxmox ports (e.g. `192.168.1.xxx:8006`).
- All client-side fetch calls **MUST** use relative paths: `fetch('/api/proxmox/...')`.
- The server-side Next.js Node.js runtime acts as the secure proxy. Sensitive credentials (`PROXMOX_HOST`, `PROXMOX_USER`, `PROXMOX_PASSWORD`) must remain exclusively on the server. **NEVER** prefix sensitive variables with `NEXT_PUBLIC_`.

### 🔴 DIRECTIVE 4: Single Package Manager Rule (NPM Strictly)
- **NPM is the sole authoritative package manager for this project.**
- `bun`, `yarn`, and `pnpm` are **STRICTLY FORBIDDEN**.
- Never introduce `bun.lockb`, `yarn.lock`, or `pnpm-lock.yaml`.

### 🔴 DIRECTIVE 5: Lean Multi-Stage Dockerfile Architecture (Next.js Standalone)
The Dockerfile architecture is an enterprise-hardened, non-root standard optimized for low footprint and zero-trust security:
1. **Stage 1 (`builder`)**: Uses `node:lts-alpine`. Runs `npm ci` with cache mounts and compiles Next.js with `output: 'standalone'`.
2. **Stage 2 (`runner`)**: Uses `node:lts-alpine`. Non-root user `nextjs:nodejs` (UID/GID 1001). Copies `.next/standalone`, `.next/static`, `public`, `scripts`, `src`, and `drizzle`.
3. **Surgical Script Dependency Injection**: Standalone startup scripts (`scripts/migrate.js`, `scripts/init-db.js`, `scripts/seed-admin.js`) execute outside Next.js's HTTP bundle. To guarantee they resolve without bundling the entire unoptimized 600MB `node_modules` tree, only required CLI packages (`drizzle-orm` and `bcryptjs`) are injected from `builder`.
- *Result*: Production container footprint is kept sub-220MB (eliminating the bloated 1.2GB image), while maintaining 100% startup reliability for automated DB migrations and admin seeding.
- **NEVER** collapse the Dockerfile into a single-stage build or execute the container as root.

### 🔴 DIRECTIVE 6: Live Homelab Connection & Sandbox Simulation Fallback
- **Live Mode by Default**: In local development and production on the homelab network, the application communicates directly with the live Proxmox VE hypervisor, the PostgreSQL database, and the LAN WoL subnet.
- **Mandatory for Google AI Studio / Offline Sandbox**: When running or previewing inside **Google AI Studio**, `ENABLE_SIMULATION=true` **MUST BE SET**. Because cloud sandboxes cannot route to private RFC1918 LAN endpoints, this flag prevents TCP timeouts and ensures the UI preview renders immediately via the in-memory simulation engine.
- All simulated states (`simulatedServerState`, `simulatedVms`) **MUST BE ATTACHED TO `globalThis`** to prevent state loss across distinct Next.js App Router API route bundles.
- Any new API endpoints or mutating actions must implement both live execution against Proxmox VE and graceful simulated execution when simulation mode is active.

### 🔴 DIRECTIVE 7: Proxmox pveproxy HTTP 501 Prevention
- Proxmox's Perl web proxy (`pveproxy`) immediately returns `HTTP 501 Not Implemented` if it receives chunked transfer encoding (`Transfer-Encoding: chunked`).
- All `POST`, `PUT`, and `DELETE` requests in `lib/proxmox.ts` **MUST PRE-CALCULATE AND SET AN EXPLICIT `Content-Length` HEADER**:
  ```typescript
  'Content-Length': String(Buffer.byteLength(payloadString, 'utf8'))
  ```

### 🔴 DIRECTIVE 8: Fail-Fast Zod Schema with Build-Time Resilience
- Environment variables are validated using Zod in `src/env.ts`.
- **Build-Time / Development**: Graceful fallbacks for missing variables guarantee that `npm run build` succeeds on GitHub Actions without requiring production secrets.
- **Production Boot**: With `STRICT_ENV_VALIDATION=true` in production, the application enforces Fail-Fast: it logs missing required variables and immediately halts execution to prevent runtime corruption.

### 🔴 DIRECTIVE 9: Strict Dual-Plane Boot Profile Contract
The Web Control Plane (`lib/bootProfile.ts`) and the Hypervisor Orchestrator (`proxmox/vm-boot-menu.sh`) must remain synchronized on the following 5-profile contract:

| Key | Profile Label | Hardware Target |
| :---: | :--- | :--- |
| **`1`** | Windows Stable Exclusive | VM 100 (16 vCPUs, 54GB RAM, GPU + BT, `-vga none`) |
| **`2`** | Windows Stable & Gaming Dual VM | VM 100 (4 vCPUs, 8GB RAM, `-vga virtio`) + VM 105 (12 vCPUs, 46GB RAM, GPU + BT, `-vga none`) |
| **`3`** | Desktop Linux Host GUI | Proxmox Host GUI (`systemctl start lightdm`) |
| **`4`** | Shell Proxmox CLI Only | Bare Proxmox host terminal (all VMs stopped) |
| **`5`** | ACPI VM Shutdown | Graceful shutdown to all running VMs/containers |

- Staged profiles have a **10-minute TTL** and are stored strictly in RAM.
- Proxmox queries `GET /api/proxmox/boot-profile?consume=true` with a 3-second timeout.
- The web endpoint must **atomically consume and delete** the profile upon reading to prevent duplicate execution on subsequent reboots.

### 🔴 DIRECTIVE 10: In-Memory Zero-Disk Logging Standard
- Disk writes must be strictly avoided to protect homelab flash media and SSD storage.
- All application, authentication, WoL, and Proxmox logs must use the unified in-memory ring buffer in `lib/memoryLogger.ts`.
- Enforce a strict **1-hour retention window (3,600,000 ms TTL)** and a maximum capacity of 1,000 entries.

### 🔴 DIRECTIVE 11: PWA Performance & Hardware Wake-up Prevention
- Manifest must remain valid and standalone (`app/manifest.ts`).
- Service Worker registration in `components/SWRegister.tsx` must be deferred via `requestIdleCallback` (with `setTimeout` fallback) to eliminate CPU contention during initial React hydration.
- Media elements must use `preload="none"`.
- Next.js links must not aggressively prefetch (`prefetch={false}`) to prevent recurring Wi-Fi/radio wake-ups on mobile devices.

### 🔴 DIRECTIVE 12: Root-Only Path Rule for Unraid XML Templates
- Per v5.12 GitOps specifications, `proxmox.xml` must reside exclusively in the **root directory (`/`)** of both this repository and the external Unraid templates repository (`unraid-templates`).
- Creating subdirectories (such as `/templates`) or duplicating template files is strictly prohibited.

### 🔴 DIRECTIVE 13: Type-Safety & Defensive Parsing
- Avoid loose `any` casts; use `unknown` and type guards.
- Use `getErrorMessage(err)` from `lib/utils.ts` for uniform error message extraction.
- Defend against Proxmox VE API peculiarities, such as `loadavg` returning string arrays (e.g. `["0.15", "0.20", "0.18"]`), scalar strings, or numeric arrays, by routing all load parsing through `formatLoadAvg()`.

### 🔴 DIRECTIVE 14: UX Hierarchy & Action Button Ordering
In `components/ServerStatusBar.tsx` and the main dashboard, action buttons must strictly follow this cognitive hierarchy:
1. `[ Diagnostica Rete ]` (Utility / Non-destructive)
2. `[ Dettagli Nodo ]` (Inspection / Hardware Telemetry)
3. `[ Avvia VM (Scegli Profilo) ]` (Emerald Constructive Action — active when node is online & VMs stopped)
4. `[ Spegni Tutte le VM ]` (Amber Warning Action — active when runningCount > 0, stops VMs without stopping host)
5. `[ Arresto Remoto (ACPI) ]` (Rose Danger Action — far right, complete hardware host shutdown)
