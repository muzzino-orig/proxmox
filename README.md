# Proxmox WoL & VM Orchestrator (Proxmox VM Boot Manager)

[![Next.js](https://img.shields.io/badge/Next.js-16-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-blue?style=flat-square&logo=react)](https://react.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?style=flat-square&logo=tailwind-css)](https://tailwindcss.com/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-PostgreSQL-c5f74f?style=flat-square)](https://orm.drizzle.team/)
[![Docker](https://img.shields.io/badge/Docker-2--Stage-2496ed?style=flat-square&logo=docker)](https://www.docker.com/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

An enterprise-grade, full-stack Progressive Web Application (PWA) designed for remote orchestration, energy efficiency, and high-availability management of a bare-metal **Proxmox VE** hypervisor and its hosted Virtual Machines / LXC Containers.

The application is hardware-agnostic: **no CPU model, VM id, RAM size or profile table is ever hardcoded**. Everything is driven by a single JSON configuration deployed on the Proxmox host (`/usr/local/bin/vm-boot-menu.json`) and published to the Web App as a versioned snapshot.

---

## Key Features

- **Wake-on-LAN (WoL) Engine**: Dispatches UDP Magic Packets across subnet broadcast addresses (`ports 9 and 7`) from containerized environments (bridge mode compatible) to power on physical hardware on demand.
- **Dual-Plane Distributed Architecture**:
  - **Web Control Plane (always-on)**: Containerized Next.js 16 PWA + Node.js BFF running 24/7 on a low-power host (for example Unraid OS).
  - **Host Hypervisor Plane (on-demand)**: JSON-driven shell orchestrator (`/usr/local/bin/vm-boot-menu.sh`) executing on the physical Proxmox VE host at early boot.
- **Authenticated Push-Sync (host → Web App)**: The host publishes its resolved boot-profile catalog (`vm-boot-menu.sh --list-json`) to `POST /api/proxmox/boot-profiles/sync`, so the dashboard stays fully functional while the hypervisor is powered off. Pushes happen manually (`--sync`, strict) and automatically in the background at first boot (best-effort, non-blocking).
- **Authenticated Atomic State-Pull (Web App → host)**: At early boot the host consumes a staged profile exactly once via `GET /api/proxmox/boot-profile?consume=true` (10-minute RAM-only TTL, entry deleted on read).
- **Hardware Arbitration & Mutual Exclusion**: The host script resolves CPU SMT pairs, HugePages-backed RAM pools and exclusive PCIe/USB devices (GPU passthrough, Bluetooth dongle) with blocking validation errors, preventing IOMMU conflicts and kernel crashes.
- **Backend-for-Frontend (BFF) Security**: All Proxmox API traffic is proxied server-side. Browser code only ever calls relative paths; internal IPs, MAC addresses and Proxmox credentials never reach the client.
- **Dual-Mode Operation**: Live Proxmox VE APIs in production, or a complete in-memory simulation (`ENABLE_SIMULATION=true`) for development, CI and cloud sandboxes.
- **Zero-Trust Hardened Container**: Lean 2-stage standalone Dockerfile running as an unprivileged user (`nextjs:nodejs` UID/GID 1001) with zero-touch PostgreSQL provisioning and Drizzle migrations.
- **GitOps CI/CD**: GitHub Actions builds and publishes to `ghcr.io`, then pushes the root-level `proxmox.xml` Unraid Community Apps template.

---

## Architectural Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                     ALWAYS-ON LOW-POWER HOST (Web Plane)                │
│                                                                         │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │  Container: proxmox-vm-boot-manager (Next.js 16 PWA + Node.js BFF)        │  │
│  │                                                                   │  │
│  │  - Web UI / PWA (React 19, Tailwind v4, Lucide)                   │  │
│  │  - Boot-profile catalog persisted in PostgreSQL (Drizzle)         │  │
│  │  - Volatile staged profile (RAM only, 10-minute TTL)              │  │
│  │  - In-memory log ring buffer (1-hour TTL, zero disk writes)       │  │
│  │  - WoL Magic Packet generator (UDP 9 / 7)                         │  │
│  │  - Proxmox API client (explicit Content-Length, pveproxy 501 fix) │  │
│  └──────────▲──────────────────────────────▲─────────────────────────┘  │
└─────────────┼──────────────────────────────┼────────────────────────────┘
              │                              │
   (1) UDP WoL │        (2) HTTP Push-Sync   │  (3) HTTP State-Pull
   Magic Packet │   POST /boot-profiles/sync │   GET /boot-profile?consume=true
              │        (Bearer token)        │      (Bearer token)
┌──────────────┴─────────────────────────────┴────────────────────────────┐
│                    PHYSICAL PROXMOX VE HOST (Host Plane)                │
│                                                                         │
│  Early boot: /usr/local/bin/vm-boot-menu.sh                             │
│  - Reads /usr/local/bin/vm-boot-menu.json (single source of truth)      │
│  - Validates CPU SMT pairs, HugePages RAM pool, PCIe/USB exclusivity    │
│  - Pulls the staged profile (State-Pull) and applies it with `qm set`   │
│  - Pushes the resolved catalog back to the Web App (Push-Sync)          │
│                                                                         │
│  Profile types (defined in JSON, not in application code):              │
│  - vm_profile   : start a set of guests with resolved CPU/RAM/hardware  │
│  - host_gui     : start the host desktop environment (optional BT)      │
│  - host_shell   : headless host terminal, minimum power                 │
│  - shutdown_all : clean ACPI shutdown of every running guest            │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Tech Stack

| Layer | Technology | Description |
| :--- | :--- | :--- |
| **Framework** | [Next.js 16](https://nextjs.org/) (App Router) | React 19, TypeScript strict mode, standalone build |
| **Styling** | [Tailwind CSS v4](https://tailwindcss.com/) | `@tailwindcss/postcss`, `tw-animate-css`, `clsx`, `tailwind-merge` |
| **UI Components** | React 19, [Lucide React](https://lucide.dev/), `motion` | Data-driven dashboard, dynamic modals, live telemetry |
| **Database & ORM** | [PostgreSQL](https://www.postgresql.org/) & [Drizzle ORM](https://orm.drizzle.team/) | Native migrations, zero-touch provisioning, mock fallback |
| **Validation** | Zod v4 | Fail-fast env validation and the v2.1 snapshot contract |
| **Authentication** | Stateless JWT (`jose`, `bcryptjs`) | HttpOnly, Secure, SameSite=Lax, sliding window session |
| **Security Shield** | In-memory sliding window | 12-hour lockout after 6 consecutive failed logins |
| **Hypervisor API** | Proxmox VE REST API | Ticket session and API token support, explicit `Content-Length` |
| **Containerization** | Docker (2-stage standalone) | Alpine LTS base, non-root `nextjs:nodejs`, sub-220 MB |
| **CI/CD** | GitHub Actions | Buildx with GHA caching, GHCR publishing, Unraid template push |

---

## Boot Profile Contract (v2.1)

The host configuration is the **single source of truth**. The Web App never invents profiles: it renders whatever snapshot the host pushed.

Snapshot envelope:

| Field | Type | Description |
| :--- | :--- | :--- |
| `ram_pool_gib` | int | Resolved RAM pool in GiB (derived from `HugePages_Total`) |
| `ram_pool_mib` | int | Same pool expressed in MiB |
| `ram_pool_source` | string | Where the pool value came from (HugePages or fallback) |
| `default_profile` | string | Profile id applied when the boot countdown expires |
| `profiles` | array | Profile entries (at least one) |

Profile entries (discriminated by `type`):

| Type | Extra fields | Behaviour |
| :--- | :--- | :--- |
| `vm_profile` | `vms[]` with `vmid`, `name`, `cores`, `affinity`, `ram_pct`, `ram_gib`, `ram_mib`, `gpu`, `bluetooth`, `vga` | Starts the listed guests with resolved resources |
| `host_gui` | optional `bluetooth` | Starts the host desktop environment |
| `host_shell` | — | Headless host terminal only |
| `shutdown_all` | — | Clean ACPI shutdown of every running guest |

Dashboard actions map to two mutually exclusive branches:

| Scenario | Action | What happens |
| :--- | :--- | :--- |
| Host **offline** | `Prenota e Avvia con WoL` | Stage the profile, then send a Magic Packet (Stage + WoL) |
| Host **online**, `shutdown_all` | `Spegni Tutte le VM (Senza Riavvio)` | Direct REST shutdown of every guest; no staging, no reboot |
| Host **online**, other profiles | `Prenota e Riavvia Nodo` | Stage the profile, then trigger a native node reboot; Proxmox shuts guests down cleanly before restarting (Stage + Host Reboot) |
| Any staged profile | `Annulla prenotazione` | `DELETE /api/proxmox/boot-profile` cancels the reservation |

> [!IMPORTANT]
> Profile switching on a live node always goes through a host reboot, because early-boot resource allocation (SMT pinning, HugePages, PCIe passthrough) cannot be changed safely on a running kernel. The dashboard requires explicit confirmation whenever guests are currently running.

---

## Repository Structure

```text
.
├── .github/
│   └── workflows/
│       └── docker-publish.yml     # CI/CD: GHCR build & root-only Unraid XML push
├── app/
│   ├── api/
│   │   ├── auth/                  # Stateless authentication (login, logout, session)
│   │   ├── health/                # Container and Service Worker healthcheck
│   │   └── proxmox/               # BFF endpoints: status, wol, vms, shutdown,
│   │                              #   boot-profile, boot-profiles, boot-profiles/sync
│   ├── globals.css                # Tailwind CSS v4 directives
│   ├── layout.tsx                 # Root layout, PWA metadata, idle SW registrar
│   ├── manifest.ts                # Web App Manifest (standalone PWA)
│   └── page.tsx                   # Interactive management dashboard
├── components/
│   ├── BootProfileModal.tsx       # Data-driven profile selection (from the synced catalog)
│   ├── DiagnosticsModal.tsx       # Live in-memory network & API diagnostics trace
│   ├── NodeDetailsModal.tsx       # Host kernel & cluster inspection modal
│   ├── ServerStatusBar.tsx        # Power status, 5-slot action bar, staged-profile banner
│   ├── ShutdownAllVMsModal.tsx    # Controlled ACPI shutdown modal for all guests
│   ├── ShutdownConfirmationModal.tsx # Host ACPI shutdown confirmation modal
│   └── VMList.tsx                 # Guest list, status cards, workload controls
├── drizzle/                       # Generated SQL migrations and snapshots
├── lib/
│   ├── activityLog.ts             # Durable lifecycle events into activity_logs (Directive 10 exception)
│   ├── auth.ts                    # JWT signing, sliding session cookies, brute-force guard
│   ├── bootProfile.ts             # Catalog persistence, volatile staging, sync-token auth
│   ├── bootProfileTypes.ts        # Zod v2.1 snapshot contract (schema + types)
│   ├── formatters.ts              # Byte / uptime / load formatting helpers
│   ├── memoryLogger.ts            # In-memory ring logger (1-hour TTL, max 1000 entries)
│   ├── proxmox.ts                 # Proxmox VE REST client + simulation engine
│   ├── utils.ts                   # Type-safe error handling, client IP extraction
│   └── wol.ts                     # Multi-destination UDP Magic Packet builder & sender
├── proxmox/
│   ├── install.sh                 # Idempotent host installer (+ --uninstall) for the boot plane
│   ├── pin-smt-1to1.sh            # SMT QEMU hookscript (1:1 vCPU pinning) → snippet storage
│   ├── vm-boot-menu.sh            # Host boot orchestrator (deploy to /usr/local/bin/)
│   ├── vm-boot-menu.json.example  # Sanitized configuration template (tracked)
│   ├── vm-boot-menu.service       # Reference systemd unit: interactive boot menu on tty1 (not enabled by default)
│   ├── vm-boot-sync.service       # Reference systemd unit: catalog Push-Sync (deploy to /etc/systemd/system/)
│   └── vm-boot-sync.timer         # Reference systemd timer: 2 min after boot, then every 10 min
├── public/
│   └── sw.js                      # PWA Service Worker
├── scripts/
│   ├── init-db.js                 # Automatic database creation
│   ├── migrate.js                 # Native Drizzle migrator
│   └── seed-admin.js              # Idempotent admin provisioning
├── src/
│   ├── db/                        # Drizzle schema and connection factory
│   └── env.ts                     # Fail-fast Zod environment validation
├── .agents/                       # Local agent rules, skills and plugins (gitignored)
├── AGENTS.md                      # Authoritative engineering rules and directives
├── ARCHITECTURE.md                # Comprehensive system architecture specification
├── CHANGELOG.md                   # Release history (Keep a Changelog)
├── Dockerfile                     # Lean 2-stage standalone build (<220 MB)
├── docker-compose.yml             # PullOps deployment configuration
├── entrypoint.sh                  # Zero-touch container startup script
├── next.config.ts                 # Next.js standalone output configuration
└── proxmox.xml                    # Unraid Community Applications template (root only)
```

> [!NOTE]
> `proxmox/vm-boot-menu.json` (the real configuration with your actual hardware, VM ids and sync token) is **gitignored**. Only the sanitized `vm-boot-menu.json.example` is tracked; keep both aligned when changing the schema.

---

## Configuration & Environment Variables

All sensitive values are provided through server environment variables. Copy `.env.example` to configure your environment:

```bash
cp .env.example .env.local
```

| Variable | Description | Default / Example | Required in Prod |
| :--- | :--- | :--- | :---: |
| `NODE_ENV` | Runtime environment (`development`, `production`, `test`) | `production` | Yes |
| `STRICT_ENV_VALIDATION` | Enforce fail-fast schema validation at boot | `true` | Recommended |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@host:5432/` | Yes |
| `PROJECT_DB_NAME` | Database name auto-created on the host PostgreSQL | `proxmox_vm_boot_manager` | Yes |
| `AUTH_SECRET` | 32+ character key for JWT signing | `<RANDOM_SECRET_KEY>` | Yes |
| `COOKIE_SECURE` | `true` behind an HTTPS reverse proxy; `false` on HTTP LAN | `false` | Yes |
| `INIT_ADMIN_EMAIL` | Auto-seeded admin user email | `admin@homelab.local` | Yes |
| `INIT_ADMIN_PASSWORD` | Auto-seeded admin password | `<SECURE_PASSWORD>` | Yes |
| `PROXMOX_HOST` | IP address or hostname of the Proxmox VE server | `x.x.x.x` | Yes |
| `PROXMOX_PORT` | Proxmox VE web/API port | `8006` | Yes |
| `PROXMOX_NODE` | Target Proxmox cluster node name | `pve` | Yes |
| `PROXMOX_USER` | Proxmox username or API Token ID | `root@pam` or `user@pve!token` | Yes |
| `PROXMOX_PASSWORD` | Proxmox password or API Token Secret | `<PROXMOX_SECRET>` | Yes |
| `PROXMOX_SSL_INSECURE` | Allow self-signed TLS certificates on Proxmox | `true` | Yes |
| `PROXMOX_MAC_ADDRESS` | NIC MAC address used for Wake-on-LAN | `xx:xx:xx:xx:xx:xx` | Yes |
| `PROXMOX_WOL_BROADCAST` | Broadcast IP of the LAN subnet for WoL packets | `x.x.x.x` | Yes |
| `BOOT_PROFILES_SYNC_TOKEN` | Shared secret for the host boot-profile channel | `<RANDOM_TOKEN>` | Yes |
| `ENABLE_SIMULATION` | Run without LAN reachability or a live database | `false` | No |

> [!IMPORTANT]
> `BOOT_PROFILES_SYNC_TOKEN` authenticates every host channel of the dual-plane contract: `POST /api/proxmox/boot-profiles/sync` (Push-Sync), `GET /api/proxmox/boot-profile?consume=true` (atomic State-Pull) and `POST /api/proxmox/boot-report` (boot execution report). The same value must be set as `settings.webapp_sync_token` in `/usr/local/bin/vm-boot-menu.json` on the host. Requests carry it as `Authorization: Bearer <token>`.

> [!CAUTION]
> **Zero Secrets in Git**: Never commit `.env` files, real passwords, tokens, private LAN IPs, MAC addresses or personal host paths. `.env.example` contains sanitized placeholders only.

---

## Getting Started

### 1. Local Development (Live Homelab & Offline Simulation)

On the homelab network the application connects directly to real resources:
- **Proxmox VE REST API** (`https://<PROXMOX_HOST>:8006`)
- **Live PostgreSQL database** (via `DATABASE_URL`)
- **Subnet broadcast for WoL** (via `PROXMOX_WOL_BROADCAST`)

```bash
# 1. Install dependencies (strictly npm)
npm install

# 2. Configure local secrets and connection strings (.env.local is gitignored)
cp .env.example .env.local
# Edit .env.local with your real Proxmox credentials, IPs and PostgreSQL URL

# 3. Run the development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

> [!IMPORTANT]
> **Sandbox / CI Preview**: in isolated environments (Google AI Studio, GitHub Actions) private RFC1918 addresses and host databases cannot be routed. Set `ENABLE_SIMULATION=true` to run the full dashboard against the in-memory simulation engine, the mock boot-profile catalog and sanitized development credentials.

### 2. Building for Production Locally

```bash
# Compile the Next.js standalone application
ENABLE_SIMULATION=true npm run build

# Start the production server
npm start
```

### 3. Production Deployment via Docker Compose

```yaml
services:
  web_app:
    container_name: proxmox_vm_boot_manager_web
    image: ghcr.io/<your-org>/proxmox-vm-boot-manager:latest
    ports:
      - "3008:3000"
    env_file:
      - /path/to/your/secrets.env
    environment:
      - PROJECT_DB_NAME=proxmox_vm_boot_manager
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

1. The repository publishes `proxmox.xml` to the **root** of your Unraid templates repository.
2. Search for **Proxmox VM Boot Manager** in the Unraid Community Apps store.
3. Configure the variables (Proxmox IP, MAC address, Database URL, Auth Secret, `BOOT_PROFILES_SYNC_TOKEN`).
4. Click **Apply**. The container boots on `3008:3000`, runs migrations, seeds the admin account and starts serving.

---

## Physical Host Setup (Proxmox VE)

The host plane is provisioned on the bare-metal Proxmox VE host with a single command — no `git clone` required. Each push to `main` publishes a rolling `host-plane` GitHub Release containing the tracked host-plane scripts (boot orchestrator, installer, SMT hookscript, systemd units); the gitignored production JSON is never included.

```bash
# One-shot provisioning from the latest rolling release:
sudo mkdir -p /opt/proxmox-host
curl -fsSL https://github.com/muzzino-orig/proxmox-vm-boot-manager/releases/latest/download/proxmox-host-plane.tar.gz \
  | sudo tar -xz -C /opt/proxmox-host
sudo bash /opt/proxmox-host/install.sh --dry-run   # preview the plan (no mutation)
sudo bash /opt/proxmox-host/install.sh             # install everything
```

The installer (`proxmox/install.sh`) is idempotent and deploys:

- `vm-boot-menu.sh` → `/usr/local/bin/vm-boot-menu.sh`
- `vm-boot-menu.json` → `/usr/local/bin/vm-boot-menu.json` (created from the sanitized template **only if absent**, so a real config is never overwritten on re-runs)
- `vm-boot-menu.service`, `vm-boot-sync.service`, `vm-boot-sync.timer` → `/etc/systemd/system/`
- `pin-smt-1to1.sh` (SMT QEMU hookscript) → the snippet storage resolved from `settings.hookscript`
- an initial catalog Push-Sync (`vm-boot-menu.sh --sync`)

To update an existing host later, re-run the same `curl | tar` against `/opt/proxmox-host` and execute `install.sh` again; the real config is preserved.

Then fill in the real values in `/usr/local/bin/vm-boot-menu.json`:

- `settings.webapp_host` / `settings.webapp_port` → address of the Web App container
- `settings.webapp_sync_token` → the same value as `BOOT_PROFILES_SYNC_TOKEN`
- `settings.hookscript` → e.g. `local-btrfs:snippets/pin-smt-1to1.sh`
- `hardware.gpu.config`, `hardware.bluetooth.usb_id` → your real passthrough devices
- `vms` → your real guest ids and names

Validate before rebooting:

```bash
sudo /usr/local/bin/vm-boot-menu.sh --test          # blocking validation
sudo /usr/local/bin/vm-boot-menu.sh --sync          # publish the catalog now (strict)
sudo /usr/local/bin/vm-boot-menu.sh --list-json     # preview the v2.1 snapshot
```

Installer flags:

| Flag | Effect |
| --- | --- |
| `--dry-run` | Print the plan without performing any mutation. |
| `--config <file>` | Use an alternative JSON source instead of the example template. |
| `--snippets-dir <path>` | Force where `pin-smt-1to1.sh` is installed (default: resolved from `settings.hookscript` via `storage.cfg`). |
| `--no-smt` | Do not install the SMT QEMU hookscript. |
| `--no-sync` | Skip the initial catalog Push-Sync. |
| `--enable-menu` | Enable `vm-boot-menu.service` at boot (attaches to `/dev/tty1`, conflicts with `getty@tty1`; mask getty if needed). |
| `--uninstall` | Remove the installed units and scripts (keeps the JSON config). |
| `--purge-config` | With `--uninstall`, also remove `/usr/local/bin/vm-boot-menu.json`. |

At first boot the orchestrator pushes the catalog in the background (best-effort), then pulls any staged profile and applies it. After each profile run it reports the outcome back to `POST /api/proxmox/boot-report` (best-effort, fire-and-forget). To trigger the interactive menu at early boot on the physical TTY, opt in with `install.sh --enable-menu`; the `vm-boot-sync.timer` keeps the catalog fresh (2 minutes after boot, then every 10 minutes) and is enabled by default.

Useful orchestrator flags: `--test`, `--sync`, `--list-json`, `--dry-run <profile>`, `--profile <id>`, `--config <path>`.

---

## Contributing & Development Governance

Every developer and AI assistant **MUST** review and follow:
- [`AGENTS.md`](AGENTS.md): Authoritative engineering rules, git gates and architecture directives.
- [`ARCHITECTURE.md`](ARCHITECTURE.md): Comprehensive system architecture specification.
- [`CHANGELOG.md`](CHANGELOG.md): Release history in Keep a Changelog format.

---

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.