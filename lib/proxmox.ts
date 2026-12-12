import https from 'https';
import type { IncomingHttpHeaders } from 'node:http';
import { env } from '@/src/env';
import {
  addAppLog,
  getAppLogs,
  clearAppLogs,
  type AppLogEntry,
} from './memoryLogger';
import { getErrorMessage } from './utils';
import { findProfileInCatalog, getPendingBootProfile } from './bootProfile';
import type { BootProfileEntry } from './bootProfileTypes';

// Proxmox VE Data Types
export interface ProxmoxVM {
  vmid: number;
  name: string;
  status: 'running' | 'stopped' | 'paused';
  cpu?: number; // 0.0 - 1.0
  cpus?: number;
  mem?: number; // bytes
  maxmem?: number; // bytes
  disk?: number;
  maxdisk?: number;
  uptime?: number; // seconds
  netin?: number;
  netout?: number;
  type?: 'qemu' | 'lxc';
  node?: string;
}

export interface ProxmoxNodeStatus {
  node: string;
  online: boolean;
  uptime?: number;
  cpu?: number;
  memory?: {
    used: number;
    total: number;
    free: number;
  };
  disk?: {
    used: number;
    total: number;
    free: number;
  };
  pveversion?: string;
  kversion?: string;
  loadavg?: [number, number, number] | (number | string)[];
  latencyMs?: number;
  isSimulated?: boolean;
}

export interface ProxmoxPublicStatus {
  online: boolean;
  host: string;
  port: number;
  node: string;
  latencyMs: number | null;
  lastChecked: string | null;
  statusMessage: string;
  isSimulated?: boolean;
  discoveredNode?: string;
}

// Proxmox VE Log Entry re-uses unified in-memory AppLogEntry (strictly RAM, max 1h TTL)
export type ProxmoxLogEntry = AppLogEntry;

export function addProxmoxLog(log: Omit<AppLogEntry, 'id' | 'timestamp' | 'timestampMs'> & { timestamp?: string }) {
  return addAppLog(log);
}

export function getProxmoxLogs(): AppLogEntry[] {
  return getAppLogs();
}

export function clearProxmoxLogs(): void {
  clearAppLogs();
}

// In-memory token and node caching
interface TicketCache {
  ticket: string;
  csrfToken: string;
  expiresAt: number;
}

let cachedTicket: TicketCache | null = null;
let discoveredNodeName: string | null = null;

// High-performance HTTPS Agent with Connection Pooling & Keep-Alive to eliminate TLS handshake overhead on LAN
const httpsAgent = new https.Agent({
  rejectUnauthorized: !env.PROXMOX_SSL_INSECURE,
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 20,
  maxFreeSockets: 10,
  timeout: 8000,
});

/** ACPI polling timeout before falling back to a forced guest stop. */
const DEFAULT_SHUTDOWN_TIMEOUT_SEC = 60;
/** Pause allowing vfio-pci registers to be released after every guest stops. */
const PCI_SETTLING_DELAY_MS = 3000;

// Simulated state used whenever the RFC1918 LAN is unreachable (Directive 6 parity).
const defaultServerState = {
  isPoweredOn: true, // Node starts powered on so previews render rich telemetry immediately.
  bootStartedAt: Date.now() - 4 * 60 * 60 * 1000,
  lanUnreachable: process.env.ENABLE_SIMULATION === 'true',
};

const defaultSimulatedVms: ProxmoxVM[] = [
  {
    vmid: 100,
    name: 'Workstation Primary',
    status: 'running',
    cpu: 0.18,
    cpus: 8,
    mem: 25769803776,
    maxmem: 25769803776,
    disk: 53687091200,
    maxdisk: 107374182400,
    uptime: 14400,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
  {
    vmid: 105,
    name: 'Workstation Secondary',
    status: 'stopped',
    cpu: 0,
    cpus: 8,
    mem: 0,
    maxmem: 17179869184,
    disk: 0,
    maxdisk: 107374182400,
    uptime: 0,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
  {
    vmid: 110,
    name: 'Compute Node',
    status: 'stopped',
    cpu: 0,
    cpus: 4,
    mem: 0,
    maxmem: 17179869184,
    disk: 0,
    maxdisk: 53687091200,
    uptime: 0,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
];

const globalProxmox = globalThis as unknown as {
  simulatedServerState?: typeof defaultServerState;
  simulatedVms?: ProxmoxVM[];
};

if (!globalProxmox.simulatedServerState) {
  globalProxmox.simulatedServerState = { ...defaultServerState };
}
if (!globalProxmox.simulatedVms) {
  globalProxmox.simulatedVms = defaultSimulatedVms.map((v) => ({ ...v }));
}

const simulatedServerState = globalProxmox.simulatedServerState;
const simulatedVms = globalProxmox.simulatedVms;

function getBaseHost(): string {
  return env.PROXMOX_HOST;
}

function getBasePort(): number {
  return env.PROXMOX_PORT;
}

/**
 * Normalizes username to guarantee valid Proxmox realm (defaults to @pam if missing)
 */
export function getNormalizedUser(): string {
  const user = env.PROXMOX_USER ? env.PROXMOX_USER.trim() : 'root@pam';
  if (user.includes('!') || user.includes('@')) {
    return user;
  }
  return `${user}@pam`;
}

/**
 * Checks if configured credentials represent a Proxmox API Token
 */
export function isApiTokenConfig(): boolean {
  return Boolean(env.PROXMOX_USER && env.PROXMOX_USER.includes('!'));
}

/**
 * Raw HTTPS request helper compatible with self-signed SSL, keep-alive and diagnostics logging
 */
/** Narrowing helper: true when the value is a non-null, non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads a string field from an unknown payload defensively (Directive 13). */
function readString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Reads a finite number from an unknown payload, falling back to the given default. */
function readNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

/** Normalizes an unknown value into an array when it really is one. */
function toArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Unwraps the pveproxy `{ data: ... }` envelope, returning null when it is absent. */
function pveData(response: { data: unknown }): unknown {
  if (!isRecord(response.data)) {
    return null;
  }
  return response.data.data ?? null;
}

/** Extracts a human readable error description from a pveproxy payload. */
function pveErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    const message = payload.message ?? payload.errors;
    if (typeof message === 'string' && message.length > 0) {
      return message;
    }
  }
  return fallback;
}

/** Extracts a `{ used, total, free }` byte triple from an unknown payload. */
function readByteTriple(value: unknown): { used: number; total: number; free: number } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return {
    used: readNumber(value.used),
    total: readNumber(value.total, 1),
    free: readNumber(value.free),
  };
}

