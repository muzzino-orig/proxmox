# System Architecture & Technical Specifications

> **System Blueprint**: Proxmox WoL & VM Orchestrator (`proxmox_manager`)  
> **Target Environment**: Proxmox VE 8+ (Bare-Metal Hypervisor) & Unraid OS 6.12+ (Docker Host)  
> **Classification**: Distributed Dual-Plane Hybrid Infrastructure  

---

## 1. Executive Summary & Architectural Paradigm

The **Proxmox WoL & VM Orchestrator** is an enterprise-grade, distributed system designed to solve the operational and electrical efficiency challenges of a high-power physical homelab server.

```text
                                  THE DISTRIBUTED DUAL-PLANE MODEL
┌──────────────────────────────────────────────────┐      ┌──────────────────────────────────────────────────┐
│              PLANE A: WEB CONTROL PLANE          │      │          PLANE B: HOST HYPERVISOR PLANE          │
│          (Containerized Next.js on Unraid)       │      │         (Bare-Metal Shell on Proxmox VE)         │
│                                                  │      │                                                  │
│  - 24/7 Low-power operation (< 20W TDP)          │      │  - High-performance workstation (> 350W TDP)    │
│  - Single pane of glass web UI (PWA)             │      │  - AMD Ryzen 9 5900X (12C/24T) + 64GB RAM        │
│  - Stateless JWT Authentication                  │      │  - NVIDIA GPU + USB Bluetooth in IOMMU           │
│  - Volatile Boot Profile Staging (10m TTL)       │◄────►│  - Early-boot shell orchestrator (TTY1)          │
│  - Multi-destination UDP WoL dispatcher          │      │  - Dynamic hardware rebalancing via `qm set`    │
│  - Zero-disk logging (RAM buffer, 1h TTL)        │      │  - Fast HTTP state-pull probe at boot            │
└──────────────────────────────────────────────────┘      └──────────────────────────────────────────────────┘
```

The system operates across two distinct, loosely coupled planes:

1. **Web Control Plane (Always-On)**:
   A containerized Next.js 15 App Router web application hosted on an always-on, low-power server (Unraid OS). It exposes a responsive Progressive Web Application (PWA), manages user authentication, stores in-memory logs, provides network diagnostic tracing, and stages volatile boot profiles in RAM.

2. **Host Hypervisor Plane (On-Demand)**:
   A bare-metal Proxmox VE instance running on an AMD Ryzen 9 5900X with 64GB DDR4 and an NVIDIA GeForce RTX GPU. At boot time, a customized shell orchestrator (`proxmox/vm-boot-menu.sh`) intercepts the boot sequence on the physical TTY, polls the Web Control Plane for pending instructions, dynamically rebalances CPU/RAM/PCIe allocations via Proxmox `qm` commands, and starts the appropriate VM environment without requiring manual display attachment or keyboard input.

---

## 2. Physical Hardware Architecture & The IOMMU Passthrough Conflict

### The Conflict
In modern virtualization, assigning a physical PCIe device (like a high-end NVIDIA GPU or a motherboard USB host controller) to a virtual machine via **VFIO / IOMMU PCIe Passthrough** grants that VM exclusive, bare-metal hardware access.
- **VM 100 (Windows Stable)**: Configured for productivity, software development, and daily tasks.
- **VM 105 (Windows Gaming)**: Configured for high-refresh-rate gaming, VR, and GPU-intensive rendering.

Both virtual machines share the same physical hardware resources:
- 1x NVIDIA PCIe Graphics Card (`hostpci0`, mapping: `NVIDIA`, ROM: `RTX5070Ti.rom`)
- 1x USB Bluetooth Host Dongle (`usb0`, mapping: `Bluetooth`)
- 12 Cores / 24 Threads of AMD Ryzen 9 5900X
- 64 GB DDR4 Physical RAM

> [!CRITICAL]
> **Kernel Panic Hazard**: If both VM 100 and VM 105 attempt to start concurrently with the same physical PCIe hardware assigned, Proxmox VE experiences severe PCIe bus lockups, device reset failures (FLR failure), or complete hypervisor kernel panics.

### The Solution: Dynamic Hardware Arbitration
The orchestrator implements **Dynamic Hardware Arbitration**. Rather than statically assigning the GPU to one VM, the orchestrator strips and reattaches PCIe and USB slots on the fly before initiating virtual machine boot:

