import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { GeneratedMcpConfigs, InstallTargetMode } from '../../server/core/config-generator.ts';
import type {
  ControlTarget,
  McpHostId,
  McpHostInstallStatus,
  RemotePairingPublicState,
  RuntimeMode,
  SystemDoctorReport,
} from '../../shared/types.ts';
import { AndroidPhonePanel } from './AndroidPhonePanel.tsx';
import { PhoneApkDownloadCard } from './PhoneApkDownloadCard.tsx';

interface ConnectModelsViewProps {
  environment: RuntimeMode;
  httpPort: number;
}

type ClientTab = 'phone' | 'codex' | 'claude' | 'antigravity' | 'hermes' | 'verify' | 'doctor';

const CLIENT_TABS: Array<{ id: ClientTab; label: string }> = [
  { id: 'phone', label: 'Phone Remote' },
  { id: 'codex', label: 'Codex / ChatGPT' },
  { id: 'claude', label: 'Claude Desktop' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'hermes', label: 'Hermes Agent' },
  { id: 'verify', label: 'CLI Verify' },
  { id: 'doctor', label: 'Doctor' },
];

export function ConnectModelsView({ environment, httpPort }: ConnectModelsViewProps) {
  const [clientTab, setClientTab] = useState<ClientTab>('phone');
  const [remoteState, setRemoteState] = useState<RemotePairingPublicState | null>(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [tailscaleBusy, setTailscaleBusy] = useState(false);
  const [tailscaleNote, setTailscaleNote] = useState<string | null>(null);
  const [watchingTailscaleInstall, setWatchingTailscaleInstall] = useState(false);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [tunnelNote, setTunnelNote] = useState<string | null>(null);
  const [showTailscaleOption, setShowTailscaleOption] = useState(false);
  const [targetMode, setTargetMode] = useState<InstallTargetMode>(
    environment === 'packaged-exe' ? 'installed-exe' : 'installed-exe',
  );
  const [configs, setConfigs] = useState<GeneratedMcpConfigs | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [hostStatuses, setHostStatuses] = useState<McpHostInstallStatus[]>([]);
  const [installBusyHost, setInstallBusyHost] = useState<McpHostId | null>(null);
  const [installConfirmHost, setInstallConfirmHost] = useState<McpHostId | null>(null);
  const [installNotice, setInstallNotice] = useState<{
    host: McpHostId;
    ok: boolean;
    message: string;
  } | null>(null);
  const [doctorReport, setDoctorReport] = useState<SystemDoctorReport | null>(null);
  const [doctorBusy, setDoctorBusy] = useState(false);

  const fetchHostStatuses = useCallback(async () => {
    try {
      const res = await fetch(`/api/connect/status?mode=${targetMode}&port=${httpPort}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.hosts)) {
        setHostStatuses(data.hosts as McpHostInstallStatus[]);
      }
    } catch {
      // Ignore transient status fetch failure
    }
  }, [targetMode, httpPort]);

  const fetchDoctorReport = useCallback(async () => {
    setDoctorBusy(true);
    try {
      const res = await fetch('/api/doctor');
      const data = (await res.json()) as SystemDoctorReport;
      if (data && Array.isArray(data.checks)) {
        setDoctorReport(data);
      }
    } catch {
      // Ignore transient doctor failure
    } finally {
      setDoctorBusy(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/mcp-configs?mode=${targetMode}&port=${httpPort}`)
      .then((r) => r.json())
      .then((data: GeneratedMcpConfigs) => {
        if (!cancelled) setConfigs(data);
      })
      .catch(() => {});
    void fetchHostStatuses();
    return () => {
      cancelled = true;
    };
  }, [targetMode, httpPort, fetchHostStatuses]);

  useEffect(() => {
    if (clientTab === 'doctor') {
      void fetchDoctorReport();
    }
  }, [clientTab, fetchDoctorReport]);

  const handleInstallHost = async (host: McpHostId) => {
    setInstallBusyHost(host);
    setInstallNotice(null);
    try {
      const res = await fetch('/api/connect/install', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, mode: targetMode, transport: 'stdio', port: httpPort }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setInstallNotice({
          host,
          ok: false,
          message: data.error || 'Could not update host config.',
        });
      } else {
        setInstallConfirmHost(null);
        setInstallNotice({
          host,
          ok: true,
          message: data.backupPath
            ? 'Installed OmniDesk non-destructively (backup saved to .bak). Restart the host app to connect.'
            : 'Installed OmniDesk config cleanly. Restart the host app to connect.',
        });
        await fetchHostStatuses();
      }
    } catch {
      setInstallNotice({ host, ok: false, message: 'Unable to reach local OmniDesk server.' });
    } finally {
      setInstallBusyHost(null);
    }
  };

  const handleUninstallHost = async (host: McpHostId) => {
    setInstallBusyHost(host);
    setInstallNotice(null);
    try {
      const res = await fetch('/api/connect/uninstall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, mode: targetMode, port: httpPort }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setInstallNotice({
          host,
          ok: false,
          message: data.error || 'Could not remove OmniDesk entry.',
        });
      } else {
        setInstallConfirmHost(null);
        setInstallNotice({
          host,
          ok: true,
          message: data.changed
            ? 'Removed OmniDesk from config (all other MCP servers preserved; backup saved to .bak).'
            : 'OmniDesk was not present in this config.',
        });
        await fetchHostStatuses();
      }
    } catch {
      setInstallNotice({ host, ok: false, message: 'Unable to reach local OmniDesk server.' });
    } finally {
      setInstallBusyHost(null);
    }
  };

  const fetchRemoteState = useCallback(async (forceRefresh = false) => {
    try {
      const res = await fetch(
        forceRefresh ? '/api/remote-admin/state?refresh=1' : '/api/remote-admin/state',
      );
      const data = await res.json();
      if (data.ok && data.remote) {
        setRemoteState(data.remote as RemotePairingPublicState);
      }
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void fetchRemoteState();
  }, [fetchRemoteState]);

  useEffect(() => {
    if (clientTab !== 'phone') return;
    const es = new EventSource('/api/events');
    const onRemotePairing = () => {
      void fetchRemoteState();
    };
    es.addEventListener('remote_pairing', onRemotePairing);

    const timer = remoteState?.enabled
      ? setInterval(() => {
          void fetchRemoteState();
        }, 12_000)
      : null;

    return () => {
      es.removeEventListener('remote_pairing', onRemotePairing);
      es.close();
      if (timer) clearInterval(timer);
    };
  }, [clientTab, remoteState?.enabled, fetchRemoteState]);

  useEffect(() => {
    if (!watchingTailscaleInstall) return;
    if (remoteState?.tailscale?.connected) {
      setWatchingTailscaleInstall(false);
      setTailscaleNote(null);
      return;
    }
    let ticks = 0;
    const poll = setInterval(() => {
      ticks += 1;
      void fetchRemoteState(true);
      if (ticks >= 30) {
        setWatchingTailscaleInstall(false);
      }
    }, 4_000);
    return () => clearInterval(poll);
  }, [watchingTailscaleInstall, remoteState?.tailscale?.connected, fetchRemoteState]);

  const handleToggleRemote = async () => {
    setRemoteBusy(true);
    setRemoteError(null);
    try {
      const endpoint = remoteState?.enabled
        ? '/api/remote-admin/disable'
        : '/api/remote-admin/enable';
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setRemoteError(data.error || 'Could not update Phone Remote state.');
      } else if (data.remote) {
        setRemoteState(data.remote as RemotePairingPublicState);
      }
    } catch {
      setRemoteError('Unable to reach local OmniDesk server.');
    } finally {
      setRemoteBusy(false);
    }
  };

  const handleRotateCode = async () => {
    setRemoteBusy(true);
    setRemoteError(null);
    try {
      const res = await fetch('/api/remote-admin/generate-code', { method: 'POST' });
      const data = await res.json();
      if (data.ok && data.remote) setRemoteState(data.remote as RemotePairingPublicState);
    } catch {
      setRemoteError('Could not refresh QR pairing code.');
    } finally {
      setRemoteBusy(false);
    }
  };

  const handleSelectRemoteHost = async (host: string) => {
    try {
      const res = await fetch('/api/remote-admin/select-host', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host }),
      });
      const data = await res.json();
      if (data.ok && data.remote) setRemoteState(data.remote as RemotePairingPublicState);
    } catch {
      // Ignore
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    try {
      const res = await fetch(`/api/remote-admin/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (data.ok && data.remote) setRemoteState(data.remote as RemotePairingPublicState);
    } catch {
      // Ignore
    }
  };

  const handleRevokeAndRepair = async (deviceId: string) => {
    setRemoteBusy(true);
    try {
      const res = await fetch(
        `/api/remote-admin/devices/${encodeURIComponent(deviceId)}/revoke-revive`,
        { method: 'POST' },
      );
      const data = await res.json();
      if (data.ok && data.remote) setRemoteState(data.remote as RemotePairingPublicState);
    } catch {
      // Ignore
    } finally {
      setRemoteBusy(false);
    }
  };

  const handleTailscaleConnect = async () => {
    setTailscaleBusy(true);
    setTailscaleNote(null);
    try {
      const res = await fetch('/api/remote-admin/tailscale/connect', { method: 'POST' });
      const data = await res.json();
      if (data.remote) setRemoteState(data.remote as RemotePairingPublicState);
      if (data.message) setTailscaleNote(String(data.message));
    } catch {
      setTailscaleNote('Could not reach OmniDesk server to connect Tailscale.');
    } finally {
      setTailscaleBusy(false);
    }
  };

  const handleTailscaleInstall = async () => {
    setTailscaleBusy(true);
    setTailscaleNote('Downloading the official Tailscale Windows installer...');
    try {
      const res = await fetch('/api/remote-admin/tailscale/install', { method: 'POST' });
      const data = await res.json();
      if (data.remote) setRemoteState(data.remote as RemotePairingPublicState);
      if (data.message) setTailscaleNote(String(data.message));
      if (data.launchedInstaller) {
        setWatchingTailscaleInstall(true);
      }
    } catch {
      setTailscaleNote(
        'Could not launch the installer automatically. Click Download next to it to install Tailscale.',
      );
    } finally {
      setTailscaleBusy(false);
    }
  };

  const handleStartTunnel = async () => {
    setTunnelBusy(true);
    setTunnelNote('Starting Cloudflare HTTPS Tunnel (first run downloads cloudflared from GitHub)...');
    try {
      const res = await fetch('/api/remote-admin/tunnel/start', { method: 'POST' });
      const data = await res.json();
      if (data.remote) setRemoteState(data.remote as RemotePairingPublicState);
      setTunnelNote(
        data.ok
          ? null
          : String(data.message || 'Could not start Cloudflare Tunnel. Check internet connection.'),
      );
    } catch {
      setTunnelNote('Unable to reach local OmniDesk server to start Cloudflare Tunnel.');
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopTunnel = async () => {
    setTunnelBusy(true);
    setTunnelNote(null);
    try {
      const res = await fetch('/api/remote-admin/tunnel/stop', { method: 'POST' });
      const data = await res.json();
      if (data.remote) setRemoteState(data.remote as RemotePairingPublicState);
    } catch {
      setTunnelNote('Unable to stop Cloudflare Tunnel.');
    } finally {
      setTunnelBusy(false);
    }
  };

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Fallback for restricted clipboard contexts
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const stdioDisplay =
    configs?.stdioCommandDisplay ??
    '%LOCALAPPDATA%\\Programs\\OmniDesk MCP\\resources\\bin\\omnidesk-mcp.cmd';
  const httpDisplay = configs?.httpEndpoint ?? 'http://127.0.0.1:3840/mcp';

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-[#09090B]">
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 space-y-6">
        {/* Clean Header + Mode Switch */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-zinc-200/80 dark:border-white/[0.07]">
          <div className="space-y-1">
            <h1 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-100">
              Connect External MCP Hosts
            </h1>
            <p className="text-xs text-zinc-500">
              Connected hosts via stdio or Streamable HTTP hold Priority 1 desktop and browser control.
            </p>
          </div>

          <div
            role="group"
            aria-label="Installation path mode"
            className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-zinc-100 dark:bg-white/[0.04] self-start"
          >
            <button
              type="button"
              onClick={() => setTargetMode('installed-exe')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                targetMode === 'installed-exe'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Installed .exe
            </button>
            <button
              type="button"
              onClick={() => setTargetMode('local-dev')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                targetMode === 'local-dev'
                  ? 'bg-white text-zinc-950 shadow-xs dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Local Dev
            </button>
          </div>
        </div>

        {/* Compact Copyable Transport Endpoints */}
        <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06] border-b border-zinc-200/80 dark:border-white/[0.07] pb-2 text-xs">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-3">
              <span className="text-zinc-500 w-16 shrink-0">Stdio</span>
              <code className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                {stdioDisplay}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyText('endpoint-stdio', stdioDisplay)}
              className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white shrink-0 transition-colors"
            >
              {copiedId === 'endpoint-stdio' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>

          <div className="py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0 flex items-center gap-3">
              <span className="text-zinc-500 w-16 shrink-0">HTTP</span>
              <code className="font-mono text-zinc-800 dark:text-zinc-200 truncate">
                {httpDisplay}
                {httpPort !== 3840 && (
                  <span className="text-zinc-400 dark:text-zinc-500"> (preview :{httpPort})</span>
                )}
              </code>
            </div>
            <button
              type="button"
              onClick={() => copyText('endpoint-http', httpDisplay)}
              className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white shrink-0 transition-colors"
            >
              {copiedId === 'endpoint-http' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>

        {/* Clean Underline Client Switcher */}
        <div className="flex items-center gap-6 border-b border-zinc-200/80 dark:border-white/[0.07] overflow-x-auto">
          {CLIENT_TABS.map((tab) => {
            const active = clientTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setClientTab(tab.id)}
                className={`relative pb-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-zinc-950 dark:text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-300'
                }`}
              >
                {tab.label}
                {active && (
                  <span
                    className="absolute bottom-0 inset-x-0 h-[1.5px] bg-zinc-900 dark:bg-zinc-100 rounded-full"
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Phone Remote QR Pairing Tab */}
        {clientTab === 'phone' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02]">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0 mt-0.5">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    Phone Remote Control (Wi-Fi / Anywhere)
                  </div>
                  <p className="text-xs text-zinc-500">
                    Install the phone app, pair once, then control this PC. Phone self-control starts from OmniDesk on the phone; turn on Accessibility there if asked.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={remoteBusy}
                onClick={() => void handleToggleRemote()}
                className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors shrink-0 ${
                  remoteState?.enabled
                    ? 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30'
                    : 'bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white'
                }`}
              >
                {remoteBusy
                  ? 'Updating...'
                  : remoteState?.enabled
                    ? 'Disable Phone Remote'
                    : 'Enable Phone Remote'}
              </button>
            </div>

            <PhoneApkDownloadCard />
            <p className="text-xs text-zinc-500 px-1">
              2. Pair by scanning the PC QR below. 3. Use the phone to control this PC. 4. Turn on Accessibility on the phone only if OmniDesk asks, so this PC can also control the phone.
            </p>

            {remoteError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                {remoteError}
              </div>
            )}

            {/* Control From Anywhere — Cloudflare HTTPS Tunnel (primary) + Tailscale VPN (optional) */}
            {(() => {
              const tunnel = remoteState?.tunnel;
              const tunnelConnected = tunnel?.status === 'connected' && Boolean(tunnel.publicUrl);
              const tunnelWorking =
                tunnelBusy || tunnel?.status === 'downloading' || tunnel?.status === 'starting';
              let tunnelHostname = '';
              if (tunnel?.publicUrl) {
                try {
                  tunnelHostname = new URL(tunnel.publicUrl).hostname;
                } catch {
                  tunnelHostname = '';
                }
              }
              const tunnelSelectedOnQr =
                Boolean(tunnelHostname) && remoteState?.selectedHost === tunnelHostname;
              const tailscaleConnected = Boolean(remoteState?.tailscale?.connected);

              return (
                <div
                  data-testid="anywhere-access-card"
                  className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                          tunnelConnected
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                            : 'bg-zinc-100 text-zinc-600 dark:bg-white/[0.06] dark:text-zinc-300'
                        }`}
                      >
                        <Globe className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                            Control From Anywhere (HTTPS Tunnel)
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                              tunnelConnected
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : tunnelWorking
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : tunnel?.status === 'error'
                                    ? 'text-red-600 dark:text-red-400'
                                    : 'text-zinc-500'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                tunnelConnected
                                  ? 'bg-emerald-500'
                                  : tunnelWorking
                                    ? 'bg-amber-500 animate-pulse'
                                    : tunnel?.status === 'error'
                                      ? 'bg-red-500'
                                      : 'bg-zinc-400'
                              }`}
                              aria-hidden="true"
                            />
                            {tunnelConnected
                              ? 'Connected'
                              : tunnel?.status === 'downloading'
                                ? `Downloading (${tunnel.downloadProgressPercent}%)`
                                : tunnelWorking
                                  ? 'Starting...'
                                  : tunnel?.status === 'error'
                                    ? 'Error'
                                    : 'Off'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 leading-relaxed">
                          {tunnelConnected && tunnel?.publicUrl ? (
                            <>
                              Live encrypted HTTPS link:{' '}
                              <span className="font-mono text-zinc-800 dark:text-zinc-200 break-all">
                                {tunnel.publicUrl}
                              </span>
                              . Scan the QR code from your phone on 4G/5G or home Wi-Fi — no phone app or VPN needed.
                            </>
                          ) : (
                            'Control your PC from home or 4G/5G over standard HTTPS (Cloudflare Quick Tunnel via GitHub) — no VPN, no phone app, no port forwarding, $0 free.'
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      {tunnelConnected && tunnelHostname ? (
                        <>
                          <button
                            type="button"
                            disabled={!remoteState?.enabled || tunnelSelectedOnQr}
                            onClick={() => void handleSelectRemoteHost(tunnelHostname)}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                          >
                            {tunnelSelectedOnQr ? 'Active on QR' : 'Use Tunnel QR'}
                          </button>
                          <button
                            type="button"
                            disabled={tunnelWorking}
                            onClick={() => void handleStopTunnel()}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-500/30 dark:text-red-300 dark:hover:bg-red-500/10 disabled:opacity-40 transition-colors"
                          >
                            Stop Tunnel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          data-testid="start-anywhere-tunnel-btn"
                          disabled={tunnelWorking}
                          onClick={() => void handleStartTunnel()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-50 transition-colors"
                        >
                          {tunnelWorking ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              {tunnel?.status === 'downloading'
                                ? `Downloading ${tunnel.downloadProgressPercent}%`
                                : 'Starting...'}
                            </>
                          ) : (
                            <>
                              <Globe className="w-3.5 h-3.5" />
                              Start Anywhere Tunnel
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {(tunnelNote || tunnel?.error) && (
                    <p
                      className={`text-xs rounded-lg px-3 py-2 ${
                        tunnel?.error && !tunnelWorking
                          ? 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25'
                          : 'text-zinc-600 dark:text-zinc-300 bg-zinc-50 dark:bg-white/[0.03]'
                      }`}
                    >
                      {tunnelNote || tunnel?.error}
                    </p>
                  )}

                  {/* Secondary optional Tailscale VPN disclosure */}
                  <div className="pt-2 border-t border-zinc-100 dark:border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setShowTailscaleOption((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200 transition-colors"
                    >
                      {showTailscaleOption || tailscaleConnected ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      <span>
                        Alternative: Tailscale VPN{' '}
                        {tailscaleConnected
                          ? `(Connected · ${remoteState?.tailscale?.tailscaleIp})`
                          : remoteState?.tailscale?.installed
                            ? '(Installed)'
                            : '(Optional)'}
                      </span>
                    </button>

                    {(showTailscaleOption || tailscaleConnected) && (
                      <div className="mt-2.5 pt-2.5 border-t border-dashed border-zinc-100 dark:border-white/[0.06] space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <p className="text-xs text-zinc-500 leading-relaxed">
                            {tailscaleConnected && remoteState?.tailscale ? (
                              <>
                                Tailscale active on{' '}
                                <span className="font-mono text-zinc-800 dark:text-zinc-200">
                                  {remoteState.tailscale.tailscaleIp}
                                </span>
                                {remoteState.tailscale.magicDnsName
                                  ? ` (${remoteState.tailscale.magicDnsName})`
                                  : ''}
                                .
                              </>
                            ) : remoteState?.tailscale?.installed ? (
                              'Tailscale is installed on this PC. Connect and sign in to use a private WireGuard IP.'
                            ) : (
                              'Prefer a private WireGuard mesh instead? Install Tailscale on this PC and phone (not available on networks that block VPN websites).'
                            )}
                          </p>

                          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                            {tailscaleConnected && remoteState?.tailscale?.tailscaleIp ? (
                              <button
                                type="button"
                                disabled={
                                  !remoteState.enabled ||
                                  remoteState.selectedHost === remoteState.tailscale.tailscaleIp
                                }
                                onClick={() =>
                                  void handleSelectRemoteHost(remoteState.tailscale!.tailscaleIp!)
                                }
                                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                              >
                                {remoteState.selectedHost === remoteState.tailscale.tailscaleIp
                                  ? 'Active on QR'
                                  : 'Use Tailscale QR'}
                              </button>
                            ) : remoteState?.tailscale?.installed ? (
                              <button
                                type="button"
                                disabled={tailscaleBusy}
                                onClick={() => void handleTailscaleConnect()}
                                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40 transition-colors"
                              >
                                {tailscaleBusy ? 'Connecting...' : 'Connect Tailscale'}
                              </button>
                            ) : (
                              <>
                                {environment !== 'unix-host' && (
                                  <button
                                    type="button"
                                    disabled={tailscaleBusy}
                                    onClick={() => void handleTailscaleInstall()}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] disabled:opacity-40 transition-colors"
                                  >
                                    <Download className="w-3 h-3" />
                                    {tailscaleBusy ? 'Opening...' : 'Install'}
                                  </button>
                                )}
                                <a
                                  href={
                                    remoteState?.tailscale?.downloadUrl ||
                                    'https://tailscale.com/download/windows'
                                  }
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Website
                                </a>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={tailscaleBusy}
                              onClick={() => void fetchRemoteState(true)}
                              aria-label="Refresh Tailscale status"
                              title="Refresh Tailscale status"
                              className="p-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors"
                            >
                              <RefreshCw className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {remoteState?.tailscale?.authUrl && !remoteState.tailscale.connected && (
                          <a
                            href={remoteState.tailscale.authUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 underline underline-offset-2"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Finish Tailscale sign-in in browser
                          </a>
                        )}

                        {tailscaleNote && (
                          <p className="text-xs text-zinc-600 dark:text-zinc-300 bg-zinc-50 dark:bg-white/[0.03] rounded-lg px-3 py-2">
                            {tailscaleNote}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {remoteState?.enabled ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                {/* QR Code & Backup Code Card */}
                <div className="p-5 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111114] flex flex-col items-center text-center space-y-4">
                  {remoteState.qrSvg ? (
                    <div className="p-3 rounded-xl bg-white border border-zinc-200 shadow-xs">
                      <img
                        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(remoteState.qrSvg)}`}
                        alt="Scan QR code with your phone camera to pair OmniDesk Remote"
                        className="w-48 h-48 block"
                      />
                    </div>
                  ) : remoteState.devices.length > 0 ? (
                    <div
                      data-testid="phone-paired-state"
                      className="w-full rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 px-4 py-5 text-left space-y-2"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
                        <CheckCircle2 className="w-4 h-4" />
                        Phone paired
                      </div>
                      <p className="text-xs text-emerald-800/90 dark:text-emerald-200/90 leading-relaxed">
                        {remoteState.devices.length === 1
                          ? `${remoteState.devices[0]?.label || 'Android phone'} is connected. The one-time pairing code was used, so there is no live QR.`
                          : `${remoteState.devices.length} phones are connected. The one-time pairing code was used, so there is no live QR.`}
                      </p>
                      <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                        {remoteState.phoneControl?.message ||
                          'Open OmniDesk on the phone. If Accessibility is off, turn it on there so this PC can control the phone.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleRotateCode()}
                        className="px-3 py-1.5 rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-medium"
                      >
                        Generate re-pair QR
                      </button>
                    </div>
                  ) : (
                    <div className="w-48 h-48 rounded-xl border border-dashed border-zinc-200 dark:border-white/[0.1] flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 p-4">
                      <span>Pairing code used or expired.</span>
                      <button
                        type="button"
                        onClick={() => void handleRotateCode()}
                        className="px-3 py-1.5 rounded-md bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-medium"
                      >
                        Generate Fresh QR
                      </button>
                    </div>
                  )}

                  {remoteState.pairingCode && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-zinc-500">
                        Or enter 6-digit backup code
                      </div>
                      <div className="font-mono text-2xl font-semibold tracking-[0.22em] text-zinc-950 dark:text-zinc-50">
                        {remoteState.pairingCode.slice(0, 3)} {remoteState.pairingCode.slice(3)}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        Single-use · expires in 5 minutes
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={remoteBusy}
                      onClick={() => void handleRotateCode()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      New Code
                    </button>
                    {remoteState.pairingUrl && (
                      <button
                        type="button"
                        onClick={() => copyText('remote-url', remoteState.pairingUrl!)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
                      >
                        {copiedId === 'remote-url' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            Copied URL
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Link
                          </>
                        )}
                      </button>
                    )}
                    {remoteState.pairingUrl && (
                      <a
                        href={`/remote?pair=${encodeURIComponent(
                          new URL(remoteState.pairingUrl).searchParams.get('pair') || '',
                        )}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-medium hover:bg-zinc-800 dark:hover:bg-white transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Test Mobile View
                      </a>
                    )}
                  </div>

                  <div className="w-full rounded-lg bg-teal-50/70 dark:bg-teal-500/10 border border-teal-200/70 dark:border-teal-500/20 px-3 py-2 text-[11px] text-teal-900 dark:text-teal-200 text-left leading-relaxed">
                    <span className="font-semibold">Installable Android &amp; iPhone App:</span> Scan this QR code on your phone, then tap <span className="font-semibold">Install on Phone</span> to save OmniDesk to your Home Screen with 1-tap <span className="font-semibold">PC ⇄ Phone</span> swap and Hold-to-Talk voice.
                  </div>
                </div>

                {/* Network Selector, Security Boundary, & Paired Devices */}
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-medium text-zinc-800 dark:text-zinc-200">
                        <Wifi className="w-3.5 h-3.5 text-zinc-500" />
                        Local Network Address
                      </div>
                      <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                        Port {remoteState.bridgePort}
                      </span>
                    </div>

                    {remoteState.interfaces.length > 0 ? (
                      <div className="space-y-1.5">
                        {remoteState.interfaces.map((iface) => {
                          const selected = remoteState.selectedHost === iface.address;
                          return (
                            <button
                              key={iface.address}
                              type="button"
                              onClick={() => void handleSelectRemoteHost(iface.address)}
                              className={`w-full px-3 py-2 rounded-lg border text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                                selected
                                  ? 'border-zinc-900 bg-zinc-50 dark:border-zinc-100 dark:bg-white/[0.06]'
                                  : 'border-zinc-200/80 dark:border-white/[0.07] hover:bg-zinc-50 dark:hover:bg-white/[0.03]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-mono text-zinc-900 dark:text-zinc-100 truncate">
                                  {iface.address}
                                </div>
                                <div className="text-[11px] text-zinc-500 truncate">
                                  {iface.name}
                                </div>
                              </div>
                              <span
                                className={`text-[11px] shrink-0 ${
                                  iface.kind === 'tunnel'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                    : 'text-zinc-500'
                                }`}
                              >
                                {iface.kind === 'tunnel'
                                  ? 'HTTPS Tunnel'
                                  : iface.kind === 'tailscale'
                                    ? 'Tailscale VPN'
                                    : iface.kind === 'wifi_lan'
                                      ? 'Wi-Fi / LAN'
                                      : 'Network'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-500">
                        Connect your PC and phone to the same Wi-Fi or Tailscale network to pair remotely.
                      </p>
                    )}

                    <div className="pt-1 flex items-start gap-2 text-[11px] text-zinc-500 leading-relaxed">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>
                        Isolated bridge: your phone only accesses scoped remote controls with a verified Bearer session. MCP tools and API keys stay strictly on <code className="font-mono">127.0.0.1</code>.
                      </span>
                    </div>
                  </div>

                  {/* Paired Devices List */}
                  <div className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] space-y-2.5">
                    <div className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                      Connected Devices ({remoteState.devices.length})
                    </div>
                    {remoteState.devices.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        No phones paired yet. Scan the QR code with your phone camera to connect.
                      </p>
                    ) : (
                      <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06]">
                        {remoteState.devices.map((dev) => (
                          <div
                            key={dev.id}
                            className="py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                                {dev.label}
                              </div>
                              <div className="text-[11px] text-zinc-500 font-mono truncate">
                                {dev.remoteIp} · {dev.userAgentSummary}
                              </div>
                              {dev.sessionCode && (
                                <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                                  <span>Session:</span>
                                  <code className="font-mono font-semibold text-zinc-800 dark:text-zinc-200 tracking-wider">
                                    {dev.sessionCode}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={() => copyText(`dev-code-${dev.id}`, dev.sessionCode)}
                                    aria-label={`Copy session code for ${dev.label}`}
                                    className="inline-flex items-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors"
                                  >
                                    {copiedId === `dev-code-${dev.id}` ? (
                                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                  </button>
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={remoteBusy}
                                onClick={() => void handleRevokeAndRepair(dev.id)}
                                title="Revoke this session and immediately generate a fresh QR & pairing code"
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Revoke &amp; Re-pair
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRevokeDevice(dev.id)}
                                aria-label={`Revoke ${dev.label}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10 shrink-0 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Revoke
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-5 rounded-xl border border-dashed border-zinc-200 dark:border-white/[0.1] text-xs text-zinc-500 space-y-2">
                <p className="text-zinc-700 dark:text-zinc-300 font-medium">
                  Phone Remote is turned off by default for zero network exposure.
                </p>
                <p>
                  Click <span className="font-medium text-zinc-900 dark:text-zinc-100">Enable Phone Remote</span> for same-Wi-Fi control, or <span className="font-medium text-zinc-900 dark:text-zinc-100">Start Anywhere Tunnel</span> for encrypted HTTPS access from home or 4G/5G with a single-use QR pairing code.
                </p>
              </div>
            )}

            <AndroidPhonePanel
              compact
              androidBridge={remoteState?.androidBridge}
              phoneControl={remoteState?.phoneControl ?? remoteState?.controlTarget?.phoneControl}
              paired={Boolean(remoteState?.devices?.length)}
              activeTarget={remoteState?.controlTarget?.activeTarget ?? 'pc'}
              onSwapTarget={(target: ControlTarget) => {
                void fetch('/api/remote-admin/target', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ target }),
                })
                  .then((r) => r.json())
                  .then((data) => {
                    if (data?.controlTarget) {
                      setRemoteState((prev) =>
                        prev ? { ...prev, controlTarget: data.controlTarget } : prev,
                      );
                    }
                  })
                  .catch(() => {});
              }}
              onBridgeStatusChange={(androidBridge) =>
                setRemoteState((prev) => (prev ? { ...prev, androidBridge } : prev))
              }
            />
          </div>
        )}

        {/* Focused Client Configuration */}
        {configs && clientTab !== 'phone' && clientTab !== 'doctor' && (
          <div className="space-y-5">
            {clientTab === 'codex' && (
              <>
                <HostAutoConnectCard
                  status={hostStatuses.find((h) => h.host === 'codex') ?? null}
                  busy={installBusyHost === 'codex'}
                  confirmOpen={installConfirmHost === 'codex'}
                  notice={installNotice?.host === 'codex' ? installNotice : null}
                  onToggleConfirm={() =>
                    setInstallConfirmHost((cur) => (cur === 'codex' ? null : 'codex'))
                  }
                  onInstall={() => void handleInstallHost('codex')}
                  onUninstall={() => void handleUninstallHost('codex')}
                />
                <p className="text-xs text-zinc-500">
                  Target:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    %USERPROFILE%\.codex\config.toml
                  </span>
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CodeBlock
                    title="Stdio (config.toml)"
                    code={configs.codexToml}
                    copied={copiedId === 'codex-stdio'}
                    onCopy={() => copyText('codex-stdio', configs.codexToml)}
                  />
                  <CodeBlock
                    title="Streamable HTTP"
                    code={configs.codexHttpToml}
                    copied={copiedId === 'codex-http'}
                    onCopy={() => copyText('codex-http', configs.codexHttpToml)}
                  />
                </div>
                <CodeBlock
                  title="Recommended SKILL.md"
                  code={configs.codexSkillMd}
                  copied={copiedId === 'codex-skill'}
                  onCopy={() => copyText('codex-skill', configs.codexSkillMd)}
                />
              </>
            )}

            {clientTab === 'claude' && (
              <>
                <HostAutoConnectCard
                  status={hostStatuses.find((h) => h.host === 'claude') ?? null}
                  busy={installBusyHost === 'claude'}
                  confirmOpen={installConfirmHost === 'claude'}
                  notice={installNotice?.host === 'claude' ? installNotice : null}
                  onToggleConfirm={() =>
                    setInstallConfirmHost((cur) => (cur === 'claude' ? null : 'claude'))
                  }
                  onInstall={() => void handleInstallHost('claude')}
                  onUninstall={() => void handleUninstallHost('claude')}
                />
                <p className="text-xs text-zinc-500">
                  Target:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    %APPDATA%\Claude\claude_desktop_config.json
                  </span>
                </p>
                <CodeBlock
                  title="claude_desktop_config.json"
                  code={configs.claudeDesktopJson}
                  copied={copiedId === 'claude-json'}
                  onCopy={() => copyText('claude-json', configs.claudeDesktopJson)}
                />
              </>
            )}

            {clientTab === 'antigravity' && (
              <>
                <HostAutoConnectCard
                  status={hostStatuses.find((h) => h.host === 'antigravity') ?? null}
                  busy={installBusyHost === 'antigravity'}
                  confirmOpen={installConfirmHost === 'antigravity'}
                  notice={installNotice?.host === 'antigravity' ? installNotice : null}
                  onToggleConfirm={() =>
                    setInstallConfirmHost((cur) => (cur === 'antigravity' ? null : 'antigravity'))
                  }
                  onInstall={() => void handleInstallHost('antigravity')}
                  onUninstall={() => void handleUninstallHost('antigravity')}
                />
                <p className="text-xs text-zinc-500">
                  Global:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    %USERPROFILE%\.gemini\config\mcp_config.json
                  </span>{' '}
                  · Workspace:{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    .agents\mcp_config.json
                  </span>
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CodeBlock
                    title="Stdio Transport"
                    code={configs.antigravityStdioJson}
                    copied={copiedId === 'ag-stdio'}
                    onCopy={() => copyText('ag-stdio', configs.antigravityStdioJson)}
                  />
                  <CodeBlock
                    title="Streamable HTTP"
                    code={configs.antigravityHttpJson}
                    copied={copiedId === 'ag-http'}
                    onCopy={() => copyText('ag-http', configs.antigravityHttpJson)}
                  />
                </div>
              </>
            )}

            {clientTab === 'hermes' && (
              <>
                <p className="text-xs text-zinc-500">
                  In Hermes Agent open{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    Connections → Add MCP server
                  </span>
                  , choose{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    Streamable HTTP
                  </span>
                  , and set URL to{' '}
                  <span className="font-mono text-zinc-700 dark:text-zinc-300">
                    {configs.httpEndpoint}
                  </span>
                  .
                </p>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CodeBlock
                    title="Hermes Form Values"
                    code={`Name: OmniDesk\nType: Streamable HTTP\nURL: ${configs.httpEndpoint}\nAuth: None (or Bearer token if OMNIDESK_MCP_TOKEN is set)`}
                    copied={copiedId === 'hermes-form'}
                    onCopy={() =>
                      copyText(
                        'hermes-form',
                        `Name: OmniDesk\nType: Streamable HTTP\nURL: ${configs.httpEndpoint}`,
                      )
                    }
                  />
                  <CodeBlock
                    title="mcp.json (Streamable HTTP)"
                    code={configs.hermesHttpJson}
                    copied={copiedId === 'hermes-json'}
                    onCopy={() => copyText('hermes-json', configs.hermesHttpJson)}
                  />
                </div>
              </>
            )}

            {clientTab === 'verify' && (
              <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06] border-y border-zinc-200/80 dark:border-white/[0.07]">
                {configs.verifyCommands.map((cmd, idx) => (
                  <div key={cmd} className="py-3 flex items-center justify-between gap-4">
                    <code className="text-xs font-mono text-zinc-800 dark:text-zinc-200 overflow-x-auto">
                      {cmd}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(`verify-${idx}`, cmd)}
                      className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white shrink-0 transition-colors"
                    >
                      {copiedId === `verify-${idx}` ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* System Doctor Self-Check Tab */}
        {clientTab === 'doctor' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 shrink-0">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    System Doctor
                  </div>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Checks capture, AI provider, safety gate, loopback MCP, Phone Remote, and offline Whisper — with zero secrets exposed.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {doctorReport && (
                  <button
                    type="button"
                    onClick={() => copyText('doctor-json', JSON.stringify(doctorReport, null, 2))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-white dark:hover:bg-white/[0.05] transition-colors"
                  >
                    {copiedId === 'doctor-json' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Copied JSON
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy JSON
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  disabled={doctorBusy}
                  onClick={() => void fetchDoctorReport()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  {doctorBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  Run Doctor
                </button>
              </div>
            </div>

            {doctorReport ? (
              <div className="divide-y divide-zinc-200/70 dark:divide-white/[0.06] rounded-xl border border-zinc-200/80 dark:border-white/[0.08] overflow-hidden">
                {doctorReport.checks.map((check) => (
                  <div
                    key={check.id}
                    className="p-4 flex items-start justify-between gap-4 bg-white dark:bg-[#111114]"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      {check.status === 'ok' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : check.status === 'warn' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                          {check.name}
                        </div>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 break-words">
                          {check.detail}
                        </p>
                        {check.fix && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300">
                            Fix: {check.fix}
                          </p>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-mono uppercase shrink-0 ${
                        check.status === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : check.status === 'warn'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {check.status}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-xl border border-dashed border-zinc-200 dark:border-white/[0.1] text-xs text-zinc-500 text-center">
                {doctorBusy ? 'Running system diagnostics...' : 'Click Run Doctor to inspect local health.'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HostAutoConnectCard({
  status,
  busy,
  confirmOpen,
  notice,
  onToggleConfirm,
  onInstall,
  onUninstall,
}: {
  status: McpHostInstallStatus | null;
  busy: boolean;
  confirmOpen: boolean;
  notice: { ok: boolean; message: string } | null;
  onToggleConfirm: () => void;
  onInstall: () => void;
  onUninstall: () => void;
}) {
  if (!status) return null;
  return (
    <div className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Wrench className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                1-Click Non-Destructive Auto-Install ({status.label})
              </span>
              <span
                className={`text-[11px] font-medium ${
                  status.installed
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-zinc-500'
                }`}
              >
                {status.installed ? '· Installed' : '· Not configured'}
              </span>
            </div>
            <p className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
              {status.configPath}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onToggleConfirm}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white text-xs font-medium disabled:opacity-50 transition-colors"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
            {confirmOpen
              ? 'Cancel Preview'
              : status.installed
                ? 'Update Config'
                : 'Auto-Install'}
          </button>
          {status.installed && (
            <button
              type="button"
              disabled={busy}
              onClick={onUninstall}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          )}
        </div>
      </div>

      {confirmOpen && (
        <div className="pt-2 border-t border-zinc-200/70 dark:border-white/[0.06] space-y-2.5">
          <p className="text-xs text-zinc-600 dark:text-zinc-300">
            Creates a <span className="font-mono">.bak</span> backup first and merges only the{' '}
            <span className="font-mono">omnidesk</span> entry without overwriting your other MCP servers:
          </p>
          <pre className="p-3 rounded-lg bg-white dark:bg-[#111114] border border-zinc-200/80 dark:border-white/[0.07] text-[11px] font-mono text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap break-words overflow-x-auto">
            {status.previewSnippet}
          </pre>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onToggleConfirm}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.1] text-xs font-medium text-zinc-600 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onInstall}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Confirm &amp; Write Config
            </button>
          </div>
        </div>
      )}

      {status.error && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          Existing config warning: {status.error}
        </p>
      )}
      {notice && (
        <p
          className={`text-xs ${
            notice.ok
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400'
          }`}
        >
          {notice.message}
        </p>
      )}
    </div>
  );
}

function CodeBlock({
  title,
  code,
  copied,
  onCopy,
}: {
  title: string;
  code: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="rounded-xl border border-zinc-200/90 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] overflow-hidden flex flex-col">
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-zinc-200/70 dark:border-white/[0.06]">
        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">{title}</span>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${title}`}
          className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono text-zinc-800 dark:text-zinc-200 whitespace-pre-wrap break-words overflow-x-auto leading-relaxed flex-1">
        {code}
      </pre>
    </div>
  );
}