/** Maps a raw pveproxy guest record into the normalized ProxmoxVM shape. */
function toProxmoxVM(
  item: Record<string, unknown>,
  fallbackNode: string,
  namePrefix: string,
  forcedType?: ProxmoxVM['type']
): ProxmoxVM {
  const vmid = readNumber(item.vmid);
  return {
    vmid,
    name: readString(item.name) ?? `${namePrefix}-${vmid}`,
    status: item.status === 'running' || item.status === 'paused' ? item.status : 'stopped',
    cpu: readNumber(item.cpu),
    cpus: readNumber(item.maxcpu ?? item.cpus, 1),
    mem: readNumber(item.mem),
    maxmem: readNumber(item.maxmem, 1),
    disk: readNumber(item.disk),
    maxdisk: readNumber(item.maxdisk, 1),
    uptime: readNumber(item.uptime),
    type: forcedType ?? (item.type === 'lxc' ? 'lxc' : 'qemu'),
    node: readString(item.node) ?? fallbackNode,
  };
}

/** Builds a compact, safe log description for an arbitrary pveproxy payload. */
function describeProxmoxPayload(parsed: unknown, rawData: string): string {
  if (!isRecord(parsed)) {
    return rawData.slice(0, 150);
  }
  const summary = parsed.errors ?? parsed.message ?? parsed.data ?? 'OK';
  const text = typeof summary === 'string' ? summary : JSON.stringify(summary);
  return text.slice(0, 300);
}

export async function proxmoxFetch(
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    logCategory?: ProxmoxLogEntry['category'];
    skipLog?: boolean;
  } = {}
): Promise<{ status: number; data: unknown; headers: IncomingHttpHeaders; durationMs: number }> {
  if (process.env.ENABLE_SIMULATION === 'true') {
    throw new Error('LAN simulation mode active (ENABLE_SIMULATION=true)');
  }

  const host = getBaseHost();
  const port = getBasePort();
  const normalizedPath = path.startsWith('/api2/json') || path === '/' || path.startsWith('/?')
    ? path
    : `/api2/json${path.startsWith('/') ? path : `/${path}`}`;

  const timeoutMs = options.timeoutMs ?? 7000;
  const method = (options.method || 'GET').toUpperCase();
  const startTime = Date.now();

  const bodyBuffer = options.body ? Buffer.from(options.body, 'utf-8') : null;
  const headers: Record<string, string | number> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    ...options.headers,
  };

  // Critical fix for Proxmox VE pveproxy:
  // pveproxy returns HTTP 501 Not Implemented if Content-Length is missing on POST/PUT requests
  // because its internal HTTP parser does not support chunked transfer encoding (Transfer-Encoding: chunked)
  if (bodyBuffer) {
    headers['Content-Length'] = String(bodyBuffer.length);
  } else if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
    headers['Content-Length'] = '0';
  }

  return new Promise((resolve, reject) => {
    try {
      const req = https.request(
        {
          hostname: host,
          port,
          path: normalizedPath,
          method,
          agent: httpsAgent,
          family: 4, // Enforce IPv4 to avoid AAAA/IPv6 resolution delays on LAN
          rejectUnauthorized: !env.PROXMOX_SSL_INSECURE,
          timeout: timeoutMs,
          headers,
        },
        (res) => {
          let rawData = '';
          res.on('data', (chunk) => {
            rawData += chunk;
          });
          res.on('end', () => {
            const durationMs = Date.now() - startTime;
            let parsed: unknown = null;
            try {
              parsed = rawData ? JSON.parse(rawData) : null;
            } catch {
              parsed = rawData;
            }

            const statusCode = res.statusCode || 200;

            if (!options.skipLog) {
              addProxmoxLog({
                category: options.logCategory || 'CONNECTIVITY',
                level: statusCode >= 400 ? 'error' : statusCode >= 300 ? 'warn' : 'info',
                action: `${method} ${normalizedPath}`,
                endpoint: normalizedPath,
                httpStatus: statusCode,
                durationMs,
                details: describeProxmoxPayload(parsed, rawData),
              });
            }

            resolve({
              status: statusCode,
              data: parsed,
              headers: res.headers,
              durationMs,
            });
          });
        }
      );

      req.on('timeout', () => {
        const durationMs = Date.now() - startTime;
        req.destroy(new Error(`Timeout of ${timeoutMs}ms reaching Proxmox ${host}:${port}`));
        if (!options.skipLog) {
          addProxmoxLog({
            category: options.logCategory || 'CONNECTIVITY',
            level: 'error',
            action: `${method} ${normalizedPath}`,
            endpoint: normalizedPath,
            durationMs,
            error: `Network timeout (${timeoutMs}ms) to ${host}:${port}`,
          });
        }
      });

      req.on('error', (err) => {
        const durationMs = Date.now() - startTime;
        if (!options.skipLog) {
          addProxmoxLog({
            category: options.logCategory || 'CONNECTIVITY',
            level: 'error',
            action: `${method} ${normalizedPath}`,
            endpoint: normalizedPath,
            durationMs,
            error: err.message,
          });
        }
        reject(err);
      });

      if (bodyBuffer) {
        req.write(bodyBuffer);
      }
      req.end();
    } catch (err: unknown) {
      reject(err);
    }
  });
}

/**
 * Generates authentication headers supporting both API Token and Ticket Session
 */
