'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { Header } from '@/components/Header';
import { ServerStatusBar } from '@/components/ServerStatusBar';
import { LoginCard } from '@/components/LoginCard';
import { VMList } from '@/components/VMList';
import type {
  ProxmoxVM,
  ProxmoxNodeStatus,
  ProxmoxPublicStatus,
  SingleVmRestAction,
} from '@/lib/proxmox';
import type {
  LiveAgentStatus,
  LiveCommandStatus,
  PendingBootProfileStatus,
} from '@/lib/bootProfileTypes';
import { AUTO_CREDENTIALS_STORAGE_KEY, getErrorMessage } from '@/lib/utils';
import { version as APP_VERSION } from '@/package.json';

// Lazy loading keeps the initial bundle lean: heavy modals are code-split (Directive 11).
const ShutdownConfirmationModal = dynamic(
  () => import('@/components/ShutdownConfirmationModal').then((mod) => mod.ShutdownConfirmationModal),
  { ssr: false }
);

const ShutdownAllVMsModal = dynamic(
  () => import('@/components/ShutdownAllVMsModal').then((mod) => mod.ShutdownAllVMsModal),
  { ssr: false }
);

// Boot profile selection (fully data-driven from the v2.1 catalog snapshot)
const BootProfileModal = dynamic(
  () => import('@/components/BootProfileModal').then((mod) => mod.BootProfileModal),
  { ssr: false }
);

const NodeDetailsModal = dynamic(
  () => import('@/components/NodeDetailsModal').then((mod) => mod.NodeDetailsModal),
  { ssr: false }
);

const DiagnosticsModal = dynamic(
  () => import('@/components/DiagnosticsModal').then((mod) => mod.DiagnosticsModal),
  { ssr: false }
);

const POLL_INTERVAL_SECONDS = 5;

