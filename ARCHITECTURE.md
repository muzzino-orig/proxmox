# System Architecture & Technical Specifications

> **System Blueprint**: Proxmox WoL & VM Orchestrator (`proxmox-vm-boot-manager`)
> **Target Environment**: Proxmox VE 8+ (Bare-Metal Hypervisor) & any Docker-capable always-on host
> **Classification**: Distributed Dual-Plane Hybrid Infrastructure

---

## 1. Executive Summary & Architectural Paradigm

The **Proxmox WoL & VM Orchestrator** is an enterprise-grade, distributed system designed to solve the operational and electrical efficiency challenges of a high-power physical homelab server.

```text
                              THE DISTRIBUTED DUAL-PLANE MODEL
┌──────────────────────────────────────────────────┐      ┌──────────────────────────────────────────────────┐
│              PLANE A: WEB CONTROL PLANE          │      │         PLANE B: HOST HYPERVISOR PLANE           │
│         (Containerized Next.js, always-on)       │      │       (Bare-Metal Shell on Proxmox VE)           │
│                                                  │      │                                                  │
│  - 24/7 low-power operation                      │      │  - High-performance workstation, on demand       │
│  - Single pane of glass web UI (PWA)             │      │  - Hardware-agnostic, JSON-driven configuration  │
│  - Stateless JWT authentication                  │      │  - PCIe / USB passthrough arbitration           │
│  - Boot-profile catalog in PostgreSQL            │◄────►│  - Early-boot shell orchestrator (TTY1)          │
│  - Volatile staged profile (10-minute TTL)       │      │  - Dynamic hardware rebalancing via `qm set`     │
│  - Multi-destination UDP WoL dispatcher          │      │  - Authenticated Push-Sync + State-Pull          │
│  - Zero-disk logging (RAM ring buffer, 1h TTL)   │      │  - Blocking validation before any mutation      │
└──────────────────────────────────────────────────┘      └──────────────────────────────────────────────────┘
```

The system operates across two distinct, loosely coupled planes:

1. **Web Control Plane (always-on)**:
   A containerized Next.js 16 App Router application hosted on an always-on, low-power server. It exposes a responsive Progressive Web Application (PWA), manages stateless JWT authentication, persists the boot-profile catalog in PostgreSQL, keeps operational traces in RAM only, provides network diagnostics, and stages volatile boot profiles.

2. **Host Hypervisor Plane (on-demand)**:
   A bare-metal Proxmox VE instance. At boot time the JSON-driven orchestrator `/usr/local/bin/vm-boot-menu.sh` intercepts the boot sequence on the physical TTY, pulls any staged profile, reallocates CPU/RAM/PCIe/USB resources through Proxmox `qm` commands, and starts the selected environment without manual display attachment or keyboard input.

> [!IMPORTANT]
> **Hardware agnosticism**: no CPU model, thread count, RAM size, guest id or profile table is hardcoded in application code, documentation or rules. The single source of truth is `/usr/local/bin/vm-boot-menu.json` on the host, published to the Web App as a versioned snapshot.

---

## 2. Hardware Arbitration & The Passthrough Conflict

### The Conflict
Assigning a physical PCIe device (a discrete GPU, a USB host controller) to a guest through **VFIO / IOMMU passthrough** grants that guest exclusive bare-metal access. Two guests claiming the same device concurrently cause PCIe bus lockups, FLR reset failures or hypervisor kernel panics.

The same exclusivity applies to:
- **Physical SMT thread pairs**: splitting one SMT pair across two guests produces asymmetric scheduling and is rejected by the orchestrator.
- **HugePages-backed RAM**: the pool is finite and derived from the host, so over-allocation must be blocked before any `qm set` runs.
- **USB dongles**: a Bluetooth (or similar) dongle can be owned either by the host or by exactly one guest.

### The Solution: Configuration-Driven Arbitration
The orchestrator reads the device inventory from `hardware` and the guest inventory from `vms`, resolves every profile against the live host state, and refuses to start anything when an invariant is violated:

```mermaid
flowchart TD
    Load["Read vm-boot-menu.json"] --> Validate["Blocking validation<br/>SMT pairs, RAM pool, device exclusivity"]
    Validate -->|Invariant violated| Abort["Abort with error code<br/>no mutation applied"]
    Validate -->|Valid| Pull["State-Pull staged profile"]
    Pull -->|Profile found| Apply["Apply profile<br/>qm set + qm start"]
    Pull -->|No profile| Menu["Interactive countdown menu"]
    Menu -->|Key pressed| Apply
    Menu -->|Timeout| Default["Apply default_profile"]
    Apply --> Push["Push-Sync resolved catalog to Web App"]
```

