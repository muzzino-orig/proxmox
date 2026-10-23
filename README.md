# Proxmox WoL & VM Orchestrator (Proxmox Control Center)

[![Next.js](https://img.shields.io/badge/Next.js-15-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-blue?style=flat-square&logo=react)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?style=flat-square&logo=tailwind-css)](https://tailwindcss.com/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-PostgreSQL-c5f74f?style=flat-square)](https://orm.drizzle.team/)
[![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ed?style=flat-square&logo=docker)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

An enterprise-grade, full-stack Progressive Web Application (PWA) designed for remote orchestration, energy efficiency, and high-availability management of a bare-metal **Proxmox VE** hypervisor and its hosted Virtual Machines / LXC Containers.

Originally designed and architected in **Google AI Studio**, this project enables on-demand power management for a high-performance homelab host (AMD Ryzen 9 5900X + dedicated GPU) via Wake-on-LAN, real-time node hardware telemetry, and coordinated startup/shutdown of mutually exclusive VM workload profiles (such as Office Stable vs. PCIe GPU Passthrough Gaming).

---

## Key Features

- **Wake-on-LAN (WoL) Engine**: Dispatches UDP Magic Packets across subnet broadcast addresses (`ports 9 and 7`) from containerized environments (bridge mode compatible) to power on physical hardware on demand.
- **Dual-Sided Distributed Architecture**:
  - **Web Control Plane**: Containerized Next.js 15 PWA running 24/7 on an always-on low-power host (e.g., Unraid OS).
  - **Host Hypervisor Plane**: Bare-metal boot shell orchestrator (`proxmox/vm-boot-menu.sh`) executing on the physical Proxmox VE host at early boot.
- **Atomic State-Pull Profile Staging**: Administrators can stage a boot profile in web RAM (10-minute TTL). When the Proxmox host boots, it queries the web app via a non-blocking HTTP probe, consumes the profile atomically, and reallocates CPU, RAM, and PCIe/USB resources automatically without human interaction.
- **Hardware Arbitration & Mutual Exclusion**: Solves IOMMU conflicts for physical PCIe hardware (NVIDIA GPU + Bluetooth dongle) shared between distinct Windows VMs (VM 100 Stable vs. VM 105 Gaming) by dynamically managing assignments and preventing kernel crashes.
- **Backend-for-Frontend (BFF) Security**: Protects against browser Private Network Access (PNA) blocks by routing all Proxmox API communication through the server-side Next.js Node.js runtime. No internal IPs or Proxmox secrets are ever exposed to the client.
- **Dual-Mode Operation (Production vs. Sandbox Simulation)**: Seamlessly operates against live Proxmox VE APIs in production, or gracefully degrades to an in-memory dynamic simulation in development, preview, or cloud sandbox environments.
- **Zero-Trust Hardened Container**: Multi-stage Dockerfile (3-Stage Deps Injection) running under an unprivileged user (`nextjs:nodejs` UID/GID 1001) with automated, zero-touch PostgreSQL database provisioning and Drizzle migrations.
- **GitOps CI/CD**: Automatic image compilation on GitHub Actions with Buildx GHA caching, published to GitHub Container Registry (`ghcr.io`), and automated cross-repo publishing of the Unraid Community Apps XML template.

---

## Architectural Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                          ALWAYS-ON LOW-POWER HOST (e.g. Unraid)         │
│                                                                         │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  Container: proxmox_manager (Next.js 15 PWA + Node.js BFF)        │  │
│  │                                                                   │  │
│  │  - Web UI / PWA (Client Components, Tailwind v4, Lucide)          │  │
│  │  - In-Memory State & Log Buffer (1-hour TTL, Zero Disk Writes)    │  │
│  │  - WoL Magic Packet Generator (UDP 9 / 7 Multi-Destination)       │  │
│  │  - Proxmox API Client (pveproxy 501 fix, Connection Pooling)      │  │
│  │  - Boot Profile Staging Cache (/api/proxmox/boot-profile)         │  │
│  └───────────────────▲───────────────────────────────▲───────────────┘  │
└──────────────────────┼───────────────────────────────┼──────────────────┘
                       │                               │
         (1) UDP WoL   │                               │ (3) HTTP State-Pull Probe
         Magic Packet  │                               │     (/boot-profile?consume=true)
                       │                               │
┌──────────────────────▼───────────────────────────────▼──────────────────┐
│                      PHYSICAL HARDWARE HOST (Proxmox VE)                │
│                                                                         │
│  Hardware: AMD Ryzen 9 5900X (12C/24T), 64GB RAM, NVIDIA GPU            │
│                                                                         │
│  Early Boot: proxmox/vm-boot-menu.sh                                    │
│  - Probes Unraid Web App for staged profile                             │
│  - Reconfigures CPU / RAM allocation via `qm set`                       │
│  - Attaches/Detaches PCIe GPU & USB devices dynamically                 │
│                                                                         │
│  Workload Execution:                                                    │
│  - Profile 1: VM 100 (Stable: 16 vCPU, 54GB RAM, GPU + BT)              │
│  - Profile 2: VM 100 (Stable Light) + VM 105 (Gaming: GPU + BT)         │
│  - Profile 3: Host Linux Desktop GUI (LightDM)                          │
│  - Profile 4: Bare Proxmox CLI Shell (Energy Saver)                     │
│  - Profile 5: Clean ACPI Shutdown of all running VMs                    │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Tech Stack

| Layer | Technology | Description |
| :--- | :--- | :--- |
| **Framework** | [Next.js 15](https://nextjs.org/) (App Router) | React 19, TypeScript strict mode, standalone build |
| **Styling** | [Tailwind CSS v4](https://tailwindcss.com/) | `@tailwindcss/postcss`, `tw-animate-css`, `clsx`, `tailwind-merge` |
| **UI Components** | React 19, [Lucide React](https://lucide.dev/), `motion` | Rich dashboards, dynamic modals, live telemetry gauges |
| **Database & ORM** | [PostgreSQL](https://www.postgresql.org/) & [Drizzle ORM](https://orm.drizzle.team/) | Native migrations, zero-touch provisioning, graceful fallback |
| **Authentication** | Stateless JWT (`jose`, `bcryptjs`) | HttpOnly, Secure, SameSite=Lax, sliding window session |
| **Security Shield** | In-Memory Sliding Window | 12-hour lockout after 6 consecutive failed login attempts |
| **Hypervisor API** | Proxmox VE REST API | Ticket session and API token support, HTTP 501 chunking fix |
| **Containerization**| Docker (Multi-stage) | 3-stage deps injection, Alpine LTS base, non-root `nextjs:nodejs` |
| **CI/CD** | GitHub Actions | Docker Buildx, GHA layer caching, GHCR publishing, Unraid template push |

---

## Boot Profiles Specification

To prevent hardware lockups caused by sharing a single physical PCIe GPU (e.g. RTX 5070 Ti) across multiple virtual machines, the system defines 5 mutually exclusive operational profiles:

| Key | Profile Label | VM 100 (Stable) | VM 105 (Gaming) | PCIe GPU & USB Dongle |
| :---: | :--- | :--- | :--- | :--- |
| **`1`** *(Default)* | **Windows Stable Exclusive** | 16 vCPU, 54GB RAM, `-vga none` | Stopped / Detached | Bound to **VM 100** |
| **`2`** | **Stable & Gaming Dual VM** | 4 vCPU, 8GB RAM, `-vga virtio` | 12 vCPU, 46GB RAM, `-vga none` | Bound to **VM 105** |
| **`3`** | **Desktop Linux Host GUI** | Stopped / Detached | Stopped / Detached | Bound to host display (`lightdm`) |
| **`4`** | **Shell Proxmox CLI Only** | Stopped / Detached | Stopped / Detached | Host terminal only; minimum power |
| **`5`** | **ACPI Clean Shutdown** | Clean shutdown sent | Clean shutdown sent | All hardware released |

---

## Repository Structure

```text
.
├── .github/
│   └── workflows/
│       └── docker-publish.yml     # CI/CD: Multi-arch GHCR build & Unraid XML push
├── app/
│   ├── api/
│   │   ├── auth/                  # Stateless authentication (login, logout, session)
│   │   ├── health/                # Docker & Service Worker healthcheck endpoint
│   │   └── proxmox/               # BFF endpoints: status, wol, vms, shutdown, boot-profile
│   ├── globals.css                # Tailwind CSS v4 directives
│   ├── layout.tsx                 # Root layout, PWA metadata, idle SW registrar
│   ├── manifest.ts                # Web App Manifest (standalone PWA)
│   └── page.tsx                   # Master interactive management dashboard
├── components/
│   ├── BootProfileModal.tsx       # Pre-boot hardware profile selection modal
│   ├── DiagnosticsModal.tsx       # Live in-memory network & API diagnostics trace
│   ├── NodeDetailsModal.tsx       # Detailed host kernel & cluster inspection modal
│   ├── ServerStatusBar.tsx        # Power status header, quick actions, WoL trigger
│   ├── ShutdownAllVMsModal.tsx    # Controlled ACPI shutdown modal for all VMs
│   ├── ShutdownConfirmationModal.tsx # Host ACPI shutdown confirmation modal
│   └── VMList.tsx                 # VM list, status cards, and workload power controls
├── lib/
│   ├── auth.ts                    # JWT signing, sliding session cookies, brute-force guard
│   ├── bootProfile.ts             # In-memory volatile profile staging (10-minute TTL)
│   ├── memoryLogger.ts            # High-performance in-memory ring logger (1h TTL)
│   ├── proxmox.ts                 # Proxmox VE REST client + dynamic simulation engine
│   ├── utils.ts                   # Type-safe error handlers, client IP extractors
│   └── wol.ts                     # Multi-destination UDP Magic Packet builder & sender
├── proxmox/
│   └── vm-boot-menu.sh            # Physical host shell orchestrator (runs at PVE boot)
├── public/
│   └── sw.js                      # Physical PWA Service Worker
├── scripts/
│   ├── init-db.js                 # Automatic database creation
│   ├── migrate.js                 # Native Drizzle database migrator
│   └── seed-admin.js              # Idempotent administrator account provisioning
├── src/
│   └── env.ts                     # Fail-fast Zod environment validation with fallbacks
├── .env.example                   # Environment configuration template
├── AI_CONTEXT.md                  # Continuous architectural memory blueprint
├── ARCHITECTURE.md                # Comprehensive system architecture document
├── MASTER_SYSTEM_INSTRUCTIONS.md  # Master rules and constraints for AI coding agents
├── GEMINI.md                      # Native AGY system rules and directives
├── Dockerfile                     # Lean multi-stage build (<220MB standalone, ignores /proxmox)
├── docker-compose.yml             # PullOps deployment configuration
├── entrypoint.sh                  # Synchronous zero-touch container startup script
├── next.config.ts                 # Next.js standalone output configuration
└── proxmox.xml                    # Unraid Community Applications XML template
```

---

## Configuration & Environment Variables

All sensitive values must be provided via server environment variables. Copy `.env.example` to configure your environment:

```bash
cp .env.example .env
```

| Variable | Description | Default / Example | Required in Prod |
| :--- | :--- | :--- | :---: |
| `NODE_ENV` | Runtime environment (`development`, `production`, `test`) | `production` | Yes |
| `STRICT_ENV_VALIDATION`| Enforce fail-fast schema validation at boot | `true` | Recommended |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@host:5432/` | Yes |
| `PROJECT_DB_NAME` | Database name auto-created on host PostgreSQL | `proxmox_manager` | Yes |
| `AUTH_SECRET` | 32+ character key for JWT token signing | `<RANDOM_SECRET_KEY>` | Yes |
| `COOKIE_SECURE` | Set `true` if behind HTTPS reverse proxy; `false` on HTTP LAN | `false` | Yes |
| `INIT_ADMIN_EMAIL` | Auto-seeded admin user email | `admin@homelab.local` | Yes |
| `INIT_ADMIN_PASSWORD` | Auto-seeded admin password | `<SECURE_PASSWORD>` | Yes |
| `PROXMOX_HOST` | IP address or hostname of Proxmox VE | `192.168.1.xxx` | Yes |
| `PROXMOX_PORT` | Proxmox VE web/API port | `8006` | Yes |
| `PROXMOX_NODE` | Target Proxmox cluster node name | `pve` | Yes |
| `PROXMOX_USER` | Proxmox username or API Token ID | `root@pam` or `user@pve!token` | Yes |
| `PROXMOX_PASSWORD` | Proxmox password or API Token Secret | `<PROXMOX_SECRET>` | Yes |
| `PROXMOX_SSL_INSECURE`| Allow self-signed SSL/TLS certificates on Proxmox | `true` | Yes |
| `PROXMOX_MAC_ADDRESS` | Network interface MAC address for Wake-on-LAN | `xx:xx:xx:xx:xx:xx` | Yes |
| `PROXMOX_WOL_BROADCAST`| Broadcast IP of the LAN subnet for WoL packets | `192.168.1.255` | Yes |

> [!CAUTION]
> **Zero Secrets in Git**: Never commit `.env` or any file containing real passwords, private tokens, or IP addresses to source control. `.env.example` contains sanitized placeholders only.

---

## Getting Started

### 1. Local Development (Live Homelab & Offline Simulation)

When developing locally on the homelab network, the application connects directly to all real resources:
- **Proxmox VE REST API** (`https://<PROXMOX_HOST>:8006`)
- **Live PostgreSQL Database** (via `DATABASE_URL` in `.env.local`)
- **Subnet Broadcast for WoL** (via `PROXMOX_WOL_BROADCAST`)

To configure your local environment, create a `.env.local` file (automatically ignored by git):

```bash
# 1. Install dependencies (strictly npm)
npm install

# 2. Configure local secrets and connection strings in .env.local
cp .env.example .env.local
# Edit .env.local with your real Proxmox credentials, IPs, and PostgreSQL connection string

# 3. Run Next.js development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

> [!IMPORTANT]
> **Google AI Studio Preview Requirement**:
> When running or previewing this project inside **Google AI Studio**, you **MUST** set `ENABLE_SIMULATION=true` (e.g. in `.env.local` or environment settings). Because Google AI Studio operates within an isolated cloud sandbox, private RFC1918 LAN addresses (such as `192.168.1.xxx` and host PostgreSQL instances) cannot be routed. Setting `ENABLE_SIMULATION=true` ensures the preview renders instantaneously using the in-memory simulation engine, mock VMs, and preview admin credentials (`aaa@aaa.it` / `12345678`) without network timeouts.

### 2. Building for Production Locally

```bash
# Compile Next.js standalone application
npm run build

# Start production server
npm start
```

### 3. Production Deployment via Docker Compose

```yaml
services:
  web_app:
    container_name: proxmox_manager_web
    image: ghcr.io/muzzino-orig/proxmox:latest
    ports:
      - "3008:3000"
    env_file:
      - /path/to/your/secrets.env
    environment:
      - PROJECT_DB_NAME=proxmox_manager
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://localhost:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 20s
```

Run:
```bash
docker compose up -d
```

### 4. Deployment on Unraid OS (Community Applications)

1. The repository publishes an automated XML template (`proxmox.xml`) directly to the root of your Unraid templates repository.
2. Search for **Proxmox Control Center** (`proxmox_manager`) in the Unraid Community Apps store.
3. Configure the variables (Proxmox IP, MAC address, Database URL, Auth Secret) in the Unraid web interface.
4. Click **Apply**. The container will boot on port `3008:3000`, run migrations automatically, seed the admin account, and start the service.

---

## Physical Host Setup (Proxmox VE)

To enable automatic profile consumption at early boot:

1. Copy [`proxmox/vm-boot-menu.sh`](file:///c:/Users/muzzino/Documents/antigravity/proxmox/proxmox/vm-boot-menu.sh) to `/root/vm-boot-menu.sh` on the Proxmox VE host.
2. Edit `WEBAPP_HOST` and `WEBAPP_PORT` inside the script to point to your Unraid container:
   ```bash
   WEBAPP_HOST="192.168.1.xxx" # IP of your Unraid server
   WEBAPP_PORT="3008"
   ```
3. Make the script executable:
   ```bash
   chmod +x /root/vm-boot-menu.sh
   ```
4. Configure systemd or `/etc/rc.local` to execute `/root/vm-boot-menu.sh` on the physical TTY at boot.

---

## Contributing & Development Governance

When modifying or extending this codebase, all developers and AI assistants **MUST** review and adhere to:
- [`GEMINI.md`](GEMINI.md): Authoritative system rules and engineering directives for Antigravity (AGY).
- [`ARCHITECTURE.md`](ARCHITECTURE.md): Comprehensive architectural deep dive.
- [`MASTER_SYSTEM_INSTRUCTIONS.md`](MASTER_SYSTEM_INSTRUCTIONS.md): Strict rules for AI coding assistants and developers.
- [`AI_CONTEXT.md`](AI_CONTEXT.md): Continuous memory blueprint and changelog.

---

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
