'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Wrench,
  X,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  HelpCircle,
  Terminal,
  Copy,
  Check,
  Trash2,
  Activity,
  ArrowRight,
  Search,
} from 'lucide-react';
import type { ProxmoxLogEntry } from '@/lib/proxmox';
import { getErrorMessage } from '@/lib/utils';

interface DiagnosticStep {
  name: string;
  status: 'success' | 'warning' | 'error' | 'skipped';
  message: string;
  details?: any;
  durationMs?: number;
}

interface DiagnosticResponse {
  timestamp: string;
  totalDurationMs: number;
  config: {
    host: string;
    port: number;
    node: string;
    user: string;
    isApiToken?: boolean;
    isPasswordSet: boolean;
    passwordLength: number;
    macAddress: string;
    wolBroadcast: string;
    sslInsecure: boolean;
    isProduction: boolean;
  };
  isOnline: boolean;
  steps: DiagnosticStep[];
  recommendation: string;
}

interface DiagnosticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultHost?: string;
  initialTab?: 'logs' | 'test';
}

export function DiagnosticsModal({
  isOpen,
  onClose,
  defaultHost,
  initialTab = 'logs',
}: DiagnosticsModalProps) {
  const [activeTab, setActiveTab] = useState<'logs' | 'test'>(initialTab);

  // Live Logs state
  const [logs, setLogs] = useState<ProxmoxLogEntry[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState<boolean>(false);
  const [logFilter, setLogFilter] = useState<'all' | 'error' | 'auth' | 'vms'>('all');
  const [logSearch, setLogSearch] = useState<string>('');
  const [copiedLogs, setCopiedLogs] = useState<boolean>(false);

  // Diagnostic Test state
  const [isTesting, setIsTesting] = useState<boolean>(false);
  const [diagData, setDiagData] = useState<DiagnosticResponse | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);

  // Quick Credential Override inputs for interactive testing
  const [customHost, setCustomHost] = useState<string>(defaultHost || '');
  const [customUser, setCustomUser] = useState<string>('');
  const [customPassword, setCustomPassword] = useState<string>('');
  const [customNode, setCustomNode] = useState<string>('');

  // Fetch Live Logs from server
  const fetchLogs = useCallback(async () => {
    setIsLoadingLogs(true);
    try {
      const res = await fetch('/api/proxmox/logs');
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs || []);
      }
    } catch (err) {
      console.warn('Errore lettura log:', err);
    } finally {
      setIsLoadingLogs(false);
    }
  }, []);

  // Clear server logs
  const handleClearLogs = async () => {
    try {
      await fetch('/api/proxmox/logs', { method: 'DELETE' });
      setLogs([]);
    } catch {
      // ignore
    }
  };

  // Run automated 5-step diagnostic test
  const runDiagnosticTest = useCallback(
    async (overrides: { host?: string; user?: string; password?: string; node?: string } = {}) => {
      setIsTesting(true);
      setDiagError(null);
      try {
        const res = await fetch('/api/proxmox/diagnostics', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(overrides),
        });
        if (!res.ok) {
          throw new Error(`Errore HTTP ${res.status}`);
        }
        const json: DiagnosticResponse = await res.json();
        setDiagData(json);
        if (json.config?.host && !customHost) setCustomHost(json.config.host);
        if (json.config?.user && !customUser) setCustomUser(json.config.user);
        if (json.config?.node && !customNode) setCustomNode(json.config.node);
      } catch (err: unknown) {
        setDiagError(getErrorMessage(err, 'Errore esecuzione test'));
      } finally {
        setIsTesting(false);
      }
    },
    [customHost, customUser, customNode]
  );

  // Initialize data on modal open
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      fetchLogs();
      runDiagnosticTest();
    }, 10);
    return () => clearTimeout(timer);
  }, [isOpen, fetchLogs, runDiagnosticTest]);

  // Copy logs as formatted text
  const handleCopyLogs = () => {
    if (logs.length === 0) return;
    const formatted = logs
      .map(
        (l) =>
          `[${l.timestamp}] [${l.level.toUpperCase()}] [${l.category}] ${l.action} ${
            l.httpStatus ? `(HTTP ${l.httpStatus})` : ''
          } ${l.durationMs ? `${l.durationMs}ms` : ''}\n` +
          (l.details ? `  Dettagli: ${l.details}\n` : '') +
          (l.error ? `  Errore: ${l.error}\n` : '')
      )
      .join('\n');

    navigator.clipboard.writeText(formatted);
    setCopiedLogs(true);
    setTimeout(() => setCopiedLogs(false), 2000);
  };

  // Filter logs
  const filteredLogs = logs.filter((log) => {
    if (logFilter === 'error' && log.level !== 'error') return false;
    if (logFilter === 'auth' && log.category !== 'AUTH') return false;
    if (logFilter === 'vms' && log.category !== 'VMS') return false;
    if (logSearch) {
      const q = logSearch.toLowerCase();
      const matchAction = log.action.toLowerCase().includes(q);
      const matchDetails = log.details?.toLowerCase().includes(q);
      const matchError = log.error?.toLowerCase().includes(q);
      return matchAction || matchDetails || matchError;
    }
    return true;
  });

  const errorCount = logs.filter((l) => l.level === 'error').length;

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md overflow-y-auto">
      <div className="relative w-full max-w-4xl rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Top Header */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between gap-4 bg-slate-950/40">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-orange-500/10 border border-orange-500/20 text-orange-400">
              <Terminal className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white tracking-tight flex items-center gap-2">
                <span>Console di Log & Diagnostica Proxmox</span>
                {errorCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-rose-500/20 border border-rose-500/30 text-rose-400 text-xs font-mono font-medium">
                    {errorCount} {errorCount === 1 ? 'errore' : 'errori'}
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Ispezione trasparente delle chiamate HTTP, autenticazione e rilevamento nodi/VM
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="px-4 sm:px-6 pt-3 border-b border-slate-800 bg-slate-900/60 flex items-center gap-2">
          <button
            onClick={() => setActiveTab('logs')}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-t-xl transition border-b-2 -mb-[1px] ${
              activeTab === 'logs'
                ? 'text-orange-400 border-orange-500 bg-slate-800/40'
                : 'text-slate-400 border-transparent hover:text-slate-200'
            }`}
          >
            <Activity className="w-4 h-4" />
            <span>Log Chiamate in Tempo Reale ({logs.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('test')}
            className={`flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-t-xl transition border-b-2 -mb-[1px] ${
              activeTab === 'test'
                ? 'text-orange-400 border-orange-500 bg-slate-800/40'
                : 'text-slate-400 border-transparent hover:text-slate-200'
            }`}
          >
            <Wrench className="w-4 h-4" />
            <span>Test Diagnostico & Risoluzione</span>
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* TAB 1: LIVE LOGS */}
          {activeTab === 'logs' && (
            <div className="space-y-4">
              {/* Filter & Action bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800 text-xs">
                  <button
                    onClick={() => setLogFilter('all')}
                    className={`px-2.5 py-1 rounded-lg transition ${
                      logFilter === 'all'
                        ? 'bg-slate-800 text-white font-medium shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Tutti ({logs.length})
                  </button>
                  <button
                    onClick={() => setLogFilter('error')}
                    className={`px-2.5 py-1 rounded-lg transition ${
                      logFilter === 'error'
                        ? 'bg-rose-500/20 text-rose-300 font-medium'
                        : 'text-slate-400 hover:text-rose-400'
                    }`}
                  >
                    Solo Errori ({errorCount})
                  </button>
                  <button
                    onClick={() => setLogFilter('auth')}
                    className={`px-2.5 py-1 rounded-lg transition ${
                      logFilter === 'auth'
                        ? 'bg-orange-500/20 text-orange-300 font-medium'
                        : 'text-slate-400 hover:text-orange-400'
                    }`}
                  >
                    Auth
                  </button>
                  <button
                    onClick={() => setLogFilter('vms')}
                    className={`px-2.5 py-1 rounded-lg transition ${
                      logFilter === 'vms'
                        ? 'bg-blue-500/20 text-blue-300 font-medium'
                        : 'text-slate-400 hover:text-blue-400'
                    }`}
                  >
                    VM & Workload
                  </button>
                  <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    RAM Only (TTL 1h)
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Cerca nei log..."
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-orange-500 w-36 sm:w-48"
                    />
                  </div>

                  <button
                    onClick={fetchLogs}
                    disabled={isLoadingLogs}
                    title="Aggiorna Log"
                    className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLogs ? 'animate-spin' : ''}`} />
                  </button>

                  <button
                    onClick={handleCopyLogs}
                    title="Copia log formattati"
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition"
                  >
                    {copiedLogs ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span className="hidden sm:inline">{copiedLogs ? 'Copiato' : 'Copia'}</span>
                  </button>

                  <button
                    onClick={handleClearLogs}
                    title="Pulisci elenco log"
                    className="p-2 rounded-xl bg-slate-800 hover:bg-rose-900/50 text-slate-400 hover:text-rose-400 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Logs Console Box */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950 font-mono text-xs overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-800/80 bg-slate-900/60 flex items-center justify-between text-slate-400 text-[11px]">
                  <span>Evento / Chiamata HTTP</span>
                  <span>Codice / Latenza</span>
                </div>

                <div className="divide-y divide-slate-800/40 max-h-[50vh] overflow-y-auto">
                  {filteredLogs.length === 0 ? (
                    <div className="p-8 text-center text-slate-500">
                      {logs.length === 0
                        ? 'Nessun log registrato finora. Esegui un\'azione o attiva il test diagnostico.'
                        : 'Nessun log corrisponde al filtro selezionato.'}
                    </div>
                  ) : (
                    filteredLogs.map((log) => {
                      const isErr = log.level === 'error';
                      const isWarn = log.level === 'warn';
                      const isSuccess = log.level === 'success';

                      return (
                        <div
                          key={log.id}
                          className={`p-3.5 transition-colors ${
                            isErr
                              ? 'bg-rose-950/20 hover:bg-rose-950/30'
                              : isWarn
                              ? 'bg-amber-950/15 hover:bg-amber-950/25'
                              : 'hover:bg-slate-900/50'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[10px] text-slate-500 font-sans">
                                {new Date(log.timestamp).toLocaleTimeString()}
                              </span>

                              <span
                                className={`px-2 py-0.5 rounded text-[10px] uppercase font-semibold tracking-wider ${
                                  log.category === 'AUTH'
                                    ? 'bg-orange-500/15 text-orange-400 border border-orange-500/30'
                                    : log.category === 'VMS'
                                    ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                                    : log.category === 'NODE'
                                    ? 'bg-purple-500/15 text-purple-400 border border-purple-500/30'
                                    : log.category === 'SHUTDOWN'
                                    ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                                }`}
                              >
                                {log.category}
                              </span>

                              <span
                                className={`font-semibold ${
                                  isErr ? 'text-rose-400' : isWarn ? 'text-amber-400' : isSuccess ? 'text-emerald-400' : 'text-slate-200'
                                }`}
                              >
                                {log.action}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 text-[11px] self-start sm:self-auto">
                              {log.httpStatus && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    log.httpStatus >= 200 && log.httpStatus < 300
                                      ? 'bg-emerald-500/20 text-emerald-400'
                                      : log.httpStatus === 401 || log.httpStatus === 403
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-rose-500/20 text-rose-400'
                                  }`}
                                >
                                  HTTP {log.httpStatus}
                                </span>
                              )}
                              {log.durationMs !== undefined && (
                                <span className="text-slate-500">{log.durationMs}ms</span>
                              )}
                            </div>
                          </div>

                          {log.endpoint && (
                            <div className="text-[11px] text-slate-500 mt-1 truncate">
                              Endpoint: {log.endpoint}
                            </div>
                          )}

                          {log.details && (
                            <div className="text-[11px] text-slate-400 mt-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800/80 break-words font-mono">
                              {log.details}
                            </div>
                          )}

                          {log.error && (
                            <div className="text-[11px] text-rose-400 mt-1 bg-rose-950/30 p-2 rounded-lg border border-rose-900/40 break-words flex items-start gap-1.5 font-sans">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-400" />
                              <span>{log.error}</span>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: DIAGNOSTIC PIPELINE & REMEDIATION */}
          {activeTab === 'test' && (
            <div className="space-y-5">
              {/* Action Banner */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-slate-950 border border-slate-800">
                <div>
                  <h3 className="text-sm font-semibold text-white">Pipeline di Verifica 5-Fasi</h3>
                  <p className="text-xs text-slate-400">
                    Testa DNS, Reachability porta 8006, Autenticazione Ticket/API Token e Lettura VM
                  </p>
                </div>

                <button
                  onClick={() => runDiagnosticTest()}
                  disabled={isTesting}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold transition active:scale-95 disabled:opacity-60 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`} />
                  <span>{isTesting ? 'Verifica in corso...' : 'Riesegui Test Completo'}</span>
                </button>
              </div>

              {diagError && (
                <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-800 text-rose-200 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{diagError}</span>
                </div>
              )}

              {/* Recommendation Box */}
              {diagData?.recommendation && (
                <div
                  className={`p-4 rounded-2xl border text-xs sm:text-sm flex items-start gap-3.5 ${
                    diagData.steps.some((s) => s.status === 'error')
                      ? 'bg-rose-950/30 border-rose-700/50 text-rose-200'
                      : diagData.steps.some((s) => s.status === 'warning')
                      ? 'bg-amber-950/30 border-amber-700/50 text-amber-200'
                      : 'bg-emerald-950/30 border-emerald-700/50 text-emerald-200'
                  }`}
                >
                  <HelpCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold block mb-1">Diagnosi & Soluzione Consigliata:</span>
                    <p className="leading-relaxed text-xs">{diagData.recommendation}</p>
                  </div>
                </div>
              )}

              {/* 5-Step Diagnostic List */}
              <div className="space-y-3">
                {diagData?.steps.map((step, idx) => {
                  const isSuccess = step.status === 'success';
                  const isErr = step.status === 'error';
                  const isWarn = step.status === 'warning';

                  return (
                    <div
                      key={idx}
                      className={`p-4 rounded-2xl border transition-all ${
                        isErr
                          ? 'bg-rose-950/20 border-rose-800/40'
                          : isWarn
                          ? 'bg-amber-950/20 border-amber-800/40'
                          : 'bg-slate-950/60 border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className="shrink-0 mt-0.5">
                            {isSuccess && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                            {isErr && <XCircle className="w-4 h-4 text-rose-400" />}
                            {isWarn && <AlertTriangle className="w-4 h-4 text-amber-400" />}
                            {step.status === 'skipped' && <HelpCircle className="w-4 h-4 text-slate-500" />}
                          </div>

                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-white tracking-tight">{step.name}</span>
                              {step.durationMs !== undefined && (
                                <span className="text-[10px] font-mono text-slate-500">
                                  ({step.durationMs}ms)
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-300 mt-1 leading-relaxed">{step.message}</p>

                            {step.details && (
                              <pre className="mt-2 p-2 rounded-lg bg-slate-900 border border-slate-800 text-[11px] font-mono text-slate-400 overflow-x-auto">
                                {JSON.stringify(step.details, null, 2)}
                              </pre>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Interactive Quick Credential Tester */}
              <div className="p-4 sm:p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
                <div className="border-b border-slate-800 pb-3">
                  <h4 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-orange-400" />
                    <span>Test Diretto Credenziali / Nodo (Senza modificare file)</span>
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Inserisci credenziali alternative o un nome nodo diverso per testare istantaneamente se Proxmox le accetta:
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">Host Proxmox IP</label>
                    <input
                      type="text"
                      placeholder="192.168.1.248"
                      value={customHost}
                      onChange={(e) => setCustomHost(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 focus:outline-none focus:border-orange-500 font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">Nome Nodo (es. pve)</label>
                    <input
                      type="text"
                      placeholder="pve oppure proxmox"
                      value={customNode}
                      onChange={(e) => setCustomNode(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 focus:outline-none focus:border-orange-500 font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Utente o Token (es. root@pam o root@pam!tokenid)
                    </label>
                    <input
                      type="text"
                      placeholder="root@pam"
                      value={customUser}
                      onChange={(e) => setCustomUser(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 focus:outline-none focus:border-orange-500 font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">Password o Secret Token</label>
                    <input
                      type="password"
                      placeholder="Password o Secret UUID"
                      value={customPassword}
                      onChange={(e) => setCustomPassword(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 focus:outline-none focus:border-orange-500 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    onClick={() =>
                      runDiagnosticTest({
                        host: customHost,
                        user: customUser,
                        password: customPassword,
                        node: customNode,
                      })
                    }
                    disabled={isTesting}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 hover:text-white text-xs font-semibold transition"
                  >
                    <span>Esegui Test con questi Parametri</span>
                    <ArrowRight className="w-3.5 h-3.5 text-orange-400" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/80 flex items-center justify-between text-xs text-slate-400">
          <span className="font-mono text-[11px]">
            Host: {diagData?.config?.host || defaultHost || '192.168.1.xxx'}:8006
          </span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition"
          >
            Chiudi Finestra
          </button>
        </div>
      </div>
    </div>
  );
}