Validation is fail-fast and reports stable error codes (for example `E-CFG-*` configuration shape, `E-CPU-*` SMT and thread allocation, `E-RAM-*` pool over-commitment, `E-HW-*` device exclusivity, `E-NET-*` Web App reachability). Non-blocking findings are reported as warnings (`W-CPU-*`, `W-ENV-*`) so a developer machine with fewer online CPUs than production can still run `--test`.

---

## 3. Boot Profile Contract (v2.1)

The contract between the Web Control Plane (`lib/bootProfileTypes.ts`, `lib/bootProfile.ts`) and the Hypervisor Plane (`/usr/local/bin/vm-boot-menu.sh`) is a single validated snapshot envelope:

| Field | Type | Notes |
| :--- | :--- | :--- |
| `ram_pool_gib` | int, positive | Resolved pool in GiB |
| `ram_pool_mib` | int, positive | Same pool in MiB |
| `ram_pool_source` | string | Origin of the pool value (HugePages or fallback) |
| `default_profile` | string | Applied when the boot countdown expires |
| `profiles[]` | array, min 1 | Unique ids, no whitespace |

Profile entries are a discriminated union on `type`:

| Type | Payload | Dashboard badge |
| :--- | :--- | :--- |
| `vm_profile` | `vms[]`: `vmid`, `name`, `cores`, `affinity`, `ram_pct`, `ram_gib`, `ram_mib`, `gpu`, `bluetooth`, `vga` | `Profilo VM` |
| `host_gui` | optional `bluetooth` | `Host GUI` (+ `Bluetooth Host`) |
| `host_shell` | — | `Host CLI` |
| `shutdown_all` | — | `Arresto VM` |

The schema is enforced twice: by the shell orchestrator on the host (`--test`) and by Zod v4 in the Web App (`bootProfileSnapshotSchema`), including a `superRefine` that rejects duplicate profile ids and a `default_profile` that does not exist.

The dashboard renders profiles dynamically: it never knows how many profiles exist, which guests they contain, or which hardware they claim.

---

## 4. Dual-Plane Synchronization Protocol

Two authenticated channels connect the planes. Both use the same shared secret (`BOOT_PROFILES_SYNC_TOKEN` on the Web App, `settings.webapp_sync_token` on the host) presented as `Authorization: Bearer <token>`.

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Administrator
    participant Web as Web App (Next.js BFF)
    participant DB as PostgreSQL (catalog)
    participant RAM as Volatile Staging (10m TTL)
    participant Net as Local Subnet (LAN)
    participant Host as Proxmox VE (Physical Host)
    participant Script as vm-boot-menu.sh (Early Boot)

    Note over Host,Web: Catalog publication (Push-Sync)
    Host->>Web: POST /api/proxmox/boot-profiles/sync (Bearer token, --list-json payload)
    Web->>Web: Zod v2.1 validation (400 on mismatch)
    Web->>DB: Upsert snapshot (single row 'default')
    Web-->>Host: 200 { profileCount, defaultProfile, ramPoolGib, syncedAt }

    Note over Admin,Host: Profile reservation
    Admin->>Web: Select profile and confirm
    alt Host offline
        Web->>RAM: Stage profile (TTL 10 min)
        Web->>Net: Broadcast UDP Magic Packet (ports 9 & 7)
        Note over Net,Host: NIC receives Magic Packet; host powers on
    else Host online, type shutdown_all
        Web->>Host: REST ACPI shutdown of every guest (no stage, no reboot)
    else Host online, other type
        Web->>RAM: Stage profile
        Web->>Host: Native node reboot (guests shut down cleanly first)
    end

    Note over Script,Web: Profile consumption (State-Pull)
    Host->>Script: Execute on TTY1
    Script->>Web: GET /api/proxmox/boot-profile?consume=true (Bearer token)
    alt Staged profile exists and is valid
        Web->>RAM: Atomic consume and delete
        Web-->>Script: 200 { profile, profileName, active: true }
        Script->>Script: Skip the countdown, apply the profile
    else No staged profile / expired / unreachable
        Web-->>Script: 200 { profile: null, active: false } or timeout
        Script->>Script: Interactive countdown, then default_profile
    end
