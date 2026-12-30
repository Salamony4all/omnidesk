/**
 * Same-origin HTML document for the always-on-top OmniDesk Ultra-Compact
 * Draggable Live-Activity Micro-Capsule.
 * Served directly by Express at `GET /capsule-overlay` so Electron loads it
 * from `http://127.0.0.1:<port>/capsule-overlay` instead of `data:text/html`.
 */
export function buildFloatingPillHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>OmniDesk Micro-Capsule</title>
<style>
  :root {
    --surface: rgba(255, 255, 255, 0.96);
    --surface-subtle: #F4F4F5;
    --surface-hover: #E4E4E7;
    --border: rgba(24, 24, 27, 0.12);
    --text: #18181B;
    --text-muted: #71717A;
    --accent-bg: #18181B;
    --accent-text: #FFFFFF;
    --ok: #10B981;
    --run: #0EA5E9;
    --warn: #D97706;
    --err: #E11D48;
    --shadow: 0 8px 22px rgba(0, 0, 0, 0.14), 0 1px 3px rgba(0, 0, 0, 0.06);
  }
  html[data-theme="dark"] {
    --surface: rgba(17, 19, 23, 0.96);
    --surface-subtle: rgba(255, 255, 255, 0.07);
    --surface-hover: rgba(255, 255, 255, 0.13);
    --border: rgba(255, 255, 255, 0.13);
    --text: #F4F4F5;
    --text-muted: #A1A1AA;
    --accent-bg: #F4F4F5;
    --accent-text: #18181B;
    --ok: #34D399;
    --run: #38BDF8;
    --warn: #FBBF24;
    --err: #FB7185;
    --shadow: 0 10px 28px rgba(0, 0, 0, 0.52), 0 1px 3px rgba(0, 0, 0, 0.35);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent !important;
    font-family: "DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    color: var(--text);
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  #wrap {
    width: 100%;
    height: 100%;
    padding: 6px;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    gap: 6px;
  }
  #wrap.dir-up {
    flex-direction: column-reverse;
    justify-content: flex-start;
  }
  /* Ultra-small 40px-tall single-row direct-chat micro-capsule */
  .micro-bar {
    width: 100%;
    height: 40px;
    border-radius: 9999px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    backdrop-filter: blur(18px);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px 0 9px;
    transition: border-color 160ms ease, box-shadow 180ms ease;
  }
  .micro-bar.busy {
    border-color: rgba(14, 165, 233, 0.45);
    box-shadow: var(--shadow), 0 0 0 1px rgba(14, 165, 233, 0.22);
  }
  .micro-bar.error {
    border-color: rgba(225, 29, 72, 0.48);
  }
  .drag-zone {
    -webkit-app-region: drag;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 100%;
    padding-right: 2px;
    cursor: grab;
    flex-shrink: 0;
  }
  .grip {
    color: var(--text-muted);
    opacity: 0.5;
    display: inline-flex;
    align-items: center;
  }
  .kinetic {
    width: 14px;
    height: 14px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--text-muted);
  }
  .dot.ok { background: var(--ok); }
  .dot.warn { background: var(--warn); }
  .dot.err { background: var(--err); }
  .spinner {
    width: 12px;
    height: 12px;
    border-radius: 999px;
    border: 2px solid rgba(14, 165, 233, 0.24);
    border-top-color: var(--run);
    animation: spin 720ms linear infinite;
  }
  .wave {
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    height: 11px;
  }
  .wave i {
    display: block;
    width: 2px;
    height: 11px;
    border-radius: 999px;
    background: var(--ok);
    transform-origin: bottom;
    animation: waveBar 720ms ease-in-out infinite;
  }
  .wave i:nth-child(2) { animation-delay: 140ms; }
  .wave i:nth-child(3) { animation-delay: 280ms; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes waveBar {
    0%, 100% { transform: scaleY(0.32); }
    50% { transform: scaleY(1); }
  }
  @keyframes tickerIn {
    from { opacity: 0; transform: translateY(3px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .inline-chat {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 100%;
    display: flex;
    align-items: center;
    -webkit-app-region: no-drag;
  }
  .inline-input {
    width: 100%;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text);
    font-size: 12px;
    font-weight: 450;
    font-family: inherit;
    padding: 4px 2px;
    user-select: text;
    -webkit-app-region: no-drag;
  }
  .inline-input::placeholder { color: var(--text-muted); }
  .inline-input.masked { opacity: 0; position: absolute; inset: 0; }
  .live-overlay {
    flex: 1;
    min-width: 0;
    display: none;
    align-items: center;
    gap: 5px;
    overflow: hidden;
    cursor: text;
    padding: 4px 2px;
  }
  .live-overlay.show { display: flex; }
  .ticker {
    flex: 1;
    min-width: 0;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    animation: tickerIn 160ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .dur {
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  .micro-btn.send { background: var(--accent-bg); color: var(--accent-text); }
  .micro-btn.send:hover { opacity: 0.9; background: var(--accent-bg); color: var(--accent-text); }
  .reply-bar {
    display: none;
    width: 100%;
    border-radius: 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    backdrop-filter: blur(18px);
    padding: 8px 10px;
    align-items: flex-start;
    gap: 8px;
  }
  .reply-bar.open { display: flex; }
  .reply-text {
    flex: 1;
    min-width: 0;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--text);
    max-height: 62px;
    overflow-y: auto;
    user-select: text;
    word-break: break-word;
  }
  .micro-actions {
    -webkit-app-region: no-drag;
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }
  .micro-btn {
    width: 24px;
    height: 24px;
    border-radius: 999px;
    border: none;
    background: transparent;
    color: var(--text-muted);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 140ms ease, color 140ms ease;
  }
  .micro-btn:hover { background: var(--surface-subtle); color: var(--text); }
  .micro-btn.listening { background: #E11D48; color: #FFFFFF; }
  .micro-btn.stop { background: #E11D48; color: #FFFFFF; }

  /* Expandable compact popover (voice/chat + live steps + model/controls) */
  .popover {
    display: none;
    width: 100%;
    border-radius: 16px;
    background: var(--surface);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    backdrop-filter: blur(18px);
    overflow: hidden;
  }
  .popover.open { display: flex; flex-direction: column; }
  .pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 9px;
    border-bottom: 1px solid var(--border);
  }
  .pop-head-left { display: flex; align-items: center; gap: 4px; min-width: 0; flex: 1; }
  .model-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    padding: 2px 6px;
    border-radius: 7px;
    max-width: 185px;
  }
  .model-btn:hover { background: var(--surface-subtle); }
  .model-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .model-live-badge {
    display: none;
    align-items: center;
    justify-content: center;
    font-size: 9px;
    line-height: 1;
    padding: 2px 4px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.14);
    color: var(--ok);
    font-weight: 700;
    flex-shrink: 0;
  }
  .model-live-badge.show { display: inline-flex; }
  .target-btn {
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    padding: 2px 5px;
    border-radius: 6px;
  }
  .target-btn:hover { background: var(--surface-subtle); color: var(--text); }
  .target-btn.phone { color: #0D9488; }
  html[data-theme="dark"] .target-btn.phone { color: #2DD4BF; }
  .pop-body {
    padding: 8px 10px;
    max-height: 154px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pop-body.empty { display: none; padding: 0; }
  .pop-body.models-mode {
    padding: 0;
    max-height: 262px;
    overflow: hidden;
    gap: 0;
  }
  .pop-search-wrap {
    padding: 6px 8px;
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .pop-search {
    width: 100%;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text);
    border-radius: 8px;
    padding: 5px 8px;
    font-size: 11px;
    font-family: inherit;
    outline: none;
    user-select: text;
    -webkit-app-region: no-drag;
  }
  .pop-search:focus { border-color: rgba(14, 165, 233, 0.55); }
  .pop-search::placeholder { color: var(--text-muted); }
  .pop-models-scroll {
    padding: 6px 8px 8px;
    overflow-y: auto;
    max-height: 218px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .pop-sec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-muted);
    padding: 5px 6px 3px;
  }
  .pop-sec-head.live { color: var(--ok); }
  .live-toggle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 7px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
    width: 100%;
    text-align: left;
    margin-bottom: 3px;
  }
  .live-toggle-row.on {
    border-color: rgba(14, 165, 233, 0.4);
    background: rgba(14, 165, 233, 0.1);
  }
  .live-pill {
    font-size: 9.5px;
    font-weight: 700;
    padding: 1.5px 6px;
    border-radius: 999px;
    background: var(--surface-hover);
    color: var(--text-muted);
    flex-shrink: 0;
  }
  .live-toggle-row.on .live-pill {
    background: #0284C7;
    color: #FFFFFF;
  }
  .pop-row-left {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    flex: 1;
  }
  .pop-check {
    width: 11px;
    font-size: 10.5px;
    font-weight: 700;
    color: var(--ok);
    flex-shrink: 0;
    text-align: center;
  }
  .pop-row-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .step-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    line-height: 1.3;
    min-width: 0;
  }
  .step-icon { width: 11px; text-align: center; font-weight: 700; flex-shrink: 0; }
  .step-icon.running { color: var(--run); }
  .step-icon.completed { color: var(--ok); }
  .step-icon.error { color: var(--err); }
  .step-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .step-label.muted { color: var(--text-muted); }
  .pop-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 7px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 11.5px;
    color: var(--text);
    border: none;
    width: 100%;
    text-align: left;
    background: transparent;
  }
  .pop-row:hover { background: var(--surface-subtle); }
  .pop-row.selected { background: var(--surface-hover); font-weight: 600; }
  .pop-meta { font-size: 10px; color: var(--text-muted); }
  .pop-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
  .ctrl-btn {
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text);
    border-radius: 9px;
    padding: 6px 8px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    text-align: left;
  }
  .ctrl-btn:hover { background: var(--surface-hover); }
  .ctrl-btn.danger { color: var(--err); border-color: rgba(225, 29, 72, 0.25); }
  .pop-select {
    width: 100%;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text);
    border-radius: 8px;
    padding: 5px 7px;
    font-size: 11px;
    margin-top: 4px;
    outline: none;
  }
  .composer {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 7px;
    border-top: 1px solid var(--border);
  }
  .prompt-input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text);
    font-size: 12px;
    padding: 3px 4px;
    font-family: inherit;
  }
  .prompt-input::placeholder { color: var(--text-muted); }
  .send-btn {
    width: 26px;
    height: 26px;
    border-radius: 999px;
    border: none;
    background: var(--accent-bg);
    color: var(--accent-text);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
  }
  .send-btn:disabled { opacity: 0.35; cursor: default; }
  @media (prefers-reduced-motion: reduce) {
    .spinner, .wave i, .ticker { animation: none; }
  }
