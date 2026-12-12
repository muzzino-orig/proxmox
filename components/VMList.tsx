'use client';

import React, { useState, useMemo } from 'react';
import {
  Cpu,
  HardDrive,
  Clock,
  Search,
  Activity,
  AlertCircle,
  Server,
  Zap,
  Play,
  Power,
  RotateCcw,
  OctagonAlert,
  Loader2,
} from 'lucide-react';
import type { ProxmoxVM, SingleVmRestAction } from '@/lib/proxmox';
import { formatBytes, formatUptime } from '@/lib/formatters';

interface VMListProps {
  vms: ProxmoxVM[];
  isLoading: boolean;
  serverOnline: boolean;
  liveAgentOnline?: boolean;
  errorMessage?: string | null;
  onRefresh: () => void;
  onOpenDiagnostics?: () => void;
  onOpenStartVmsModal?: () => void;
  onOpenShutdownAllVmsModal?: () => void;
  onVmAction?: (vm: ProxmoxVM, action: SingleVmRestAction) => Promise<void>;
}

export function VMList({
  vms,
  isLoading,
  serverOnline,
  liveAgentOnline = false,
  errorMessage,
  onRefresh,
  onOpenDiagnostics,
  onOpenStartVmsModal,
  onOpenShutdownAllVmsModal,
  onVmAction,
}: VMListProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'stopped'>('all');
  const [busyAction, setBusyAction] = useState<{ vmid: number; action: SingleVmRestAction } | null>(
    null
  );
  const [confirmForceStopVmid, setConfirmForceStopVmid] = useState<number | null>(null);

  const triggerVmAction = async (vm: ProxmoxVM, action: SingleVmRestAction) => {
    if (!onVmAction) return;
    setBusyAction({ vmid: vm.vmid, action });
    setConfirmForceStopVmid(null);
    try {
      await onVmAction(vm, action);
    } finally {
      setBusyAction(null);
    }
  };

  const filteredVms = useMemo(() => {
    return vms.filter((vm) => {
      const matchesSearch =
        vm.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        vm.vmid.toString().includes(searchTerm);
      const matchesStatus =
        statusFilter === 'all' ? true : vm.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [vms, searchTerm, statusFilter]);

  // Aggregate metrics (calculated strictly for running VMs per v5.1 specification)
  const totalCount = vms.length;
  const runningVms = useMemo(() => vms.filter((v) => v.status === 'running'), [vms]);
  const runningCount = runningVms.length;
  const stoppedCount = vms.filter((v) => v.status === 'stopped').length;
  const runningAllocatedRam = runningVms.reduce((acc, curr) => acc + (curr.maxmem || 0), 0);
  const runningAllocatedCpus = runningVms.reduce((acc, curr) => acc + (curr.cpus || 1), 0);

  if (!serverOnline) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-slate-700 text-slate-400 mx-auto flex items-center justify-center mb-3">
          <Server className="w-6 h-6" />
        </div>
        <h3 className="text-base font-semibold text-slate-200">Server Proxmox Non Attivo</h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto mt-1">
          La lista delle macchine virtuali e i carichi di lavoro saranno disponibili non appena il nodo fisico viene risvegliato con il Wake-on-LAN.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Error / Communication Warning Banner if VM retrieval encountered issues */}
      {errorMessage && (
        <div className="rounded-2xl bg-gradient-to-r from-rose-950/40 via-slate-900/90 to-slate-900/60 border border-rose-500/30 p-4 sm:p-5 shadow-lg shadow-rose-950/20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 shrink-0 mt-0.5">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="text-xs sm:text-sm">
                <span className="font-bold text-white block mb-0.5">
                  Attenzione: Impossibile recuperare l&apos;elenco delle VM da Proxmox VE
                </span>
                <p className="text-rose-300 font-mono text-xs leading-relaxed">
                  {errorMessage}
                </p>
                <p className="text-slate-400 text-xs mt-1">
                  💡 Possibili cause: credenziali Proxmox (manca il realm es. <code className="text-orange-300">root@pam</code>), permessi utente PVE non sufficienti, oppure nome nodo errato nelle variabili d&apos;ambiente del container.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
              {onOpenDiagnostics && (
                <button
                  onClick={onOpenDiagnostics}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition active:scale-95 shadow-sm"
                >
                  Apri Log & Diagnostica
                </button>
              )}
              <button
                onClick={onRefresh}
                disabled={isLoading}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition"
              >
                Riprova
              </button>
            </div>
          </div>
        </div>
      )}


      {/* Aggregate KPI Stats Banner */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800">
          <span className="text-xs text-slate-400 font-medium block">Totale VM Rilevate</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-white font-mono">{totalCount}</span>
            <span className="text-xs text-slate-500">QEMU/KVM</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/80 border border-emerald-500/20">
          <span className="text-xs text-emerald-400 font-medium block flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            VM in Esecuzione
          </span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-emerald-400 font-mono">{runningCount}</span>
            <span className="text-xs text-slate-500">online</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800">
          <span className="text-xs text-slate-400 font-medium block">vCPU Allocate</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-orange-400 font-mono">{runningAllocatedCpus}</span>
            <span className="text-xs text-slate-500">core attivi</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800">
          <span className="text-xs text-slate-400 font-medium block">RAM Totale Assegnata</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-2xl font-bold text-cyan-400 font-mono">{formatBytes(runningAllocatedRam, 0)}</span>
            <span className="text-xs text-slate-500">in esecuzione</span>
          </div>
        </div>
      </div>

      {/* Quick Action Callout when all VMs are stopped */}
      {serverOnline && totalCount > 0 && runningCount === 0 && onOpenStartVmsModal && (
        <div className="p-4 rounded-2xl bg-gradient-to-r from-emerald-950/40 via-slate-900/90 to-slate-900/60 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div>
              <span className="text-sm font-bold text-white block">
                Tutte le {totalCount} macchine virtuali sono spente
              </span>
              <p className="text-xs text-slate-300 mt-0.5">
                Il nodo è attivo e pronto: puoi scegliere ed avviare subito la combinazione di VM desiderata.
              </p>
            </div>
          </div>

          <button
            onClick={onOpenStartVmsModal}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold text-xs sm:text-sm shadow-md shadow-emerald-950/30 transition-all hover:scale-[1.02] active:scale-[0.98] shrink-0"
          >
            <Zap className="w-4 h-4 text-emerald-200" />
            <span>Scegli Profilo & Avvia VM</span>
          </button>
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-2xl bg-slate-900/60 border border-slate-800">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Cerca per nome o VMID (es. 100, TrueNAS)..."
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-orange-500 text-xs sm:text-sm text-white placeholder-slate-500 outline-none transition"
          />
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800/80 shrink-0">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              statusFilter === 'all'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Tutte ({totalCount})
          </button>
          <button
            onClick={() => setStatusFilter('running')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              statusFilter === 'running'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 shadow-sm'
                : 'text-slate-400 hover:text-emerald-400'
            }`}
          >
            Attive ({runningCount})
          </button>
          <button
            onClick={() => setStatusFilter('stopped')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              statusFilter === 'stopped'
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 shadow-sm'
                : 'text-slate-400 hover:text-rose-400'
            }`}
          >
            Spente ({stoppedCount})
          </button>
        </div>
      </div>

      {/* VM Grid Cards */}
      {filteredVms.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center text-slate-400 text-xs">
          Nessuna macchina virtuale corrisponde ai criteri di ricerca.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredVms.map((vm) => {
            const isRunning = vm.status === 'running';
            const ramPercent =
              vm.maxmem && vm.mem ? Math.min(100, Math.round((vm.mem / vm.maxmem) * 100)) : 0;
            const cpuPercentNum = vm.cpu ? Math.min(100, Math.round(vm.cpu * 100)) : 0;

            return (
              <div
                key={vm.vmid}
                className={`rounded-2xl border p-5 transition-all duration-200 ${
                  isRunning
                    ? 'bg-slate-900/80 border-slate-800 hover:border-slate-700 shadow-md'
                    : 'bg-slate-950/60 border-slate-900/80 opacity-75'
                }`}
              >
                {/* VM Card Header */}
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-800 text-orange-400 border border-slate-700">
                      #{vm.vmid}
                    </span>
                    <div>
                      <h4 className="text-base font-bold text-white tracking-tight">{vm.name}</h4>
                      <span className="text-[11px] text-slate-400 font-mono">QEMU Virtual Machine</span>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold uppercase tracking-wider ${
                      isRunning
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border border-slate-700'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isRunning ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                      }`}
                    />
                    {isRunning ? 'Running' : 'Stopped'}
                  </span>
                </div>

                {/* Resource Gauges & Metrics */}
                <div className="space-y-3 pt-2 border-t border-slate-800/80 text-xs">
                  {/* CPU Usage Bar */}
                  <div>
                    <div className="flex items-center justify-between text-slate-400 mb-1">
                      <span className="flex items-center gap-1.5">
                        <Cpu className="w-3.5 h-3.5 text-orange-400" />
                        <span>Carico CPU ({vm.cpus || 1} vCPU)</span>
                      </span>
                      <span className="font-mono text-slate-200 font-medium">
                        {isRunning ? `${cpuPercentNum}%` : '0%'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                      <div
                        className={`h-full transition-all duration-500 ${
                          cpuPercentNum > 80
                            ? 'bg-rose-500'
                            : cpuPercentNum > 50
                            ? 'bg-amber-500'
                            : 'bg-orange-500'
                        }`}
                        style={{ width: `${isRunning ? cpuPercentNum : 0}%` }}
                      />
                    </div>
                  </div>

                  {/* RAM Usage Bar */}
                  <div>
                    <div className="flex items-center justify-between text-slate-400 mb-1">
                      <span className="flex items-center gap-1.5">
                        <Activity className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Memoria RAM</span>
                      </span>
                      <span className="font-mono text-slate-200 font-medium">
                        {isRunning
                          ? `${formatBytes(vm.mem)} / ${formatBytes(vm.maxmem)}`
                          : `Assegnata: ${formatBytes(vm.maxmem)}`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                      <div
                        className="h-full bg-cyan-500 transition-all duration-500"
                        style={{ width: `${isRunning ? ramPercent : 0}%` }}
                      />
                    </div>
                  </div>

                  {/* Disk & Uptime details */}
                  <div className="pt-2 flex items-center justify-between text-[11px] text-slate-400 font-mono">
                    <span className="flex items-center gap-1">
                      <HardDrive className="w-3 h-3 text-slate-500" />
                      <span>Disco: {formatBytes(vm.maxdisk)}</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-500" />
                      <span>Uptime: {isRunning ? formatUptime(vm.uptime) : '0m'}</span>
                    </span>
                  </div>
                </div>

                {/* Dynamic Single-VM Lifecycle Controls */}
                <div className="mt-4 pt-3 border-t border-slate-800/60 flex flex-wrap items-center justify-between gap-2">
                  {onVmAction ? (
                    isRunning ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => void triggerVmAction(vm, 'shutdown')}
                            disabled={busyAction !== null}
                            title="Arresto pulito ACPI / QEMU Guest Agent"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-[11px] font-semibold transition disabled:opacity-50"
                          >
                            {busyAction?.vmid === vm.vmid && busyAction.action === 'shutdown' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Power className="w-3.5 h-3.5" />
                            )}
                            <span>Arresta</span>
                          </button>

                          <button
                            onClick={() => void triggerVmAction(vm, 'reboot')}
                            disabled={busyAction !== null}
                            title="Riavvia guest"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold transition disabled:opacity-50"
                          >
                            {busyAction?.vmid === vm.vmid && busyAction.action === 'reboot' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            <span>Riavvia</span>
                          </button>
                        </div>

                        {confirmForceStopVmid === vm.vmid ? (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => void triggerVmAction(vm, 'stop')}
                              disabled={busyAction !== null}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition disabled:opacity-50"
                            >
                              <span>Conferma Stop</span>
                            </button>
                            <button
                              onClick={() => setConfirmForceStopVmid(null)}
                              className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold transition"
                            >
                              Annulla
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmForceStopVmid(vm.vmid)}
                            disabled={busyAction !== null}
                            title="Arresto forzato immediato (qm stop)"
                            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[11px] font-medium transition disabled:opacity-50"
                          >
                            <OctagonAlert className="w-3.5 h-3.5" />
                            <span>Stop</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {vm.type === 'lxc'
                            ? 'Avvio diretto LXC'
                            : liveAgentOnline
                            ? 'Pre-check hardware attivo'
                            : 'Richiede Live Agent'}
                        </span>
                        <button
                          onClick={() => void triggerVmAction(vm, 'start')}
                          disabled={
                            busyAction !== null || (vm.type !== 'lxc' && !liveAgentOnline)
                          }
                          title={
                            vm.type !== 'lxc' && !liveAgentOnline
                              ? 'Attiva vm-boot-agent.service sull’host Proxmox per l’avvio singolo con controllo conflitti hardware'
                              : 'Avvia risorsa virtuale'
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold transition disabled:opacity-40"
                        >
                          {busyAction?.vmid === vm.vmid && busyAction.action === 'start' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>Avvia</span>
                        </button>
                      </>
                    )
                  ) : (
                    <>
                      <span className="text-[11px] text-slate-500 italic">
                        Configurata da script dinamico Proxmox
                      </span>
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-slate-800/80 text-slate-400 border border-slate-700">
                        Sola Lettura
                      </span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