```

### Protocol Resilience Highlights
1. **Push-Sync keeps the dashboard alive while the host is off**: the catalog lives in PostgreSQL, so profile selection works even when the hypervisor has never been booted since the last container restart.
2. **Best-effort boot push**: at first boot the script pushes the catalog in the background; a slow or unavailable Web App never delays the boot sequence.
3. **Volatile staging**: staged profiles live only in Node.js memory (`lib/bootProfile.ts`, attached to `globalThis` so every route bundle shares the entry). No disk writes.
4. **10-minute TTL**: after 600,000 ms a staged profile is reported inactive, so an accidental later reboot never replays a stale selection.
5. **Atomic consumption**: `?consume=true` returns the profile and deletes it in the same call.
6. **Zero-block boot**: the host HTTP probe is bounded by short connect/read timeouts; if the Web App is offline the menu still appears.
7. **Cancellation**: `DELETE /api/proxmox/boot-profile` clears the reservation before the host boots.
8. **No SSH in the container**: the container never bundles an SSH client or private key. Live profile switching is expressed as Stage + Host Reboot, live guest actions as REST calls.

---

## 5. Network Architecture & Security Design

### A. Backend-for-Frontend (BFF) & Private Network Access (PNA)
Modern browsers strictly enforce **Private Network Access**:
- Cross-origin client scripts cannot make direct requests to private RFC1918 LAN addresses.
- Reaching the Proxmox API directly from the browser results in CORS / PNA errors.

**Implementation**:
- The browser only calls relative endpoints: `fetch('/api/proxmox/...')`.
- The Next.js server acts as a BFF inside the local network, reads server-only environment variables, performs authenticated backend calls and returns sanitized JSON.
- **Zero client leakage**: no internal IP, MAC address, credential or database string is exposed through a `NEXT_PUBLIC_` prefix. Unauthenticated responses redact `host` and `port` entirely.

### B. Stateless JWT Authentication & Sliding Window Sessions
- JWTs signed with `jose` using `AUTH_SECRET`.
- Cookies: `HttpOnly`, `SameSite=Lax`, configurable `Secure` (`COOKIE_SECURE=true` behind HTTPS reverse proxies).
- **Sliding window session**: active interactions extend validity.
- **Remember me**: credentials can persist across sessions (90-day sliding window).

### C. 12-Hour Login Lockout Shield
- Failed attempts are recorded in an in-memory sliding window (`lib/auth.ts`, `lib/loginLockout.ts`).
- **6 failures within 5 minutes** lock the account for **12 hours (43,200,000 ms)**.
- Passwords hashed with `bcryptjs`.

### D. Zero-Disk In-Memory Logging
- All operational traces (auth, WoL, Proxmox API, boot-profile channel) go to a circular ring buffer (`lib/memoryLogger.ts`) attached to `globalThis`.
- **Retention**: 1 hour (3,600,000 ms TTL). **Capacity**: 1,000 entries, pruned automatically.
- **Zero disk writes**, protecting flash/SSD media.

### E. Host Channel Authentication
`BOOT_PROFILES_SYNC_TOKEN` is verified with a constant-time comparison over fixed-length SHA-256 digests (`verifySyncToken`), so neither token length nor value leaks through timing. Requests without a configured token receive `503`; requests with a wrong token receive `401` and are logged as `BOOT_PROFILES_SYNC_UNAUTHORIZED` / `BOOT_PROFILE_CONSUME_UNAUTHORIZED`.

---

## 6. Proxmox VE Integration & Resolution of pveproxy HTTP 501

### The pveproxy HTTP 501 Bug
Proxmox's `pveproxy` Perl daemon rejects `Transfer-Encoding: chunked` with:
```text
HTTP/1.1 501 Not Implemented
```

### The Solution in `lib/proxmox.ts`
Every mutation (`POST`, `PUT`, `DELETE`) pre-computes an explicit `Content-Length` in bytes; requests without a body send `'0'`.

### Fast Probe Connectivity
Unauthenticated `/api2/json` calls trigger Proxmox's anti-brute-force throttle (an artificial ~3 second delay). `checkProxmoxPublicStatus()` probes the root path (`GET /`) instead, answering in single-digit milliseconds.

### Dual Authentication
1. **API Token**: `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET` (auto-detected when the username contains `!`).
2. **Ticket Session**: `POST /access/ticket` with automated `@pam` suffix, `PVEAuthCookie` and `CSRFPreventionToken`.

### Defensive Parsing
`proxmoxFetch()` returns `data: unknown`; every consumer narrows through small helpers (`isRecord`, `readString`, `readNumber`, `pveData`, `pveList`). Guest records are normalized by a single mapper, and `loadavg` handles string arrays, scalar strings and numeric arrays.

---

## 7. Dual-Mode Architecture: Live Homelab vs. Sandbox Simulation

### A. Live Mode (default)
- **Proxmox VE REST API**: health probes, guest status, ACPI shutdowns, node reboot.
- **Live PostgreSQL**: catalog persistence and authentication.
- **Wake-on-LAN**: UDP Magic Packets across the subnet broadcast address.

### B. Sandbox Simulation (`ENABLE_SIMULATION=true`)
- **Required in isolated environments** (cloud sandboxes, CI): RFC1918 addresses and host databases are unroutable, so without the flag every call would hang until socket timeout.
- **State attachment**: `simulatedServerState`, `simulatedVms`, the simulated boot-profile catalog and the logger ring buffer are bound to `globalThis`, so they persist across isolated App Router route bundles.
- **Parity requirement**: every endpoint and mutating action implements both live execution and graceful simulation. The simulated catalog strictly adheres to the v2.1 schema, so the dashboard renders identically in both modes.
- **Dynamic mutation**: WoL, guest shutdown, profile staging and node reboot mutate the in-memory state, enabling full end-to-end UI testing without network exceptions.

---

## 8. Docker Architecture: 2-Stage Standalone Runner

The image is an enterprise-hardened, non-root 2-stage build optimized for a footprint below 220 MB:

```mermaid
flowchart TD
    subgraph Stage1["Stage 1: builder (node:lts-alpine)"]
        B1["package.json + lock"] --> B2["npm ci (cached)"]
        B2 --> B3["Full source code"]
        B3 --> B4["npm run build (output: 'standalone')"]
        B4 --> B5[".next/standalone & .next/static"]
    end

    subgraph Stage2["Stage 2: runner (node:lts-alpine)"]
        R1["Create nextjs:nodejs (UID/GID 1001)"]
        R2["Copy .next/standalone, static, public"]
        R3["Surgically copy drizzle-orm & bcryptjs"]
        R4["Copy scripts, drizzle, src, entrypoint.sh"]
        R5["Switch to USER nextjs"]
        R6["Execute entrypoint.sh"]
    end

    Stage1 -.->|Traced standalone runtime| Stage2
    Stage1 -.->|CLI script dependencies| Stage2