export default function HomePage() {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);

  // Server state
  const [publicStatus, setPublicStatus] = useState<ProxmoxPublicStatus>({
    online: false,
    host: '',
    port: 8006,
    node: 'proxmox',
    latencyMs: null,
    lastChecked: null,
    statusMessage: 'Inizializzazione controllo rete...',
    isSimulated: false,
  });

  const [macAddress, setMacAddress] = useState<string>('');
  const [broadcastAddress, setBroadcastAddress] = useState<string>('');

  // VM & Node stats
  const [vms, setVms] = useState<ProxmoxVM[]>([]);
  const [nodeStats, setNodeStats] = useState<ProxmoxNodeStatus | null>(null);
  const [isLoadingVms, setIsLoadingVms] = useState<boolean>(false);
  const [vmError, setVmError] = useState<string | null>(null);

  // Polling state
  const [isPollingActive, setIsPollingActive] = useState<boolean>(true);
  const [secondsUntilNextPoll, setSecondsUntilNextPoll] = useState<number>(POLL_INTERVAL_SECONDS);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  // Boot profile & Live Agent state
  const [isBootProfileModalOpen, setIsBootProfileModalOpen] = useState<boolean>(false);
  const [pendingProfile, setPendingProfile] = useState<PendingBootProfileStatus | null>(null);
  const [liveAgentOnline, setLiveAgentOnline] = useState<boolean>(false);
  const [liveCommand, setLiveCommand] = useState<LiveCommandStatus | null>(null);
  const lastCompletedCmdRef = useRef<string | null>(null);

  // Modals & Action progress
  const [isShutdownModalOpen, setIsShutdownModalOpen] = useState<boolean>(false);
  const [isShutdownAllVmsModalOpen, setIsShutdownAllVmsModalOpen] = useState<boolean>(false);
  const [isNodeDetailsModalOpen, setIsNodeDetailsModalOpen] = useState<boolean>(false);
  const [isLoadingNodeStats, setIsLoadingNodeStats] = useState<boolean>(false);
  const [nodeStatsError, setNodeStatsError] = useState<string | null>(null);
  const [isDiagnosticsModalOpen, setIsDiagnosticsModalOpen] = useState<boolean>(false);
  const [diagnosticsInitialTab, setDiagnosticsInitialTab] = useState<'logs' | 'test'>('logs');
  const [isWolInProgress, setIsWolInProgress] = useState<boolean>(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Computed VM collections & counts
  const runningVms = useMemo(() => vms.filter((v) => v.status === 'running'), [vms]);
  const runningVmsCount = runningVms.length;
  const totalVmsCount = vms.length;

  // Refs for tracking timer
  const countdownTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 1. Initial Authentication Check
  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me');
      if (res.ok) {
        const data = await res.json();
        setIsAuthenticated(true);
        setUserEmail(data.user?.email || 'admin');
      } else {
        setIsAuthenticated(false);
        setUserEmail(null);
      }
    } catch {
      setIsAuthenticated(false);
      setUserEmail(null);
    } finally {
      setAuthChecking(false);
    }
  }, []);

  // 2. Fetch Public Proxmox Status
  const fetchPublicStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/proxmox/public-status');
      if (res.ok) {
        const data = await res.json();
        setPublicStatus(data);
        if (data.macAddress) setMacAddress(data.macAddress);
        if (data.broadcastAddress) setBroadcastAddress(data.broadcastAddress);
        return data.online;
      }
    } catch (err: unknown) {
      setPublicStatus((prev) => ({
        ...prev,
        online: false,
        lastChecked: new Date().toISOString(),
        statusMessage: `Errore di rete: ${getErrorMessage(err)}`,
      }));
    }
    return false;
  }, []);

  // 3. Fetch VMs & Node Stats (Protected, only when online and authenticated)
  const fetchWorkloads = useCallback(async () => {
    if (!isAuthenticated) return;
    setIsLoadingVms(true);

    try {
      const [vmsRes, nodeRes] = await Promise.all([
        fetch('/api/proxmox/vms'),
        fetch('/api/proxmox/node-stats'),
      ]);

      if (vmsRes.ok) {
        const vmsData = await vmsRes.json();
        setVms(vmsData.vms || []);
        setVmError(null);
        if (vmsData.discoveredNode && vmsData.discoveredNode !== publicStatus.node) {
          setPublicStatus((prev) => ({ ...prev, node: vmsData.discoveredNode }));
        }
      } else {
        const errJson = await vmsRes.json().catch(() => ({}));
        const msg = errJson.error || errJson.details || `Errore lettura VM (HTTP ${vmsRes.status})`;
        setVmError(msg);
      }

      if (nodeRes.ok) {
        const nodeData = await nodeRes.json();
        setNodeStats(nodeData);
        setNodeStatsError(null);
      } else {
        const errJson = await nodeRes.json().catch(() => ({}));
        const msg = errJson.error || `Errore metriche nodo (HTTP ${nodeRes.status})`;
        setNodeStatsError(msg);
      }
    } catch (err: unknown) {
      setVmError(`Errore di rete durante interrogazione carichi di lavoro: ${getErrorMessage(err)}`);
    } finally {
      setIsLoadingVms(false);
    }
  }, [isAuthenticated, publicStatus.node]);

  // 4. Read the staged boot profile + Live Agent heartbeat/command status
  const fetchPendingProfile = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await fetch('/api/proxmox/boot-profiles', { cache: 'no-store' });
      if (!res.ok) return;
      const data: unknown = await res.json();
      if (typeof data === 'object' && data !== null) {
        const typed = data as {
          pending?: PendingBootProfileStatus;
          liveAgent?: LiveAgentStatus;
        };
        setPendingProfile(typed.pending ?? null);
        if (typed.liveAgent) {
          setLiveAgentOnline(Boolean(typed.liveAgent.agentOnline));
          setLiveCommand(typed.liveAgent.currentCommand ?? null);
        }
      }
    } catch {
      // Non-fatal: the reservation banner simply stays hidden.
    }
  }, [isAuthenticated]);

  // Fast 1.5s poll while a live host command is queued or running, triggering an
  // automatic VM refresh once execution finishes.
  useEffect(() => {
    if (!isAuthenticated || !liveCommand) return;
    if (liveCommand.status === 'succeeded' || liveCommand.status === 'failed') {
      if (lastCompletedCmdRef.current !== liveCommand.id) {
        lastCompletedCmdRef.current = liveCommand.id;
        void fetchWorkloads();
      }
      return;
    }

    const fastTimer = setInterval(() => {
      void fetch('/api/proxmox/live-command', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((payload: unknown) => {
          if (typeof payload === 'object' && payload !== null) {
            const st = payload as LiveAgentStatus;
            setLiveAgentOnline(Boolean(st.agentOnline));
            setLiveCommand(st.currentCommand ?? null);
          }
        })
        .catch(() => null);
    }, 1500);

    return () => clearInterval(fastTimer);
  }, [isAuthenticated, liveCommand, fetchWorkloads]);

  // Local 1-second countdown so the TTL badge stays live between polls.
  useEffect(() => {
    if (!pendingProfile?.active) return;
    const tick = setInterval(() => {
      setPendingProfile((prev) => {
        if (!prev?.active) return prev;
        const remaining = prev.remainingSeconds - 1;
        if (remaining <= 0) return { ...prev, active: false, remainingSeconds: 0 };
        return { ...prev, remainingSeconds: remaining };
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [pendingProfile?.active]);

  // Master refresh orchestrator
  const performRefresh = useCallback(async () => {
    setIsRefreshing(true);
    const isOnline = await fetchPublicStatus();
    if (isOnline && isAuthenticated) {
      await fetchWorkloads();
    }
    if (isAuthenticated) {
      await fetchPendingProfile();
    }
    setIsRefreshing(false);
    setSecondsUntilNextPoll(POLL_INTERVAL_SECONDS);
  }, [fetchPublicStatus, fetchWorkloads, fetchPendingProfile, isAuthenticated]);

  // Initial load
  useEffect(() => {
    checkAuth();
    fetchPublicStatus();
  }, [checkAuth, fetchPublicStatus]);

  // When auth changes or status becomes online, fetch workloads
  useEffect(() => {
    if (isAuthenticated && publicStatus.online) {
      fetchWorkloads();
    }
  }, [isAuthenticated, publicStatus.online, fetchWorkloads]);

  // 5-second Interval Polling Loop
  useEffect(() => {
    if (!isPollingActive) return;

    countdownTimerRef.current = setInterval(() => {
      setSecondsUntilNextPoll((prev) => {
        if (prev <= 1) {
          performRefresh();
          return POLL_INTERVAL_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current);
      }
    };
  }, [isPollingActive, performRefresh]);

  // Handle Logout
  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      try {
        localStorage.removeItem(AUTO_CREDENTIALS_STORAGE_KEY);
      } catch {}
      setIsAuthenticated(false);
      setUserEmail(null);
      setVms([]);
      setNodeStats(null);
      setNodeStatsError(null);
      setIsLoadingNodeStats(false);
      setVmError(null);
      setMacAddress('');
      setBroadcastAddress('');
      setPublicStatus((prev) => ({ ...prev, host: '' }));
      showNotification('success', 'Sessione terminata con successo.');
    } catch {
      setIsAuthenticated(false);
    }
  };

  // Handle Login Success
  const handleLoginSuccess = (email: string) => {
    setIsAuthenticated(true);
    setUserEmail(email);
    showNotification('success', 'Accesso effettuato con successo!');
    performRefresh();
  };

  // Cold start: power the node on with a bare Wake-on-LAN packet (no profile staged).
  // The boot script publishes the catalog and applies any previously staged profile.
  const handleColdStartWol = async () => {
    setIsWolInProgress(true);
    try {
      const res = await fetch('/api/proxmox/wol', { method: 'POST' });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        showNotification('success', data?.message || 'Magic Packet inviato: il nodo si sta accendendo.');
      } else {
        showNotification('error', data?.error || `Errore invio WoL (HTTP ${res.status})`);
        setIsWolInProgress(false);
      }
    } catch (err: unknown) {
      showNotification('error', `Errore WoL: ${getErrorMessage(err)}`);
      setIsWolInProgress(false);
    }
  };

  // Stage a profile and power the node on through Wake-on-LAN (Stage + WoL).
  const handleSendWoLWithProfile = async (profileId: string) => {
    setIsWolInProgress(true);
    try {
      const res = await fetch('/api/proxmox/boot-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: profileId, sendWol: true }),
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        showNotification(
          'success',
          data?.message || `Profilo [${profileId}] prenotato con successo. Magic Packet inviato!`
        );
        void fetchPendingProfile();
        performRefresh();
      } else {
        const errorMsg = data?.error || `Errore invio WoL (HTTP ${res.status})`;
        showNotification('error', errorMsg);
        setIsWolInProgress(false);
      }
    } catch (err: unknown) {
      showNotification('error', `Errore WoL: ${getErrorMessage(err)}`);
      setIsWolInProgress(false);
    }
  };

  // Live profile switching on an online node:
  //  - `shutdown_all` executes direct REST guest shutdown without staging/reboot.
  //  - When `options.useLiveAgent` is true, dispatches hot-switch via `vm-boot-agent.service`
  //    without rebooting the physical Proxmox server.
  //  - Otherwise stages the selection and reboots the host (Stage + Host Reboot).
  const handleApplyProfileOnline = async (
    profileId: string,
    profileType: string,
    options?: { forceReboot?: boolean; useLiveAgent?: boolean }
  ) => {
    const useLive = Boolean(options?.useLiveAgent && !options?.forceReboot);
    try {
      const res = await fetch('/api/proxmox/boot-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: profileId,
          applyNow: true,
          executionMode: useLive ? 'live' : 'reboot',
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        if (data?.command) {
          setLiveCommand(data.command as LiveCommandStatus);
        }
        showNotification(
          'success',
          data?.message ||
            (profileType === 'shutdown_all'
              ? 'Tutte le VM attive sono state arrestate senza riavviare il nodo.'
              : useLive
              ? `Applicazione a caldo del profilo [${profileId}] avviata sull'host Proxmox.`
              : `Profilo [${profileId}] prenotato: il nodo verrà riavviato per applicarlo al boot.`)
        );
        void fetchPendingProfile();
        performRefresh();
      } else {
        const errorMsg = data?.error || `Errore durante l'applicazione del profilo (HTTP ${res.status})`;
        showNotification('error', errorMsg);
        throw new Error(errorMsg);
      }
    } catch (err: unknown) {
      const errorMsg = getErrorMessage(err);
      showNotification('error', `Errore applicazione profilo: ${errorMsg}`);
      throw new Error(errorMsg);
    }
  };

  // Cancel a queued live command or dismiss a completed live command banner
  const handleDismissLiveCommand = async () => {
    try {
      const res = await fetch('/api/proxmox/live-command', { method: 'DELETE' });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        setLiveCommand(null);
      } else {
        showNotification('error', data?.error || `Impossibile chiudere lo stato live (HTTP ${res.status})`);
      }
    } catch (err: unknown) {
      showNotification('error', `Errore comando live: ${getErrorMessage(err)}`);
    }
  };

  // Dynamic single-VM action (Start via pre-check Agent for QEMU / REST for LXC; Shutdown/Stop/Reboot via REST)
  const handleVmAction = async (vm: ProxmoxVM, action: SingleVmRestAction) => {
    try {
      const res = await fetch(`/api/proxmox/vms/${vm.vmid}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          type: vm.type,
          name: vm.name,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        if (data?.command) {
          setLiveCommand(data.command as LiveCommandStatus);
        }
        showNotification('success', data?.message || `Azione inviata a #${vm.vmid} (${vm.name}).`);
        performRefresh();
      } else {
        if (data?.command) {
          setLiveCommand(data.command as LiveCommandStatus);
        }
        showNotification('error', data?.error || `Azione fallita su #${vm.vmid} (HTTP ${res.status})`);
      }
    } catch (err: unknown) {
      showNotification('error', `Errore su VM #${vm.vmid}: ${getErrorMessage(err)}`);
    }
  };

  // Cancel the staged reservation before the node boots.
  const handleCancelPendingProfile = async () => {
    try {
      const res = await fetch('/api/proxmox/boot-profile', { method: 'DELETE' });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        setPendingProfile(null);
        showNotification('success', data?.message || 'Profilo prenotato annullato.');
      } else {
        showNotification('error', data?.error || `Impossibile annullare la prenotazione (HTTP ${res.status})`);
      }
    } catch (err: unknown) {
      showNotification('error', `Errore annullamento: ${getErrorMessage(err)}`);
    }
  };

  // Handle ACPI Shutdown of ALL VMs (leaving Proxmox node online)
  const handleShutdownAllVms = async () => {
    try {
      const res = await fetch('/api/proxmox/vms/shutdown-all', { method: 'POST' });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        showNotification(
          'success',
          data?.message || 'Segnale di arresto inviato a tutte le macchine virtuali! Il nodo rimane attivo.'
        );
        performRefresh();
      } else {
        const errorMsg = data?.error || `Impossibile inviare comando di arresto VM (HTTP ${res.status})`;
        showNotification('error', errorMsg);
        throw new Error(errorMsg);
      }
    } catch (err: unknown) {
      const errorMsg = getErrorMessage(err);
      showNotification('error', `Errore spegnimento VM: ${errorMsg}`);
      throw new Error(errorMsg);
    }
  };

  // Handle ACPI Shutdown dispatch of Proxmox node
  const handleShutdownNode = async () => {
    try {
      const res = await fetch('/api/proxmox/shutdown', { method: 'POST' });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;

      if (res.ok && data?.success !== false) {
        showNotification('success', data?.message || 'Segnale di arresto inviato a Proxmox!');
        performRefresh();
      } else {
        const errorMsg = data?.error || `Impossibile inviare comando di arresto (HTTP ${res.status})`;
        showNotification('error', errorMsg);
        throw new Error(errorMsg);
      }
    } catch (err: unknown) {
      const errorMsg = getErrorMessage(err);
      showNotification('error', `Errore spegnimento: ${errorMsg}`);
      throw new Error(errorMsg);
    }
  };

  // Reset WoL progress once server is verified online
  useEffect(() => {
    if (publicStatus.online && isWolInProgress) {
      setIsWolInProgress(false);
      showNotification('success', 'Il server Proxmox è ora ONLINE e pronto all\'uso!');
    }
  }, [publicStatus.online, isWolInProgress]);

  const showNotification = (type: 'success' | 'error', message: string) => {
    setNotification({ type, message });
    setTimeout(() => {
      setNotification((curr) => (curr?.message === message ? null : curr));
    }, 6000);
  };

  const openDiagnosticsWithTab = (tab: 'logs' | 'test') => {
    setDiagnosticsInitialTab(tab);
    setIsDiagnosticsModalOpen(true);
  };

  const handleOpenNodeDetails = async () => {
    setIsNodeDetailsModalOpen(true);
    if (!nodeStats) {
      setIsLoadingNodeStats(true);
    }
    try {
      const res = await fetch('/api/proxmox/node-stats');
      if (res.ok) {
        const data = await res.json();
        setNodeStats(data);
        setNodeStatsError(null);
      } else {
        const errJson = await res.json().catch(() => ({}));
        const msg = errJson.error || `Impossibile interrogare le metriche hardware (HTTP ${res.status})`;
        setNodeStatsError(msg);
      }
    } catch (err: unknown) {
      const msg = `Errore di connessione alle API Proxmox: ${getErrorMessage(err)}`;
      setNodeStatsError(msg);
    } finally {
      setIsLoadingNodeStats(false);
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-400 space-y-4">
        <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
        <span className="text-sm font-mono tracking-tight">Caricamento Proxmox VM Boot Manager...</span>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Application Header */}
      <Header
        serverOnline={publicStatus.online}
        userEmail={userEmail}
        hostIp={isAuthenticated ? publicStatus.host : undefined}
        isPollingActive={isPollingActive}
        secondsUntilNextPoll={secondsUntilNextPoll}
        onTogglePolling={() => setIsPollingActive((prev) => !prev)}
        onManualRefresh={performRefresh}
        isRefreshing={isRefreshing}
        onLogout={handleLogout}
        isSimulated={publicStatus.isSimulated}
        onOpenDiagnostics={isAuthenticated ? () => openDiagnosticsWithTab('logs') : undefined}
        hasError={Boolean(vmError)}
        nodeName={publicStatus.node}
      />

      {/* Action Notification Toast Banner */}
      {notification && (
        <div
          className={`max-w-7xl mx-auto mt-4 px-4 py-3 rounded-2xl border text-sm flex items-center gap-3 transition-all animate-in fade-in slide-in-from-top-2 ${
            notification.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-950/90 border-rose-500/40 text-rose-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              notification.type === 'success' ? 'bg-emerald-400' : 'bg-rose-400'
            }`}
          />
          <span>{notification.message}</span>
        </div>
      )}

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8">
        {/* Real-time Server Power & Connectivity Bar (Always visible before & after login!) */}
        <ServerStatusBar
          online={publicStatus.online}
          latencyMs={publicStatus.latencyMs}
          lastChecked={publicStatus.lastChecked}
          statusMessage={publicStatus.statusMessage}
          uptimeSeconds={nodeStats?.uptime}
          nodeName={publicStatus.node}
          hostIp={publicStatus.host}
          macAddress={macAddress}
          broadcastIp={broadcastAddress}
          isAuthenticated={isAuthenticated}
          isWolInProgress={isWolInProgress}
          runningVmsCount={runningVmsCount}
          totalVmsCount={totalVmsCount}
          isLoadingVms={isLoadingVms}
          onOpenWolModal={() => setIsBootProfileModalOpen(true)}
          onOpenStartVmsModal={() => setIsBootProfileModalOpen(true)}
          onOpenShutdownAllVmsModal={() => setIsShutdownAllVmsModalOpen(true)}
          onOpenShutdownModal={() => setIsShutdownModalOpen(true)}
          onOpenNodeDetails={handleOpenNodeDetails}
          onOpenDiagnostics={() => openDiagnosticsWithTab('test')}
          pendingProfile={pendingProfile}
          onCancelPendingProfile={handleCancelPendingProfile}
          liveAgentOnline={liveAgentOnline}
          liveCommand={liveCommand}
          onDismissLiveCommand={handleDismissLiveCommand}
        />

        {/* View Switching: Login Screen VS Authenticated Dashboard */}
        {!isAuthenticated ? (
          <div className="py-6 sm:py-10">
            <LoginCard
              onSuccess={handleLoginSuccess}
              isSimulated={publicStatus.isSimulated}
            />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Header VM Section */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-800">
              <div>
                <h3 className="text-xl font-bold text-white tracking-tight">
                  Macchine Virtuali & Container
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Ispezione in tempo reale dello stato delle VM caricate sul nodo {publicStatus.node}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <button
                  onClick={() => openDiagnosticsWithTab('logs')}
                  className="text-xs text-slate-400 hover:text-orange-400 transition flex items-center gap-1.5"
                >
                  <span>Console Log</span>
                </button>
                <div className="text-xs font-mono text-slate-400 flex items-center gap-2">
                  <span>Polling:</span>
                  <span className="font-semibold text-orange-400">ogni 5s</span>
                </div>
              </div>
            </div>

            {/* List of Virtual Machines & Dynamic Controls */}
            <VMList
              vms={vms}
              isLoading={isLoadingVms}
              serverOnline={publicStatus.online}
              liveAgentOnline={liveAgentOnline}
              errorMessage={vmError}
              onRefresh={performRefresh}
              onOpenDiagnostics={() => openDiagnosticsWithTab('logs')}
              onOpenStartVmsModal={() => setIsBootProfileModalOpen(true)}
              onOpenShutdownAllVmsModal={() => setIsShutdownAllVmsModalOpen(true)}
              onVmAction={handleVmAction}
            />
          </div>
        )}
      </main>

      {/* Modals */}
      <ShutdownConfirmationModal
        isOpen={isShutdownModalOpen}
        onClose={() => setIsShutdownModalOpen(false)}
        onConfirm={handleShutdownNode}
        nodeName={publicStatus.node}
        hostIp={publicStatus.host}
      />

      <ShutdownAllVMsModal
        isOpen={isShutdownAllVmsModalOpen}
        onClose={() => setIsShutdownAllVmsModalOpen(false)}
        onConfirm={handleShutdownAllVms}
        nodeName={publicStatus.node}
        runningVms={runningVms}
      />

      <NodeDetailsModal
        isOpen={isNodeDetailsModalOpen}
        onClose={() => setIsNodeDetailsModalOpen(false)}
        nodeStats={nodeStats}
        isLoading={isLoadingNodeStats}
        errorMessage={nodeStatsError}
        onRefresh={handleOpenNodeDetails}
      />

      <DiagnosticsModal
        key={`${diagnosticsInitialTab}-${isDiagnosticsModalOpen}`}
        isOpen={isDiagnosticsModalOpen}
        onClose={() => setIsDiagnosticsModalOpen(false)}
        defaultHost={publicStatus.host}
        initialTab={diagnosticsInitialTab}
      />

      <BootProfileModal
        isOpen={isBootProfileModalOpen}
        onClose={() => setIsBootProfileModalOpen(false)}
        onConfirm={publicStatus.online ? handleApplyProfileOnline : handleSendWoLWithProfile}
        onColdStartWol={handleColdStartWol}
        onCancelPending={handleCancelPendingProfile}
        pendingProfile={pendingProfile}
        liveAgentOnline={liveAgentOnline}
        macAddress={macAddress}
        isServerOnline={publicStatus.online}
        runningVmsCount={runningVmsCount}
        nodeName={publicStatus.node}
      />

      {/* Footer */}
      <footer className="border-t border-slate-900 bg-slate-950 py-6 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>
            Proxmox VM Boot Manager • v{APP_VERSION}
          </p>
          <p className="font-mono text-[11px] text-slate-600">
            {isAuthenticated && publicStatus.host ? (
              <>Node: {publicStatus.node} ({publicStatus.host}:8006)</>
            ) : (
              <>Node: {publicStatus.node}</>
            )}
          </p>
        </div>
      </footer>
    </div>
  );
}