export async function getProxmoxAuthHeaders(method: string = 'GET'): Promise<{
  headers: Record<string, string>;
  authType: 'token' | 'ticket';
}> {
  // 1. API Token Authentication (if user contains '!')
  if (isApiTokenConfig()) {
    return {
      headers: {
        Authorization: `PVEAPIToken=${env.PROXMOX_USER}=${env.PROXMOX_PASSWORD}`,
      },
      authType: 'token',
    };
  }

  // 2. Ticket Session Authentication
  const { ticket, csrfToken } = await getProxmoxTicket();
  const headers: Record<string, string> = {
    Cookie: `PVEAuthCookie=${ticket}`,
  };
  if (method !== 'GET' && method !== 'HEAD' && csrfToken) {
    headers.CSRFPreventionToken = csrfToken;
  }
  return { headers, authType: 'ticket' };
}

/**
 * Authenticates with Proxmox VE ticket API (POST /access/ticket)
 */
export async function getProxmoxTicket(): Promise<{ ticket: string; csrfToken: string }> {
  const now = Date.now();
  if (cachedTicket && cachedTicket.expiresAt > now + 15 * 60 * 1000) {
    return { ticket: cachedTicket.ticket, csrfToken: cachedTicket.csrfToken };
  }

  const username = getNormalizedUser();
  const body = new URLSearchParams({
    username,
    password: env.PROXMOX_PASSWORD,
  }).toString();

  addProxmoxLog({
    category: 'AUTH',
    level: 'info',
    action: `Session ticket request for user "${username}"`,
    endpoint: '/api2/json/access/ticket',
  });

  const res = await proxmoxFetch('/access/ticket', {
    method: 'POST',
    body,
    timeoutMs: 5000,
    logCategory: 'AUTH',
  });

  const ticketPayload = pveData(res);
  if (res.status !== 200 || !isRecord(ticketPayload) || !readString(ticketPayload.ticket)) {
    const errorDetails = pveErrorMessage(
      res.data,
      res.status === 401
        ? 'Invalid credentials or wrong realm (use user@pam)'
        : res.status === 501
        ? 'HTTP 501 Not Implemented'
        : `HTTP ${res.status}`
    );
    addProxmoxLog({
      category: 'AUTH',
      level: 'error',
      action: 'Proxmox authentication failed',
      endpoint: '/api2/json/access/ticket',
      httpStatus: res.status,
      error: errorDetails,
      details: `Verify PROXMOX_USER (${username}) and PROXMOX_PASSWORD. For API tokens, format as user@realm!tokenid.`,
    });
    throw new Error(`Proxmox authentication failed (HTTP ${res.status}): ${errorDetails}`);
  }

  const ticket = readString(ticketPayload.ticket) ?? '';
  const CSRFPreventionToken = readString(ticketPayload.CSRFPreventionToken) ?? '';
  cachedTicket = {
    ticket,
    csrfToken: CSRFPreventionToken,
    expiresAt: now + 2 * 60 * 60 * 1000, // Valid for 2 hours
  };

  addProxmoxLog({
    category: 'AUTH',
    level: 'success',
    action: `Proxmox session authenticated successfully for "${username}"`,
    endpoint: '/api2/json/access/ticket',
    httpStatus: 200,
  });

  return { ticket, csrfToken: CSRFPreventionToken };
}

/**
 * Ultra-fast Public Server Status check (<10ms on LAN).
 * Probes root GUI entry point or authenticated /version to bypass pveproxy 3-second anti-bruteforce delay.
 */
export async function checkProxmoxPublicStatus(): Promise<ProxmoxPublicStatus> {
  const startTime = Date.now();
  const host = getBaseHost();
  const port = getBasePort();
  const configuredNode = env.PROXMOX_NODE;

  try {
    // 1. FAST PROBE: Query root '/' (the Proxmox Web GUI login HTML).
    // Proxmox pveproxy immediately answers GET / with HTTP 200 in 1-5ms without triggering the 3-second unauthenticated delay!
    const probeRes = await proxmoxFetch('/', {
      method: 'GET',
      timeoutMs: 3500,
      skipLog: true,
    });

    const latencyMs = probeRes.durationMs || Date.now() - startTime;
    const isAlive = probeRes.status >= 200 && probeRes.status < 500;

    if (isAlive) {
      // Optional background version retrieval if authenticated
      let pveRelease = '';
      if (cachedTicket || isApiTokenConfig()) {
        try {
          const auth = await getProxmoxAuthHeaders('GET');
          const verRes = await proxmoxFetch('/version', {
            method: 'GET',
            headers: auth.headers,
            timeoutMs: 2000,
            skipLog: true,
          });
          const versionPayload = pveData(verRes);
          if (verRes.status === 200 && isRecord(versionPayload)) {
            pveRelease =
              readString(versionPayload.release) ?? readString(versionPayload.version) ?? '';
          }
        } catch {
          // non-fatal
        }
      }

      const activeNode = discoveredNodeName || configuredNode;

      return {
        online: true,
        host,
        port,
        node: activeNode,
        discoveredNode: discoveredNodeName || undefined,
        latencyMs,
        lastChecked: new Date().toISOString(),
        statusMessage: `Nodo PVE attivo e reattivo (${latencyMs}ms${pveRelease ? ` • ${pveRelease}` : ''})`,
        isSimulated: false,
      };
    }

    return {
      online: false,
      host,
      port,
      node: configuredNode,
      latencyMs: null,
      lastChecked: new Date().toISOString(),
      statusMessage: `Nodo non risponde (HTTP ${probeRes.status})`,
      isSimulated: false,
    };
  } catch (err: unknown) {
    if (process.env.ENABLE_SIMULATION === 'true') {
      const isPower = simulatedServerState.isPoweredOn;
      const uptimeSec = isPower ? Math.floor((Date.now() - simulatedServerState.bootStartedAt) / 1000) : 0;
      return {
        online: isPower,
        host,
        port,
        node: configuredNode,
        latencyMs: isPower ? 6 : null,
        lastChecked: new Date().toISOString(),
        statusMessage: isPower
          ? `[Simulazione LAN] Nodo Proxmox online (Uptime: ${uptimeSec}s)`
          : `[Simulazione LAN] Server Spento (Pronto per Wake-on-LAN)`,
        isSimulated: true,
      };
    }

    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
    let explanation = `Server Non Raggiungibile a ${host}:${port}`;
    if (code === 'ETIMEDOUT') {
      explanation += ' (ETIMEDOUT: Timeout)';
    } else if (code === 'ECONNREFUSED') {
      explanation += ' (ECONNREFUSED: Porta 8006 chiusa o pveproxy non attivo)';
    } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
      explanation += ' (EHOSTUNREACH: Rete LAN non raggiungibile)';
    } else {
      explanation += ` (${getErrorMessage(err, 'Offline')})`;
    }

    return {
      online: false,
      host,
      port,
      node: configuredNode,
      latencyMs: null,
      lastChecked: new Date().toISOString(),
      statusMessage: explanation,
      isSimulated: false,
    };
  }
}

