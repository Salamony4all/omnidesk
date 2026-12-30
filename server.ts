import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express, { type Request, type Response } from 'express';
import { WebSocketServer } from 'ws';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { OmniDeskRuntime, OMNIDESK_VERSION } from './server/core/runtime.ts';
import { createOmniDeskMcpServer } from './server/mcp/register-tools.ts';
import { generateMcpConfigs, type InstallTargetMode } from './server/core/config-generator.ts';
import {
  getMcpHostStatuses,
  installMcpHost,
  isAllowedMcpHostId,
  uninstallMcpHost,
} from './server/core/mcp-host-installer.ts';
import { attachLiveVoiceSession } from './server/voice/live-voice-bridge.ts';
import { createProvidersRouter } from './server/api/providers.ts';
import { RemotePairingManager } from './server/remote/remote-pairing.ts';
import { createRemoteControlRouter } from './server/remote/remote-router.ts';
import { RemoteBridgeServer } from './server/remote/remote-bridge.ts';
import { RemoteLiveStreamHub } from './server/remote/live-stream-hub.ts';
import { RemoteLiveVoiceHub } from './server/remote/remote-live-voice.ts';
import { CloudflareTunnelManager } from './server/remote/cloudflare-tunnel.ts';
import {
  connectTailscaleOnHost,
  installTailscaleViaWinget,
  probeTailscaleStatus,
} from './server/remote/tailscale-status.ts';
import { isAllowedMcpRequest, isSameOriginRequest } from './server/core/safety.ts';
import { buildFloatingPillHtml } from './server/core/capsule-html.ts';
import { sanitizeChatAttachments } from './shared/composer-utils.ts';
import { validateHostRtcSignal } from './shared/webrtc-protocol.ts';
import { normalizeControlTarget, swapControlTarget } from './shared/phone-control-guard.ts';
import type { AndroidPhoneActionInput } from './shared/types.ts';