</style>
</head>
<body>
<div id="wrap">
  <div class="micro-bar" id="voiceBox" data-testid="electron-voice-chat-box">
    <div class="drag-zone" title="Drag capsule">
      <span class="grip" aria-hidden="true">
        <svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor"><circle cx="2" cy="2" r="1"/><circle cx="6" cy="2" r="1"/><circle cx="2" cy="6" r="1"/><circle cx="6" cy="6" r="1"/><circle cx="2" cy="10" r="1"/><circle cx="6" cy="10" r="1"/></svg>
      </span>
      <div class="kinetic" id="kineticIcon">
        <span class="dot" id="statusDot"></span>
      </div>
    </div>
    <div class="inline-chat" id="activityStream" data-testid="voice-box-activity-stream">
      <div class="live-overlay" id="liveOverlay" title="Click to type a message">
        <span class="ticker" id="tickerText"></span>
        <span class="dur" id="tickerDur"></span>
      </div>
      <input id="promptInput" class="inline-input" type="text" placeholder="Ask OmniDesk…" autocomplete="off" />
    </div>
    <div class="micro-actions">
      <button class="micro-btn" id="primaryBtn" title="Voice / Send / Stop">
        <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
      </button>
      <button class="micro-btn" id="drawerBtn" title="Activity & Controls">
        <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <button class="micro-btn" id="expandBtn" title="Open full console">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
      </button>
      <button class="micro-btn" id="closeCapsuleBtn" title="Close capsule" aria-label="Close capsule">
        <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
  </div>

  <div class="reply-bar" id="replyBar">
    <div class="reply-text" id="replyText"></div>
    <button class="micro-btn" id="replyCloseBtn" title="Dismiss reply">
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>
  </div>

  <div class="popover" id="mainPopover">
    <div class="pop-head">
      <div class="pop-head-left">
        <button class="model-btn" id="modelBtn" title="Switch model">
          <span class="model-live-badge" id="modelLiveBadge" title="Gemini Live active">⚡</span>
          <span class="model-name" id="modelLabel">gemini-live-1</span>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <button class="target-btn" id="targetBtn" title="Toggle PC / Phone">PC</button>
      </div>
      <div class="micro-actions">
        <button class="micro-btn" id="floatEmptyBtn" title="Float to empty area">
          <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>
        </button>
        <button class="micro-btn" id="controlsBtn" title="Quick controls">
          <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="18" r="2" fill="currentColor"/></svg>
        </button>
        <button class="micro-btn" id="hideBtn" title="Collapse" aria-label="Collapse popover">
          <svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
    </div>

    <div class="pop-body" id="popBody"></div>
  </div>