/**
 * Discovers active nodes and saves the effective node name
 */
export async function discoverProxmoxNodes(): Promise<string[]> {
  try {
    const auth = await getProxmoxAuthHeaders('GET');
    const res = await proxmoxFetch('/nodes', {
      method: 'GET',
      headers: auth.headers,
      timeoutMs: 5000,
      logCategory: 'NODE',
    });

    const nodesPayload = pveData(res);
    if (res.status === 200 && Array.isArray(nodesPayload)) {
      const nodes = nodesPayload
        .map((entry) => (isRecord(entry) ? readString(entry.node) : null))
        .filter((name): name is string => Boolean(name));
      if (nodes.length > 0) {
        discoveredNodeName = nodes[0];
        addProxmoxLog({
          category: 'NODE',
          level: 'success',
          action: `Rilevati nodi Proxmox: [${nodes.join(', ')}]`,
          endpoint: '/api2/json/nodes',
          details: `Nodo primario selezionato: "${discoveredNodeName}". (Configurato: "${env.PROXMOX_NODE}")`,
        });
      }
      return nodes;
    }
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'NODE',
      level: 'warn',
      action: 'Tentativo scoperta nodi fallito',
      endpoint: '/api2/json/nodes',
      error: getErrorMessage(err),
    });
  }
  return [];
}

/**
 * Fetches Virtual Machines and LXC Containers with cluster-wide discovery
 */
export async function getProxmoxVMs(): Promise<{
  vms: ProxmoxVM[];
  isSimulated?: boolean;
  discoveredNode?: string;
  sourceEndpoint?: string;
}> {
  try {
    const auth = await getProxmoxAuthHeaders('GET');

    // 1. Primary Strategy: Universal Cluster Resources query (works on single nodes and clusters, returns both QEMU and LXC!)
    addProxmoxLog({
      category: 'VMS',
      level: 'info',
      action: 'Interrogazione risorse virtuali (/cluster/resources?type=vm)',
      endpoint: '/api2/json/cluster/resources?type=vm',
    });

    const clusterRes = await proxmoxFetch('/cluster/resources?type=vm', {
      method: 'GET',
      headers: auth.headers,
      timeoutMs: 6000,
      logCategory: 'VMS',
    });

    const clusterPayload = pveData(clusterRes);
    if (clusterRes.status === 200 && Array.isArray(clusterPayload)) {
      const rawList = clusterPayload.filter(isRecord);
      const primaryNode = rawList.length > 0 ? readString(rawList[0].node) : null;
      if (primaryNode) {
        discoveredNodeName = primaryNode;
      }

      const vms: ProxmoxVM[] = rawList.map((item) => toProxmoxVM(item, env.PROXMOX_NODE, 'VM'));

      vms.sort((a, b) => a.vmid - b.vmid);

      addProxmoxLog({
        category: 'VMS',
        level: 'success',
        action: `Recuperate con successo ${vms.length} macchine virtuali da /cluster/resources`,
        endpoint: '/api2/json/cluster/resources?type=vm',
        details: `Trovate: ${vms.map((v) => `#${v.vmid} (${v.name} - ${v.status})`).join(', ') || 'Nessuna VM configurata su Proxmox'}`,
      });

      return {
        vms,
        isSimulated: false,
        discoveredNode: discoveredNodeName || undefined,
        sourceEndpoint: '/cluster/resources?type=vm',
      };
    }

    // 2. Secondary Strategy: Node-specific QEMU + LXC endpoints
    const nodes = await discoverProxmoxNodes();
    const targetNode = discoveredNodeName || (nodes.length > 0 ? nodes[0] : env.PROXMOX_NODE);

    addProxmoxLog({
      category: 'VMS',
      level: 'info',
      action: `Fallback: Interrogazione QEMU sul nodo "${targetNode}"`,
      endpoint: `/api2/json/nodes/${targetNode}/qemu`,
    });

    const [qemuRes, lxcRes] = await Promise.all([
      proxmoxFetch(`/nodes/${targetNode}/qemu`, {
        method: 'GET',
        headers: auth.headers,
        timeoutMs: 5000,
        logCategory: 'VMS',
      }).catch(() => ({ status: 500, data: null, headers: {}, durationMs: 0 })),
      proxmoxFetch(`/nodes/${targetNode}/lxc`, {
        method: 'GET',
        headers: auth.headers,
        timeoutMs: 5000,
        logCategory: 'VMS',
      }).catch(() => ({ status: 500, data: null, headers: {}, durationMs: 0 })),
    ]);

    const combined: ProxmoxVM[] = [];

    const qemuPayload = pveData(qemuRes);
    if (qemuRes.status === 200 && Array.isArray(qemuPayload)) {
      qemuPayload
        .filter(isRecord)
        .forEach((item) => combined.push(toProxmoxVM(item, targetNode, 'VM', 'qemu')));
    }

    const lxcPayload = pveData(lxcRes);
    if (lxcRes.status === 200 && Array.isArray(lxcPayload)) {
      lxcPayload
        .filter(isRecord)
        .forEach((item) => combined.push(toProxmoxVM(item, targetNode, 'CT', 'lxc')));
    }

    if (combined.length > 0 || (qemuRes.status === 200 && lxcRes.status === 200)) {
      combined.sort((a, b) => a.vmid - b.vmid);
      addProxmoxLog({
        category: 'VMS',
        level: 'success',
        action: `Recuperate ${combined.length} macchine (QEMU+LXC) dal nodo "${targetNode}"`,
        endpoint: `/api2/json/nodes/${targetNode}/qemu`,
      });
      return {
        vms: combined,
        isSimulated: false,
        discoveredNode: targetNode,
        sourceEndpoint: `/nodes/${targetNode}/qemu`,
      };
    }

    throw new Error(
      `Impossibile leggere le VM: Risposta cluster (HTTP ${clusterRes.status}), QEMU (HTTP ${qemuRes.status}). Verifica permessi utente PVE.`
    );
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'VMS',
      level: 'error',
      action: 'Errore durante il recupero delle macchine virtuali',
      error: getErrorMessage(err),
    });

    if (process.env.ENABLE_SIMULATION === 'true' && simulatedServerState.isPoweredOn) {
      return {
        vms: simulatedVms.map((v) => ({ ...v })),
        isSimulated: true,
      };
    }

    throw err;
  }
}

