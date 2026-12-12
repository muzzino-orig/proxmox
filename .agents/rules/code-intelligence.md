---
trigger: always_on
description: Workspace MCP overrides for Proxmox VM Boot Manager (proxmox-code-intel_trace, proxmox-code-intel_postgres, global codegraph projectPath, and stack docs via context7).
---

# WORKSPACE MCP OVERRIDES: Proxmox VM Boot Manager

Extends and specializes `~/.gemini/GEMINI.md` for this repository.

## 1. Active MCP Bindings & Exact Naming

- **Workspace Plugin (`proxmox-code-intel`, via `GetAllPlugins` / `call_mcp_tool` — NOT in global `<mcp_servers>`):**
  - `proxmox-code-intel_trace`: Project-pinned `trace` engine (SCIP + local ONNX embeddings, `TRACE_MCP_REPO_ROOT=/home/ubuntu/host/agy/proxmox`). All `trace:<tool>` shorthand rules in global `GEMINI.md` map to `proxmox-code-intel_trace`.
  - `proxmox-code-intel_postgres`: Read-only PostgreSQL inspector (`--access-mode=restricted`) connected to database `proxmox_vm_boot_manager`.
- **Global MCP (`<mcp_servers>`):** `codegraph`, `context7`.
- **Exact `ServerName` Rule:** Always pass `proxmox-code-intel_trace`, `proxmox-code-intel_postgres`, `codegraph`, or `context7`. Never pass bare `trace`, bare `postgres`, or legacy `proxmox-code-intel_codegraph`.
- **Mandatory `codegraph` Root:** EVERY `codegraph:codegraph_explore` call MUST pass `projectPath: "/home/ubuntu/host/agy/proxmox"`.

## 2. Workspace Routing & Guardrail Deltas

- **Cross-Layer UI -> API -> DB Flows (`codegraph` primary):** Use `codegraph:codegraph_explore(query="...", projectPath="/home/ubuntu/host/agy/proxmox")` for broad architectural orientation or 1-shot tracing of `UI component -> Next.js API route -> Drizzle DB` flows, then switch to `proxmox-code-intel_trace`.
- **TypeScript / React / Next.js SCIP Scope:** `proxmox-code-intel_trace` resolves compiler-grade TypeScript edges across `@/*` path aliases, React/TSX components, hooks, types, schemas, and Next.js entry points (`get_change_impact` is required before editing shared libs, schemas, API routes, or components; `search` supports `kind` and `implements` filters).
- **Additional Non-TS/JS Raw Tool Exceptions:** In addition to the global non-code exceptions, native file read/search/glob tools are permitted for `.sh`, `Dockerfile`, `.xml`, and `.yml` files.
- **Full SCIP Refresh Command:** After large refactors or adding new modules, run:
  `/home/ubuntu/.trace/bin/trace index --force && /home/ubuntu/.trace/bin/trace daemon restart --force`

## 3. Project Database & Stack Documentation

- **PostgreSQL Inspection (`proxmox-code-intel_postgres`):** Use `list_schemas`, `list_objects`, `get_object_details`, `explain_query`, and `execute_sql` (read-only `restricted` mode) to inspect `proxmox_vm_boot_manager` tables, Drizzle migration state, indexes, constraints, and query plans instead of invoking `psql` via shell.
- **Official Library Docs (`context7`):** Resolve and query official docs via `context7:resolve-library-id` and `context7:query-docs` before introducing or modifying APIs for this project's stack: `Next.js 15 App Router`, `React 19`, `Drizzle ORM`, `Tailwind CSS v4`, `Zod`, and `jose`.