```mermaid
flowchart TD
    Profile["Boot Profile Chosen (1 to 5)"] --> Choice{Profile Type}
    
    Choice -->|Option 1: Stable Heavy| P1["1. Detach GPU & USB from VM 105<br/>2. Set VM 100: 16 vCPUs, 54GB RAM, -vga none<br/>3. Attach GPU & USB to VM 100<br/>4. Start VM 100"]
    Choice -->|Option 2: Dual VM| P2["1. Detach GPU & USB from VM 100<br/>2. Set VM 100: 4 vCPUs, 8GB RAM, -vga virtio<br/>3. Set VM 105: 12 vCPUs, 46GB RAM, -vga none<br/>4. Attach GPU & USB to VM 105<br/>5. Start VM 100 then VM 105"]
    Choice -->|Option 3: Linux Host GUI| P3["1. Keep VMs stopped<br/>2. Start LightDM on physical host display"]
    Choice -->|Option 4: CLI Shell Only| P4["1. Keep VMs stopped<br/>2. Release display; grant root console"]
    Choice -->|Option 5: Shutdown VMs| P5["1. Send ACPI shutdown to all active VMs<br/>2. Release all PCIe & USB attachments"]
```

---

## 3. Boot Profiles Specification & Dynamic Allocation

The following table details the contract between the Web Control Plane (`lib/bootProfile.ts`) and the Hypervisor Plane (`proxmox/vm-boot-menu.sh`):

| Key | Profile Label | VM 100 (Stable) Config | VM 105 (Gaming) Config | PCIe & USB Devices | Host Display |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **`1`** | **Windows Stable Exclusive** *(Default)* | Cores: 16<br/>RAM: 55,296 MiB (54 GB)<br/>Display: `-vga none` | **Stopped / Detached** | GPU `hostpci0` -> VM 100<br/>BT `usb0` -> VM 100 | None (GPU passed through) |
| **`2`** | **Windows Stable & Gaming Dual VM** | Cores: 4<br/>RAM: 8,192 MiB (8 GB)<br/>Display: `-vga virtio` (SPICE/RDP) | Cores: 12<br/>RAM: 47,104 MiB (46 GB)<br/>Display: `-vga none` | GPU `hostpci0` -> VM 105<br/>BT `usb0` -> VM 105 | None (GPU passed through) |
| **`3`** | **Desktop Linux Host GUI** | **Stopped / Detached** | **Stopped / Detached** | Unassigned to VMs | `systemctl start lightdm` (Monitor 1) |
| **`4`** | **Proxmox CLI Shell Only** | **Stopped / Detached** | **Stopped / Detached** | Unassigned to VMs | Linux TTY text console |
| **`5`** | **Clean ACPI VM Shutdown** | ACPI shutdown sent | ACPI shutdown sent | Released | Unchanged |

---

## 4. State-Pull Synchronization Protocol

The interaction between the Web Application and the physical Proxmox host follows an **Atomic State-Pull Protocol** with automatic expiration and graceful fallback:

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Administrator
    participant Web as Web App (Unraid / Next.js)
    participant RAM as In-Memory Staging Cache
    participant Net as Local Subnet (LAN)
    participant Host as Proxmox VE (Physical Host)
    participant Script as vm-boot-menu.sh (Early Boot)

    Admin->>Web: Select Profile & Click "Invia WoL con Profilo"
    Web->>RAM: Store Pending Profile (Key 1-5, TTL: 10 min)
    Web->>Net: Broadcast UDP Magic Packet (Ports 9 & 7)
    Note over Net,Host: Motherboard NIC receives Magic Packet; Host powers on
    Host->>Script: Execute vm-boot-menu.sh on TTY1
    Script->>Web: HTTP GET /api/proxmox/boot-profile?consume=true (timeout: 3s)
    
    alt Staged Profile Exists & Valid
        Web->>RAM: Atomic Consume & Delete Profile
        Web-->>Script: 200 OK {"profile": "2", "profileName": "Dual VM", "active": true}
        Script->>Script: Bypass 15s Countdown Timer immediately
        Script->>Host: Execute dynamic qm set & qm start routines
    else No Profile Staged / Timeout / Network Down
        Web-->>Script: 200 OK {"profile": null, "active": false} or Connection Timeout
        Script->>Script: Display interactive 15s countdown menu
        alt User presses key 1-5
            Script->>Host: Execute chosen profile
        else 15s Timer Expires
            Script->>Host: Fallback to Option 1 (Stable Heavy Default)
        end
    end
