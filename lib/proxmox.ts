import https from 'https';
import { env } from '@/src/env';
import {
  addAppLog,
  getAppLogs,
  clearAppLogs,
  type AppLogEntry,
} from './memoryLogger';
import { getErrorMessage } from './utils';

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

// Simulated state for preview/cloud environment when RFC1918 LAN is unreachable (v4.16 & v5.12 Graceful Sandbox Degradation)
const defaultServerState = {
  isPoweredOn: true, // Default to true in Preview for instant rich visual Vibe Coding experience!
  bootStartedAt: Date.now() - 14200 * 1000,
  lanUnreachable: process.env.ENABLE_SIMULATION === 'true',
};

const defaultSimulatedVms: ProxmoxVM[] = [
  {
    vmid: 100,
    name: 'Windows-11-Stable',
    status: 'running',
    cpu: 0.12,
    cpus: 16,
    mem: 12884901888,
    maxmem: 57982058496,
    disk: 53687091200,
    maxdisk: 107374182400,
    uptime: 14200,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
  {
    vmid: 105,
    name: 'Windows-11-Gaming',
    status: 'stopped',
    cpu: 0,
    cpus: 12,
    mem: 0,
    maxmem: 49392123904,
    disk: 0,
    maxdisk: 137438953472,
    uptime: 0,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
  {
    vmid: 101,
    name: 'Ubuntu-Server-Docker',
    status: 'running',
    cpu: 0.08,
    cpus: 4,
    mem: 4294967296,
    maxmem: 8589934592,
    disk: 21474836480,
    maxdisk: 53687091200,
    uptime: 14150,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
  {
    vmid: 102,
    name: 'Home-Assistant-OS',
    status: 'running',
    cpu: 0.04,
    cpus: 2,
    mem: 2147483648,
    maxmem: 4294967296,
    disk: 16106127360,
    maxdisk: 34359738368,
    uptime: 14100,
    type: 'qemu',
    node: env.PROXMOX_NODE,
  },
  {
    vmid: 103,
    name: 'Pi-Hole-DNS',
    status: 'running',
    cpu: 0.02,
    cpus: 1,
    mem: 536870912,
    maxmem: 1073741824,
    disk: 2147483648,
    maxdisk: 8589934592,
    uptime: 28400,
    type: 'lxc',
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
): Promise<{ status: number; data: any; headers: any; durationMs: number }> {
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
    headers['Content-Length'] = bodyBuffer.length;
  } else if (method === 'POST' || method === 'PUT') {
    headers['Content-Length'] = 0;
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
            let parsed: any = null;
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
                details: typeof parsed === 'object' ? JSON.stringify(parsed?.errors || parsed?.message || parsed?.data || 'OK').slice(0, 300) : rawData.slice(0, 150),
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

  if (res.status !== 200 || !res.data?.data?.ticket) {
    const errorDetails =
      res.data?.message ||
      (res.status === 401
        ? 'Invalid credentials or wrong realm (use user@pam)'
        : res.status === 501
        ? 'HTTP 501 Not Implemented'
        : `HTTP ${res.status}`);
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

  const { ticket, CSRFPreventionToken } = res.data.data;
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
          if (verRes.status === 200 && verRes.data?.data) {
            pveRelease = verRes.data.data.release || verRes.data.data.version || '';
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

    if (res.status === 200 && Array.isArray(res.data?.data)) {
      const nodes = res.data.data.map((n: any) => n.node).filter(Boolean);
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

    if (clusterRes.status === 200 && Array.isArray(clusterRes.data?.data)) {
      const rawList = clusterRes.data.data;
      if (rawList.length > 0 && rawList[0].node) {
        discoveredNodeName = rawList[0].node;
      }

      const vms: ProxmoxVM[] = rawList.map((item: any) => ({
        vmid: Number(item.vmid),
        name: item.name || `VM-${item.vmid}`,
        status: item.status === 'running' ? 'running' : 'stopped',
        cpu: typeof item.cpu === 'number' ? item.cpu : 0,
        cpus: item.maxcpu || item.cpus || 1,
        mem: item.mem || 0,
        maxmem: item.maxmem || 1,
        disk: item.disk || 0,
        maxdisk: item.maxdisk || 1,
        uptime: item.uptime || 0,
        type: item.type === 'lxc' ? 'lxc' : 'qemu',
        node: item.node || env.PROXMOX_NODE,
      }));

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
      }).catch((e) => ({ status: 500, data: null, error: e.message })),
      proxmoxFetch(`/nodes/${targetNode}/lxc`, {
        method: 'GET',
        headers: auth.headers,
        timeoutMs: 5000,
        logCategory: 'VMS',
      }).catch((e) => ({ status: 500, data: null, error: e.message })),
    ]);

    const combined: ProxmoxVM[] = [];

    if (qemuRes.status === 200 && Array.isArray(qemuRes.data?.data)) {
      qemuRes.data.data.forEach((item: any) => {
        combined.push({
          vmid: Number(item.vmid),
          name: item.name || `VM-${item.vmid}`,
          status: item.status === 'running' ? 'running' : 'stopped',
          cpu: typeof item.cpu === 'number' ? item.cpu : 0,
          cpus: item.cpus || 1,
          mem: item.mem || 0,
          maxmem: item.maxmem || 1,
          disk: item.disk || 0,
          maxdisk: item.maxdisk || 1,
          uptime: item.uptime || 0,
          type: 'qemu',
          node: targetNode,
        });
      });
    }

    if (lxcRes.status === 200 && Array.isArray(lxcRes.data?.data)) {
      lxcRes.data.data.forEach((item: any) => {
        combined.push({
          vmid: Number(item.vmid),
          name: item.name || `CT-${item.vmid}`,
          status: item.status === 'running' ? 'running' : 'stopped',
          cpu: typeof item.cpu === 'number' ? item.cpu : 0,
          cpus: item.cpus || 1,
          mem: item.mem || 0,
          maxmem: item.maxmem || 1,
          disk: item.disk || 0,
          maxdisk: item.maxdisk || 1,
          uptime: item.uptime || 0,
          type: 'lxc',
          node: targetNode,
        });
      });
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

    if (res.status === 200 && res.data?.data) {
      const data = res.data.data;

      // Robustly sanitize loadavg array (Proxmox VE API often returns strings like ["0.15", "0.20", "0.18"])
      let safeLoadavg: [number, number, number] | undefined = undefined;
      if (Array.isArray(data.loadavg)) {
        const parsed = data.loadavg.map((v: any) => {
          const num = typeof v === 'number' ? v : parseFloat(String(v));
          return isNaN(num) ? 0 : Number(num.toFixed(2));
        });
        safeLoadavg = [parsed[0] ?? 0, parsed[1] ?? 0, parsed[2] ?? 0];
      }

      const memory = data.memory
        ? {
            used: Number(data.memory.used) || 0,
            total: Number(data.memory.total) || 1,
            free: Number(data.memory.free) || 0,
          }
        : undefined;

      const disk = data.rootfs
        ? {
            used: Number(data.rootfs.used) || 0,
            total: Number(data.rootfs.total) || 1,
            free: Number(data.rootfs.free) || 0,
          }
        : undefined;

      return {
        node: targetNode,
        online: true,
        uptime: typeof data.uptime === 'number' ? data.uptime : Number(data.uptime) || 0,
        cpu: typeof data.cpu === 'number' ? data.cpu : Number(data.cpu) || 0,
        memory,
        disk,
        pveversion: data.pveversion,
        kversion: data.kversion,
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

    throw new Error(`Errore spegnimento nodo (HTTP ${res.status}): ${res.data?.message || 'Comando rifiutato'}`);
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
 * Applies a boot profile directly to active VMs when the Proxmox node is already online.
 */
export async function applyBootProfileVMs(profileId: string): Promise<{
  success: boolean;
  message: string;
  startedVmids: number[];
}> {
  const targetNode = discoveredNodeName || env.PROXMOX_NODE;
  addAppLog({
    category: 'VMS',
    level: 'info',
    action: 'APPLY_BOOT_PROFILE',
    details: `Applicazione profilo [Opzione ${profileId}] al nodo online "${targetNode}"`,
  });

  const startedVmids: number[] = [];

  // In preview / simulation mode (v4.16 & v5.12 Graceful Sandbox Degradation)
  if (process.env.ENABLE_SIMULATION === 'true') {
    if (profileId === '1') {
      // Profile 1: Windows Stable (VM 100 on, VM 105 off)
      simulatedVms.forEach((v) => {
        if (v.vmid === 100) {
          v.status = 'running';
          v.uptime = 15;
          v.cpu = 0.12;
          v.mem = 12884901888;
          startedVmids.push(100);
        } else if (v.vmid === 105) {
          v.status = 'stopped';
          v.uptime = 0;
          v.cpu = 0;
          v.mem = 0;
        }
      });
    } else if (profileId === '2') {
      // Profile 2: Windows Stable + Gaming (VM 100 & 105 on)
      simulatedVms.forEach((v) => {
        if (v.vmid === 100 || v.vmid === 105) {
          v.status = 'running';
          v.uptime = 15;
          v.cpu = 0.15;
          v.mem = 16106127360;
          startedVmids.push(v.vmid);
        }
      });
    } else if (profileId === '3') {
      // Profile 3: Desktop Linux Host (VM 100 & 105 off)
      simulatedVms.forEach((v) => {
        if (v.vmid === 100 || v.vmid === 105) {
          v.status = 'stopped';
          v.uptime = 0;
          v.cpu = 0;
          v.mem = 0;
        }
      });
    } else if (profileId === '4' || profileId === '5') {
      // Profiles 4/5: All VMs stopped
      simulatedVms.forEach((v) => {
        v.status = 'stopped';
        v.uptime = 0;
        v.cpu = 0;
        v.mem = 0;
      });
    }

    addProxmoxLog({
      category: 'VMS',
      level: 'success',
      action: `[Simulazione] Profilo [Opzione ${profileId}] applicato con successo`,
      details:
        startedVmids.length > 0
          ? `VM avviate: [${startedVmids.join(', ')}]`
          : 'Nessuna VM avviata per questa configurazione.',
    });

    return {
      success: true,
      message:
        startedVmids.length > 0
          ? `Profilo [Opzione ${profileId}] applicato con successo. VM avviate: [${startedVmids.join(', ')}].`
          : `Profilo [Opzione ${profileId}] applicato con successo. Nessuna VM avviata per questa configurazione.`,
      startedVmids,
    };
  }

  // Real Proxmox VE production call
  const auth = await getProxmoxAuthHeaders('POST');
  const vmListResult = await getProxmoxVMs();
  const vms = vmListResult.vms;
  const findVm = (id: number) => vms.find((v) => v.vmid === id);

  if (profileId === '1') {
    // Start VM 100
    const vm100 = findVm(100);
    const node100 = vm100?.node || targetNode;
    const type100 = vm100?.type || 'qemu';
    try {
      const res = await proxmoxFetch(`/nodes/${node100}/${type100}/100/status/start`, {
        method: 'POST',
        headers: auth.headers,
        timeoutMs: 8000,
        logCategory: 'VMS',
      });
      if (res.status >= 200 && res.status < 300) {
        startedVmids.push(100);
      }
    } catch (err: unknown) {
      addProxmoxLog({
        category: 'VMS',
        level: 'warn',
        action: 'Avvio VM 100 fallito',
        error: getErrorMessage(err),
      });
    }

    // Stop VM 105 if currently running to guarantee exclusive GPU access
    const vm105 = findVm(105);
    if (vm105 && vm105.status === 'running') {
      const node105 = vm105.node || targetNode;
      const type105 = vm105.type || 'qemu';
      try {
        await proxmoxFetch(`/nodes/${node105}/${type105}/105/status/shutdown`, {
          method: 'POST',
          headers: auth.headers,
          timeoutMs: 8000,
          logCategory: 'VMS',
        });
      } catch {
        // non-fatal
      }
    }
  } else if (profileId === '2') {
    // Start VM 100 and VM 105
    for (const vmid of [100, 105]) {
      const vm = findVm(vmid);
      const node = vm?.node || targetNode;
      const type = vm?.type || 'qemu';
      try {
        const res = await proxmoxFetch(`/nodes/${node}/${type}/${vmid}/status/start`, {
          method: 'POST',
          headers: auth.headers,
          timeoutMs: 8000,
          logCategory: 'VMS',
        });
        if (res.status >= 200 && res.status < 300) {
          startedVmids.push(vmid);
        }
      } catch (err: unknown) {
        addProxmoxLog({
          category: 'VMS',
          level: 'warn',
          action: `Avvio VM ${vmid} fallito`,
          error: getErrorMessage(err),
        });
      }
    }
  } else if (profileId === '5') {
    // Stop all active VMs
    for (const vm of vms.filter((v) => v.status === 'running')) {
      const node = vm.node || targetNode;
      try {
        await proxmoxFetch(`/nodes/${node}/${vm.type}/${vm.vmid}/status/shutdown`, {
          method: 'POST',
          headers: auth.headers,
          timeoutMs: 8000,
          logCategory: 'VMS',
        });
      } catch {
        // non-fatal
      }
    }
  }

  return {
    success: true,
    message:
      startedVmids.length > 0
        ? `Profilo [Opzione ${profileId}] applicato. VM avviate: [${startedVmids.join(', ')}].`
        : `Profilo [Opzione ${profileId}] applicato con successo.`,
    startedVmids,
  };
}

/**
 * Triggers clean ACPI shutdown to all currently running VMs while keeping the Proxmox node online.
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

  // In preview / simulation mode (v4.16 & v5.12 Graceful Sandbox Degradation)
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
          ? `Arrestate macchine: [${stoppedVmids.map((id) => `#${id}`).join(', ')}]. Il server Proxmox rimane acceso.`
          : 'Nessuna macchina virtuale era attiva.',
    });

    return {
      success: true,
      message:
        stoppedVmids.length > 0
          ? `Arresto completato. ${stoppedVmids.length} macchine virtuali arrestate. Il nodo Proxmox rimane attivo.`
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
      message: 'Nessuna macchina virtuale attiva da arrestare. Il nodo Proxmox rimane attivo.',
      count: 0,
      stoppedVmids: [],
    };
  }

  const errors: string[] = [];

  for (const vm of runningList) {
    try {
      const nodeName = vm.node || targetNode;
      const endpoint = `/nodes/${nodeName}/${vm.type}/${vm.vmid}/status/shutdown`;
      const res = await proxmoxFetch(endpoint, {
        method: 'POST',
        headers: auth.headers,
        timeoutMs: 8000,
        logCategory: 'VMS',
      });
      if (res.status >= 200 && res.status < 300) {
        stoppedVmids.push(vm.vmid);
      } else {
        errors.push(`VM #${vm.vmid}: HTTP ${res.status}`);
      }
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

  if (stoppedVmids.length === 0 && runningList.length > 0) {
    throw new Error(
      `Impossibile inviare comando di arresto alle VM (${errors.join(', ')}). Verifica permessi Proxmox VE.`
    );
  }

  return {
    success: true,
    message: `Segnale di arresto inviato a ${stoppedVmids.length} di ${runningList.length} macchine virtuali. Il nodo Proxmox rimane attivo.`,
    count: stoppedVmids.length,
    stoppedVmids,
  };
}
