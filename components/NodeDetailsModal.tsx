'use client';

import React from 'react';
import { X, Layers, Activity, HardDrive, Terminal, RefreshCw, AlertTriangle, Loader2 } from 'lucide-react';
import type { ProxmoxNodeStatus } from '@/lib/proxmox';
import { formatBytes, formatUptime, formatLoadAvg } from '@/lib/formatters';

interface NodeDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  nodeStats: ProxmoxNodeStatus | null;
  isLoading?: boolean;
  errorMessage?: string | null;
  onRefresh?: () => void;
}

export function NodeDetailsModal({
  isOpen,
  onClose,
  nodeStats,
  isLoading = false,
  errorMessage = null,
  onRefresh,
}: NodeDetailsModalProps) {
  if (!isOpen) return null;

  const ramUsed = nodeStats?.memory?.used ?? 0;
  const ramTotal = Math.max(nodeStats?.memory?.total ?? 1, 1);
  const ramPct = Math.min(Math.max(Math.round((ramUsed / ramTotal) * 100), 0), 100);

  const diskUsed = nodeStats?.disk?.used ?? 0;
  const diskTotal = Math.max(nodeStats?.disk?.total ?? 1, 1);
  const diskPct = Math.min(Math.max(Math.round((diskUsed / diskTotal) * 100), 0), 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-6 text-white">
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500/10 border border-orange-500/30 text-orange-400 flex items-center justify-center">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">
                Metriche Nodo: {nodeStats?.node || 'Proxmox Host'}
              </h3>
              <p className="text-xs text-slate-400">Riepilogo hardware e risorse host Proxmox VE</p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {onRefresh && (
              <button
                onClick={onRefresh}
                disabled={isLoading}
                title="Ricarica metriche dal server"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-orange-400' : ''}`} />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Loading State */}
        {isLoading && !nodeStats && (
          <div className="py-12 flex flex-col items-center justify-center space-y-3 text-center">
            <Loader2 className="w-8 h-8 text-orange-400 animate-spin" />
            <p className="text-sm text-slate-300 font-medium">Interrogazione API Proxmox VE in corso...</p>
            <p className="text-xs text-slate-500">Recupero statistiche hardware del nodo</p>
          </div>
        )}

        {/* Error State */}
        {!isLoading && !nodeStats && (
          <div className="py-8 px-4 rounded-xl bg-rose-950/30 border border-rose-800/40 text-center space-y-3">
            <div className="w-10 h-10 mx-auto rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-rose-300">Metriche Nodo non disponibili</h4>
              <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">
                {errorMessage || 'Il servizio API Proxmox VE non ha risposto o ha restituito un errore 502 Bad Gateway.'}
              </p>
            </div>
            {onRefresh && (
              <button
                onClick={onRefresh}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-white font-medium transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Riprova Connessione</span>
              </button>
            )}
          </div>
        )}

        {/* Stats Content */}
        {nodeStats && (
          <div className="space-y-4 text-xs">
            {/* Uptime & OS */}
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] uppercase font-mono text-slate-500 block mb-1">Versione PVE</span>
                <span className="font-mono text-white font-medium">{nodeStats.pveversion || 'Proxmox VE'}</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <span className="text-[10px] uppercase font-mono text-slate-500 block mb-1">Uptime Host</span>
                <span className="font-mono text-emerald-400 font-medium">
                  {formatUptime(nodeStats.uptime)}
                </span>
              </div>
            </div>

            {/* Linux Kernel */}
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
              <span className="text-[10px] uppercase font-mono text-slate-500 mb-1 flex items-center gap-1">
                <Terminal className="w-3 h-3 text-orange-400" />
                <span>Kernel Linux</span>
              </span>
              <span className="font-mono text-slate-300 text-[11px] block truncate">
                {nodeStats.kversion || 'Linux x86_64'}
              </span>
            </div>

            {/* RAM Meter */}
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  <Activity className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Memoria RAM Host</span>
                </span>
                <span className="font-mono text-slate-200">
                  {formatBytes(ramUsed)} / {formatBytes(ramTotal)} ({ramPct}%)
                </span>
              </div>
              <div className="h-2 w-full bg-slate-900 rounded-full overflow-hidden">
                <div className="h-full bg-cyan-500 transition-all duration-300" style={{ width: `${ramPct}%` }} />
              </div>
            </div>

            {/* RootFS Disk */}
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  <HardDrive className="w-3.5 h-3.5 text-orange-400" />
                  <span>Spazio RootFS (PVE Host)</span>
                </span>
                <span className="font-mono text-slate-200">
                  {formatBytes(diskUsed)} / {formatBytes(diskTotal)} ({diskPct}%)
                </span>
              </div>
              <div className="h-2 w-full bg-slate-900 rounded-full overflow-hidden">
                <div className="h-full bg-orange-500 transition-all duration-300" style={{ width: `${diskPct}%` }} />
              </div>
            </div>

            {/* Load Average - Defensive format */}
            {nodeStats.loadavg !== undefined && nodeStats.loadavg !== null && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex justify-between items-center font-mono">
                <span className="text-slate-500 text-[11px]">Load Average (1m, 5m, 15m):</span>
                <span className="text-slate-200 font-semibold">
                  {formatLoadAvg(nodeStats.loadavg)}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 pt-4 border-t border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}

