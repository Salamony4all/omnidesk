import type {
  ArbiterState,
  LocalAsrState,
  ProvidersPublicState,
  RemotePairingPublicState,
  RuntimeMode,
  SystemDoctorCheck,
  SystemDoctorReport,
  WorkerSettings,
} from '../../shared/types.ts';
import { redactSecretsFromSummary } from '../../shared/safety-guards.ts';

export interface SystemDoctorInputs {
  version: string;
  environment: RuntimeMode;
  platform: string;
  httpPort: number;
  settings: WorkerSettings;
  arbiter: ArbiterState;
  providers: ProvidersPublicState;
  remoteState?: RemotePairingPublicState | null;
  localAsr: LocalAsrState;
  hasNativeCapture: boolean;
  protectedBoundsActive: boolean;
}

/**
 * Pure structured self-check builder (`GET /api/doctor`).
 * Produces actionable pass/warn/fail diagnostics without ever leaking secrets.
 */
export function buildSystemDoctorReport(inputs: SystemDoctorInputs): SystemDoctorReport {
  const checks: SystemDoctorCheck[] = [];
  const {
    version,
    environment,
    platform,
    httpPort,
    settings,
    arbiter,
    providers,
    remoteState,
    localAsr,
    hasNativeCapture,
    protectedBoundsActive,
  } = inputs;

  // 1. Runtime & Screen Capture
  if (settings.noVision || settings.keyStatus.visionForcedDisabledByEnv) {
    checks.push({
      id: 'capture',
      name: 'Screen Capture & Vision',
      status: 'warn',
      detail: 'NO_VISION mode is active — screenshots are disabled (UIA / CDP / OCR only).',
      fix: 'Disable NO_VISION in Settings -> Automation & Safety if you want screenshot vision.',
    });
  } else if (environment === 'unix-host' && !hasNativeCapture) {
    checks.push({
      id: 'capture',
      name: 'Screen Capture & Vision',
      status: 'warn',
      detail: `Running on ${platform} (${environment}) without native Windows/Electron screen capture.`,
      fix: 'Run the Windows Electron desktop app for hardware-accelerated capture and UI Automation.',
    });
  } else {
    checks.push({
      id: 'capture',
      name: 'Screen Capture & Vision',
      status: 'ok',
      detail: hasNativeCapture
        ? `Native hardware capture ready (${environment}, ${platform}).`
        : `Desktop capture driver active (${environment}, ${platform}).`,
    });
  }

  // 2. Active AI Brain Provider & Optional Fast Verifier
  const activeProv = providers.providers[providers.activeProvider];
  const anyConfigured = Object.values(providers.providers).some(
    (p) =>
      p.verified ||
      p.id === 'ollama' ||
      Object.values(p.slots ?? {}).some((s) => Boolean(s?.configured)),
  );
  const activeModelLabel = providers.activeModel?.trim() ? ` (${providers.activeModel.trim()})` : '';
  const verifierNote = settings.fastVerifierModel?.trim()
    ? ` · Fast Verifier: ${settings.fastVerifierModel.trim()}`
    : '';
  if (activeProv?.verified) {
    checks.push({
      id: 'ai_provider',
      name: 'AI Brain Provider',
      status: 'ok',
      detail: `Active: ${activeProv.name}${activeModelLabel}${verifierNote}.`,
    });
  } else if (anyConfigured) {
    checks.push({
      id: 'ai_provider',
      name: 'AI Brain Provider',
      status: 'warn',
      detail: `Selected ${activeProv?.name ?? providers.activeProvider}${activeModelLabel} is not yet verified${verifierNote}.`,
      fix: 'Open Settings -> Providers & Models and click Verify Key on your active provider.',
    });
  } else {
    checks.push({
      id: 'ai_provider',
      name: 'AI Brain Provider',
      status: 'fail',
      detail: 'No AI provider API key is configured yet.',
      fix: 'Open Settings -> Providers & Models to add a Gemini, Claude, OpenAI, OpenRouter, NVIDIA, or Ollama key.',
    });
  }

  // 3. Safety Gate, Calm Pre-Click Guard & HUD Protection
  if (arbiter.hardStopped) {
    checks.push({
      id: 'safety_gate',
      name: 'Safety Gate & Emergency Stop',
      status: 'warn',
      detail: 'Hard Stop is currently engaged — all automation tools are paused.',
      fix: 'Click Resume in the Console or Floating Capsule when ready to re-enable automation.',
    });
  } else {
    const guardFlags = [
      `policy=${arbiter.safetyPolicy}`,
      settings.calmPreClickGuard ? 'calm-300ms=on' : 'calm-300ms=off',
      settings.excludeOverlayFromCapture ? 'hud-excluded=on' : 'hud-excluded=off',
      protectedBoundsActive ? 'self-click-guard=active' : 'self-click-guard=ready',
    ].join(' · ');
    checks.push({
      id: 'safety_gate',
      name: 'Safety Gate & HUD Exclusion',
      status: 'ok',
      detail: `Double-Esc stop ready · ${guardFlags}.`,
    });
  }

  // 4. Loopback MCP Server & Allowed Localhost Ports
  checks.push({
    id: 'mcp_server',
    name: 'Local MCP HTTP Endpoint',
    status: 'ok',
    detail: `Listening on loopback http://127.0.0.1:${httpPort}/mcp · ${
      settings.keyStatus.mcpTokenConfigured ? 'Bearer token enforced' : 'Loopback-only (no LAN exposure)'
    } · ${settings.allowedLocalhostPorts.length} allowed dev ports.`,
  });

  // 5. Phone Remote Bridge & Tunnel
  if (!remoteState || !remoteState.enabled) {
    checks.push({
      id: 'phone_remote',
      name: 'Phone Remote Bridge',
      status: 'ok',
      detail: 'Disabled by default (zero LAN/WAN port exposure).',
    });
  } else if (remoteState.bridgeError) {
    checks.push({
      id: 'phone_remote',
      name: 'Phone Remote Bridge',
      status: 'fail',
      detail: redactSecretsFromSummary(remoteState.bridgeError),
      fix: 'Check firewall or port availability and toggle Phone Remote off/on in Connect.',
    });
  } else {
    const tunnelInfo =
      remoteState.tunnel?.status === 'connected' && remoteState.tunnel.publicUrl
        ? ` · HTTPS tunnel active`
        : remoteState.tailscale?.connected
          ? ` · Tailscale connected`
          : '';
    checks.push({
      id: 'phone_remote',
      name: 'Phone Remote Bridge',
      status: remoteState.bridgeListening ? 'ok' : 'warn',
      detail: `Bridge port ${remoteState.bridgePort} ${remoteState.bridgeListening ? 'listening' : 'starting'} · ${remoteState.devices.length} paired device(s)${tunnelInfo}.`,
    });
  }

  // 6. Local Whisper Voice ASR
  const installedAsr = localAsr.models.filter((m) => m.status === 'installed');
  if (settings.voice.localAsrEnabled && installedAsr.length === 0) {
    checks.push({
      id: 'local_asr',
      name: 'Offline Whisper Voice',
      status: 'warn',
      detail: 'Local Whisper is enabled, but no model weight is downloaded yet.',
      fix: 'Open Settings -> Voice and download Whisper Tiny (English) or disable offline ASR.',
    });
  } else {
    checks.push({
      id: 'local_asr',
      name: 'Offline Whisper Voice',
      status: 'ok',
      detail:
        installedAsr.length > 0
          ? `${installedAsr.length} local model(s) installed (${localAsr.nativeEngineAvailable ? 'native binary ready' : 'browser fallback'}).`
          : 'Cloud voice / PTT mode (no offline Whisper model required).',
    });
  }

  const ok = checks.every((c) => c.status !== 'fail');
  return {
    ok,
    version,
    environment,
    platform,
    generatedAt: new Date().toISOString(),
    checks: checks.map((c) => ({
      ...c,
      detail: redactSecretsFromSummary(c.detail),
      ...(c.fix ? { fix: redactSecretsFromSummary(c.fix) } : {}),
    })),
  };
}
