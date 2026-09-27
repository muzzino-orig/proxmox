'use client';

import React from 'react';
import { Server, RefreshCw, Pause, Play, LogOut, ShieldCheck, Wifi, Radio, Terminal } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  serverOnline: boolean;
  userEmail: string | null;
  hostIp?: string;
  isPollingActive: boolean;
  secondsUntilNextPoll: number;
  onTogglePolling: () => void;
  onManualRefresh: () => void;
  isRefreshing: boolean;
  onLogout: () => void;
  isSimulated?: boolean;
  onOpenDiagnostics?: () => void;
  hasError?: boolean;
}

export function Header({
  serverOnline,
  userEmail,
  hostIp,
  isPollingActive,
  secondsUntilNextPoll,
  onTogglePolling,
  onManualRefresh,
  isRefreshing,
  onLogout,
  isSimulated,
  onOpenDiagnostics,
  hasError,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-800 bg-slate-950/85 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Logo and Brand Title */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative flex items-center justify-center w-10 h-10 rounded-xl bg-gradient-to-br from-orange-500 to-orange-700 shadow-md shadow-orange-600/20 text-white shrink-0">
            <Server className="w-5 h-5" />
            <span
              className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                serverOnline ? 'bg-emerald-400 ring-2 ring-emerald-500/20' : 'bg-rose-500'
              }`}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold text-white tracking-tight truncate">
                Proxmox Control Center
              </h1>
              {isSimulated && (
                <span className="hidden md:inline-flex items-center gap-1 text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
                  <Radio className="w-2.5 h-2.5 animate-pulse" />
                  Simulazione Preview
                </span>
              )}
            </div>
            <p
              className="text-xs text-slate-400 font-mono hidden sm:flex items-center gap-2 truncate"
              suppressHydrationWarning
            >
              {userEmail && hostIp ? (
                <>
                  <span>{hostIp}:8006</span>
                  <span className="text-slate-600">•</span>
                  <span>nodo: proxmox</span>
                </>
              ) : (
                <span>nodo: proxmox</span>
              )}
            </p>
          </div>
        </div>

        {/* Controls & Actions */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {/* Polling status & trigger */}
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs">
            <div className="flex items-center gap-1 text-slate-400 font-mono">
              <Wifi className={`w-3.5 h-3.5 ${isPollingActive ? 'text-orange-400' : 'text-slate-600'}`} />
              <span className="w-4 text-center">{isPollingActive ? secondsUntilNextPoll : '—'}s</span>
            </div>
            <button
              onClick={onTogglePolling}
              title={isPollingActive ? 'Pausa aggiornamento automatico' : 'Riprendi aggiornamento automatico'}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              {isPollingActive ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3 text-emerald-400" />}
            </button>
          </div>

          {/* Log & Diagnostics Button */}
          {onOpenDiagnostics && (
            <button
              onClick={onOpenDiagnostics}
              title="Apri Console di Log e Diagnostica Proxmox"
              className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition active:scale-95 ${
                hasError
                  ? 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/40 text-rose-300 shadow-sm shadow-rose-950/40'
                  : 'bg-slate-900 border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white'
              }`}
            >
              <Terminal className={`w-3.5 h-3.5 ${hasError ? 'text-rose-400' : 'text-orange-400'}`} />
              <span className="hidden sm:inline">Log & Diagnostica</span>
              {hasError && (
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              )}
            </button>
          )}

          {/* Manual Refresh Button */}
          <button
            onClick={onManualRefresh}
            disabled={isRefreshing}
            title="Aggiorna stato adesso"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white text-xs font-medium transition active:scale-95 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-orange-400 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">Aggiorna</span>
          </button>

          {/* PWA In-App Install Button */}
          <PWAInstallButton />

          {/* User Profile & Logout */}
          {userEmail ? (
            <div className="flex items-center gap-2 pl-2 border-l border-slate-800" suppressHydrationWarning>
              <div className="hidden lg:flex flex-col text-right">
                <span className="text-xs font-medium text-slate-200 truncate max-w-[130px]">{userEmail}</span>
                <span className="text-[10px] text-emerald-400 font-mono">Amministratore</span>
              </div>
              <button
                onClick={onLogout}
                title="Esci dalla sessione"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 hover:text-rose-300 text-xs font-medium transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900/80 border border-slate-800 text-xs text-slate-400" suppressHydrationWarning>
              <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Non autenticato</span>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