/**
 * Fetches Node Hardware / Status summary
 */
export async function getProxmoxNodeStatus(): Promise<ProxmoxNodeStatus> {
  let targetNode = discoveredNodeName || env.PROXMOX_NODE;
  try {
    const auth = await getProxmoxAuthHeaders('GET');
    let res = await proxmoxFetch(`/nodes/${targetNode}/status`, {
      method: 'GET',
      headers: auth.headers,
      timeoutMs: 5000,
      logCategory: 'NODE',
    });

    // If HTTP 404/500/502 and node name was not yet discovered, attempt discovery
    if ((res.status === 404 || res.status === 500 || res.status === 502) && !discoveredNodeName) {
      const nodes = await discoverProxmoxNodes();
      if (nodes.length > 0 && nodes[0] !== targetNode) {
        targetNode = nodes[0];
        discoveredNodeName = targetNode;
        res = await proxmoxFetch(`/nodes/${targetNode}/status`, {
          method: 'GET',
          headers: auth.headers,
          timeoutMs: 5000,
          logCategory: 'NODE',
        });
      }
    }

    const statusPayload = pveData(res);
    if (res.status === 200 && isRecord(statusPayload)) {
      const data = statusPayload;

      // Robustly sanitize loadavg (the API may return strings like ["0.15", "0.20", "0.18"]).
      const loadavgRaw = toArray(data.loadavg);
      let safeLoadavg: [number, number, number] | undefined = undefined;
      if (loadavgRaw.length > 0) {
        const parsed = loadavgRaw.map((v) => readNumber(v));
        safeLoadavg = [parsed[0] ?? 0, parsed[1] ?? 0, parsed[2] ?? 0];
      }

      return {
        node: targetNode,
        online: true,
        uptime: readNumber(data.uptime),
        cpu: readNumber(data.cpu),
        memory: readByteTriple(data.memory),
        disk: readByteTriple(data.rootfs),
        pveversion: readString(data.pveversion) ?? undefined,
        kversion: readString(data.kversion) ?? undefined,
        loadavg: safeLoadavg,
        isSimulated: false,
      };
    }

    throw new Error(`Errore lettura stato nodo "${targetNode}": HTTP ${res.status}`);
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'NODE',
      level: 'error',
      action: `Errore recupero metriche nodo "${targetNode}"`,
      endpoint: `/api2/json/nodes/${targetNode}/status`,
      error: getErrorMessage(err),
    });

    if (process.env.ENABLE_SIMULATION === 'true' && simulatedServerState.isPoweredOn) {
      return {
        node: targetNode,
        online: true,
        uptime: Math.floor((Date.now() - simulatedServerState.bootStartedAt) / 1000),
        cpu: 0.12,
        memory: {
          used: 18874368000,
          total: 67108864000,
          free: 48234496000,
        },
        disk: {
          used: 48318382080,
          total: 500107862016,
          free: 451789479936,
        },
        pveversion: 'pve-manager/8.2.4/e602e33b',
        kversion: 'Linux 6.8.8-2-pve #1 SMP PREEMPT_DYNAMIC',
        loadavg: [0.45, 0.32, 0.28],
        isSimulated: true,
      };
    }
    throw err;
  }
}

/**
 * Triggers clean ACPI node shutdown via Proxmox API
 */
export async function shutdownProxmoxNode(): Promise<{ success: boolean; message: string }> {
  const targetNode = discoveredNodeName || env.PROXMOX_NODE;
  try {
    const auth = await getProxmoxAuthHeaders('POST');
    const body = new URLSearchParams({
      command: 'shutdown',
    }).toString();

    addProxmoxLog({
      category: 'SHUTDOWN',
      level: 'warn',
      action: `Invio comando di arresto ACPI al nodo "${targetNode}"`,
      endpoint: `/api2/json/nodes/${targetNode}/status`,
    });

    const res = await proxmoxFetch(`/nodes/${targetNode}/status`, {
      method: 'POST',
      body,
      headers: auth.headers,
      timeoutMs: 8000,
      logCategory: 'SHUTDOWN',
    });

    if (res.status === 200) {
      cachedTicket = null;
      addProxmoxLog({
        category: 'SHUTDOWN',
        level: 'success',
        action: `Comando di arresto accettato con successo dal nodo "${targetNode}"`,
        endpoint: `/api2/json/nodes/${targetNode}/status`,
        httpStatus: 200,
      });
      return { success: true, message: `Comando di arresto inviato con successo al nodo "${targetNode}".` };
    }

    throw new Error(
      `Errore spegnimento nodo (HTTP ${res.status}): ${pveErrorMessage(res.data, 'Comando rifiutato')}`
    );
  } catch (err: unknown) {
    if (process.env.ENABLE_SIMULATION === 'true') {
      simulatedServerState.isPoweredOn = false;
      simulatedServerState.bootStartedAt = 0;
      cachedTicket = null;
      return { success: true, message: `[Simulazione] Segnale di arresto inviato. Il server Proxmox si sta spegnendo.` };
    }
    throw err;
  }
}