```

### Protocol Resilience Highlights
1. **Volatile RAM Storage**: Pending profiles are stored exclusively in Node.js memory (`lib/bootProfile.ts`). No disk writes occur.
2. **10-Minute TTL**: Staged profiles expire automatically after 600,000 ms. If a WoL packet fails or the host is never powered on, stale profiles are never executed on subsequent accidental reboots.
3. **Atomic Consumption**: Proxmox VE passes `?consume=true`. The web server returns the profile and immediately deletes it from memory. A subsequent reboot of the server will not replay the profile.
4. **Zero-Block Boot**: The HTTP check in `vm-boot-menu.sh` has a strict `--connect-timeout 2 -m 3` limit. If the Unraid server or web app is offline, Proxmox does not hang; it proceeds to its local interactive menu within 3 seconds.

---

## 5. Network Architecture & Security Design

### A. Backend-for-Frontend (BFF) & Private Network Access (PNA)
Modern browsers (Chromium, Chrome on Android, Safari) strictly enforce **Private Network Access (PNA)** specifications:
- Public or cross-origin web pages are prohibited from making direct HTTP/WebSocket requests to private RFC1918 LAN addresses (e.g., `192.168.1.xxx`) from client scripts.
- Directly accessing Proxmox VE (`https://192.168.1.xxx:8006`) from the browser results in immediate CORS / PNA network errors.

**Implementation**:
- The browser interface talks exclusively to relative endpoints: `fetch('/api/proxmox/...')`.
- The Next.js Node.js server acts as an enterprise BFF proxy. It resides inside the local network, reads server-only environment variables (`PROXMOX_HOST`, `PROXMOX_USER`, `PROXMOX_PASSWORD`), performs authenticated backend calls to Proxmox VE, and returns sanitized JSON responses.
- **Zero Client Leakage**: No internal IPs, Proxmox credentials, or database connection strings are exposed via `NEXT_PUBLIC_` prefixes.

### B. Stateless JWT Authentication & Sliding Window Sessions
- Authentication is handled using JSON Web Tokens (JWT) signed cryptographically via `jose` using `AUTH_SECRET`.
- Tokens are stored in secure cookies: `HttpOnly`, `SameSite=Lax`, with configurable `Secure` flag (`COOKIE_SECURE=true` behind HTTPS reverse proxies).
- **Sliding Window Session**: Active user interactions automatically extend session validity.
- **Auto-Access / Remember Me**: Users can opt to persist credentials across sessions (90-day sliding window).

### C. 12-Hour Login Lockout Shield (Brute-Force Protection)
To defend against unauthorized local network access:
- Failed login attempts are recorded in an in-memory sliding window cache (`lib/auth.ts`).
- If **6 failed login attempts** occur within a **5-minute sliding window**, the account is locked for **12 hours (43,200,000 ms)**.
- Password hashing is enforced using `bcryptjs` with salted rounds.

### D. Zero-Disk In-Memory Logging Architecture
To maximize SSD lifespan on homelab storage pools and prevent log bloat:
- All operational traces (authentication events, WoL transmissions, Proxmox API calls) are stored in an in-memory circular ring buffer (`lib/memoryLogger.ts`).
- **Retention Limit**: 1 hour (3,600,000 ms TTL).
- **Capacity**: Maximum 1,000 entries; older entries are pruned automatically.
- **Zero Disk Writes**: No log files are written to host storage.

---

## 6. Proxmox VE Integration & Resolution of pveproxy HTTP 501

### The pveproxy HTTP 501 Bug
Proxmox VE's built-in web daemon (`pveproxy`) is a lightweight event-driven Perl server. When receiving HTTP POST or PUT requests with `Transfer-Encoding: chunked` (the default behavior of Node.js HTTP clients when payload size is not explicitly pre-computed), `pveproxy` immediately aborts with:
```text
HTTP/1.1 501 Not Implemented
```

### The Solution in `lib/proxmox.ts`
All mutation requests (`POST`, `PUT`, `DELETE`) pass through `proxmoxFetch()`, which strictly pre-calculates the exact `Content-Length` header in bytes:

```typescript
const payloadString = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : '';
const headers: Record<string, string> = {
  'Content-Type': 'application/json',
  'Content-Length': String(Buffer.byteLength(payloadString, 'utf8')),
  ...customHeaders,
};
```

### Fast Probe Connectivity
Traditional Proxmox status checks query `/api2/json/version`. However, unauthenticated calls to `/api2/json` trigger Proxmox's internal anti-brute-force throttle, introducing an artificial 3,000 ms delay.
The orchestrator implements `checkProxmoxPublicStatus()`, which performs a fast HTTP probe to the root path (`GET /`) in **2 to 8 ms** to instantly verify host reachability.

### Dual Authentication
`lib/proxmox.ts` natively supports both Proxmox authentication mechanisms:
1. **API Token**: `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET` (auto-detected when username contains `!`).
2. **Ticket Session**: `POST /access/ticket` with automated `@pam` suffix and CSRF token (`PVEAuthCookie` + `CSRFPreventionToken`).

---

## 7. Dual-Mode Architecture: Live Homelab Connection vs. Sandbox Simulation

The orchestrator operates in two operational modes:

