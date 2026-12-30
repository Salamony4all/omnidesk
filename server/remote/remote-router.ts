import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { OmniDeskRuntime } from '../core/runtime.ts';
import type { RemotePairingManager } from './remote-pairing.ts';
import type { PairedRemoteDevice } from '../../shared/types.ts';
import { normalizeControlTarget, parsePhoneControlPhrase, swapControlTarget } from '../../shared/phone-control-guard.ts';
import {
  findEmbeddedPlayMusicAutomation,
  mapMediaActionToAndroidKey,
  mapMediaActionToWindowsHotkey,
  matchCustomAutomation,
  matchQuickMediaCommand,
  normalizeMediaControlAction,
} from '../../shared/custom-automations.ts';
import { resolveAndroidAppPackage } from '../drivers/android-adb-driver.ts';
import { clearPhoneBridge, setPhoneBridge } from './phone-bridge-registry.ts';
import { sanitizeChatAttachments } from '../../shared/composer-utils.ts';
import {
  listRemoteAgentModels,
  selectRemoteAgentModel,
  selectRemoteLiveModel,
  selectRemoteProvider,
} from './remote-models.ts';

interface AuthenticatedRemoteRequest extends Request {
  remoteDevice?: PairedRemoteDevice;
}

const ALLOWED_REMOTE_TOUCH_ACTIONS = new Set([
  'click',
  'double_click',
  'right_click',
  'move',
  'drag',
  'scroll',
  'type',
  'hotkey',
]);

function extractBearerToken(req: Request): string | null {
  const authHeader = req.header('authorization') || '';
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1] : null;
}

function getClientIp(req: Request): string {
  const peer = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (peer === '127.0.0.1' || peer === '::1') {
    const cfIp = String(req.header('cf-connecting-ip') || '').trim();
    if (cfIp) return cfIp.slice(0, 64);
    const xff = String(req.header('x-forwarded-for') || '')
      .split(',')[0]
      ?.trim();
    if (xff) return xff.slice(0, 64);
  }
  return String(peer || req.ip || 'local').replace(/^::ffff:/, '');
}

/**
 * Scoped Express router for Phone Remote Control (`/api/remote/*`).
 *
 * Security boundaries:
 * - Never exposes `/mcp`, `/api/providers`, API keys, or admin settings.
 * - Model changes go through `/api/remote/models` and `/api/remote/model`, which
 *   update the same provider-store selection the desktop console uses.
 * - All protected endpoints require a verified `Authorization: Bearer <token>`.
 * - SSE uses single-use 15-second tickets exchanged over Bearer auth so long-lived
 *   session tokens never appear in URLs.
 * - Direct touch/keyboard actions are strictly schema-validated and routed through
 *   `runtime.executeTool` so safety policies and Hard Stop are always enforced.
 */