/**
 * Development helper to simulate server boot after WoL
 */
export function simulateServerPowerOn() {
  simulatedServerState.isPoweredOn = true;
  simulatedServerState.bootStartedAt = Date.now();
  addProxmoxLog({
    category: 'WOL',
    level: 'info',
    action: 'Simulazione avvio server Proxmox (Magic Packet ricevuto)',
  });
}

/**
 * Triggers a native Proxmox node reboot via the pveproxy REST API.
 *
 * Profile switching on a live host is delegated to Proxmox itself: the platform
 * performs a clean ACPI guest shutdown before restarting, and the boot menu
 * applies the staged profile through the authenticated State-Pull consume.
 * This keeps the Web App free of any hardcoded VM hardware orchestration
 * (Directive 9) and reduces the operation to a single API call.
 */
export async function rebootProxmoxNode(): Promise<{ success: boolean; message: string }> {
  const targetNode = discoveredNodeName || env.PROXMOX_NODE;

  // Simulation parity (Directive 6): no LAN reachability required.
  if (process.env.ENABLE_SIMULATION === 'true') {
    simulatedServerState.isPoweredOn = true;
    simulatedServerState.bootStartedAt = Date.now();
    cachedTicket = null;

    // Reconcile simulated guests against the staged profile when one exists.
    const staged = getPendingBootProfile(false);
    if (staged.active && staged.profile) {
      const { entry } = await findProfileInCatalog(staged.profile);
      if (entry && entry.type === 'vm_profile') {
        const wanted = new Set(entry.vms.map((vm) => vm.vmid));
        for (const vm of simulatedVms) {
          if (vm.status === 'running' && !wanted.has(vm.vmid)) {
            vm.status = 'stopped';
            vm.uptime = 0;
            vm.cpu = 0;
            vm.mem = 0;
          }
        }
      }
    }

    addProxmoxLog({
      category: 'NODE',
      level: 'success',
      action: 'REBOOT_REQUESTED',
      details: `[Simulation] Reboot command accepted by node "${targetNode}".`,
    });
    return { success: true, message: '[Simulazione] Comando di riavvio inviato al nodo Proxmox.' };
  }

  addProxmoxLog({
    category: 'NODE',
    level: 'warn',
    action: 'REBOOT_REQUESTED',
    details: `Reboot command dispatched to node "${targetNode}" (guests shut down cleanly by Proxmox ACPI).`,
  });

  try {
    const auth = await getProxmoxAuthHeaders('POST');
    const body = new URLSearchParams({ command: 'reboot' }).toString();

    const res = await proxmoxFetch(`/nodes/${targetNode}/status`, {
      method: 'POST',
      body,
      headers: auth.headers,
      timeoutMs: 8000,
      logCategory: 'NODE',
    });

    if (res.status === 200) {
      cachedTicket = null;
      addProxmoxLog({
        category: 'NODE',
        level: 'success',
        action: 'REBOOT_ACCEPTED',
        details: `Reboot command accepted by node "${targetNode}".`,
        httpStatus: 200,
      });
      return { success: true, message: `Comando di riavvio inviato con successo al nodo "${targetNode}".` };
    }

    throw new Error(`Node reboot rejected (HTTP ${res.status}).`);
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'NODE',
      level: 'error',
      action: 'REBOOT_FAILED',
      error: getErrorMessage(err),
    });
    throw err;
  }
}

/**
 * Waits for a VM to transition to 'stopped' state (releasing HugePages and GPU).
 * Mirrors vm-boot-menu.sh polling loop: if maxTimeoutSec is exceeded, executes forced stop (qm stop) with extra 3s pause.
 */
export async function waitVmStopped(
  targetNode: string,
  type: 'qemu' | 'lxc',
  vmid: number,
  maxTimeoutSec: number = DEFAULT_SHUTDOWN_TIMEOUT_SEC
): Promise<{ stopped: boolean; forced: boolean }> {
  const auth = await getProxmoxAuthHeaders('GET');
  const postAuth = await getProxmoxAuthHeaders('POST');
  const startTime = Date.now();

  addProxmoxLog({
    category: 'VMS',
    level: 'info',
    action: `Attesa rilascio risorse (HugePages e GPU) da parte della VM #${vmid}`,
    details: `Polling stato (fino a ${maxTimeoutSec}s)...`,
  });

  while (Date.now() - startTime < maxTimeoutSec * 1000) {
    await new Promise((r) => setTimeout(r, 1000));
    try {
      const statusRes = await proxmoxFetch(`/nodes/${targetNode}/${type}/${vmid}/status/current`, {
        method: 'GET',
        headers: auth.headers,
        timeoutMs: 3000,
        skipLog: true,
      });

      const statusPayload = pveData(statusRes);
      if (
        statusRes.status === 200 &&
        isRecord(statusPayload) &&
        readString(statusPayload.status) === 'stopped'
      ) {
        const elapsedSec = Math.round((Date.now() - startTime) / 1000);
        addProxmoxLog({
          category: 'VMS',
          level: 'success',
          action: `VM #${vmid} arrestata con successo (ACPI)`,
          details: `Risorse rilasciate dopo ${elapsedSec}s.`,
        });
        return { stopped: true, forced: false };
      }
    } catch {
      // Continue polling on transient error
    }
  }

  // Timeout reached: Execute forced stop (qm stop)
  addProxmoxLog({
    category: 'VMS',
    level: 'warn',
    action: `Timeout di ${maxTimeoutSec}s superato per VM #${vmid}. Il Guest non risponde all'ACPI.`,
    details: 'Esecuzione arresto forzato (stop)...',
  });

  try {
    await proxmoxFetch(`/nodes/${targetNode}/${type}/${vmid}/status/stop`, {
      method: 'POST',
      headers: postAuth.headers,
      timeoutMs: 8000,
      logCategory: 'VMS',
    });
  } catch (err: unknown) {
    addProxmoxLog({
      category: 'VMS',
      level: 'error',
      action: `Arresto forzato VM #${vmid} fallito`,
      error: getErrorMessage(err),
    });
  }

  // Extra pause for kernel to terminate QEMU process
  await new Promise((r) => setTimeout(r, 3000));
  return { stopped: true, forced: true };
}