function verifyBearerToken(req: Request): boolean {
  const expected = process.env.OMNIDESK_MCP_TOKEN;
  if (!expected) return true;

  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return false;
  const provided = header.slice('Bearer '.length).trim();

  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function inferMcpHostName(req: Request): string {
  const explicit = req.headers['x-omnidesk-host'];
  if (typeof explicit === 'string' && explicit.trim()) {
    return explicit.trim().slice(0, 64);
  }
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  if (ua.includes('claude')) return 'Claude Desktop';
  if (ua.includes('codex') || ua.includes('chatgpt') || ua.includes('openai')) {
    return 'ChatGPT / Codex';
  }
  if (ua.includes('antigravity') || ua.includes('gemini')) return 'Google Antigravity';
  return 'External MCP Host';
}

export interface RunningOmniDeskServer {
  httpServer: http.Server;
  runtime: OmniDeskRuntime;
  port: number;
  close: () => Promise<void>;
}

export async function startOmniDeskServer(options?: {
  port?: number;
  host?: string;
  distDir?: string;
}): Promise<RunningOmniDeskServer> {
  const isDesktop = process.env.OMNIDESK_DESKTOP === '1' || process.env.OMNIDESK_PACKAGED === '1';
  const port = options?.port ?? Number(process.env.PORT || (isDesktop ? 3840 : 3000));
  const host = options?.host ?? (process.env.HOST || process.env.OMNIDESK_HOST || '127.0.0.1');

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16mb' }));

  const runtime = new OmniDeskRuntime(port);
  const distDir = options?.distDir ?? path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' || isDesktop;
  const envRemotePort = Number(process.env.OMNIDESK_REMOTE_PORT);
  const remoteBridgePort =
    Number.isInteger(envRemotePort) && envRemotePort > 0
      ? envRemotePort
      : port === 0
        ? 0
        : port + 1;
  let boundMainPort = port;
  const remotePairing = new RemotePairingManager({
      bridgePort: remoteBridgePort,
      dataDir: process.env.OMNIDESK_DATA_DIR ?? path.resolve(process.cwd(), 'data'),
    });
  const remoteBridge = new RemoteBridgeServer({
    runtime,
    pairing: remotePairing,
    distDir,
    getDevOrigin: () => (!isProd && boundMainPort > 0 ? `http://127.0.0.1:${boundMainPort}` : null),
  });
  const mainRemoteLiveVoiceHub = new RemoteLiveVoiceHub({
    runtime,
    pairing: remotePairing,
  });
  const mainRemoteLiveHub = new RemoteLiveStreamHub({
    runtime,
    pairing: remotePairing,
  });
  const cloudflareTunnel = new CloudflareTunnelManager({
    dataDir: process.env.OMNIDESK_DATA_DIR,
  });

  const emitRemotePairingChanged = () => {
    const tunnelStatus = cloudflareTunnel.getStatus();
    remotePairing.setActiveTunnelUrl(
      tunnelStatus.status === 'connected' ? tunnelStatus.publicUrl : null,
    );
    runtime.emit('sse', {
      type: 'remote_endpoints',
      data: remotePairing.getEndpointUrls(),
    });
    runtime.emit('sse', {
      type: 'remote_pairing',
      data: { updatedAt: new Date().toISOString() },
    });
  };
  remotePairing.on('changed', emitRemotePairingChanged);
  cloudflareTunnel.on('changed', emitRemotePairingChanged);

  // Enforce strict same-origin validation on all browser-initiated API mutations
  // to block cross-site localhost requests and opaque `Origin: null` callers.
  app.use('/api', (req: Request, res: Response, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const originCheck = isSameOriginRequest(req.headers);
    if (!originCheck.allowed) {
      res.status(403).json({
        ok: false,
        error: originCheck.reason || 'Cross-origin request blocked.',
      });
      return;
    }
    next();
  });

  // Same-origin Floating Capsule overlay page for Electron desktop mode
  app.get('/capsule-overlay', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buildFloatingPillHtml());
  });

  // Health & Bootstrap
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      name: 'OmniDesk MCP',
      version: OMNIDESK_VERSION,
      environment: runtime.windowsDriver.getRuntimeMode(),
      arbiter: runtime.arbiter.getState(),
    });
  });

  app.get('/api/bootstrap', async (_req: Request, res: Response) => {
    runtime.setPairedPhoneCount(remotePairing.listDevices().length);
    await runtime.refreshPhoneControlStatus();
    res.json(runtime.getBootstrapState());
  });

  // Skydive-style live screen annotations (Guide Mode callouts, circles, boxes, arrows)
  app.post('/api/annotate', (req: Request, res: Response) => {
    const clear = req.body?.clear === true;
    if (clear) {
      runtime.clearScreenAnnotations();
      res.json({ ok: true, annotations: [] });
      return;
    }
    const annotations = runtime.setScreenAnnotations(req.body?.annotations);
    res.json({ ok: true, annotations });
  });

  // Track open SSE streams so shutdown closes them immediately (prevents httpServer.close deadlock)
  const openSseClients = new Set<{ res: Response; keepAlive: ReturnType<typeof setInterval>; sendEvent: (payload: { type: string; data: unknown }) => void }>();

  // Real-time SSE stream for Console UI
  app.get('/api/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (payload: { type: string; data: unknown }) => {
      if (!res.writableEnded) {
        res.write(`event: ${payload.type}\ndata: ${JSON.stringify(payload.data)}\n\n`);
      }
    };

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 20_000);

    const clientEntry = { res, keepAlive, sendEvent };
    openSseClients.add(clientEntry);

    runtime.on('sse', sendEvent);
    sendEvent({ type: 'connected', data: { timestamp: new Date().toISOString() } });

    req.on('close', () => {
      clearInterval(keepAlive);
      runtime.off('sse', sendEvent);
      openSseClients.delete(clientEntry);
    });
  });

  // Text-First Console Chat & Multimodal Screenshot Attachments
  app.post('/api/chat', async (req: Request, res: Response) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : '';
      const attachments = sanitizeChatAttachments(req.body?.attachments);
      if (!prompt.trim() && attachments.length === 0) {
        res.status(400).json({ error: 'Prompt or screenshot attachment is required.' });
        return;
      }
      const message = await runtime.handleConsoleChat(prompt, attachments);
      res.json({ ok: true, message });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (
        reason.includes('User declined') ||
        reason.includes('Blocked by Read-Only') ||
        reason.includes('VISION_DISABLED') ||
        reason.includes('HARD_STOPPED') ||
        reason.includes('PAUSED_FOR_USER') ||
        reason.includes('Hard-coded') ||
        reason.includes('AI Assistant Window Guard')
      ) {
        res.json({ ok: false, blocked: true, reason });
        return;
      }
      res.status(409).json({
        ok: false,
        error: reason,
      });
    }
  });

  // Smart Session Management (list, create, switch, rename, compact, delete)
  app.get('/api/sessions', (_req: Request, res: Response) => {
    res.json({ ok: true, ...runtime.listSessions() });
  });

  app.post('/api/sessions', (req: Request, res: Response) => {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const created = runtime.createSession(title);
    res.json({ ok: true, ...created });
  });

  app.post('/api/sessions/:id/activate', (req: Request, res: Response) => {
    const switched = runtime.switchSession(String(req.params.id || ''));
    if (!switched) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    res.json({ ok: true, ...switched });
  });

  app.patch('/api/sessions/:id', (req: Request, res: Response) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) {
      res.status(400).json({ ok: false, error: 'Session title is required.' });
      return;
    }
    const renamed = runtime.renameSession(String(req.params.id || ''), title);
    if (!renamed) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    res.json({ ok: true, ...renamed });
  });

  app.post('/api/sessions/:id/compact', (req: Request, res: Response) => {
    const force = req.body?.force !== false;
    const result = runtime.compactSession(String(req.params.id || ''), force);
    res.json({ ok: true, ...result });
  });

  app.delete('/api/sessions/:id', (req: Request, res: Response) => {
    const result = runtime.deleteSession(String(req.params.id || ''));
    res.json({ ok: true, ...result });
  });

  app.post('/api/chat/clear', (_req: Request, res: Response) => {
    const result = runtime.clearActiveChatSession();
    res.json({ ok: true, ...result });
  });

  app.post('/api/sessions/clear', (_req: Request, res: Response) => {
    const result = runtime.clearActiveChatSession();
    res.json({ ok: true, ...result });
  });

  app.post('/api/live-quota/reset', (_req: Request, res: Response) => {
    const liveQuota = runtime.resetLiveQuota();
    res.json({ ok: true, liveQuota });
  });

  // Direct backend tool trigger for Inspector Drawer controls (keeps chat 100% free of slash commands)
  const INSPECTOR_ALLOWED_TOOLS = new Set([
    'get_desktop_state',
    'compile_ui',
    'start_background_server',
  ]);
  app.post('/api/tools/run', async (req: Request, res: Response) => {
    try {
      const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName : '';
      const args =
        req.body?.args && typeof req.body.args === 'object'
          ? (req.body.args as Record<string, unknown>)
          : {};
      if (!INSPECTOR_ALLOWED_TOOLS.has(toolName)) {
        res.status(400).json({ ok: false, error: `Unsupported inspector tool: ${toolName}` });
        return;
      }
      const result = await runtime.executeTool(toolName, args, {
        source: 'text_chat',
        mode: runtime.arbiter.getState().hostMode,
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(409).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Priority Arbiter & Safety Controls
  app.post('/api/arbiter/abort', async (_req: Request, res: Response) => {
    const result = await runtime.executeTool('abort_active_task', {}, { source: 'text_chat' });
    res.json(result);
  });

  app.post('/api/arbiter/pause-host', (req: Request, res: Response) => {
    const paused = Boolean(req.body?.paused);
    const state = runtime.arbiter.forcePauseHost(paused);
    res.json({ ok: true, arbiter: state });
  });

  app.post('/api/arbiter/hard-stop', (req: Request, res: Response) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Hard Stop activated via Floating Pill (persists across restarts)';
    runtime.triggerHardStop(reason);
    res.json({ ok: true, arbiter: runtime.arbiter.getState() });
  });

  app.post('/api/arbiter/resume', (_req: Request, res: Response) => {
    runtime.resumeFromHardStop();
    res.json({ ok: true, arbiter: runtime.arbiter.getState() });
  });

  app.post('/api/arbiter/pause-user/respond', (req: Request, res: Response) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const choice = typeof req.body?.choice === 'string' ? req.body.choice : undefined;
    const reply = typeof req.body?.reply === 'string' ? req.body.reply : undefined;
    const resolved = runtime.arbiter.resolvePauseForUser(id, { choice, reply });
    if (!resolved) {
      res.status(404).json({ ok: false, error: 'No matching pause_for_user roadblock found.' });
      return;
    }
    res.json({ ok: true, id, choice, reply });
  });

  app.post('/api/arbiter/confirm', (req: Request, res: Response) => {
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const approved = Boolean(req.body?.approved);
    const resolved = runtime.arbiter.resolveConfirmation(id, approved);
    if (!resolved) {
      res.status(404).json({ ok: false, error: 'No matching pending confirmation found.' });
      return;
    }
    res.json({ ok: true, id, approved });
  });

  // Background Server Management
  app.post('/api/servers/stop', async (req: Request, res: Response) => {
    try {
      const pid = Number(req.body?.pid);
      if (!Number.isInteger(pid) || pid <= 0) {
        res.status(400).json({ error: 'Valid numeric PID is required.' });
        return;
      }
      const result = await runtime.executeTool(
        'stop_background_server',
        { pid },
        { source: 'text_chat' },
      );
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Dynamic Multi-Provider API Key Manager & Live Model Discovery (/api/providers/*)
  app.use(
    '/api/providers',
    createProvidersRouter({
      providerStore: runtime.providerStore,
      onStateChanged: () => runtime.notifyProvidersChanged(),
    }),
  );

  // Settings (non-secret)
  app.patch('/api/settings', (req: Request, res: Response) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      // Explicitly strip any secret-like fields so keys are never persisted to settings.json
      delete body.apiKey;
      delete body.geminiApiKey;
      delete body.openaiApiKey;
      delete body.mcpToken;
      delete body.keyStatus;

      const updated = runtime.updateSettings(body);
      res.json({ ok: true, settings: updated });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/automations/browsers', async (_req: Request, res: Response) => {
    try {
      const browsers = await runtime.listAvailableBrowsers();
      res.json({ ok: true, ...browsers });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/automations/:id/run', async (req: Request, res: Response) => {
    try {
      const targetId = String(req.params.id || '').trim();
      const allAutos = runtime.getSettings().customAutomations ?? [];
      const found = allAutos.find((a) => a.id === targetId);
      if (!found) {
        res.status(404).json({ ok: false, error: `Custom automation "${targetId}" not found.` });
        return;
      }
      if (runtime.arbiter.getState().hardStopped) {
        res.status(409).json({
          ok: false,
          error: 'Automation is hard-stopped. Click Resume to re-enable.',
        });
        return;
      }
      const result = await runtime.runCustomAutomation(found, {
        source: 'text_chat',
        actorLabel: 'Settings Test',
      });
      res.json({ ok: result.ok, result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Local RAM-only rolling screen buffer permission verification & manual wipe
  app.post('/api/screen-buffer/verify', async (_req: Request, res: Response) => {
    const result = await runtime.verifyScreenCapturePermission();
    res.json(result);
  });

  app.post('/api/screen-buffer/clear', (_req: Request, res: Response) => {
    runtime.clearScreenRingBuffer();
    res.json({ ok: true });
  });

  // Dynamic MCP Client Config Generator
  app.get('/api/mcp-configs', (req: Request, res: Response) => {
    const modeParam = req.query.mode === 'local-dev' ? 'local-dev' : 'installed-exe';
    const targetPort = req.query.port ? Number(req.query.port) : 3840;
    const configs = generateMcpConfigs({
      mode: modeParam as InstallTargetMode,
      httpPort: Number.isInteger(targetPort) && targetPort > 0 ? targetPort : 3840,
      includeBearerHeader: runtime.getSettings().keyStatus.mcpTokenConfigured,
    });
    res.json(configs);
  });

  // Loopback-only 1-Click Non-Destructive MCP Host Auto-Installer (strict host allowlist)
  app.get('/api/connect/status', (req: Request, res: Response) => {
    const mode: InstallTargetMode = req.query.mode === 'local-dev' ? 'local-dev' : 'installed-exe';
    const transport = req.query.transport === 'http' ? 'http' : 'stdio';
    const targetPort = req.query.port ? Number(req.query.port) : port;
    const hosts = getMcpHostStatuses({
      mode,
      transport,
      httpPort: Number.isInteger(targetPort) && targetPort > 0 ? targetPort : port,
    });
    res.json({ ok: true, hosts });
  });

  app.post('/api/connect/install', (req: Request, res: Response) => {
    try {
      const host = req.body?.host;
      if (!isAllowedMcpHostId(host)) {
        res.status(400).json({ ok: false, error: 'Unsupported MCP host target.' });
        return;
      }
      const mode: InstallTargetMode = req.body?.mode === 'local-dev' ? 'local-dev' : 'installed-exe';
      const transport = req.body?.transport === 'http' ? 'http' : 'stdio';
      const targetPort = req.body?.port ? Number(req.body.port) : port;
      const result = installMcpHost(host, {
        mode,
        transport,
        httpPort: Number.isInteger(targetPort) && targetPort > 0 ? targetPort : port,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/connect/uninstall', (req: Request, res: Response) => {
    try {
      const host = req.body?.host;
      if (!isAllowedMcpHostId(host)) {
        res.status(400).json({ ok: false, error: 'Unsupported MCP host target.' });
        return;
      }
      const mode: InstallTargetMode = req.body?.mode === 'local-dev' ? 'local-dev' : 'installed-exe';
      const transport = req.body?.transport === 'http' ? 'http' : 'stdio';
      const targetPort = req.body?.port ? Number(req.body.port) : port;
      const result = uninstallMcpHost(host, {
        mode,
        transport,
        httpPort: Number.isInteger(targetPort) && targetPort > 0 ? targetPort : port,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Loopback-only Structured System Doctor Diagnostics (never exposes secrets)
  app.get('/api/doctor', async (req: Request, res: Response) => {
    try {
      const remoteState = await getRemoteAdminState(req, false);
      const report = runtime.runSystemDoctor(remoteState);
      res.json(report);
    } catch {
      const report = runtime.runSystemDoctor(null);
      res.json(report);
    }
  });

  // App Updates (GitHub Releases / electron-updater bridge)
  app.post('/api/updates/check', async (_req: Request, res: Response) => {
    const state = await runtime.checkForUpdates();
    res.json({ ok: true, updateState: state });
  });

  app.post('/api/updates/download', async (_req: Request, res: Response) => {
    const state = await runtime.triggerUpdateDownload();
    res.json({ ok: state.status !== 'error', updateState: state });
  });

  app.post('/api/updates/install', (_req: Request, res: Response) => {
    const state = runtime.requestInstallUpdate();
    res.json({ ok: state.status !== 'deferred_busy', updateState: state });
  });

  // Optional Post-Install Local ASR (Speech-to-Text) routes
  app.get('/api/voice/local-asr', async (_req: Request, res: Response) => {
    await runtime.localAsr.ensureEngineDetected();
    res.json({ ok: true, localAsr: runtime.localAsr.getState() });
  });

  app.post('/api/voice/local-asr/download', (req: Request, res: Response) => {
    const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : '';
    if (!modelId) {
      res.status(400).json({ ok: false, error: 'modelId is required.' });
      return;
    }
    const existing = runtime.localAsr.getState();
    if (!existing.models.some((m) => m.id === modelId)) {
      res.status(400).json({ ok: false, error: `Unknown Local ASR model "${modelId}".` });
      return;
    }
    if (existing.activeDownloadId && existing.activeDownloadId !== modelId) {
      res.status(409).json({
        ok: false,
        error: `Another Local ASR model (${existing.activeDownloadId}) is currently downloading.`,
        localAsr: existing,
      });
      return;
    }
    // Kick off streaming download in background; progress streams via SSE `local_asr`
    void runtime.localAsr.downloadModel(modelId).catch(() => {
      // Error state is emitted via SSE `local_asr`
    });
    res.status(202).json({ ok: true, localAsr: runtime.localAsr.getState() });
  });

  app.post('/api/voice/local-asr/cancel', (_req: Request, res: Response) => {
    const state = runtime.localAsr.cancelDownload();
    res.json({ ok: true, localAsr: state });
  });

  app.post('/api/voice/local-asr/select', (req: Request, res: Response) => {
    try {
      const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : '';
      const state = runtime.localAsr.selectModel(modelId);
      runtime.updateSettings({ voice: { ...runtime.getSettings().voice, localAsrModelId: state.selectedModelId } });
      res.json({ ok: true, localAsr: state });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/voice/local-asr/:modelId', (req: Request, res: Response) => {
    try {
      const state = runtime.localAsr.deleteModel(String(req.params.modelId || ''));
      res.json({ ok: true, localAsr: state });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/voice/local-asr/transcribe', async (req: Request, res: Response) => {
    try {
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId : undefined;
      const result = await runtime.localAsr.transcribeWavBase64({ audioBase64, modelId });
      res.status(result.ok ? 200 : 200).json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Native Electron Window Minimize-to-Capsule / Expand Console bridge
  app.post('/api/window/minimize-to-capsule', (_req: Request, res: Response) => {
    runtime.requestMinimizeToCapsule();
    res.json({ ok: true, mode: 'capsule' });
  });

  app.post('/api/window/expand-console', (_req: Request, res: Response) => {
    runtime.requestExpandConsole();
    res.json({ ok: true, mode: 'console' });
  });

  // Phone Remote Control (scoped mobile API mounted on dev/preview server;
  // in desktop/production mode, LAN traffic uses the isolated RemoteBridgeServer on port+1)
  app.use('/api/remote', createRemoteControlRouter(runtime, remotePairing));

  // Desktop-only Phone Remote Pairing Admin endpoints (loopback / same-origin protected)
  const getRequestOrigin = (req: Request): string | undefined => {
    const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
    const hostHdr = req.header('host');
    return hostHdr ? `${proto}://${hostHdr}` : undefined;
  };

  const getRemoteAdminState = async (req: Request, forceTailscaleRefresh = false) => {
    const tailscale = await probeTailscaleStatus(
      remotePairing.getBridgePort(),
      forceTailscaleRefresh,
    );
    const pub = await remotePairing.getPublicState(
      getRequestOrigin(req),
      tailscale,
      cloudflareTunnel.getStatus(),
    );
    runtime.setPairedPhoneCount(pub.devices.length);
    const phoneControl = await runtime.refreshPhoneControlStatus();
    return {
      ...pub,
      controlTarget: runtime.getControlTargetState(),
      androidBridge: runtime.androidDriver.getCachedStatus(),
      phoneControl,
    };
  };

  app.get('/api/remote-admin/state', async (req: Request, res: Response) => {
    const forceRefresh = req.query.refresh === '1';
    const state = await getRemoteAdminState(req, forceRefresh);
    res.json({ ok: true, remote: state });
  });

  const maybeAutoStartTunnel = (requested: boolean) => {
    const allowAutoTunnel =
      isDesktop || process.platform === 'win32' || process.env.OMNIDESK_AUTO_TUNNEL === '1';
    if (!requested || !allowAutoTunnel) return;
    const currentStatus = cloudflareTunnel.getStatus();
    if (currentStatus.status !== 'idle' && currentStatus.status !== 'error') return;
    void cloudflareTunnel
      .start(remotePairing.getBridgePort())
      .then((started) => {
        if (!remotePairing.isEnabled()) return;
        if (started.status === 'connected' && started.publicUrl) {
          try {
            remotePairing.setSelectedHost(new URL(started.publicUrl).hostname);
          } catch {
            // Ignore malformed hostname
          }
        }
      })
      .catch(() => {
        // Error state is emitted via cloudflareTunnel 'changed' event
      });
  };

  app.post('/api/remote-admin/enable', async (req: Request, res: Response) => {
    try {
      const preferredHost = typeof req.body?.host === 'string' ? req.body.host : undefined;
      const autoTunnel = req.body?.autoTunnel === true;
      await remoteBridge.start();
      await remotePairing.enable(preferredHost);
      maybeAutoStartTunnel(autoTunnel);
      const state = await getRemoteAdminState(req, true);
      res.json({ ok: true, remote: state });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to start Phone Remote bridge.',
      });
    }
  });

  app.post('/api/remote-admin/disable', async (req: Request, res: Response) => {
    const prevTunnelUrl = cloudflareTunnel.getStatus().publicUrl;
    await cloudflareTunnel.stop().catch(() => {});
    if (prevTunnelUrl) {
      try {
        remotePairing.clearSelectedHostIfMatches(new URL(prevTunnelUrl).hostname);
      } catch {
        // Ignore
      }
    }
    remotePairing.disable(true);
    await remoteBridge.stop();
    const state = await getRemoteAdminState(req, false);
    res.json({ ok: true, remote: state });
  });

  app.post('/api/remote-admin/generate-code', async (req: Request, res: Response) => {
    if (!remotePairing.isEnabled()) {
      res.status(409).json({ ok: false, error: 'Enable Phone Remote first.' });
      return;
    }
    remotePairing.rotatePairingChallenge();
    maybeAutoStartTunnel(req.body?.autoTunnel === true);
    const state = await getRemoteAdminState(req, false);
    res.json({ ok: true, remote: state });
  });

  app.post('/api/remote-admin/select-host', async (req: Request, res: Response) => {
    const selected = typeof req.body?.host === 'string' ? req.body.host : '';
    if (selected) {
      remotePairing.setSelectedHost(selected);
    }
    const state = await getRemoteAdminState(req, false);
    res.json({ ok: true, remote: state });
  });

  app.delete('/api/remote-admin/devices/:deviceId', async (req: Request, res: Response) => {
    const deviceId = String(req.params.deviceId || '');
    remotePairing.revokeDevice(deviceId);
    const state = await getRemoteAdminState(req, false);
    res.json({ ok: true, remote: state });
  });

  app.post('/api/remote-admin/devices/:deviceId/revoke-revive', async (req: Request, res: Response) => {
    const deviceId = String(req.params.deviceId || '');
    remotePairing.revokeDeviceAndRotateCode(deviceId);
    const state = await getRemoteAdminState(req, false);
    res.json({ ok: true, remote: state });
  });

  // Host Desktop Console -> Server WebRTC signaling relay (loopback/same-origin only)
  app.post('/api/remote-admin/rtc-signal', (req: Request, res: Response) => {
    const validated = validateHostRtcSignal(req.body);
    if (!validated.ok) {
      res.status(400).json({ ok: false, error: validated.error });
      return;
    }
    runtime.emit('rtc_host_signal', validated.signal);
    res.json({ ok: true });
  });

  app.post('/api/remote-admin/tailscale/connect', async (req: Request, res: Response) => {
    const outcome = await connectTailscaleOnHost(remotePairing.getBridgePort());
    if (outcome.status.connected && outcome.status.tailscaleIp) {
      remotePairing.setSelectedHost(outcome.status.tailscaleIp);
    }
    const state = await remotePairing.getPublicState(
      getRequestOrigin(req),
      outcome.status,
      cloudflareTunnel.getStatus(),
    );
    res.json({ ok: outcome.ok, message: outcome.message, remote: state });
  });

  app.post('/api/remote-admin/tailscale/install', async (req: Request, res: Response) => {
    const outcome = await installTailscaleViaWinget(remotePairing.getBridgePort());
    const state = await remotePairing.getPublicState(
      getRequestOrigin(req),
      outcome.status,
      cloudflareTunnel.getStatus(),
    );
    res.json({
      ok: outcome.ok,
      launchedInstaller: Boolean(outcome.launchedInstaller),
      message: outcome.message,
      downloadUrl: outcome.downloadUrl,
      remote: state,
    });
  });

  app.post('/api/remote-admin/tunnel/start', async (req: Request, res: Response) => {
    try {
      await remoteBridge.start();
      if (!remotePairing.isEnabled()) {
        await remotePairing.enable();
      }
      const tunnelStatus = await cloudflareTunnel.start(remotePairing.getBridgePort());
      if (tunnelStatus.status === 'connected' && tunnelStatus.publicUrl) {
        try {
          remotePairing.setSelectedHost(new URL(tunnelStatus.publicUrl).hostname);
        } catch {
          // Ignore malformed hostname
        }
      }
      const state = await getRemoteAdminState(req, false);
      res.json({
        ok: tunnelStatus.status === 'connected',
        message:
          tunnelStatus.status === 'connected'
            ? `Cloudflare HTTPS Tunnel active (${tunnelStatus.publicUrl}). Scan the QR code from any phone on 4G/5G or Wi-Fi.`
            : tunnelStatus.error || 'Could not start Cloudflare Tunnel.',
        remote: state,
      });
    } catch (err) {
      const state = await getRemoteAdminState(req, false);
      res.status(500).json({
        ok: false,
        message: err instanceof Error ? err.message : 'Unable to start Cloudflare Tunnel.',
        remote: state,
      });
    }
  });

  app.post('/api/remote-admin/tunnel/stop', async (req: Request, res: Response) => {
    const prevTunnelUrl = cloudflareTunnel.getStatus().publicUrl;
    await cloudflareTunnel.stop();
    if (prevTunnelUrl) {
      try {
        remotePairing.clearSelectedHostIfMatches(new URL(prevTunnelUrl).hostname);
      } catch {
        // Ignore
      }
    }
    const state = await getRemoteAdminState(req, false);
    res.json({ ok: true, message: 'Cloudflare HTTPS Tunnel stopped.', remote: state });
  });

  // PC <-> Phone Control Target Swap (loopback-only desktop console admin)
  app.get('/api/remote-admin/target', (_req: Request, res: Response) => {
    res.json({ ok: true, controlTarget: runtime.getControlTargetState() });
  });

  app.post('/api/remote-admin/target', (req: Request, res: Response) => {
    const current = runtime.getControlTargetState().activeTarget;
    const next = req.body?.toggle
      ? swapControlTarget(current)
      : normalizeControlTarget(req.body?.target);
    if (!next) {
      res.status(400).json({ ok: false, error: 'Target must be "pc" or "phone".' });
      return;
    }
    const controlTarget = runtime.setControlTarget(next, 'pc');
    res.json({ ok: true, controlTarget });
  });

  // Android Phone Control Bridge (USB + Android 11+ Wireless Debugging via safe execFile adb)
  app.get('/api/remote-admin/phone-bridge/status', async (_req: Request, res: Response) => {
    const status = await runtime.refreshAndroidBridgeStatus();
    res.json({
      ok: true,
      androidBridge: status,
      controlTarget: runtime.getControlTargetState(),
      phoneControl: runtime.getPhoneControlStatus(),
    });
  });

  app.post('/api/remote-admin/phone-bridge/pair', async (req: Request, res: Response) => {
    const hostPort = typeof req.body?.hostPort === 'string' ? req.body.hostPort : '';
    const pairCode = typeof req.body?.pairCode === 'string' ? req.body.pairCode : '';
    const outcome = await runtime.androidDriver.pairWireless(hostPort, pairCode);
    runtime.emit('sse', { type: 'android_bridge', data: outcome.status });
    runtime.emit('sse', { type: 'control_target', data: runtime.getControlTargetState() });
    res.status(outcome.ok ? 200 : 400).json({
      ok: outcome.ok,
      message: outcome.message,
      androidBridge: outcome.status,
      controlTarget: runtime.getControlTargetState(),
    });
  });

  app.post('/api/remote-admin/phone-bridge/connect', async (req: Request, res: Response) => {
    const hostPort = typeof req.body?.hostPort === 'string' ? req.body.hostPort : '';
    const outcome = await runtime.androidDriver.connectWireless(hostPort);
    runtime.emit('sse', { type: 'android_bridge', data: outcome.status });
    runtime.emit('sse', { type: 'control_target', data: runtime.getControlTargetState() });
    res.status(outcome.ok ? 200 : 400).json({
      ok: outcome.ok,
      message: outcome.message,
      androidBridge: outcome.status,
      controlTarget: runtime.getControlTargetState(),
    });
  });

  app.post('/api/remote-admin/phone-bridge/disconnect', async (req: Request, res: Response) => {
    const hostPort = typeof req.body?.hostPort === 'string' ? req.body.hostPort : undefined;
    const outcome = await runtime.androidDriver.disconnect(hostPort);
    runtime.emit('sse', { type: 'android_bridge', data: outcome.status });
    runtime.emit('sse', { type: 'control_target', data: runtime.getControlTargetState() });
    res.json({
      ok: outcome.ok,
      message: outcome.message,
      androidBridge: outcome.status,
      controlTarget: runtime.getControlTargetState(),
    });
  });

  app.get('/api/remote-admin/phone-bridge/screen', async (_req: Request, res: Response) => {
    if (runtime.getSettings().noVision) {
      res.status(403).json({ ok: false, error: 'Screen capture is disabled (No Vision mode).' });
      return;
    }
    const frame = await runtime.androidDriver.captureScreenPng();
    if (!frame.ok) {
      res.status(503).json({ ok: false, error: frame.error });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Android-Width', String(frame.width));
    res.setHeader('X-Android-Height', String(frame.height));
    res.send(frame.png);
  });

  app.post('/api/remote-admin/phone-bridge/action', async (req: Request, res: Response) => {
    const body = req.body as Partial<AndroidPhoneActionInput> | undefined;
    const action = body?.action;
    if (
      action !== 'tap' &&
      action !== 'long_press' &&
      action !== 'swipe' &&
      action !== 'type' &&
      action !== 'key' &&
      action !== 'launch_app'
    ) {
      res.status(400).json({ ok: false, error: 'Unsupported Android phone action.' });
      return;
    }
    const result = await runtime.executeAndroidPhoneAction({
      action,
      x: typeof body?.x === 'number' ? body.x : undefined,
      y: typeof body?.y === 'number' ? body.y : undefined,
      toX: typeof body?.toX === 'number' ? body.toX : undefined,
      toY: typeof body?.toY === 'number' ? body.toY : undefined,
      durationMs: typeof body?.durationMs === 'number' ? body.durationMs : undefined,
      text: typeof body?.text === 'string' ? body.text : undefined,
      key: body?.key,
      packageName: typeof body?.packageName === 'string' ? body.packageName : undefined,
    });
    res.status(result.ok ? 200 : 409).json(result);
  });

  // Universal Streamable HTTP MCP Endpoint (/mcp)
  app.post('/mcp', async (req: Request, res: Response) => {
    const mcpCheck = isAllowedMcpRequest(req.headers, {
      hasBearerToken: Boolean(process.env.OMNIDESK_MCP_TOKEN),
      desktopLocalOnly: isDesktop,
    });
    if (!mcpCheck.allowed) {
      res.status(403).json({
        jsonrpc: '2.0',
        error: { code: -32003, message: mcpCheck.reason || 'Forbidden MCP request origin/host.' },
        id: null,
      });
      return;
    }

    if (!verifyBearerToken(req)) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: invalid or missing Bearer token.' },
        id: null,
      });
      return;
    }

    const hostName = inferMcpHostName(req);
    const mcpServer = createOmniDeskMcpServer(runtime, hostName);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      mcpServer.close().catch(() => {});
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal MCP transport error',
          },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Use POST /mcp for Streamable HTTP MCP requests.' },
      id: null,
    });
  });

  const httpServer = http.createServer(app);
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  // Serve Vite in dev or built static React bundle in production / Electron
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: !hmrDisabled,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    const setNoStoreHeaders = (res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    };
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const norm = filePath.replace(/\\/g, '/');
          if (norm.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          }
          if (
            norm.endsWith('/index.html') ||
            norm.endsWith('/sw.js') ||
            norm.endsWith('/registerSW.js') ||
            norm.endsWith('.webmanifest')
          ) {
            setNoStoreHeaders(res);
          } else if (norm.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req: Request, res: Response) => {
      const reqPath = req.path || '/';
      if (
        reqPath.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|wasm|ico|png|jpg|jpeg|svg|webp|woff2?)$/i.test(reqPath)
      ) {
        setNoStoreHeaders(res);
        res.status(404).type('text/plain').send('Static asset not found');
        return;
      }
      setNoStoreHeaders(res);
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Opt-in Live Voice WebSocket Bridge (/ws/live) & Phone Remote Live Stream (/api/remote/ws)
  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (request, socket, head) => {
    // Let Vite's attached WebSocket server handle vite-hmr / vite-ping upgrades in dev mode
    const wsProtocol = String(request.headers['sec-websocket-protocol'] || '');
    if (!isProd && (wsProtocol === 'vite-hmr' || wsProtocol === 'vite-ping')) {
      return;
    }
    let pathname = '';
    try {
      pathname = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`).pathname;
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (pathname === '/api/remote/ws') {
      mainRemoteLiveHub.handleUpgrade(request, socket, head);
      return;
    }
    if (pathname === '/api/remote/live') {
      mainRemoteLiveVoiceHub.handleUpgrade(request, socket, head);
      return;
    }
    if (pathname === '/ws/live') {
      const originCheck = isSameOriginRequest(request.headers);
      if (!originCheck.allowed) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    attachLiveVoiceSession(ws, runtime).catch((err) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: 'error', message: String(err) }));
        ws.close(1011, 'Voice bridge error');
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      const addr = httpServer.address();
      if (addr && typeof addr === 'object' && addr.port > 0) {
        boundMainPort = addr.port;
      }
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(port, host);
  });

  console.log(
    `[OmniDesk MCP] Console & Streamable HTTP MCP listening on http://${host}:${port} (${runtime.windowsDriver.getRuntimeMode()})`,
  );

  const close = async () => {
    // 0) Stop background local rolling screen buffer, Cloudflare tunnel, Phone Remote bridge & live WS hub, and wipe RAM frames
    await cloudflareTunnel.stop().catch(() => {});
    remotePairing.disable(true);
    await mainRemoteLiveHub.close().catch(() => {});
    await mainRemoteLiveVoiceHub.close().catch(() => {});
    await remoteBridge.stop().catch(() => {});
    runtime.dispose();

    // 1) Immediately terminate all active SSE streams and keep-alive timers
    for (const client of openSseClients) {
      clearInterval(client.keepAlive);
      runtime.off('sse', client.sendEvent);
      try {
        client.res.end();
      } catch {
        // Ignore already-closed stream errors
      }
    }
    openSseClients.clear();

    // 2) Close WebSocket clients
    wss.clients.forEach((client) => {
      try {
        client.close(1001, 'Server shutting down');
        client.terminate();
      } catch {
        // Ignore
      }
    });

    // 3) Close WebSocket server & HTTP server with force-disconnect and hard timeout
    await Promise.race([
      (async () => {
        await new Promise<void>((resolve) => wss.close(() => resolve()));
        await new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
          httpServer.closeIdleConnections?.();
          httpServer.closeAllConnections?.();
        });
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  };

  return { httpServer, runtime, port, close };
}

// Auto-boot when executed directly via `tsx server.ts` or `node dist-server/server.cjs`
const isDirectEntry =
  process.argv[1]?.endsWith('server.ts') ||
  process.argv[1]?.endsWith('server.cjs') ||
  process.env.OMNIDESK_AUTOSTART === '1';

if (isDirectEntry) {
  startOmniDeskServer().catch((err) => {
    console.error('[OmniDesk MCP] Failed to start server:', err);
    process.exit(1);
  });
}