### A. Live Mode (Default for Development & Production)
When running within the homelab local area network (LAN), the application communicates directly with physical infrastructure:
- **Proxmox VE REST API**: Probes host health in real-time, queries VM/LXC statuses, executes ACPI guest shutdowns, and dynamically triggers boot profiles.
- **Live PostgreSQL Database**: Connects to the host PostgreSQL instance via `DATABASE_URL` for real-time user authentication and permission verification.
- **Wake-on-LAN**: Dispatches physical UDP Magic Packets across subnet broadcast addresses to awaken the host.

### B. Sandbox Simulation Mode (`ENABLE_SIMULATION=true`)
When running in cloud sandboxes or offline environments:
- **Mandatory for Google AI Studio**: Inside **Google AI Studio**, setting `ENABLE_SIMULATION=true` is **strictly required**. Because cloud sandbox containers cannot reach private local networks (RFC1918), omitting this flag would cause connections to Proxmox VE and PostgreSQL to hang until socket timeout (ETIMEDOUT / ENETUNREACH).
- **Activation**: Configured by setting `ENABLE_SIMULATION=true` in `.env.local` or environment variables, or automatically engaged as a graceful fallback when the database is unconfigured.
- **State Attachment**: The simulated state (`simulatedServerState`, `simulatedVms`) is bound directly to Node.js `globalThis`.
- **Dynamic Mutation**: Actions performed in the UI (WoL, VM Start, VM Stop, Shutdown All) dynamically mutate the global in-memory state, allowing complete end-to-end testing of UI state machines, animations, and modals without throwing network exceptions or 502 Bad Gateway errors.

---

## 8. Docker Architecture: Lean Multi-Stage Standalone Runner

The application uses an enterprise-hardened, non-root multi-stage Docker build optimized for low storage footprint (< 220 MB):

```mermaid
flowchart TD
    subgraph Stage1["Stage 1: builder (node:lts-alpine)"]
        B1["package.json + lock"] --> B2["npm ci (cached)"]
        B2 --> B3["Full Source Code"]
        B3 --> B4["npm run build (output: 'standalone')"]
        B4 --> B5[".next/standalone & .next/static"]
    end

    subgraph Stage2["Stage 2: runner (node:lts-alpine)"]
        R1["Create user nextjs:nodejs (UID 1001)"]
        R2["Copy .next/standalone & static from builder"]
        R3["Surgically copy drizzle-orm & bcryptjs"]
        R4["Copy scripts & entrypoint.sh"]
        R5["Switch to USER nextjs"]
        R6["Execute entrypoint.sh"]
    end

    Stage1 -.->|Traced standalone runtime| Stage2
    Stage1 -.->|CLI script dependencies| Stage2
```

### Why Lean Multi-Stage Standalone Architecture?
Next.js's standalone build (`output: 'standalone'`) utilizes Node File Tracing (NFT) to only package files imported by server routes and pages, including their traced `node_modules`.

However, operational CLI scripts like `scripts/init-db.js`, `scripts/migrate.js`, and `scripts/seed-admin.js` execute outside the Next.js HTTP server bundle at container startup (`entrypoint.sh`). Previously, an entire unbundled `deps` stage was copied into the runner, ballooning the production Docker image to ~1.2GB.

By switching to native Next.js standalone tracing and **surgically copying only `drizzle-orm` and `bcryptjs`** from the `builder` stage, the container guarantees 100% execution reliability for startup scripts while keeping the production image ultra-lean at **sub-220MB**.

### Synchronous Container Startup (`entrypoint.sh`)
When the container boots, `entrypoint.sh` runs four sequential steps as `nextjs`:
1. `node scripts/init-db.js`: Connects to PostgreSQL server and creates `PROJECT_DB_NAME` if missing.
2. `node scripts/migrate.js`: Executes native Drizzle ORM migrations.
3. `node scripts/seed-admin.js`: Idempotently creates the initial administrator user if absent.
4. `exec node server.js`: Launches the Next.js standalone web server on port 3000.

---

## 9. GitOps CI/CD & Automated Store Publishing

The GitHub Actions workflow (`.github/workflows/docker-publish.yml`) automates build and distribution on every push to `main`:

1. **Cloud Image Build (GHCR)**:
   - Configures Docker Buildx and logs into GitHub Container Registry.
   - Utilizes GitHub Actions cache (`cache-from: type=gha`, `cache-to: type=gha,mode=max`) for accelerated builds.
   - Pushes secretless production images to `ghcr.io/muzzino-orig/proxmox:latest`.

2. **Cross-Repository Unraid Template Publishing**:
   - **Root-Only Path Rule**: Copies `proxmox.xml` strictly to the root directory (`/`) of the target Unraid template repository (`unraid-templates`).
   - Prevents template subfolder duplication bugs in Unraid Community Applications store.
   - Commits and pushes changes automatically using `UNRAID_TEMPLATES_PAT`.