```

### Why 2-Stage Standalone?
Next.js standalone tracing (`output: 'standalone'`) packages only files imported by server routes and pages, including their traced `node_modules`. Operational CLI scripts (`init-db`, `migrate`, `seed-admin`) run outside the HTTP bundle at container startup, so only the packages they require (`drizzle-orm`, `bcryptjs`) are copied surgically from the builder stage. The image never collapses into a single stage, never copies an unbundled `node_modules` tree, and never runs as `root`.

### Synchronous Container Startup (`entrypoint.sh`)
1. `node scripts/init-db.js` — create `PROJECT_DB_NAME` if missing.
2. `node scripts/migrate.js` — apply native Drizzle migrations.
3. `node scripts/seed-admin.js` — idempotently create the initial administrator.
4. `exec node server.js` — launch the standalone server on port 3000.

---

## 9. GitOps CI/CD & Automated Store Publishing

The GitHub Actions workflow (`.github/workflows/docker-publish.yml`) runs on every push to `main`:

1. **Image build (GHCR)**: Buildx with GitHub Actions layer caching; publishes a secretless production image to `ghcr.io/<your-org>/proxmox-vm-boot-manager:latest`.
2. **Cross-repository Unraid template publishing**:
   - **Root-Only Path Rule**: `proxmox.xml` is copied strictly to the root (`/`) of the target templates repository, never into a `templates/` subfolder.
   - Commits and pushes automatically using `UNRAID_TEMPLATES_PAT`.

> [!WARNING]
> Every push to `main` publishes the `:latest` image and the Unraid template. All work happens on short-lived branches (`feat/`, `fix/`, `refactor/`) merged through pull requests, as defined in [`AGENTS.md`](AGENTS.md).