/**
 * Triggers clean ACPI shutdown to all currently running VMs while keeping the Proxmox node online.
 * Fully synchronized with spegni_tutte_le_vm in proxmox/vm-boot-menu.sh:
 * - Sends ACPI shutdown
 * - Polls up to 60 seconds until status becomes 'stopped' (HugePages & GPU released)
 * - Forces qm stop if 60s timeout is exceeded
 * - Pauses 3 seconds for PCI driver settling (vfio-pci register cleanup)
 */
export async function shutdownAllProxmoxVMs(): Promise<{
  success: boolean;
  message: string;
  count: number;
  stoppedVmids: number[];
}> {
  const targetNode = discoveredNodeName || env.PROXMOX_NODE;
  addAppLog({
    category: 'VMS',
    level: 'warn',
    action: 'SHUTDOWN_ALL_VMS',
    details: `Richiesta arresto di tutte le VM attive sul nodo "${targetNode}" (nodo host rimane acceso)`,
  });

  const stoppedVmids: number[] = [];

  // Simulation parity (Directive 6): no LAN reachability required.
  if (process.env.ENABLE_SIMULATION === 'true') {
    simulatedVms.forEach((v) => {
      if (v.status === 'running') {
        stoppedVmids.push(v.vmid);
        v.status = 'stopped';
        v.uptime = 0;
        v.cpu = 0;
        v.mem = 0;
      }
    });

    addProxmoxLog({
      category: 'SHUTDOWN',
      level: 'success',
      action: `[Simulazione] Arresto ACPI di tutte le VM (${stoppedVmids.length} arrestate)`,
      details:
        stoppedVmids.length > 0
          ? `Arrestate macchine: [${stoppedVmids.map((id) => `#${id}`).join(', ')}]. Pausa assestamento PCI (3s) completata. Il server Proxmox rimane acceso.`
          : 'Nessuna macchina virtuale era attiva.',
    });

    return {
      success: true,
      message:
        stoppedVmids.length > 0
          ? `Arresto completato. ${stoppedVmids.length} macchine virtuali arrestate. Assestamento driver PCI completato. Il nodo Proxmox rimane attivo.`
          : 'Nessuna macchina virtuale attiva da arrestare. Il nodo Proxmox rimane attivo.',
      count: stoppedVmids.length,
      stoppedVmids,
    };
  }

  // Real Proxmox VE production call
  const auth = await getProxmoxAuthHeaders('POST');
  const vmListResult = await getProxmoxVMs();
  const runningList = vmListResult.vms.filter((v) => v.status === 'running');

  if (runningList.length === 0) {
    return {
      success: true,
      message: 'Nessuna macchina virtuale attiva al momento. Il nodo Proxmox rimane attivo.',
      count: 0,
      stoppedVmids: [],
    };
  }

  const errors: string[] = [];

  // 1. Invio segnale soft-off (ACPI) e attesa rilascio risorse (HugePages e GPU) con timeout 60s
  for (const vm of runningList) {
    const nodeName = vm.node || targetNode;
    try {
      addProxmoxLog({
        category: 'SHUTDOWN',
        level: 'info',
        action: `Invio segnale soft-off (ACPI) a VM #${vm.vmid} (${vm.name})`,
        endpoint: `/api2/json/nodes/${nodeName}/${vm.type}/${vm.vmid}/status/shutdown`,
      });

      await proxmoxFetch(`/nodes/${nodeName}/${vm.type}/${vm.vmid}/status/shutdown`, {
        method: 'POST',
        headers: auth.headers,
        timeoutMs: 8000,
        logCategory: 'VMS',
      });

      // Polling loop fino a 'stopped' con fallback qm stop al timeout di 60s
      await waitVmStopped(
        nodeName,
        vm.type || 'qemu',
        vm.vmid,
        DEFAULT_SHUTDOWN_TIMEOUT_SEC
      );
      stoppedVmids.push(vm.vmid);
    } catch (err: unknown) {
      const errDetail = getErrorMessage(err);
      errors.push(`VM #${vm.vmid}: ${errDetail}`);
      addProxmoxLog({
        category: 'VMS',
        level: 'warn',
        action: `Errore arresto VM ${vm.vmid} (${vm.name})`,
        error: errDetail,
      });
    }
  }

  // 2. Pausa di assestamento per permettere al driver vfio-pci di ripulire i registri (3s)
  addProxmoxLog({
    category: 'VMS',
    level: 'info',
    action: 'Pausa di assestamento driver PCI (3s)...',
    details: 'Pulizia registri vfio-pci e rilascio HugePages completato.',
  });
  await new Promise((r) => setTimeout(r, PCI_SETTLING_DELAY_MS));

  if (stoppedVmids.length === 0 && runningList.length > 0) {
    throw new Error(
      `Impossibile inviare comando di arresto alle VM (${errors.join(', ')}). Verifica permessi Proxmox VE.`
    );
  }

  return {
    success: true,
    message: `Arresto completato per ${stoppedVmids.length} di ${runningList.length} macchine virtuali. Assestamento driver PCI completato. Il nodo Proxmox rimane attivo.`,
    count: stoppedVmids.length,
    stoppedVmids,
  };
}

export type SingleVmRestAction = 'start' | 'shutdown' | 'stop' | 'reboot';

const SIMULATED_RAM_POOL_BYTES = 58 * 1024 * 1024 * 1024;