export function createRemoteControlRouter(
  runtime: OmniDeskRuntime,
  pairing: RemotePairingManager,
): express.Router {
  const router = express.Router();
  const mediaPlayingByTarget: Record<'pc' | 'phone', boolean> = {
    pc: false,
    phone: false,
  };

  const nextMediaPlaying = (
    prev: boolean,
    action: ReturnType<typeof normalizeMediaControlAction>,
  ): boolean => {
    switch (action) {
      case 'play':
      case 'next':
      case 'previous':
        return true;
      case 'pause':
      case 'stop':
        return false;
      case 'play_pause':
        return !prev;
      default:
        return prev;
    }
  };

  // Security headers for all remote endpoints (never wildcard CORS)
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  const requireRemoteAuth = (
    req: AuthenticatedRemoteRequest,
    res: Response,
    next: NextFunction,
  ) => {
    const token = extractBearerToken(req);
    const device = pairing.verifyBearerToken(token);
    if (!device) {
      res.status(401).json({
        ok: false,
        error: pairing.isEnabled()
          ? 'Session expired or revoked. Scan the QR code on your PC to reconnect.'
          : 'Phone Remote is disabled on the host PC.',
      });
      return;
    }
    req.remoteDevice = device;
    next();
  };

  // Public (rate-limited) pairing exchange: single-use QR token, 6-digit code, or active Session Code -> Bearer token
  router.post('/pair/exchange', (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const deviceLabel = typeof req.body?.deviceLabel === 'string' ? req.body.deviceLabel : undefined;
    const outcome = pairing.exchangePairingCode({
      code,
      deviceLabel,
      userAgent: req.header('user-agent') || undefined,
      remoteIp: getClientIp(req),
    });

    if (!outcome.ok) {
      res.status(outcome.status).json({ ok: false, error: outcome.error });
      return;
    }

    res.json({
      ok: true,
      token: outcome.token,
      sessionCode: outcome.device.sessionCode,
      device: outcome.device,
      revived: Boolean(outcome.revived),
      endpoints: pairing.getEndpointUrls(),
    });
  });

  // 1-click Revoke & Revive connection: rotates the Bearer token, flushes stale sockets,
  // and issues a fresh WS ticket — works even when the PC screen is off or locked.
  // Accepts either the current Bearer token OR the paired device's Session Code (`XXXX-XXXX`).
  router.post('/revive', (req, res) => {
    const remoteIp = getClientIp(req);
    const userAgent = req.header('user-agent') || undefined;
    const bearer = extractBearerToken(req);
    const rawSessionCode =
      typeof req.body?.sessionCode === 'string'
        ? req.body.sessionCode
        : typeof req.body?.code === 'string'
          ? req.body.code
          : '';
    const deviceLabel = typeof req.body?.deviceLabel === 'string' ? req.body.deviceLabel : undefined;

    let outcome = bearer
      ? pairing.reviveSessionByToken(bearer, { remoteIp, userAgent })
      : null;
    let revivedVia: 'token' | 'session_code' = 'token';

    if ((!outcome || !outcome.ok) && rawSessionCode.trim()) {
      outcome = pairing.reviveSessionByCode({
        sessionCode: rawSessionCode,
        deviceLabel,
        remoteIp,
        userAgent,
      });
      revivedVia = 'session_code';
    }

    if (!outcome) {
      res.status(401).json({
        ok: false,
        error: pairing.isEnabled()
          ? 'Enter your Session Code or scan the QR code on your PC to reconnect.'
          : 'Phone Remote is disabled on the host PC.',
      });
      return;
    }

    if (!outcome.ok) {
      res.status(outcome.status).json({ ok: false, error: outcome.error });
      return;
    }

    const activity = runtime.getSystemActivity();
    res.json({
      ok: true,
      revivedVia,
      token: outcome.token,
      device: outcome.device,
      wsTicket: outcome.wsTicket,
      pcScreenLocked: activity.screenLocked,
      pcSuspended: activity.systemSuspended,
      endpoints: pairing.getEndpointUrls(),
    });
  });

  // Public status check so the pairing screen knows if remote is enabled (no secrets leaked)
  router.get('/status', (_req, res) => {
    const activity = runtime.getSystemActivity();
    res.json({
      enabled: pairing.isEnabled(),
      environment: runtime.windowsDriver.getRuntimeMode(),
      pcScreenLocked: activity.screenLocked,
    });
  });

  // Exchange Bearer session token for a 15-second single-use SSE ticket
  router.post('/sse-ticket', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const issued = pairing.issueSseTicket(req.remoteDevice!.id);
    if (!issued) {
      res.status(401).json({ ok: false, error: 'Unable to issue live event ticket.' });
      return;
    }
    res.json({ ok: true, ...issued });
  });

  // Live SSE feed for paired phones (authenticated by single-use ticket)
  router.get('/events', (req, res) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const device = pairing.consumeSseTicket(ticket);
    if (!device) {
      res.status(401).json({ ok: false, error: 'Invalid or expired event stream ticket.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const allowedEvents = new Set([
      'arbiter',
      'message',
      'messages_replaced',
      'chat_cleared',
      'live_quota',
      'actions',
      'action_event',
      'vision_stats',
      'sessions',
      'screen_annotations',
      'ai_cursor',
      'control_target',
      'android_bridge',
      'phone_control',
      'task_lifecycle',
      'remote_endpoints',
    ]);

    const onRuntimeEvent = ({ type, data }: { type: string; data: unknown }) => {
      if (type === 'settings' && data && typeof data === 'object') {
        const s = data as {
          noVision?: unknown;
          safetyPolicy?: unknown;
          hostMode?: unknown;
          autoCompactSessions?: unknown;
          freshSessionPerTask?: unknown;
          coSupportCursor?: unknown;
          uiTheme?: unknown;
          customAutomations?: unknown;
          voice?: {
            liveAutoDelegate?: unknown;
            liveModel?: unknown;
            liveOutputMuted?: unknown;
            liveThinkingLevel?: unknown;
            liveGoogleSearch?: unknown;
            liveProactiveVideo?: unknown;
          };
        };
        sendEvent('remote_settings', {
          noVision: Boolean(s.noVision),
          ...(typeof s.safetyPolicy === 'string' ? { safetyPolicy: s.safetyPolicy } : {}),
          ...(s.hostMode === 'direct' || s.hostMode === 'delegate' ? { hostMode: s.hostMode } : {}),
          autoCompactSessions: s.autoCompactSessions !== false,
          freshSessionPerTask: s.freshSessionPerTask !== false,
          coSupportCursor: s.coSupportCursor !== false,
          ...(s.uiTheme === 'light' || s.uiTheme === 'dark' ? { uiTheme: s.uiTheme } : {}),
          customAutomations: Array.isArray(s.customAutomations) ? s.customAutomations : [],
          liveAutoDelegate: Boolean(s.voice?.liveAutoDelegate),
          ...(typeof s.voice?.liveModel === 'string' ? { liveModel: s.voice.liveModel } : {}),
          ...(typeof s.voice?.liveOutputMuted === 'boolean'
            ? { liveOutputMuted: s.voice.liveOutputMuted }
            : {}),
          ...(typeof s.voice?.liveThinkingLevel === 'string'
            ? { liveThinkingLevel: s.voice.liveThinkingLevel }
            : {}),
          ...(typeof s.voice?.liveGoogleSearch === 'boolean'
            ? { liveGoogleSearch: s.voice.liveGoogleSearch }
            : {}),
          ...(typeof s.voice?.liveProactiveVideo === 'boolean'
            ? { liveProactiveVideo: s.voice.liveProactiveVideo }
            : {}),
        });
        return;
      }
      if (type === 'providers' && data && typeof data === 'object') {
        const pub = data as { activeModel?: unknown; activeProvider?: unknown; activeTier?: unknown };
        sendEvent('model', {
          activeModel: typeof pub.activeModel === 'string' ? pub.activeModel : '',
          activeProvider: typeof pub.activeProvider === 'string' ? pub.activeProvider : '',
          activeTier: typeof pub.activeTier === 'string' ? pub.activeTier : 'free',
        });
        return;
      }
      if (!allowedEvents.has(type)) return;
      sendEvent(type, data);
    };

    const onDeviceRevoked = (revokedId: string) => {
      if (revokedId === device.id) {
        sendEvent('revoked', { reason: 'Disconnected by host PC.' });
        res.end();
      }
    };

    const onDeviceRevived = (revivedId: string) => {
      if (revivedId === device.id) {
        sendEvent('revived', { reason: 'Session refreshed.' });
        res.end();
      }
    };

    runtime.on('sse', onRuntimeEvent);
    pairing.on('device_revoked', onDeviceRevoked);
    pairing.on('device_revived', onDeviceRevived);

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      runtime.off('sse', onRuntimeEvent);
      pairing.off('device_revoked', onDeviceRevoked);
      pairing.off('device_revived', onDeviceRevived);
    });
  });

  // Scoped bootstrap payload for mobile remote console (zero secrets/keys)
  router.get('/bootstrap', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
    runtime.setPairedPhoneCount(pairing.listDevices().length);
    await runtime.refreshPhoneControlStatus();
    const boot = runtime.getBootstrapState();
    const activity = runtime.getSystemActivity();
    const activeSession =
      boot.sessions.find((s) => s.id === boot.activeSessionId) ?? boot.sessions[0] ?? null;

    res.json({
      ok: true,
      device: req.remoteDevice,
      version: boot.version,
      environment: boot.environment,
      activeModel: boot.providers.activeModel,
      activeProvider: boot.providers.activeProvider,
      activeTier: boot.providers.activeTier,
      noVision: boot.settings.noVision,
      pcScreenLocked: activity.screenLocked,
      pcSuspended: activity.systemSuspended,
      safetyPolicy: boot.arbiter.safetyPolicy,
      hostMode: boot.settings.hostMode,
      coSupportCursor: boot.settings.coSupportCursor !== false,
      autoCompactSessions: boot.settings.autoCompactSessions !== false,
      uiTheme: boot.settings.uiTheme,
      arbiter: boot.arbiter,
      activeSessionId: boot.activeSessionId,
      activeSessionTitle: activeSession?.title ?? 'Session',
      sessions: boot.sessions,
      messages: boot.messages.slice(-60),
      recentActions: boot.recentActions.slice(-12),
      visionStats: boot.visionStats,
      controlTarget: boot.controlTarget,
      androidBridge: boot.androidBridge,
      phoneControl: boot.phoneControl,
      customAutomations: boot.settings.customAutomations ?? [],
      liveModel: boot.settings.voice.liveModel,
      liveAutoDelegate: Boolean(boot.settings.voice.liveAutoDelegate),
      liveOutputMuted: Boolean(boot.settings.voice.liveOutputMuted),
      liveThinkingLevel: boot.settings.voice.liveThinkingLevel ?? 'minimal',
      liveGoogleSearch: boot.settings.voice.liveGoogleSearch !== false,
      liveProactiveVideo: Boolean(boot.settings.voice.liveProactiveVideo),
      freshSessionPerTask: boot.settings.freshSessionPerTask !== false,
      liveQuota: boot.liveQuota ?? runtime.getLiveQuotaSnapshot(),
      mediaPlayingByTarget: { ...mediaPlayingByTarget },
      endpoints: pairing.getEndpointUrls(),
    });
  });

  // Safe allow-listed settings patch synced live across PC & paired phones (zero secrets)
  router.patch('/settings', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const current = runtime.getSettings();
      const patch: Record<string, unknown> = {};
      if (
        body.safetyPolicy === 'full' ||
        body.safetyPolicy === 'confirm_risky' ||
        body.safetyPolicy === 'guide' ||
        body.safetyPolicy === 'dry_run' ||
        body.safetyPolicy === 'read_only'
      ) {
        patch.safetyPolicy = body.safetyPolicy;
      }
      if (body.hostMode === 'direct' || body.hostMode === 'delegate') {
        patch.hostMode = body.hostMode;
      }
      if (typeof body.autoCompactSessions === 'boolean') {
        patch.autoCompactSessions = body.autoCompactSessions;
      }
      if (typeof body.freshSessionPerTask === 'boolean') {
        patch.freshSessionPerTask = body.freshSessionPerTask;
      }
      if (typeof body.noVision === 'boolean') {
        patch.noVision = body.noVision;
      }
      if (typeof body.coSupportCursor === 'boolean') {
        patch.coSupportCursor = body.coSupportCursor;
      }
      if (body.uiTheme === 'light' || body.uiTheme === 'dark') {
        patch.uiTheme = body.uiTheme;
      }
      if (body.voice && typeof body.voice === 'object') {
        const v = body.voice as Record<string, unknown>;
        const nextVoice = { ...current.voice };
        if (typeof v.liveAutoDelegate === 'boolean') nextVoice.liveAutoDelegate = v.liveAutoDelegate;
        if (typeof v.liveOutputMuted === 'boolean') nextVoice.liveOutputMuted = v.liveOutputMuted;
        if (
          v.liveThinkingLevel === 'minimal' ||
          v.liveThinkingLevel === 'low' ||
          v.liveThinkingLevel === 'medium' ||
          v.liveThinkingLevel === 'high'
        ) {
          nextVoice.liveThinkingLevel = v.liveThinkingLevel;
        }
        if (typeof v.liveGoogleSearch === 'boolean') nextVoice.liveGoogleSearch = v.liveGoogleSearch;
        if (typeof v.liveProactiveVideo === 'boolean') nextVoice.liveProactiveVideo = v.liveProactiveVideo;
        patch.voice = nextVoice;
      }
      const updated = runtime.updateSettings(patch);
      res.json({ ok: true, settings: updated });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to update settings.',
      });
    }
  });

  // Pause / resume AI host control from paired phone
  router.post('/pause-host', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const paused = Boolean(req.body?.paused);
    const state = runtime.arbiter.forcePauseHost(paused);
    res.json({ ok: true, arbiter: state });
  });

  // Synced session management matching PC console
  router.get('/sessions', requireRemoteAuth, (_req, res) => {
    res.json({ ok: true, ...runtime.listSessions() });
  });

  router.post('/sessions', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    const created = runtime.createSession(title);
    res.json({ ok: true, ...created });
  });

  router.post('/sessions/:id/activate', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const result = runtime.switchSession(String(req.params.id || ''));
    if (!result) {
      res.status(404).json({ ok: false, error: 'Session not found.' });
      return;
    }
    res.json({ ok: true, ...result });
  });

  router.post('/sessions/:id/compact', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const force = req.body?.force !== false;
    const result = runtime.compactSession(String(req.params.id || ''), force);
    res.json({ ok: true, ...result });
  });

  router.delete('/sessions/:id', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const result = runtime.deleteSession(String(req.params.id || ''));
    res.json({ ok: true, ...result });
  });

  // Clear active chat history for both paired phone and PC console
  router.post('/chat/clear', requireRemoteAuth, (_req: AuthenticatedRemoteRequest, res) => {
    const result = runtime.clearActiveChatSession();
    res.json({ ok: true, ...result });
  });

  // Reset Live 4 free-tier quota meter
  router.post('/live-quota/reset', requireRemoteAuth, (_req: AuthenticatedRemoteRequest, res) => {
    const liveQuota = runtime.resetLiveQuota();
    res.json({ ok: true, liveQuota });
  });

  // Read & update user-defined custom automations, Direct Live Only, and Fresh Session per Task toggles from paired phone
  router.get('/automations', requireRemoteAuth, (_req, res) => {
    const settings = runtime.getSettings();
    res.json({
      ok: true,
      customAutomations: settings.customAutomations ?? [],
      liveAutoDelegate: Boolean(settings.voice.liveAutoDelegate),
      freshSessionPerTask: settings.freshSessionPerTask !== false,
    });
  });

  router.put('/automations', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    try {
      const current = runtime.getSettings();
      const patch: Record<string, unknown> = {};
      if (req.body?.customAutomations !== undefined) {
        patch.customAutomations = req.body.customAutomations;
      }
      if (typeof req.body?.liveAutoDelegate === 'boolean') {
        patch.voice = {
          ...current.voice,
          liveAutoDelegate: req.body.liveAutoDelegate,
        };
      }
      if (typeof req.body?.freshSessionPerTask === 'boolean') {
        patch.freshSessionPerTask = req.body.freshSessionPerTask;
      }
      const updated = runtime.updateSettings(patch);
      res.json({
        ok: true,
        customAutomations: updated.customAutomations ?? [],
        liveAutoDelegate: Boolean(updated.voice.liveAutoDelegate),
        freshSessionPerTask: updated.freshSessionPerTask !== false,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to save automations.',
      });
    }
  });

  router.get('/browsers', requireRemoteAuth, async (_req, res) => {
    try {
      const browsers = await runtime.listAvailableBrowsers();
      res.json({ ok: true, ...browsers });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to detect installed browsers.',
      });
    }
  });

  router.post('/automations/:id/run', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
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
          error: 'Automation is hard-stopped. Tap Resume to re-enable.',
        });
        return;
      }
      const result = await runtime.runCustomAutomation(found, {
        source: 'text_chat',
        actorLabel: `Phone Remote (${req.remoteDevice!.label})`,
      });
      res.json({ ok: result.ok, result });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to run automation.',
      });
    }
  });

  // Direct instant media transport control (Play/Pause/Next/Prev/Stop/Volume/Mute) for Phone or PC
  router.post('/media', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
    const mediaAction = normalizeMediaControlAction(req.body?.action);
    if (!mediaAction) {
      res.status(400).json({ ok: false, error: 'Unsupported media action.' });
      return;
    }
    if (runtime.arbiter.getState().hardStopped) {
      res.status(409).json({
        ok: false,
        error: 'Automation is hard-stopped. Tap Resume to re-enable.',
      });
      return;
    }
    const target =
      normalizeControlTarget(req.body?.target) ?? runtime.getControlTargetState().activeTarget;

    // Embed the matching saved "Play Music" automation directly into the Play button
    // so tapping Play (or clicking via any model) launches the music workflow cleanly
    // instead of toggling playback off.
    if (
      mediaAction === 'play' ||
      (mediaAction === 'play_pause' && !mediaPlayingByTarget[target])
    ) {
      const embeddedPlay = findEmbeddedPlayMusicAutomation(
        runtime.getSettings().customAutomations,
        target,
      );
      if (embeddedPlay) {
        const autoRes = await runtime.runCustomAutomation(embeddedPlay, {
          source: 'text_chat',
          actorLabel: `Media Play (${req.remoteDevice!.label})`,
        });
        if (autoRes.ok) {
          mediaPlayingByTarget[target] = true;
        }
        res.status(autoRes.ok ? 200 : 409).json({
          ok: autoRes.ok,
          target,
          action: mediaAction,
          mediaPlaying: mediaPlayingByTarget[target],
          automationId: embeddedPlay.id,
          summary: autoRes.summary,
          error: autoRes.error,
        });
        return;
      }
    }

    if (target === 'phone') {
      const phoneRes = await runtime.executeAndroidPhoneAction(
        { action: 'key', key: mapMediaActionToAndroidKey(mediaAction) },
        `Phone Media (${req.remoteDevice!.label})`,
      );
      if (phoneRes.ok) {
        const rawPlaying =
          phoneRes.data && typeof phoneRes.data.mediaPlaying === 'boolean'
            ? phoneRes.data.mediaPlaying
            : nextMediaPlaying(mediaPlayingByTarget.phone, mediaAction);
        mediaPlayingByTarget.phone = rawPlaying;
      }
      res.status(phoneRes.ok ? 200 : 409).json({
        ok: phoneRes.ok,
        target: 'phone',
        action: mediaAction,
        mediaPlaying: mediaPlayingByTarget.phone,
        summary: phoneRes.summary,
        error: phoneRes.error,
      });
      return;
    }
    try {
      await runtime.executeTool(
        'desktop_action',
        { action: 'hotkey', keys: mapMediaActionToWindowsHotkey(mediaAction) },
        { source: 'text_chat', hostName: `Phone Media (${req.remoteDevice!.label})` },
      );
      mediaPlayingByTarget.pc = nextMediaPlaying(mediaPlayingByTarget.pc, mediaAction);
      res.json({
        ok: true,
        target: 'pc',
        action: mediaAction,
        mediaPlaying: mediaPlayingByTarget.pc,
        summary: `PC media: ${mediaAction.replace(/_/g, ' ')}`,
      });
    } catch (err) {
      res.status(409).json({
        ok: false,
        target: 'pc',
        action: mediaAction,
        error: err instanceof Error ? err.message : 'Unable to send PC media key.',
      });
    }
  });

  // Chat models and Live API models for the paired phone. Same lists as the desktop header.
  router.get('/models', requireRemoteAuth, (_req, res) => {
    res.json({ ok: true, ...listRemoteAgentModels(runtime) });
  });

  // Change active provider or Google tier from paired phone
  router.post('/provider', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    try {
      const next = selectRemoteProvider(runtime, {
        activeProvider: req.body?.activeProvider,
        googleTierPreference: req.body?.googleTierPreference,
      });
      res.json({ ok: true, ...next });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not change provider.',
      });
    }
  });

  // Change the PC agent model from a paired phone (LAN, Tailscale, or HTTPS tunnel).
  router.post('/model', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    try {
      const next = selectRemoteAgentModel(runtime, req.body?.selectedModel);
      res.json({ ok: true, ...next });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not change the model.',
      });
    }
  });

  // Change the Gemini Live voice model used by phone and desktop Live sessions.
  router.post('/live-model', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    try {
      const next = selectRemoteLiveModel(runtime, req.body?.selectedLiveModel);
      res.json({ ok: true, ...next });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not change the Live model.',
      });
    }
  });

  // Lightweight live PC screen frame with ETag 304 zero-byte skip when screen is unchanged
  router.get('/screen', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
    try {
      const settings = runtime.getSettings();
      if (settings.noVision) {
        res.status(403).json({ ok: false, error: 'Screen capture is disabled (No Vision mode).' });
        return;
      }

      const rawWidth = Number(req.query.w);
      const maxWidth = Number.isFinite(rawWidth) ? Math.min(Math.max(rawWidth, 480), 1280) : 960;
      const rawQuality = Number(req.query.q);
      const jpegQuality = Number.isFinite(rawQuality)
        ? Math.min(Math.max(rawQuality, 40), 80)
        : 58;

      const frame = await runtime.windowsDriver.captureRemoteFrame({
        maxWidth,
        jpegQuality,
        noVision: settings.noVision,
      });

      if (!frame) {
        if (runtime.getSystemActivity().screenLocked) {
          res.setHeader('X-OmniDesk-Screen-State', 'locked');
        }
        res.status(204).end();
        return;
      }

      const etag = `"${frame.hash}"`;
      const clientEtag = req.header('if-none-match');
      if (clientEtag && clientEtag === etag) {
        runtime.visionTracker.recordCacheHit(Math.floor((frame.base64.length * 3) / 4));
        res.setHeader('ETag', etag);
        res.status(304).end();
        return;
      }

      const wantBinary =
        req.query.format === 'binary' ||
        (typeof req.headers.accept === 'string' &&
          req.headers.accept.includes('image/') &&
          !req.headers.accept.includes('application/json'));

      res.setHeader('ETag', etag);
      if (wantBinary) {
        res.setHeader('Content-Type', frame.mimeType);
        res.setHeader('X-OmniDesk-Width', String(frame.width));
        res.setHeader('X-OmniDesk-Height', String(frame.height));
        res.setHeader('X-OmniDesk-Window', encodeURIComponent(frame.activeWindow || 'Desktop'));
        res.setHeader('X-OmniDesk-Timestamp', frame.timestamp);
        res.setHeader('X-OmniDesk-Hash', frame.hash);
        res.send(Buffer.from(frame.base64, 'base64'));
        return;
      }

      res.json({
        ok: true,
        hash: frame.hash,
        width: frame.width,
        height: frame.height,
        activeWindow: frame.activeWindow,
        timestamp: frame.timestamp,
        dataUrl: `data:${frame.mimeType};base64,${frame.base64}`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to capture desktop frame.',
      });
    }
  });

  // Send an AI task from the phone (non-blocking 202 Accepted so mobile HTTP never times out)
  router.post('/chat', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const attachments = sanitizeChatAttachments(req.body?.attachments);
    if (!prompt && attachments.length === 0) {
      res.status(400).json({ ok: false, error: 'Message or screenshot attachment is required.' });
      return;
    }
    if (prompt.length > 8000) {
      res.status(400).json({ ok: false, error: 'Message exceeds maximum length (8,000 chars).' });
      return;
    }

    const arbiter = runtime.arbiter.getState();
    if (arbiter.hardStopped) {
      res.status(409).json({
        ok: false,
        error: 'Automation is hard-stopped. Tap Resume to re-enable.',
      });
      return;
    }
    if (arbiter.pauseForUser) {
      res.status(409).json({
        ok: false,
        error: 'Respond to the active prompt card before starting a new task.',
      });
      return;
    }
    const phrase = parsePhoneControlPhrase(prompt);
    const effectiveTarget =
      phrase.switchTo ?? runtime.getControlTargetState().activeTarget;

    if (effectiveTarget === 'phone') {
      if ((arbiter.activePhoneController ?? 'idle') === 'text_chat') {
        res.status(409).json({
          ok: false,
          error: 'A phone task is already running. Wait for it to finish or tap Stop first.',
        });
        return;
      }
    } else {
      if (arbiter.activeController === 'mcp_host') {
        res.status(409).json({
          ok: false,
          error: `PC is currently controlled by ${arbiter.activeHostName || 'an external MCP host'}.`,
        });
        return;
      }
      if (arbiter.activeController === 'text_chat') {
        res.status(409).json({
          ok: false,
          error: 'A PC task is already running. Wait for it to finish or tap Stop first.',
        });
        return;
      }
    }

    if (phrase.switchTo === 'pc') {
      const controlTarget = runtime.setControlTarget('pc', 'phone');
      if (phrase.isSwitchOnly) {
        res.json({ ok: true, handledLocally: true, summary: 'Swapped control to PC.', controlTarget });
        return;
      }
      // Preserve the full original prompt text so "on my PC" is never deducted from chat history.
      void runtime
        .handleConsoleChat(prompt, attachments, { lockedTarget: phrase.explicitDevice ?? undefined })
        .catch(() => {});
      res.status(202).json({
        ok: true,
        accepted: true,
        summary: 'Swapped control to PC.',
        controlTarget,
      });
      return;
    }
    if (phrase.switchTo === 'phone') {
      const controlTarget = runtime.setControlTarget('phone', 'phone');
      if (phrase.isSwitchOnly) {
        res.json({
          ok: true,
          handledLocally: true,
          summary: 'Swapped control to Phone.',
          controlTarget,
        });
        return;
      }
      // Preserve the full original prompt text so "on my phone" is never deducted from chat history.
      void runtime
        .handleConsoleChat(prompt, attachments, { lockedTarget: phrase.explicitDevice ?? undefined })
        .catch(() => {});
      res.status(202).json({
        ok: true,
        accepted: true,
        summary: 'Swapped control to Phone.',
        controlTarget,
      });
      return;
    }

    // Dispatch asynchronously; all chat messages and step progress stream live over SSE
    void runtime
      .handleConsoleChat(prompt, attachments, { lockedTarget: phrase.explicitDevice ?? undefined })
      .catch(() => {
        // Errors are surfaced via runtime chat stream SSE
      });

    res.status(202).json({ ok: true, accepted: true });
  });

  // Direct touch / keyboard control (AnyDesk-lite fallback), strictly bounded & safety-checked
  router.post('/touch', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
    const action = typeof req.body?.action === 'string' ? req.body.action : '';
    if (!ALLOWED_REMOTE_TOUCH_ACTIONS.has(action)) {
      res.status(400).json({ ok: false, error: `Unsupported remote action "${action}".` });
      return;
    }

    const args: Record<string, unknown> = { action };

    if (
      action === 'click' ||
      action === 'double_click' ||
      action === 'right_click' ||
      action === 'move'
    ) {
      const x = Number(req.body?.x);
      const y = Number(req.body?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1000 || y < 0 || y > 1000) {
        res.status(400).json({ ok: false, error: 'Coordinates must be normalized between 0 and 1000.' });
        return;
      }
      args.x = Math.round(x);
      args.y = Math.round(y);
      args.coord_space = 'norm_1000';
    } else if (action === 'drag') {
      const x = Number(req.body?.x);
      const y = Number(req.body?.y);
      const toX = Number(req.body?.toX ?? req.body?.to_x);
      const toY = Number(req.body?.toY ?? req.body?.to_y);
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(toX) ||
        !Number.isFinite(toY) ||
        x < 0 ||
        x > 1000 ||
        y < 0 ||
        y > 1000 ||
        toX < 0 ||
        toX > 1000 ||
        toY < 0 ||
        toY > 1000
      ) {
        res.status(400).json({ ok: false, error: 'Drag coordinates must be normalized between 0 and 1000.' });
        return;
      }
      args.x = Math.round(x);
      args.y = Math.round(y);
      args.to_x = Math.round(toX);
      args.to_y = Math.round(toY);
      args.coord_space = 'norm_1000';
    } else if (action === 'scroll') {
      const delta = Number(req.body?.delta ?? -3);
      if (!Number.isFinite(delta)) {
        res.status(400).json({ ok: false, error: 'Invalid scroll delta.' });
        return;
      }
      args.delta = Math.min(Math.max(Math.round(delta), -10), 10);
    } else if (action === 'type') {
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      if (!text || text.length > 4000) {
        res.status(400).json({ ok: false, error: 'Text must be between 1 and 4,000 characters.' });
        return;
      }
      args.text = text;
    } else if (action === 'hotkey') {
      const keys = typeof req.body?.keys === 'string' ? req.body.keys.trim() : '';
      if (!keys || keys.length > 40) {
        res.status(400).json({ ok: false, error: 'Invalid hotkey.' });
        return;
      }
      args.keys = keys;
    }

    if (req.body?.target === 'phone') {
      try {
        const phoneAction =
          action === 'click' || action === 'double_click'
            ? 'tap'
            : action === 'right_click'
              ? 'long_press'
              : action === 'drag'
                ? 'swipe'
                : action === 'hotkey'
                  ? 'key'
                  : action === 'scroll'
                    ? 'scroll'
                    : action === 'type'
                      ? 'type'
                      : null;
        if (!phoneAction) {
          res.status(400).json({ ok: false, error: `Action "${action}" is not supported on phone target.` });
          return;
        }
        const phoneResult = await runtime.executeAndroidPhoneAction(
          {
            action: phoneAction,
            x: typeof args.x === 'number' ? args.x : undefined,
            y: typeof args.y === 'number' ? args.y : undefined,
            toX: typeof args.to_x === 'number' ? args.to_x : undefined,
            toY: typeof args.to_y === 'number' ? args.to_y : undefined,
            text: typeof args.text === 'string' ? args.text : undefined,
            key: typeof args.keys === 'string' ? (args.keys.toUpperCase() as any) : undefined,
            direction:
              phoneAction === 'scroll'
                ? Number(args.delta ?? -3) > 0
                  ? 'up'
                  : 'down'
                : undefined,
          },
          `Phone Remote (${req.remoteDevice!.label})`,
        );
        res.status(phoneResult.ok ? 200 : 409).json({ ok: phoneResult.ok, result: phoneResult, error: phoneResult.error });
      } catch (err) {
        res.status(409).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Phone remote action failed.',
        });
      }
      return;
    }

    try {
      const result = await runtime.executeTool('desktop_action', args, {
        source: 'text_chat',
        hostName: `Phone Remote (${req.remoteDevice!.label})`,
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(409).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Remote action blocked or failed.',
      });
    }
  });

  // Resolve Confirm Risky or Pause-for-User handoff cards directly from the phone
  router.post('/approve', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const kind = typeof req.body?.kind === 'string' ? req.body.kind : '';
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    if (!id) {
      res.status(400).json({ ok: false, error: 'Missing request id.' });
      return;
    }

    if (kind === 'confirmation') {
      const approved = Boolean(req.body?.approved);
      const ok = runtime.arbiter.resolveConfirmation(id, approved);
      res.json({ ok });
      return;
    }

    if (kind === 'pause') {
      const outcome = runtime.arbiter.resolvePauseForUser(id, {
        choice: typeof req.body?.choice === 'string' ? req.body.choice.slice(0, 200) : undefined,
        reply: typeof req.body?.reply === 'string' ? req.body.reply.slice(0, 1000) : undefined,
      });
      res.json({ ok: outcome });
      return;
    }

    res.status(400).json({ ok: false, error: 'Invalid approval kind.' });
  });

  // Emergency Stop & Resume controls from phone
  router.post('/abort', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
    const hardStop = Boolean(req.body?.hardStop);
    if (hardStop) {
      runtime.triggerHardStop(`Phone Remote (${req.remoteDevice!.label})`);
    } else {
      await runtime.executeTool('abort_active_task', {}, { source: 'text_chat' });
    }
    res.json({ ok: true, arbiter: runtime.arbiter.getState() });
  });

  router.post('/resume', requireRemoteAuth, (_req, res) => {
    runtime.resumeFromHardStop();
    res.json({ ok: true, arbiter: runtime.arbiter.getState() });
  });

  // Register the phone's local accessibility bridge with the desktop server.
  // The phone app calls this with its desktop pairing token and the bridge URL/token.
  router.post('/phone-bridge/register', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const bridgeToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const port = Number(req.body?.port ?? 0);
    if (!rawUrl || !bridgeToken || !Number.isInteger(port) || port < 1 || port > 65535) {
      res.status(400).json({ ok: false, error: 'url, token, and a valid port are required.' });
      return;
    }
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('bridge URL must be http or https');
      }
      const host = parsed.hostname.toLowerCase();
      if (host === '169.254.169.254' || host === 'metadata.google.internal' || host === 'metadata') {
        throw new Error('Disallowed bridge host.');
      }
      setPhoneBridge({
        url: rawUrl,
        token: bridgeToken,
        port,
        label: req.remoteDevice?.label,
      });
      void runtime.refreshPhoneControlStatus();
      res.json({ ok: true, bridge: { url: rawUrl, port } });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid bridge URL' });
    }
  });

  router.post('/phone-bridge/unregister', requireRemoteAuth, (_req, res) => {
    clearPhoneBridge();
    void runtime.refreshPhoneControlStatus();
    res.json({ ok: true, bridge: null });
  });

  router.post('/phone-bridge/refresh', requireRemoteAuth, async (_req, res) => {
    const phoneControl = await runtime.refreshPhoneControlStatus();
    res.json({
      ok: true,
      phoneControl,
      controlTarget: runtime.getControlTargetState(),
    });
  });

  // Swap active control target between PC and Android Phone (live-synced across PC & Phone)
  router.post('/target', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    const current = runtime.getControlTargetState().activeTarget;
    const next = req.body?.toggle
      ? swapControlTarget(current)
      : normalizeControlTarget(req.body?.target);
    if (!next) {
      res.status(400).json({ ok: false, error: 'Target must be "pc" or "phone".' });
      return;
    }
    const controlTarget = runtime.setControlTarget(next, 'phone');
    res.json({ ok: true, controlTarget });
  });

  // Hold-to-Talk voice command from phone (dead-man PTT release protected on client)
  router.post('/voice-command', requireRemoteAuth, async (req: AuthenticatedRemoteRequest, res) => {
    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
    if (!transcript) {
      res.status(400).json({ ok: false, error: 'Voice transcript is empty.' });
      return;
    }
    if (transcript.length > 4000) {
      res.status(400).json({ ok: false, error: 'Voice transcript exceeds 4,000 characters.' });
      return;
    }

    const arbiter = runtime.arbiter.getState();
    if (arbiter.hardStopped) {
      res.status(409).json({
        ok: false,
        error: 'Automation is hard-stopped. Tap Resume to re-enable.',
      });
      return;
    }

    const phrase = parsePhoneControlPhrase(transcript);
    if (phrase.switchTo === 'pc') {
      const updated = runtime.setControlTarget('pc', 'phone');
      if (phrase.isSwitchOnly) {
        res.json({ ok: true, handledLocally: true, summary: 'Swapped control to PC.', controlTarget: updated });
        return;
      }
    }
    if (phrase.switchTo === 'phone') {
      runtime.setControlTarget('phone', 'phone');
      if (phrase.isSwitchOnly) {
        const updated = runtime.getControlTargetState();
        res.json({ ok: true, handledLocally: true, summary: 'Swapped control to Phone.', controlTarget: updated });
        return;
      }
    }

    const effectiveTarget =
      phrase.explicitDevice ?? phrase.switchTo ?? runtime.getControlTargetState().activeTarget;
    const spoken = phrase.switchTo && !phrase.isSwitchOnly ? phrase.remainder : transcript;
    const savedAutos = runtime.getSettings().customAutomations ?? [];
    const matchedAuto =
      matchCustomAutomation(transcript, savedAutos, { targetDevice: effectiveTarget }) ??
      matchCustomAutomation(spoken, savedAutos, { targetDevice: effectiveTarget });
    if (matchedAuto) {
      const autoRes = await runtime.runCustomAutomation(matchedAuto, {
        source: 'text_chat',
        actorLabel: `Phone Voice (${req.remoteDevice!.label})`,
      });
      res.json({
        ok: autoRes.ok,
        handledLocally: true,
        summary: autoRes.summary,
        error: autoRes.error,
        controlTarget: runtime.getControlTargetState(),
      });
      return;
    }
    const targetState = runtime.getControlTargetState();
    const lower = spoken.toLowerCase();

    // Instant spoken media controls on active target (Phone or PC), including "play music"
    const quickMediaMatch =
      matchQuickMediaCommand(transcript) ?? matchQuickMediaCommand(spoken);
    const quickMedia = quickMediaMatch?.action ?? null;

    if (quickMedia) {
      const mediaTarget = quickMediaMatch?.explicitDevice ?? targetState.activeTarget;
      if (mediaTarget === 'phone' && targetState.androidConnected) {
        const mediaRes = await runtime.executeAndroidPhoneAction(
          { action: 'key', key: mapMediaActionToAndroidKey(quickMedia) },
          `Phone Voice (${req.remoteDevice!.label})`,
        );
        if (mediaRes.ok) {
          mediaPlayingByTarget.phone =
            mediaRes.data && typeof mediaRes.data.mediaPlaying === 'boolean'
              ? mediaRes.data.mediaPlaying
              : nextMediaPlaying(mediaPlayingByTarget.phone, quickMedia);
        }
        res.json({
          ok: mediaRes.ok,
          handledLocally: true,
          mediaPlaying: mediaPlayingByTarget.phone,
          summary: mediaRes.summary,
          error: mediaRes.error,
        });
        return;
      }
      if (mediaTarget === 'pc') {
        try {
          await runtime.executeTool(
            'desktop_action',
            { action: 'hotkey', keys: mapMediaActionToWindowsHotkey(quickMedia) },
            { source: 'text_chat', hostName: `Phone Voice (${req.remoteDevice!.label})` },
          );
          mediaPlayingByTarget.pc = nextMediaPlaying(mediaPlayingByTarget.pc, quickMedia);
          res.json({
            ok: true,
            handledLocally: true,
            mediaPlaying: mediaPlayingByTarget.pc,
            summary: `PC media: ${quickMedia.replace(/_/g, ' ')}`,
          });
          return;
        } catch (err) {
          res.status(409).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to send PC media key.',
          });
          return;
        }
      }
    }

    // If targeting the Android phone via ADB, execute direct quick phone voice commands immediately
    if (targetState.activeTarget === 'phone' && targetState.androidConnected) {
      if (/^(go\s+)?home$/.test(lower)) {
        const result = await runtime.executeAndroidPhoneAction({ action: 'key', key: 'HOME' }, `Phone Voice (${req.remoteDevice!.label})`);
        res.json({ ok: result.ok, handledLocally: true, summary: result.summary, error: result.error });
        return;
      }
      if (/^(go\s+)?back$/.test(lower)) {
        const result = await runtime.executeAndroidPhoneAction({ action: 'key', key: 'BACK' }, `Phone Voice (${req.remoteDevice!.label})`);
        res.json({ ok: result.ok, handledLocally: true, summary: result.summary, error: result.error });
        return;
      }
      if (/^(recent|recents|app\s*switch)/.test(lower)) {
        const result = await runtime.executeAndroidPhoneAction({ action: 'key', key: 'APP_SWITCH' }, `Phone Voice (${req.remoteDevice!.label})`);
        res.json({ ok: result.ok, handledLocally: true, summary: result.summary, error: result.error });
        return;
      }
      if (/^wake(\s+up)?$/.test(lower)) {
        const result = await runtime.executeAndroidPhoneAction({ action: 'key', key: 'WAKEUP' }, `Phone Voice (${req.remoteDevice!.label})`);
        res.json({ ok: result.ok, handledLocally: true, summary: result.summary, error: result.error });
        return;
      }
      if (/^type\s+/.test(lower)) {
        const textToType = spoken.replace(/^type\s+/i, '').trim();
        const result = await runtime.executeAndroidPhoneAction({ action: 'type', text: textToType }, `Phone Voice (${req.remoteDevice!.label})`);
        res.json({ ok: result.ok, handledLocally: true, summary: result.summary, error: result.error });
        return;
      }
      const openMatch = /^(?:open|launch)\s+([a-z0-9 ._-]{2,48})$/i.exec(spoken);
      if (openMatch) {
        const resolved = resolveAndroidAppPackage(openMatch[1]);
        if (resolved.ok) {
          const result = await runtime.executeAndroidPhoneAction(
            { action: 'launch_app', packageName: resolved.value },
            `Phone Voice (${req.remoteDevice!.label})`,
          );
          res.json({ ok: result.ok, handledLocally: true, summary: result.summary, error: result.error });
          return;
        }
      }
    }

    const busyOnLane =
      targetState.activeTarget === 'phone'
        ? (arbiter.activePhoneController ?? 'idle') === 'text_chat'
        : arbiter.activeController === 'mcp_host' || arbiter.activeController === 'text_chat';
    if (busyOnLane) {
      res.status(409).json({
        ok: false,
        error: `A ${targetState.activeTarget === 'phone' ? 'phone' : 'PC'} task is already running. Wait for it to finish or tap Stop first.`,
      });
      return;
    }

    if (targetState.activeTarget === 'phone' && !targetState.androidConnected) {
      res.status(409).json({
        ok: false,
        error:
          targetState.phoneControl?.message ||
          'Phone control is not ready. Open OmniDesk on the phone and turn on Accessibility.',
        controlTarget: targetState,
      });
      return;
    }

    void runtime.handleConsoleChat(spoken, []).catch(() => {});
    res.status(202).json({
      ok: true,
      accepted: true,
      summary:
        targetState.activeTarget === 'phone'
          ? 'Voice command dispatched to Phone AI.'
          : 'Voice command dispatched to PC.',
      controlTarget: targetState,
    });
  });

  // Let the phone disconnect itself cleanly
  router.post('/disconnect', requireRemoteAuth, (req: AuthenticatedRemoteRequest, res) => {
    pairing.revokeDevice(req.remoteDevice!.id);
    res.json({ ok: true });
  });

  return router;
}
