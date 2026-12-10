import { NextRequest, NextResponse } from 'next/server';
import https from 'https';
import dns from 'dns/promises';
import { env } from '@/src/env';
import { requireAuthSession } from '@/lib/auth';
import { getErrorMessage } from '@/lib/utils';
import type { IncomingHttpHeaders } from 'node:http';

export const dynamic = 'force-dynamic';

/** Narrowing helper for arbitrary JSON payloads. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the `data` array of a pveproxy envelope, or null when it is absent. */
function pveList(payload: unknown): Record<string, unknown>[] | null {
  if (!isRecord(payload)) {
    return null;
  }
  const data = payload.data;
  return Array.isArray(data) ? data.filter(isRecord) : null;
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

interface DiagnosticStep {
  name: string;
  status: 'success' | 'warning' | 'error' | 'skipped';
  message: string;
  details?: unknown;
  durationMs?: number;
}

export async function POST(req: NextRequest) {
  // Diagnostics expose LAN topology and Proxmox credentials, so it is auth-gated.
  const auth = await requireAuthSession();
  if (!auth.success) return auth.response;

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await req.json();
    if (isRecord(parsed)) {
      body = parsed;
    }
  } catch {
    // A missing or malformed body simply falls back to the configured environment.
  }

  const readField = (key: string): string | undefined => {
    const value = body[key];
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
  };

  const targetHost = readField('host') || env.PROXMOX_HOST;
  const targetPort = Number(body.port) || env.PROXMOX_PORT;
  const targetNode = readField('node') || env.PROXMOX_NODE;
  let targetUser = readField('user') || env.PROXMOX_USER || 'root@pam';
  if (!targetUser.includes('@') && !targetUser.includes('!')) {
    targetUser = `${targetUser}@pam`;
  }
  const targetPassword =
    body.password !== undefined ? String(body.password) : env.PROXMOX_PASSWORD;
  const sslInsecure =
    body.sslInsecure !== undefined ? Boolean(body.sslInsecure) : env.PROXMOX_SSL_INSECURE;
  const isApiToken = targetUser.includes('!');

  const steps: DiagnosticStep[] = [];
  const startTime = Date.now();

  // Step 1: DNS / IP Check
  const step1Start = Date.now();
  try {
    const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(targetHost);
    if (!isIp) {
      const lookup = await dns.lookup(targetHost);
      steps.push({
        name: 'Risoluzione Hostname / DNS',
        status: 'success',
        message: `Hostname "${targetHost}" risolto con successo all'IP ${lookup.address}`,
        durationMs: Date.now() - step1Start,
      });
    } else {
      steps.push({
        name: 'Formato Indirizzo IP',
        status: 'success',
        message: `Indirizzo IPv4 valido per la LAN: ${targetHost}`,
        durationMs: Date.now() - step1Start,
      });
    }
  } catch (dnsErr: unknown) {
    steps.push({
      name: 'Risoluzione Hostname / DNS',
      status: 'error',
      message: `Impossibile risolvere l'host "${targetHost}": ${getErrorMessage(dnsErr)}`,
      durationMs: Date.now() - step1Start,
    });
  }

  // Step 2: Fast Port 8006 Connectivity Check (Root '/' probe to avoid pveproxy 3000ms delay)
  const step2Start = Date.now();
  let isPortReachable = false;
  let pveTicket: string | null = null;
  let authHeader: Record<string, string> = {};

  try {
    const agent = new https.Agent({
      rejectUnauthorized: !sslInsecure,
      keepAlive: true,
      timeout: 5000,
    });

    const probeRes = await new Promise<{ status: number; durationMs: number; headers: IncomingHttpHeaders }>(
      (resolve, reject) => {
      const start = Date.now();
      const request = https.request(
        {
          hostname: targetHost,
          port: targetPort,
          path: '/',
          method: 'GET',
          agent,
          family: 4,
          rejectUnauthorized: !sslInsecure,
          timeout: 4000,
        },
        (res) => {
          res.on('data', () => {});
          res.on('end', () => {
            resolve({
              status: res.statusCode || 200,
              durationMs: Date.now() - start,
              headers: res.headers,
            });
          });
        }
      );

      request.on('timeout', () => {
        request.destroy(new Error(`Timeout di 4000ms scaduto tentando di raggiungere ${targetHost}:${targetPort}`));
      });
      request.on('error', (err) => reject(err));
      request.end();
    });

    isPortReachable = probeRes.status >= 200 && probeRes.status < 500;
    steps.push({
      name: 'Connettività Porta API e Web (8006)',
      status: 'success',
      message: `Porta ${targetPort} aperta! Il server Web Proxmox risponde prontamente (Latenza: ${probeRes.durationMs}ms, HTTP ${probeRes.status}).`,
      details: { status: probeRes.status, latencyMs: probeRes.durationMs },
      durationMs: Date.now() - step2Start,
    });
  } catch (tcpErr: unknown) {
    const errObj = tcpErr && typeof tcpErr === 'object' ? (tcpErr as Record<string, unknown>) : null;
    const code = errObj && 'code' in errObj ? String(errObj.code) : '';
    const rawMsg = getErrorMessage(tcpErr);
    let explanation = rawMsg;

    if (code === 'ETIMEDOUT') {
      explanation = `Timeout connessione (${code}). L'host ${targetHost} non risponde ai pacchetti TCP sulla porta ${targetPort}. Verifica che l'IP sia corretto e che Proxmox sia acceso.`;
    } else if (code === 'ECONNREFUSED') {
      explanation = `Connessione rifiutata (${code}). L'host ${targetHost} è attivo sulla LAN, ma nessun servizio ascolta sulla porta ${targetPort} (servizio pveproxy non avviato).`;
    } else if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
      explanation = `Rete non raggiungibile (${code}). La rete Docker non riesce a instradare verso la subnet di ${targetHost}.`;
    } else if (rawMsg.includes('SELF_SIGNED_CERT') || rawMsg.includes('certificate')) {
      explanation = `Certificato SSL non attendibile: ${rawMsg}. Abilita PROXMOX_SSL_INSECURE=true per ignorare il certificato auto-firmato.`;
    }

    steps.push({
      name: 'Connettività Porta API e Web (8006)',
      status: 'error',
      message: explanation,
      details: { code, raw: rawMsg },
      durationMs: Date.now() - step2Start,
    });
  }

  // Step 3: Proxmox Authentication Test (Supports both API Token and Ticket)
  if (isPortReachable) {
    const step3Start = Date.now();
    if (!targetPassword) {
      steps.push({
        name: 'Autenticazione Proxmox',
        status: 'warning',
        message: 'PROXMOX_PASSWORD non è valorizzata nelle variabili d\'ambiente. Impossibile autenticare.',
        durationMs: Date.now() - step3Start,
      });
    } else if (isApiToken) {
      // Testing API Token
      authHeader = {
        Authorization: `PVEAPIToken=${targetUser}=${targetPassword}`,
      };
      try {
        const agent = new https.Agent({ rejectUnauthorized: !sslInsecure });
        const tokenRes = await new Promise<{ status: number; data: unknown }>((resolve, reject) => {
          const request = https.request(
            {
              hostname: targetHost,
              port: targetPort,
              path: '/api2/json/version',
              method: 'GET',
              agent,
              family: 4,
              rejectUnauthorized: !sslInsecure,
              timeout: 5000,
              headers: { ...authHeader, 'Content-Type': 'application/json' },
            },
            (res) => {
              let raw = '';
              res.on('data', (c) => (raw += c));
              res.on('end', () => {
                try {
                  resolve({ status: res.statusCode || 200, data: JSON.parse(raw) });
                } catch {
                  resolve({ status: res.statusCode || 200, data: raw });
                }
              });
            }
          );
          request.on('timeout', () => request.destroy(new Error('Timeout test API Token')));
          request.on('error', (e) => reject(e));
          request.end();
        });

        if (tokenRes.status === 200) {
          steps.push({
            name: 'Autenticazione Proxmox (API Token)',
            status: 'success',
            message: `API Token valido! Accesso autorizzato come "${targetUser}".`,
            details: tokenRes.data,
            durationMs: Date.now() - step3Start,
          });
        } else {
          steps.push({
            name: 'Autenticazione Proxmox (API Token)',
            status: 'error',
            message: `API Token rifiutato (HTTP ${tokenRes.status}): ${pveErrorMessage(
              tokenRes.data,
              'Token ID o Secret errati'
            )}`,
            details: tokenRes.data,
            durationMs: Date.now() - step3Start,
          });
        }
      } catch (tokenErr: unknown) {
        steps.push({
          name: 'Autenticazione Proxmox (API Token)',
          status: 'error',
          message: `Errore durante test API Token: ${getErrorMessage(tokenErr)}`,
          durationMs: Date.now() - step3Start,
        });
      }
    } else {
      // Testing Ticket Auth
      try {
        const bodyStr = new URLSearchParams({
          username: targetUser,
          password: targetPassword,
        }).toString();

        const agent = new https.Agent({ rejectUnauthorized: !sslInsecure });
        const ticketRes = await new Promise<{ status: number; data: unknown }>((resolve, reject) => {
          const request = https.request(
            {
              hostname: targetHost,
              port: targetPort,
              path: '/api2/json/access/ticket',
              method: 'POST',
              agent,
              family: 4,
              rejectUnauthorized: !sslInsecure,
              timeout: 6000,
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Content-Length': Buffer.byteLength(bodyStr),
              },
            },
            (res) => {
              let raw = '';
              res.on('data', (c) => (raw += c));
              res.on('end', () => {
                try {
                  resolve({ status: res.statusCode || 200, data: JSON.parse(raw) });
                } catch {
                  resolve({ status: res.statusCode || 200, data: raw });
                }
              });
            }
          );
          request.on('timeout', () => request.destroy(new Error('Timeout durante autenticazione ticket')));
          request.on('error', (e) => reject(e));
          request.write(bodyStr);
          request.end();
        });

        const ticketEnvelope = isRecord(ticketRes.data) ? ticketRes.data.data : null;
        const ticket =
          isRecord(ticketEnvelope) && typeof ticketEnvelope.ticket === 'string'
            ? ticketEnvelope.ticket
            : null;

        if (ticketRes.status === 200 && ticket) {
          pveTicket = ticket;
          authHeader = { Cookie: `PVEAuthCookie=${pveTicket}` };
          steps.push({
            name: 'Autenticazione Proxmox (Ticket)',
            status: 'success',
            message: `Autenticazione riuscita con l'utente "${targetUser}"! Ticket di sessione ottenuto regolarmente.`,
            durationMs: Date.now() - step3Start,
          });
        } else {
          steps.push({
            name: 'Autenticazione Proxmox (Ticket)',
            status: 'error',
            message: `Autenticazione fallita (HTTP ${ticketRes.status}): ${pveErrorMessage(
              ticketRes.data,
              'Credenziali o realm errati'
            )}`,
            details: `Assicurati che PROXMOX_USER contenga il realm (es. "root@pam"). Se usi un API Token, usa la sintassi "user@realm!tokenid".`,
            durationMs: Date.now() - step3Start,
          });
        }
      } catch (authErr: unknown) {
        steps.push({
          name: 'Autenticazione Proxmox (Ticket)',
          status: 'error',
          message: `Errore durante la chiamata di autenticazione: ${getErrorMessage(authErr)}`,
          durationMs: Date.now() - step3Start,
        });
      }
    }
  } else {
    steps.push({
      name: 'Autenticazione Proxmox',
      status: 'skipped',
      message: 'Saltato perché la porta 8006 non risponde.',
    });
  }

  // Step 4: Proxmox Nodes Discovery
  let discoveredNodes: string[] = [];
  const hasAuth = Object.keys(authHeader).length > 0;

  if (hasAuth) {
    const step4Start = Date.now();
    try {
      const agent = new https.Agent({ rejectUnauthorized: !sslInsecure });
      const nodesRes = await new Promise<{ status: number; data: unknown }>((resolve, reject) => {
        const reqNodes = https.request(
          {
            hostname: targetHost,
            port: targetPort,
            path: '/api2/json/nodes',
            method: 'GET',
            agent,
            family: 4,
            rejectUnauthorized: !sslInsecure,
            timeout: 5000,
            headers: authHeader,
          },
          (res) => {
            let raw = '';
            res.on('data', (c) => (raw += c));
            res.on('end', () => {
              try {
                resolve({ status: res.statusCode || 200, data: JSON.parse(raw) });
              } catch {
                resolve({ status: res.statusCode || 200, data: raw });
              }
            });
          }
        );
        reqNodes.on('timeout', () => reqNodes.destroy(new Error('Timeout durante lettura nodi')));
        reqNodes.on('error', (e) => reject(e));
        reqNodes.end();
      });

      const nodesList = pveList(nodesRes.data);
      if (nodesRes.status === 200 && nodesList) {
        discoveredNodes = nodesList
          .map((entry) => (typeof entry.node === 'string' ? entry.node : ''))
          .filter(Boolean);
        const nodeMatch = discoveredNodes.includes(targetNode);

        if (nodeMatch) {
          steps.push({
            name: 'Rilevamento Nodi Proxmox',
            status: 'success',
            message: `Nodo configurato "${targetNode}" confermato attivo! Nodi presenti: [${discoveredNodes.join(', ')}]`,
            details: discoveredNodes,
            durationMs: Date.now() - step4Start,
          });
        } else {
          steps.push({
            name: 'Rilevamento Nodi Proxmox',
            status: 'warning',
            message: `Discrepanza Nodo: Il nodo configurato è "${targetNode}", ma Proxmox ha i seguenti nodi: [${discoveredNodes.join(', ')}]. Imposta PROXMOX_NODE="${discoveredNodes[0]}" per allineare la configurazione.`,
            details: { configurato: targetNode, presenti: discoveredNodes },
            durationMs: Date.now() - step4Start,
          });
        }
      } else {
        steps.push({
          name: 'Rilevamento Nodi Proxmox',
          status: 'warning',
          message: `Impossibile elencare i nodi: HTTP ${nodesRes.status}`,
          durationMs: Date.now() - step4Start,
        });
      }
    } catch (nodeErr: unknown) {
      steps.push({
        name: 'Rilevamento Nodi Proxmox',
        status: 'error',
        message: `Errore durante lettura dei nodi: ${getErrorMessage(nodeErr)}`,
        durationMs: Date.now() - step4Start,
      });
    }
  } else {
    steps.push({
      name: 'Rilevamento Nodi Proxmox',
      status: 'skipped',
      message: 'Saltato (richiede autenticazione valida).',
    });
  }

  // Step 5: Virtual Machines (Cluster & Node QEMU/LXC)
  if (hasAuth) {
    const step5Start = Date.now();
    try {
      const agent = new https.Agent({ rejectUnauthorized: !sslInsecure });
      // Universal cluster resources test
      const clusterRes = await new Promise<{ status: number; data: unknown }>((resolve, reject) => {
        const reqCluster = https.request(
          {
            hostname: targetHost,
            port: targetPort,
            path: '/api2/json/cluster/resources?type=vm',
            method: 'GET',
            agent,
            family: 4,
            rejectUnauthorized: !sslInsecure,
            timeout: 5000,
            headers: authHeader,
          },
          (res) => {
            let raw = '';
            res.on('data', (c) => (raw += c));
            res.on('end', () => {
              try {
                resolve({ status: res.statusCode || 200, data: JSON.parse(raw) });
              } catch {
                resolve({ status: res.statusCode || 200, data: raw });
              }
            });
          }
        );
        reqCluster.on('timeout', () => reqCluster.destroy(new Error('Timeout query cluster')));
        reqCluster.on('error', (e) => reject(e));
        reqCluster.end();
      });

      const clusterList = pveList(clusterRes.data);
      if (clusterRes.status === 200 && clusterList) {
        const list = clusterList;
        steps.push({
          name: 'Rilevamento Macchine Virtuali (Cluster & QEMU/LXC)',
          status: 'success',
          message: `Rilevate con successo ${list.length} macchine virtuali/container su Proxmox VE!`,
          details: list.map((v) => ({
            vmid: v.vmid,
            name: v.name,
            node: v.node,
            type: v.type,
            status: v.status,
          })),
          durationMs: Date.now() - step5Start,
        });
      } else {
        steps.push({
          name: 'Rilevamento Macchine Virtuali (Cluster & QEMU/LXC)',
          status: 'warning',
          message: `Query cluster ha risposto con HTTP ${clusterRes.status}. Verifica i permessi dell'utente Proxmox (ruolo PVEVMAdmin o PVEAuditor).`,
          durationMs: Date.now() - step5Start,
        });
      }
    } catch (vmErr: unknown) {
      steps.push({
        name: 'Rilevamento Macchine Virtuali',
        status: 'error',
        message: `Errore durante lettura VM: ${getErrorMessage(vmErr)}`,
        durationMs: Date.now() - step5Start,
      });
    }
  }

  // Summary recommendation
  let recommendation = '';
  const portFailed = steps.find((s) => s.name.includes('Porta API') && s.status === 'error');
  const authFailed = steps.find((s) => s.name.includes('Autenticazione') && s.status === 'error');
  const nodeMismatch = steps.find((s) => s.name.includes('Rilevamento Nodi') && s.status === 'warning');

  if (portFailed) {
    recommendation = `Il container non riesce a connettersi all'indirizzo "${targetHost}:${targetPort}". Se Proxmox è attivo, verifica che "${targetHost}" sia l'IP corretto sulla LAN e che il firewall non blocchi la porta 8006. Aggiorna PROXMOX_HOST nelle variabili d'ambiente del container.`;
  } else if (authFailed) {
    recommendation = `La porta 8006 è aperta e risponde rapidamente, ma Proxmox ha rifiutato le credenziali (HTTP 401). Verifica che PROXMOX_USER includa il realm (es. root@pam). Se usi un API Token, usa la sintassi PROXMOX_USER="utente@realm!nome_token" e il segreto UUID come PROXMOX_PASSWORD.`;
  } else if (nodeMismatch && discoveredNodes.length > 0) {
    recommendation = `Autenticazione riuscita! Tuttavia il nome nodo impostato "${targetNode}" differisce dai nodi rilevati: [${discoveredNodes.join(', ')}]. Imposta PROXMOX_NODE="${discoveredNodes[0]}" nelle variabili d'ambiente del container.`;
  } else {
    recommendation = `Tutti i controlli sono superati! Il sistema comunica correttamente e velocemente con Proxmox VE.`;
  }

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    totalDurationMs: Date.now() - startTime,
    config: {
      host: targetHost,
      port: targetPort,
      node: targetNode,
      user: targetUser,
      isApiToken,
      isPasswordSet: Boolean(targetPassword && targetPassword.length > 0),
      passwordLength: targetPassword ? targetPassword.length : 0,
      macAddress: env.PROXMOX_MAC_ADDRESS,
      wolBroadcast: env.PROXMOX_WOL_BROADCAST,
      sslInsecure,
      isProduction: process.env.NODE_ENV === 'production',
    },
    isOnline: isPortReachable,
    steps,
    recommendation,
  });
}