export function simulateApplyLiveProfile(entry: BootProfileEntry): {
  success: boolean;
  detail: string;
} {
  simulatedServerState.isPoweredOn = true;

  if (entry.type === 'vm_profile') {
    const wanted = new Set(entry.vms.map((v) => v.vmid));
    for (const vm of simulatedVms) {
      if (!wanted.has(vm.vmid) && vm.status === 'running') {
        vm.status = 'stopped';
        vm.uptime = 0;
        vm.cpu = 0;
        vm.mem = 0;
      }
    }

    for (const spec of entry.vms) {
      const memBytes = spec.ram_mib * 1024 * 1024;
      const existing = simulatedVms.find((v) => v.vmid === spec.vmid);
      if (existing) {
        existing.name = spec.name || existing.name;
        existing.status = 'running';
        existing.cpus = spec.cores;
        existing.maxmem = memBytes;
        existing.mem = memBytes;
        existing.cpu = 0.15;
        existing.uptime = 1;
      } else {
        simulatedVms.push({
          vmid: spec.vmid,
          name: spec.name ?? `VM ${spec.vmid}`,
          status: 'running',
          cpu: 0.15,
          cpus: spec.cores,
          mem: memBytes,
          maxmem: memBytes,
          disk: 21474836480,
          maxdisk: 107374182400,
          uptime: 1,
          type: 'qemu',
          node: env.PROXMOX_NODE,
        });
      }
    }

    return {
      success: true,
      detail: `[Simulazione] Profilo "${entry.label}" applicato a caldo (${entry.vms.length} VM attive).`,
    };
  }

  for (const vm of simulatedVms) {
    if (vm.status === 'running') {
      vm.status = 'stopped';
      vm.uptime = 0;
      vm.cpu = 0;
      vm.mem = 0;
    }
  }

  return {
    success: true,
    detail: `[Simulazione] Profilo "${entry.label}" (${entry.type}) applicato a caldo.`,
  };
}

export function simulateStartSingleVm(vmid: number): {
  success: boolean;
  detail: string;
} {
  const target = simulatedVms.find((v) => v.vmid === vmid);
  if (!target) {
    return {
      success: false,
      detail: `[Simulazione] [E-PVE-01] La VM #${vmid} non esiste sul nodo simulato.`,
    };
  }

  if (target.status === 'running') {
    return {
      success: true,
      detail: `[Simulazione] VM #${vmid} (${target.name}) è già in esecuzione.`,
    };
  }

  const runningMem = simulatedVms
    .filter((v) => v.status === 'running')
    .reduce((sum, v) => sum + (v.maxmem || 0), 0);

  if (runningMem + (target.maxmem || 0) > SIMULATED_RAM_POOL_BYTES) {
    return {
      success: false,
      detail: `[Simulazione] [E-RAM-05] HugePages libere insufficienti per avviare VM #${vmid} (${target.name}). Ferma altre VM o usa Cambio Profilo.`,
    };
  }

  target.status = 'running';
  target.uptime = 1;
  target.cpu = 0.14;
  target.mem = target.maxmem;

  return {
    success: true,
    detail: `[Simulazione] VM #${vmid} (${target.name}) avviata con pre-check hardware superato.`,
  };
}

export async function executeProxmoxVmAction(
  vmid: number,
  action: SingleVmRestAction,
  vmType?: 'qemu' | 'lxc'
): Promise<{ success: boolean; message: string; mode: 'rest' }> {
  const actionLabels: Record<SingleVmRestAction, string> = {
    start: 'Avvio',
    shutdown: 'Arresto ACPI',
    stop: 'Arresto forzato',
    reboot: 'Riavvio',
  };

  if (process.env.ENABLE_SIMULATION === 'true') {
    const target = simulatedVms.find((v) => v.vmid === vmid);
    if (!target) {
      throw new Error(`Macchina virtuale #${vmid} non trovata.`);
    }

    if (action === 'start') {
      target.status = 'running';
      target.uptime = 1;
      target.cpu = 0.14;
      target.mem = target.maxmem;
    } else if (action === 'shutdown' || action === 'stop') {
      target.status = 'stopped';
      target.uptime = 0;
      target.cpu = 0;
      target.mem = 0;
    } else if (action === 'reboot') {
      target.status = 'running';
      target.uptime = 1;
      target.cpu = 0.16;
      target.mem = target.maxmem;
    }

    const msg = `[Simulazione] ${actionLabels[action]} inviato a #${vmid} (${target.name}).`;
    addProxmoxLog({
      category: 'VMS',
      level: 'success',
      action: `VM_${action.toUpperCase()}_SIMULATED`,
      details: msg,
    });
    return { success: true, message: msg, mode: 'rest' };
  }

  let resolvedNode = discoveredNodeName || env.PROXMOX_NODE;
  let resolvedType: 'qemu' | 'lxc' = vmType ?? 'qemu';
  let resolvedName = `#${vmid}`;

  const vmList = await getProxmoxVMs();
  const matched = vmList.vms.find((v) => v.vmid === vmid);
  if (matched) {
    resolvedNode = matched.node || resolvedNode;
    resolvedType = matched.type || resolvedType;
    resolvedName = `${matched.name} (#${vmid})`;
  } else if (!vmType) {
    throw new Error(`Risorsa virtuale #${vmid} non trovata sul nodo Proxmox.`);
  }

  const auth = await getProxmoxAuthHeaders('POST');
  const endpoint = `/nodes/${resolvedNode}/${resolvedType}/${vmid}/status/${action}`;

  const res = await proxmoxFetch(endpoint, {
    method: 'POST',
    headers: auth.headers,
    timeoutMs: 8000,
    logCategory: 'VMS',
  });

  if (res.status !== 200) {
    throw new Error(
      pveErrorMessage(
        res.data,
        `${actionLabels[action]} rifiutato da Proxmox per ${resolvedName} (HTTP ${res.status}).`
      )
    );
  }

  const message = `${actionLabels[action]} inviato con successo a ${resolvedName}.`;
  addProxmoxLog({
    category: 'VMS',
    level: 'success',
    action: `VM_${action.toUpperCase()}_ACCEPTED`,
    endpoint: `/api2/json${endpoint}`,
    details: message,
    httpStatus: 200,
  });

  return { success: true, message, mode: 'rest' };
}
