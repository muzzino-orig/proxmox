'use client';

import React from 'react';
import {
  Power,
  Activity,
  Clock,
  Radio,
  Lock,
  Layers,
  ArrowUpRight,
  Wrench,
  Zap,
  Square,
  CheckCircle2,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { formatUptime } from '@/lib/formatters';
import type { LiveCommandStatus, PendingBootProfileStatus } from '@/lib/bootProfileTypes';

/** Renders a TTL in `mm:ss` form for the staged reservation banner. */
function formatRemaining(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

interface ServerStatusBarProps {
  online: boolean;
  latencyMs: number | null;
  lastChecked: string | null;
  statusMessage: string;
  uptimeSeconds?: number;
  nodeName: string;
  hostIp: string;
  macAddress: string;
  broadcastIp: string;
  isAuthenticated: boolean;
  isWolInProgress: boolean;
  runningVmsCount?: number;
  totalVmsCount?: number;
  isLoadingVms?: boolean;
  onTriggerWol?: () => void;
  onOpenWolModal?: () => void;
  onOpenStartVmsModal?: () => void;
  onOpenShutdownAllVmsModal?: () => void;
  onOpenShutdownModal: () => void;
  onOpenNodeDetails?: () => void;
  onOpenDiagnostics?: () => void;
  pendingProfile?: PendingBootProfileStatus | null;
  onCancelPendingProfile?: () => Promise<void>;
  liveAgentOnline?: boolean;
  liveCommand?: LiveCommandStatus | null;
  onDismissLiveCommand?: () => Promise<void>;
}

export function ServerStatusBar({
  online,
  latencyMs,
  lastChecked,
  statusMessage,
  uptimeSeconds,
  nodeName,
  hostIp,
  macAddress,
  broadcastIp,
  isAuthenticated,
  isWolInProgress,
  runningVmsCount = 0,
  totalVmsCount = 0,
  isLoadingVms = false,
  onTriggerWol,
  onOpenWolModal,
  onOpenStartVmsModal,
  onOpenShutdownAllVmsModal,
  onOpenShutdownModal,
  onOpenNodeDetails,
  onOpenDiagnostics,
  pendingProfile,
  onCancelPendingProfile,
  liveAgentOnline = false,
  liveCommand,
  onDismissLiveCommand,
}: ServerStatusBarProps) {
  const allVmsStopped = online && totalVmsCount > 0 && runningVmsCount === 0;
  const hasPendingProfile = isAuthenticated && Boolean(pendingProfile?.active && pendingProfile.profile);
  const hasLiveCommand = isAuthenticated && Boolean(liveCommand);

  // Unauthenticated view: minimal presence, strictly displaying only server on/off state
  if (!isAuthenticated) {
    return (
      <div
        className={`relative overflow-hidden rounded-2xl border transition-all duration-300 ${
          online
            ? 'bg-gradient-to-b from-slate-900/90 to-slate-950/90 border-emerald-500/30 shadow-lg shadow-emerald-950/20'
            : isWolInProgress
            ? 'bg-gradient-to-b from-slate-900/90 to-slate-950/90 border-orange-500/30 shadow-lg shadow-orange-950/20'
            : 'bg-gradient-to-b from-slate-900/90 to-slate-950/90 border-slate-800 shadow-md'
        }`}
      >
        {/* Top ambient glow bar */}
        <div
          className={`h-1.5 w-full ${
            online
              ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-600'
              : isWolInProgress
              ? 'bg-gradient-to-r from-orange-500 via-amber-400 to-orange-600 animate-pulse'
              : 'bg-gradient-to-r from-rose-600 via-slate-600 to-rose-700'
          }`}
        />

        <div className="p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div
              className={`p-3 rounded-2xl shrink-0 border ${
                online
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : isWolInProgress
                  ? 'bg-orange-500/10 border-orange-500/30 text-orange-400 animate-pulse'
                  : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
              }`}
            >
              <Power className="w-6 h-6" />
            </div>

            <div>
              <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-400 block mb-1">
                Stato Server
              </span>
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold tracking-wide ${
                    online
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : isWolInProgress
                      ? 'bg-orange-500/20 text-orange-300 border border-orange-500/40 animate-pulse'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      online
                        ? 'bg-emerald-400 animate-ping'
                        : isWolInProgress
                        ? 'bg-orange-400 animate-ping'
                        : 'bg-rose-500'
                    }`}
                  />
                  <span className="text-sm font-bold">
                    {online ? 'Server Acceso' : isWolInProgress ? 'Avvio in Corso (WoL)' : 'Server Spento'}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border transition-all duration-300 ${
        online
          ? 'bg-gradient-to-b from-slate-900/90 to-slate-950/90 border-emerald-500/30 shadow-lg shadow-emerald-950/20'
          : 'bg-gradient-to-b from-slate-900/90 to-slate-950/90 border-slate-800 shadow-md'
      }`}
    >
      {/* Top ambient glow bar */}
      <div
        className={`h-1.5 w-full ${
          online
            ? 'bg-gradient-to-r from-emerald-500 via-teal-400 to-emerald-600'
            : isWolInProgress
            ? 'bg-gradient-to-r from-orange-500 via-amber-400 to-orange-600 animate-pulse'
            : 'bg-gradient-to-r from-rose-600 via-slate-600 to-rose-700'
        }`}
      />

      <div className="p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          {/* Status identity & badges */}
          <div className="flex items-start gap-4">
            <div
              className={`p-3.5 rounded-2xl shrink-0 border ${
                online
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                  : isWolInProgress
                  ? 'bg-orange-500/10 border-orange-500/30 text-orange-400 animate-bounce'
                  : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
              }`}
            >
              <Power className="w-7 h-7" />
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold uppercase tracking-wider ${
                    online
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : isWolInProgress
                      ? 'bg-orange-500/20 text-orange-300 border border-orange-500/40 animate-pulse'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      online
                        ? 'bg-emerald-400 animate-ping'
                        : isWolInProgress
                        ? 'bg-orange-400 animate-ping'
                        : 'bg-rose-500'
                    }`}
                  />
                  {online ? 'Nodo Proxmox Online' : isWolInProgress ? 'Avvio in Corso (WoL)' : 'Server Spento / Offline'}
                </span>

                {latencyMs !== null && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-xs font-mono border border-slate-700">
                    <Activity className="w-3 h-3 text-emerald-400" />
                    {latencyMs} ms
                  </span>
                )}

                {online && uptimeSeconds !== undefined && uptimeSeconds > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-xs font-mono border border-slate-700">
                    <Clock className="w-3 h-3 text-orange-400" />
                    Uptime: {formatUptime(uptimeSeconds)}
                  </span>
                )}
              </div>

              <h2
                className="text-xl sm:text-2xl font-bold text-white tracking-tight"
                suppressHydrationWarning
              >
                {hostIp ? `${nodeName}.lan (${hostIp})` : `Nodo ${nodeName}`}
              </h2>

              <p
                className="text-xs sm:text-sm text-slate-400 mt-1 flex items-center gap-1.5"
                suppressHydrationWarning
              >
                <span>{statusMessage}</span>
                {lastChecked && (
                  <span className="text-slate-500 font-mono text-[11px]" suppressHydrationWarning>
                    • Controllato alle {new Date(lastChecked).toLocaleTimeString()}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-3 pt-2 lg:pt-0">
            {/* Always provide access to Diagnostics */}
            {onOpenDiagnostics && (
              <button
                onClick={onOpenDiagnostics}
                title="Esegui diagnostica di rete verso Proxmox"
                className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition"
              >
                <Wrench className="w-3.5 h-3.5 text-orange-400" />
                <span>Diagnostica Rete</span>
              </button>
            )}

            {isAuthenticated ? (
              <>
                {!online ? (
                  <button
                    onClick={onTriggerWol || onOpenWolModal}
                    disabled={isWolInProgress}
                    title="Accendi immediatamente il server Proxmox inviando il Magic Packet WoL"
                    className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 text-white font-semibold text-sm shadow-lg shadow-orange-600/30 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                  >
                    <Radio className={`w-4 h-4 ${isWolInProgress ? 'animate-spin' : ''}`} />
                    <span>{isWolInProgress ? 'Invio Pacchetto WoL...' : 'Accendi Server (Wake-on-LAN)'}</span>
                  </button>
                ) : (
                  <>
                    {/* 1. Node Inspection Modal */}
                    {onOpenNodeDetails && (
                      <button
                        onClick={onOpenNodeDetails}
                        className="flex items-center gap-1.5 px-3.5 sm:px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs sm:text-sm font-medium transition"
                      >
                        <Layers className="w-4 h-4 text-orange-400" />
                        <span>Dettagli Nodo</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                      </button>
                    )}

                    {/* 2. Boot profile selection / switching — always available while the node is ON (Directive 14 slot 3) */}
                    {onOpenStartVmsModal && (
                      <button
                        onClick={onOpenStartVmsModal}
                        title="Prenota un profilo di avvio: la selezione viene salvata e applicata al boot del nodo (Stage + Riavvio Host)"
                        className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-semibold text-xs sm:text-sm shadow-md shadow-emerald-950/30 transition-all hover:scale-[1.02] active:scale-[0.98] animate-in fade-in"
                      >
                        <Zap className="w-4 h-4 text-emerald-200" />
                        <span>{allVmsStopped ? 'Seleziona Profilo' : 'Cambia Profilo'}</span>
                      </button>
                    )}

                    {/* 3. Graceful Shutdown of All VMs (Node stays ON) */}
                    {onOpenShutdownAllVmsModal && (
                      <button
                        onClick={onOpenShutdownAllVmsModal}
                        disabled={runningVmsCount === 0}
                        title={
                          runningVmsCount === 0
                            ? 'Nessuna macchina virtuale attualmente in esecuzione da arrestare'
                            : `Arresta in modo pulito tutte le ${runningVmsCount} VM attive lasciando il nodo Proxmox acceso`
                        }
                        className={`flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition ${
                          runningVmsCount > 0
                            ? 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/40 text-amber-300 hover:text-amber-200 active:scale-[0.98]'
                            : 'bg-slate-900/60 border-slate-800 text-slate-500 cursor-not-allowed opacity-50'
                        }`}
                      >
                        <Square className="w-3.5 h-3.5 text-amber-400" />
                        <span>Spegni Tutte le VM</span>
                        {runningVmsCount > 0 && (
                          <span className="px-1.5 py-0.2 rounded-md bg-amber-500/20 text-amber-300 text-[10px] font-mono font-bold">
                            {runningVmsCount}
                          </span>
                        )}
                      </button>
                    )}

                    {/* 4. Complete Node Physical Hardware Shutdown (ACPI) */}
                    <button
                      onClick={onOpenShutdownModal}
                      title="Invia segnale ACPI per arrestare completamente l'hardware del server Proxmox"
                      className="flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl bg-rose-600/10 hover:bg-rose-600/20 border border-rose-500/40 text-rose-300 hover:text-rose-200 font-semibold text-xs sm:text-sm transition"
                    >
                      <Power className="w-4 h-4 text-rose-400" />
                      <span>Arresto Remoto (ACPI)</span>
                    </button>
                  </>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-400">
                <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Esegui il login per accendere o arrestare il nodo.</span>
              </div>
            )}
          </div>
        </div>

        {/* Live Agent Command Execution / Outcome Banner */}
        {hasLiveCommand && liveCommand && (
          <div
            className={`mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
              liveCommand.status === 'failed'
                ? 'border-rose-500/40 bg-rose-950/35 text-rose-200'
                : liveCommand.status === 'succeeded'
                ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                : 'border-cyan-500/40 bg-cyan-950/30 text-cyan-100'
            }`}
          >
            <div className="flex items-center gap-2.5 text-xs">
              {liveCommand.status === 'queued' || liveCommand.status === 'running' ? (
                <Loader2 className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
              ) : liveCommand.status === 'succeeded' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              )}
              <span>
                <strong className="mr-1.5">
                  {liveCommand.status === 'queued'
                    ? 'Comando Live in coda:'
                    : liveCommand.status === 'running'
                    ? 'Esecuzione Live sull’host:'
                    : liveCommand.status === 'succeeded'
                    ? 'Operazione Live completata:'
                    : 'Operazione Live bloccata:'}
                </strong>
                {liveCommand.detail ||
                  (liveCommand.kind === 'apply_profile'
                    ? `Profilo "${liveCommand.profileName ?? liveCommand.profileId}"`
                    : `VM #${liveCommand.vmid}`)}
              </span>
            </div>
            {onDismissLiveCommand && liveCommand.status !== 'running' && (
              <button
                onClick={() => void onDismissLiveCommand()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition"
              >
                {liveCommand.status === 'queued' ? 'Annulla comando' : 'Chiudi'}
              </button>
            )}
          </div>
        )}

        {/* Staged boot profile reservation banner (RAM-only, 10-minute TTL) */}
        {hasPendingProfile && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-500/40 bg-orange-950/30 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs">
              <Clock className="w-4 h-4 text-orange-400 shrink-0" />
              <span className="text-orange-200">
                Profilo prenotato{' '}
                <strong>
                  [{pendingProfile?.profile}] {pendingProfile?.profileName}
                </strong>{' '}
— applicato al prossimo boot del nodo, scaduto tra {formatRemaining(pendingProfile?.remainingSeconds ?? 0)}
              </span>
            </div>
            {onCancelPendingProfile && (
              <button
                onClick={() => void onCancelPendingProfile()}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition"
              >
                Annulla prenotazione
              </button>
            )}
          </div>
        )}

        {/* Technical Network Details Chips (Rendered with fallbacks if empty) */}
        <div className="mt-5 pt-4 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
            <span className="text-[10px] uppercase font-mono text-slate-500 block mb-0.5">IP Proxmox API</span>
            <span className="font-mono text-slate-200 font-medium">{hostIp ? `${hostIp}:8006` : 'Non rilevato'}</span>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
            <span className="text-[10px] uppercase font-mono text-slate-500 block mb-0.5">MAC Fisico (WoL)</span>
            <span className="font-mono text-orange-400 font-medium">{macAddress || 'Configurato su server'}</span>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
            <span className="text-[10px] uppercase font-mono text-slate-500 block mb-0.5">Subnet Broadcast</span>
            <span className="font-mono text-slate-200 font-medium">{broadcastIp || '255.255.255.255'}</span>
          </div>

          <div className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800">
            <span className="text-[10px] uppercase font-mono text-slate-500 block mb-0.5">Live Host Agent</span>
            <span
              className={`font-mono font-medium ${
                online && liveAgentOnline ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {online ? (liveAgentOnline ? 'Online (Hot-Switch)' : 'Non attivo') : 'In attesa boot'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