</div>

<script>
(function() {
  var API = '';
  var DEFAULT_LIVE_MODELS = [
    { id: 'gemini-live-1', label: 'Gemini Live 1 (Highest Limits)' },
    { id: 'gemini-4-live', label: 'Gemini 4 Live' },
    { id: 'gemini-2.5-flash-native-audio-preview-12-2025', label: 'Gemini 2.5 Flash Live Audio' }
  ];
  var state = {
    overlayState: 'idle',
    hardStopped: false,
    hostPausedByUser: false,
    chatBusy: false,
    isInAction: false,
    targetDevice: 'pc',
    runningModel: 'gemini-live-1',
    liveModel: 'gemini-live-1',
    liveOnly: true,
    liveModels: DEFAULT_LIVE_MODELS.slice(),
    taskPhase: 'idle',
    taskSummary: null,
    safetyPolicy: 'confirm_risky',
    recentActions: [],
    recentMessages: [],
    providers: null
  };
  var openMode = 'none'; // 'none' | 'reply' | 'prompt' | 'models' | 'actions'
  var lastResizeMode = 'none';
  var modelQuery = '';
  var awaitingReplyFromCapsule = false;
  var lastAssistantMsgId = '';
  var inputFocused = false;
  var liveVoiceState = { voice: false, voicePending: false, outputMuted: false, screen: false, setup: null };
  var controlChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('omni-desktop-controls') : null;
  var theme = localStorage.getItem('omnidesk_theme') === 'dark' ? 'dark' : 'light';

  if (controlChannel) {
    controlChannel.onmessage = function(ev) {
      var data = ev && ev.data;
      if (!data || typeof data !== 'object') return;
      var payload = (data.type === 'state' && data.state && typeof data.state === 'object')
        ? data.state
        : (typeof data.voice === 'boolean' || typeof data.outputMuted === 'boolean' ? data : null);
      if (payload) {
        liveVoiceState = Object.assign({}, liveVoiceState, payload);
        render(state);
      }
    };
    try { controlChannel.postMessage({ type: 'request-state' }); } catch (e) {}
  }

  window.addEventListener('storage', function(ev) {
    if (ev.key === 'omnidesk_theme' && (ev.newValue === 'dark' || ev.newValue === 'light')) {
      theme = ev.newValue;
      applyTheme();
      if (openMode !== 'none') renderBody();
    }
  });

  var wrapEl = document.getElementById('wrap');
  var voiceBox = document.getElementById('voiceBox');
  var kineticIcon = document.getElementById('kineticIcon');
  var liveOverlay = document.getElementById('liveOverlay');
  var tickerText = document.getElementById('tickerText');
  var tickerDur = document.getElementById('tickerDur');
  var primaryBtn = document.getElementById('primaryBtn');
  var drawerBtn = document.getElementById('drawerBtn');
  var mainPopover = document.getElementById('mainPopover');
  var replyBar = document.getElementById('replyBar');
  var replyText = document.getElementById('replyText');
  var replyCloseBtn = document.getElementById('replyCloseBtn');
  var popBody = document.getElementById('popBody');
  var modelLabel = document.getElementById('modelLabel');
  var modelLiveBadge = document.getElementById('modelLiveBadge');
  var targetBtn = document.getElementById('targetBtn');
  var promptInput = document.getElementById('promptInput');

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', theme);
  }
  function formatDur(ms) {
    if (typeof ms !== 'number' || !isFinite(ms)) return '';
    return ms < 1000 ? Math.round(ms) + 'ms' : (ms / 1000).toFixed(1) + 's';
  }
  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function hasPromptContent() {
    var actions = Array.isArray(state.recentActions) ? state.recentActions : [];
    if (actions.length > 0) return true;
    var msgs = Array.isArray(state.recentMessages) ? state.recentMessages : [];
    for (var i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i] && msgs[i].text && String(msgs[i].text).trim()) return true;
    }
    return false;
  }
  function resolveResizeMode() {
    if (openMode === 'prompt' && !hasPromptContent()) return 'prompt-compact';
    return openMode;
  }
  function syncWindowHeight() {
    var nextResize = resolveResizeMode();
    if (nextResize !== lastResizeMode) {
      lastResizeMode = nextResize;
      if (window.omnideskPill && typeof window.omnideskPill.setExpanded === 'function') {
        window.omnideskPill.setExpanded(nextResize);
      }
    }
  }
  function isInteractiveLiveId(id) {
    var clean = String(id || '').trim().toLowerCase();
    if (!clean) return false;
    if (!/(^|[-_/])live([-_/]|$)|native-audio/i.test(clean)) return false;
    if (/(transcribe-live|live-translate|live-duplex|^gemini-2\.0-flash-live-001$|^gemini-live-2\.5-flash-preview$)/i.test(clean)) return false;
    return true;
  }
  function getAvailableLiveModels() {
    var source = Array.isArray(state.liveModels) && state.liveModels.length > 0
      ? state.liveModels
      : DEFAULT_LIVE_MODELS;
    var seen = {};
    var out = [];
    source.forEach(function(m) {
      if (!m || !m.id) return;
      var k = String(m.id).trim().toLowerCase();
      if (!k || seen[k] || !isInteractiveLiveId(k)) return;
      seen[k] = true;
      out.push({ id: m.id, label: m.label || m.id });
    });
    var prov = state.providers;
    if (prov && Array.isArray(prov.items)) {
      prov.items.forEach(function(p) {
        if (p.id !== 'google' || !Array.isArray(p.models)) return;
        p.models.forEach(function(m) {
          var k = String(m.id || '').trim().toLowerCase();
          if (!k || seen[k] || !isInteractiveLiveId(k)) return;
          seen[k] = true;
          out.push({ id: m.id, label: m.label || m.id });
        });
      });
    }
    return out;
  }

  function setPanel(next, force) {
    openMode = (!force && openMode === next) ? 'none' : next;
    mainPopover.classList.toggle('open', openMode === 'prompt' || openMode === 'models' || openMode === 'actions');
    replyBar.classList.toggle('open', openMode === 'reply');
    var nextResize = resolveResizeMode();
    lastResizeMode = nextResize;
    if (window.omnideskPill && typeof window.omnideskPill.setExpanded === 'function') {
      window.omnideskPill.setExpanded(nextResize);
    }
    if (openMode === 'prompt' || openMode === 'models' || openMode === 'actions') {
      renderBody();
    }
  }

  function renderModelsList(listEl) {
    if (!listEl) return;
    var q = modelQuery.trim().toLowerCase();
    var matches = function(id, label, extra) {
      if (!q) return true;
      return String(id || '').toLowerCase().indexOf(q) !== -1
        || String(label || '').toLowerCase().indexOf(q) !== -1
        || String(extra || '').toLowerCase().indexOf(q) !== -1;
    };
    var prov = state.providers;
    var hasGoogle = !prov || !Array.isArray(prov.items) || prov.items.some(function(p) { return p.id === 'google'; });
    var liveList = hasGoogle ? getAvailableLiveModels() : [];
    var liveIdMap = {};
    liveList.forEach(function(m) { liveIdMap[String(m.id).toLowerCase()] = true; });
    var filteredLive = liveList.filter(function(m) { return matches(m.id, m.label, 'live api voice'); });
    var activeLiveId = state.liveModel || 'gemini-live-1';
    var html = '';

    if (hasGoogle && (!q || filteredLive.length > 0 || matches('gemini live only', 'live', ''))) {
      html += '<div class="pop-sec-head live"><span>Live API</span><span>' + (state.liveOnly ? 'ON' : 'OFF') + '</span></div>';
      if (!q || matches('gemini live only', 'live', 'auto failover')) {
        html += '<button class="live-toggle-row ' + (state.liveOnly ? 'on' : '') + '" id="pLiveOnlyToggle">'
          + '<span>⚡ Gemini Live Only</span>'
          + '<span class="live-pill">' + (state.liveOnly ? 'ON' : 'OFF') + '</span>'
          + '</button>';
      }
      filteredLive.forEach(function(m) {
        var active = m.id === activeLiveId;
        html += '<button class="pop-row ' + (active ? 'selected' : '') + '" data-live-mid="' + escapeHtml(m.id) + '">'
          + '<span class="pop-row-left"><span class="pop-check">' + (active ? '✓' : '') + '</span><span class="pop-row-name">' + escapeHtml(m.label || m.id) + '</span></span>'
          + '<span class="pop-meta">Live</span>'
          + '</button>';
      });
    }

    var agentHtml = '';
    if (prov && Array.isArray(prov.items)) {
      var ordered = prov.items.slice().sort(function(a, b) {
        if (a.id === prov.activeProvider && b.id !== prov.activeProvider) return -1;
        if (b.id === prov.activeProvider && a.id !== prov.activeProvider) return 1;
        return 0;
      });
      ordered.forEach(function(p) {
        var filtered = (p.models || []).filter(function(m) {
          if (p.id === 'google' && liveIdMap[String(m.id || '').toLowerCase()]) return false;
          return matches(m.id, m.label, (m.tags || []).join(' ') + ' ' + p.name + ' ' + p.badge);
        });
        var cap = q ? filtered.length : 16;
        filtered.slice(0, cap).forEach(function(m) {
          var active = prov.activeProvider === p.id && prov.activeModel === m.id;
          agentHtml += '<button class="pop-row ' + (active ? 'selected' : '') + '" data-pid="' + escapeHtml(p.id) + '" data-mid="' + escapeHtml(m.id) + '">'
            + '<span class="pop-row-left"><span class="pop-check">' + (active ? '✓' : '') + '</span><span class="pop-row-name">' + escapeHtml(m.label || m.id) + '</span></span>'
            + '<span class="pop-meta">' + escapeHtml(p.badge || p.id) + '</span>'
            + '</button>';
        });
      });
    }

    if (agentHtml) {
      html += '<div class="pop-sec-head"><span>Chat &amp; Computer Use</span></div>' + agentHtml;
    }

    listEl.innerHTML = html || '<div class="pop-meta" style="padding:8px 6px">No matching models.</div>';

    var liveToggle = document.getElementById('pLiveOnlyToggle');
    if (liveToggle) {
      liveToggle.addEventListener('click', function() {
        var nextLiveOnly = !state.liveOnly;
        state.liveOnly = nextLiveOnly;
        fetch(API + '/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voice: { liveAutoDelegate: !nextLiveOnly } })
        }).catch(function() {});
        renderModelsList(listEl);
        render(state);
      });
    }

    listEl.querySelectorAll('[data-live-mid]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var mid = btn.getAttribute('data-live-mid');
        if (!mid) return;
        fetch(API + '/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voice: { liveModel: mid, liveAutoDelegate: false } })
        }).catch(function() {});
        state.liveModel = mid;
        state.liveOnly = true;
        state.runningModel = mid;
        setPanel('none', true);
        render(state);
      });
    });

    listEl.querySelectorAll('[data-pid]').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var pid = btn.getAttribute('data-pid');
        var mid = btn.getAttribute('data-mid');
        fetch(API + '/api/providers', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ activeProvider: pid, provider: pid, selectedModel: mid })
        }).catch(function() {});
        if (pid === 'google' && state.liveOnly) {
          state.liveOnly = false;
          fetch(API + '/api/settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ voice: { liveAutoDelegate: true } })
          }).catch(function() {});
        }
        state.runningModel = mid;
        if (state.providers) {
          state.providers.activeProvider = pid;
          state.providers.activeModel = mid;
        }
        setPanel('none', true);
        render(state);
      });
    });
  }

  function renderBody() {
    if (openMode === 'none') return;
    if (openMode === 'models') {
      popBody.className = 'pop-body models-mode';
      var searchEl = document.getElementById('modelSearchInput');
      var listEl = document.getElementById('popModelsList');
      if (!searchEl || !listEl) {
        popBody.innerHTML = ''
          + '<div class="pop-search-wrap">'
          + '  <input id="modelSearchInput" class="pop-search" type="text" placeholder="Filter models…" autocomplete="off" />'
          + '</div>'
          + '<div class="pop-models-scroll" id="popModelsList"></div>';
        searchEl = document.getElementById('modelSearchInput');
        listEl = document.getElementById('popModelsList');
        if (searchEl) {
          searchEl.value = modelQuery;
          searchEl.addEventListener('input', function() {
            modelQuery = searchEl.value;
            renderModelsList(listEl);
          });
          setTimeout(function() { try { searchEl.focus(); } catch (e) {} }, 10);
        }
      }
      renderModelsList(listEl);
      return;
    }

    popBody.className = 'pop-body';

    if (openMode === 'actions') {
      popBody.innerHTML = ''
        + '<div class="pop-grid">'
        + '  <button class="ctrl-btn" id="pPause">' + (state.hostPausedByUser ? 'Resume AI' : 'Pause AI') + '</button>'
        + '  <button class="ctrl-btn" id="pTheme">' + (theme === 'dark' ? 'Light theme' : 'Dark theme') + '</button>'
        + '  <button class="ctrl-btn" id="pSettings">Settings</button>'
        + '  <button class="ctrl-btn ' + (state.hardStopped ? '' : 'danger') + '" id="pHardStop">' + (state.hardStopped ? 'Resume Stop' : 'Hard Stop') + '</button>'
        + (liveVoiceState.voice ? '  <button class="ctrl-btn" id="pMuteAi" style="grid-column:span 2">' + (liveVoiceState.outputMuted ? 'Unmute AI Voice' : 'Mute AI Voice') + '</button>' : '')
        + '</div>'
        + '<select class="pop-select" id="pPolicy">'
        + '  <option value="full">Full Auto</option>'
        + '  <option value="confirm_risky">Confirm Risky</option>'
        + '  <option value="guide">Guide Only</option>'
        + '  <option value="read_only">Read Only</option>'
        + '</select>';
      var pol = document.getElementById('pPolicy');
      if (pol && state.safetyPolicy) pol.value = state.safetyPolicy;
      if (pol) pol.addEventListener('change', function() {
        fetch(API + '/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ safetyPolicy: pol.value })
        }).catch(function() {});
      });
      document.getElementById('pPause').addEventListener('click', function() {
        fetch(API + '/api/arbiter/pause-host', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused: !state.hostPausedByUser })
        }).catch(function() {});
        setPanel('none');
      });
      document.getElementById('pTheme').addEventListener('click', function() {
        theme = theme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem('omnidesk_theme', theme); } catch (e) {}
        applyTheme();
        fetch(API + '/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uiTheme: theme })
        }).catch(function() {});
        renderBody();
      });
      var muteBtn = document.getElementById('pMuteAi');
      if (muteBtn) muteBtn.addEventListener('click', function() {
        if (controlChannel) {
          try { controlChannel.postMessage({ type: 'toggle-output-mute' }); } catch (e) {}
        }
        setPanel('none');
      });
      document.getElementById('pSettings').addEventListener('click', function() {
        setPanel('none');
        if (window.omnideskPill && window.omnideskPill.openProviderSettings) window.omnideskPill.openProviderSettings();
        else window.location.href = '/?tab=settings';
      });
      document.getElementById('pHardStop').addEventListener('click', function() {
        if (state.hardStopped) {
          fetch(API + '/api/arbiter/resume', { method: 'POST' }).catch(function() {});
        } else {
          fetch(API + '/api/arbiter/hard-stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'Stopped from Micro-Capsule' })
          }).catch(function() {});
        }
        setPanel('none');
      });
      return;
    }

    // Default 'prompt' mode: show latest 3 real-time activity steps; omit empty mock copy
    var actions = Array.isArray(state.recentActions) ? state.recentActions.slice(-3) : [];
    if (actions.length > 0) {
      popBody.className = 'pop-body';
      popBody.innerHTML = actions.map(function(a) {
        var icon = a.status === 'running' ? '●' : a.status === 'error' ? '×' : '✓';
        var cls = a.status === 'running' ? 'running' : a.status === 'error' ? 'error' : 'completed';
        var dur = formatDur(a.durationMs);
        return '<div class="step-row">'
          + '<span class="step-icon ' + cls + '">' + icon + '</span>'
          + '<span class="step-label' + (a.status === 'running' ? '' : ' muted') + '">' + escapeHtml(a.label || a.toolName) + '</span>'
          + (dur ? '<span class="dur">' + dur + '</span>' : '')
          + '</div>';
      }).join('');
    } else {
      var lastMsg = Array.isArray(state.recentMessages) && state.recentMessages.length > 0
        ? state.recentMessages[state.recentMessages.length - 1]
        : null;
      if (lastMsg && lastMsg.text && String(lastMsg.text).trim()) {
        popBody.className = 'pop-body';
        popBody.innerHTML = '<div class="pop-meta">' + escapeHtml(String(lastMsg.text).slice(0, 96)) + '</div>';
      } else {
        popBody.className = 'pop-body empty';
        popBody.innerHTML = '';
      }
    }
    syncWindowHeight();
  }

  function render(next) {
    if (next && typeof next === 'object') {
      state = Object.assign({}, state, next);
    }
    var busy = Boolean(state.isInAction || state.chatBusy || state.overlayState !== 'idle');
    var googleActive = !state.providers || state.providers.activeProvider === 'google';
    var showLiveBadge = Boolean(googleActive && (state.liveOnly || liveVoiceState.voice));
    var runningModel = showLiveBadge
      ? (state.liveModel || 'gemini-live-1')
      : (state.runningModel || (state.providers && state.providers.activeModel) || 'gemini-live-1');
    modelLabel.textContent = runningModel;
    if (modelLiveBadge) modelLiveBadge.classList.toggle('show', showLiveBadge);

    var isPhone = state.targetDevice === 'phone';
    targetBtn.textContent = isPhone ? 'Phone' : 'PC';
    targetBtn.className = 'target-btn' + (isPhone ? ' phone' : '');

    voiceBox.className = 'micro-bar' + (state.hardStopped ? ' error' : busy ? ' busy' : '');

    var actions = Array.isArray(state.recentActions) ? state.recentActions : [];
    var runningStep = null;
    for (var i = actions.length - 1; i >= 0; i--) {
      if (actions[i].status === 'running') { runningStep = actions[i]; break; }
    }
    var latestStep = runningStep || (actions.length > 0 ? actions[actions.length - 1] : null);

    // Kinetic left icon
    var voiceActive = Boolean(liveVoiceState.voice);
    var voicePending = Boolean(liveVoiceState.voicePending);
    if (state.hardStopped || state.taskPhase === 'failed') {
      kineticIcon.innerHTML = '<span class="dot err"></span>';
    } else if (busy) {
      kineticIcon.innerHTML = '<span class="spinner"></span>';
    } else if (voiceActive || voicePending) {
      kineticIcon.innerHTML = '<span class="wave"><i></i><i></i><i></i></span>';
    } else if (state.hostPausedByUser) {
      kineticIcon.innerHTML = '<span class="dot warn"></span>';
    } else if (latestStep && latestStep.status === 'completed') {
      kineticIcon.innerHTML = '<span class="dot ok"></span>';
    } else {
      kineticIcon.innerHTML = '<span class="dot"></span>';
    }

    // Real-time ticker caption only while actively busy, listening, or stopped
    var caption = '';
    var dur = '';
    if (state.hardStopped) {
      caption = 'Stopped';
    } else if (voicePending) {
      caption = 'Connecting…';
    } else if (voiceActive) {
      caption = (runningStep && runningStep.toolName !== 'model_fallback')
        ? (runningStep.label || runningStep.toolName)
        : 'Listening…';
    } else if (busy) {
      caption = (runningStep && runningStep.toolName !== 'model_fallback')
        ? (runningStep.label || runningStep.toolName)
        : 'Working…';
      dur = runningStep ? formatDur(runningStep.durationMs) : '';
    }

    var hasDraft = Boolean(promptInput.value.trim());
    var showOverlay = Boolean(caption) && !inputFocused && !hasDraft;
    liveOverlay.classList.toggle('show', showOverlay);
    promptInput.classList.toggle('masked', showOverlay);
    if (showOverlay && tickerText.textContent !== caption) {
      tickerText.textContent = caption;
    }
    tickerDur.textContent = showOverlay ? dur : '';

    // Check for a fresh assistant reply after a direct capsule chat send
    var msgs = Array.isArray(state.recentMessages) ? state.recentMessages : [];
    var latestAsst = null;
    for (var j = msgs.length - 1; j >= 0; j--) {
      if (msgs[j] && msgs[j].role === 'assistant' && msgs[j].text) {
        latestAsst = msgs[j];
        break;
      }
    }
    if (latestAsst && latestAsst.id && latestAsst.id !== lastAssistantMsgId) {
      lastAssistantMsgId = latestAsst.id;
      if (awaitingReplyFromCapsule && !busy) {
        awaitingReplyFromCapsule = false;
        replyText.textContent = latestAsst.text;
        if (openMode === 'none') {
          setPanel('reply', true);
        }
      }
    } else if (awaitingReplyFromCapsule && !busy && latestAsst && latestAsst.text && openMode === 'none') {
      awaitingReplyFromCapsule = false;
      replyText.textContent = latestAsst.text;
      setPanel('reply', true);
    }

    // Primary button: Stop when busy, Send when typing, Live Voice otherwise
    if (busy) {
      primaryBtn.className = 'micro-btn stop';
      primaryBtn.title = 'Stop active task';
      primaryBtn.innerHTML = '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>';
    } else if (hasDraft) {
      primaryBtn.className = 'micro-btn send';
      primaryBtn.title = 'Send message';
      primaryBtn.innerHTML = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="m5 12 7-7 7 7"/><path d="M12 19V5"/></svg>';
    } else {
      primaryBtn.className = 'micro-btn' + (voiceActive || voicePending ? ' listening' : '');
      primaryBtn.title = voiceActive ? 'Stop Live Voice' : 'Toggle Live Voice';
      primaryBtn.innerHTML = '<svg width="12.5" height="12.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>';
    }

    if (openMode === 'prompt' || openMode === 'models' || openMode === 'actions') renderBody();
  }

  function sendPrompt() {
    var text = promptInput.value.trim();
    if (!text) return;
    promptInput.value = '';
    awaitingReplyFromCapsule = true;
    if (openMode === 'reply') setPanel('none', true);
    render({ chatBusy: true, taskPhase: 'running' });
    fetch(API + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: text })
    }).catch(function() {
      awaitingReplyFromCapsule = false;
    });
  }

  function toggleLiveVoice() {
    if (controlChannel) {
      try {
        controlChannel.postMessage({ type: 'toggle-voice' });
        return;
      } catch (e) {}
    }
    if (window.omnideskPill && window.omnideskPill.openConsole) window.omnideskPill.openConsole();
  }

  primaryBtn.addEventListener('click', function() {
    var busy = Boolean(state.isInAction || state.chatBusy || state.overlayState !== 'idle');
    if (busy) {
      fetch(API + '/api/arbiter/abort', { method: 'POST' }).catch(function() {});
    } else if (promptInput.value.trim()) {
      sendPrompt();
    } else {
      toggleLiveVoice();
    }
  });
  liveOverlay.addEventListener('click', function() {
    inputFocused = true;
    render(state);
    setTimeout(function() { promptInput.focus(); }, 10);
  });
  replyCloseBtn.addEventListener('click', function() {
    awaitingReplyFromCapsule = false;
    setPanel('none', true);
  });
  drawerBtn.addEventListener('click', function() {
    if (openMode === 'none') {
      var busy = Boolean(state.isInAction || state.chatBusy || state.overlayState !== 'idle');
      setPanel((!busy && !hasPromptContent()) ? 'models' : 'prompt', true);
    } else {
      setPanel('none', true);
    }
  });
  document.getElementById('modelBtn').addEventListener('click', function() { setPanel('models'); });
  document.getElementById('controlsBtn').addEventListener('click', function() { setPanel('actions'); });
  document.getElementById('floatEmptyBtn').addEventListener('click', function() {
    setPanel('none', true);
    if (window.omnideskPill && window.omnideskPill.autoFloat) window.omnideskPill.autoFloat();
  });
  document.getElementById('expandBtn').addEventListener('click', function() {
    if (window.omnideskPill && window.omnideskPill.openConsole) window.omnideskPill.openConsole();
    else window.location.href = '/';
  });
  document.getElementById('closeCapsuleBtn').addEventListener('click', function() {
    setPanel('none', true);
    if (window.omnideskPill && window.omnideskPill.hidePill) window.omnideskPill.hidePill();
    else window.location.href = '/';
  });
  document.getElementById('hideBtn').addEventListener('click', function() {
    setPanel('none', true);
  });
  targetBtn.addEventListener('click', function() {
    var next = state.targetDevice === 'phone' ? 'pc' : 'phone';
    fetch(API + '/api/remote-admin/target', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: next })
    }).catch(function() {});
    render({ targetDevice: next });
  });
  promptInput.addEventListener('focus', function() {
    inputFocused = true;
    render(state);
  });
  promptInput.addEventListener('blur', function() {
    inputFocused = false;
    render(state);
  });
  promptInput.addEventListener('input', function() {
    if (openMode === 'reply' && promptInput.value.trim()) {
      setPanel('none', true);
    }
    render(state);
  });
  promptInput.addEventListener('keydown', function(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendPrompt();
    }
  });

  window.__setPillState = render;
  window.__setExpandDirection = function(dir) {
    wrapEl.classList.toggle('dir-up', dir === 'up');
  };
  window.__animateCapsuleEnter = function() {};

  if (!window.omnideskPill) {
    fetch(API + '/api/bootstrap')
      .then(function(r) { return r.json(); })
      .then(function(boot) {
        var voiceCfg = (boot.settings && boot.settings.voice) || {};
        var isLiveOnly = Boolean(voiceCfg.liveAutoDelegate === false);
        var liveModel = voiceCfg.liveModel || 'gemini-live-1';
        var baseModel = (boot.providers && boot.providers.activeModel) || 'gemini-2.5-flash';
        var providerOrder = ['google', 'anthropic', 'ollama', 'openrouter', 'nvidia', 'openai'];
        var overlayProviders = null;
        if (boot.providers && boot.providers.providers) {
          overlayProviders = {
            activeProvider: boot.providers.activeProvider,
            activeModel: boot.providers.activeModel,
            googleTierPreference: (boot.providers.providers.google && boot.providers.providers.google.googleTierPreference) || 'auto',
            items: providerOrder.map(function(id) { return boot.providers.providers[id]; }).filter(Boolean).map(function(p) {
              return {
                id: p.id,
                badge: p.badge,
                name: p.name,
                selectedModel: p.selectedModel,
                models: (p.models || []).map(function(m) { return { id: m.id, label: m.label, tags: m.tags || [] }; })
              };
            })
          };
        }
        render({
          overlayState: boot.arbiter ? boot.arbiter.overlayState : 'idle',
          hardStopped: Boolean(boot.arbiter && boot.arbiter.hardStopped),
          hostPausedByUser: Boolean(boot.arbiter && boot.arbiter.hostPausedByUser),
          safetyPolicy: (boot.arbiter && boot.arbiter.safetyPolicy) || 'confirm_risky',
          chatBusy: Boolean(boot.arbiter && boot.arbiter.activeController === 'text_chat'),
          liveOnly: isLiveOnly,
          liveModel: liveModel,
          runningModel: (isLiveOnly && liveModel) ? liveModel : baseModel,
          providers: overlayProviders,
          targetDevice: (boot.controlTarget && boot.controlTarget.activeTarget) || 'pc',
          recentMessages: (boot.messages || []).filter(function(m) { return m.role !== 'system'; }).slice(-4),
          recentActions: (boot.recentActions || []).slice(-6)
        });
      })
      .catch(function() {});
  }

  applyTheme();
  render(state);
})();
</script>
</body>
</html>`;
}
