/**
 * Same-origin HTML document for the always-on-top OmniDesk Floating Capsule.
 * Served directly by Express at `GET /capsule-overlay` so Electron loads it from
 * `http://127.0.0.1:<port>/capsule-overlay` instead of `data:text/html` (Origin: null),
 * avoiding CORS preflight blocks and passing strict same-origin API checks.
 */
export function buildFloatingPillHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>OmniDesk Capsule</title>
<style>
  :root {
    --surface: rgba(255, 255, 255, 0.96);
    --surface-subtle: #F4F4F5;
    --surface-hover: #E4E4E7;
    --border: rgba(24, 24, 27, 0.12);
    --border-strong: rgba(24, 24, 27, 0.2);
    --text: #18181B;
    --text-muted: #71717A;
    --accent-bg: #18181B;
    --accent-text: #FFFFFF;
    --chip-bg: #F4F4F5;
    --chip-hover: #E4E4E7;
    --shadow: 0 8px 24px rgba(0, 0, 0, 0.14), 0 1px 3px rgba(0, 0, 0, 0.08);
    --danger-bg: rgba(239, 68, 68, 0.1);
    --danger-border: rgba(239, 68, 68, 0.28);
    --danger-text: #DC2626;
    --ok-bg: rgba(16, 185, 129, 0.12);
    --ok-border: rgba(16, 185, 129, 0.35);
    --ok-text: #059669;
  }
  html.dark {
    --surface: rgba(15, 15, 18, 0.96);
    --surface-subtle: rgba(255, 255, 255, 0.06);
    --surface-hover: rgba(255, 255, 255, 0.12);
    --border: rgba(255, 255, 255, 0.12);
    --border-strong: rgba(255, 255, 255, 0.22);
    --text: #F4F4F5;
    --text-muted: #A1A1AA;
    --accent-bg: #F4F4F5;
    --accent-text: #09090B;
    --chip-bg: rgba(255, 255, 255, 0.07);
    --chip-hover: rgba(255, 255, 255, 0.13);
    --shadow: 0 12px 32px rgba(0, 0, 0, 0.55), 0 1px 4px rgba(0, 0, 0, 0.35);
    --danger-bg: rgba(239, 68, 68, 0.16);
    --danger-border: rgba(239, 68, 68, 0.38);
    --danger-text: #FCA5A5;
    --ok-bg: rgba(16, 185, 129, 0.18);
    --ok-border: rgba(16, 185, 129, 0.42);
    --ok-text: #6EE7B7;
  }
  * {
    box-sizing: border-box;
    font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, -apple-system, sans-serif;
  }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: transparent !important;
    overflow: hidden;
    user-select: none;
  }
  .stage {
    width: 100%;
    height: 100%;
    padding: 8px 10px 10px;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 8px;
    background: transparent;
  }
  .stage.expand-down {
    flex-direction: column-reverse;
    justify-content: flex-end;
  }
  .popover {
    display: none;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    color: var(--text);
    box-shadow: var(--shadow);
    overflow: hidden;
    -webkit-app-region: no-drag;
  }
  .popover.open { display: flex; }
  .pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    border-bottom: 1px solid var(--border);
    font-size: 11px;
  }
  .pop-title {
    font-weight: 600;
    color: var(--text);
    font-size: 11.5px;
  }
  .pop-telemetry {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10.5px;
    color: var(--ok-text);
  }
  .pop-telemetry.warn { color: #D97706; }
  .pop-telemetry.err { color: var(--danger-text); }
  .provider-strip {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
    padding: 8px 10px 6px;
  }
  .prov-btn {
    position: relative;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text-muted);
    font-size: 10.5px;
    font-weight: 700;
    padding: 5px 0;
    border-radius: 8px;
    cursor: pointer;
    text-align: center;
    transition: background 120ms ease, color 120ms ease;
  }
  .prov-btn:hover { background: var(--surface-hover); color: var(--text); }
  .prov-btn.active {
    border-color: var(--accent-bg);
    background: var(--accent-bg);
    color: var(--accent-text);
  }
  .prov-dot {
    position: absolute;
    top: 3px;
    right: 4px;
    width: 5px;
    height: 5px;
    border-radius: 9999px;
    background: #10B981;
  }
  .tier-row {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 2px 10px 6px;
  }
  .tier-row.visible { display: flex; }
  .tier-label { font-size: 10.5px; color: var(--text-muted); font-weight: 500; }
  .tier-group { display: flex; gap: 4px; }
  .tier-btn {
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text-muted);
    font-size: 10px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 7px;
    cursor: pointer;
  }
  .tier-btn.active {
    border-color: var(--accent-bg);
    background: var(--accent-bg);
    color: var(--accent-text);
  }
  .search-wrap { padding: 4px 10px 6px; }
  .search-input {
    width: 100%;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text);
    border-radius: 9px;
    padding: 6px 9px;
    font-size: 11.5px;
    outline: none;
  }
  .search-input:focus { border-color: var(--border-strong); }
  .model-list {
    max-height: 170px;
    overflow-y: auto;
    padding: 0 8px 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .model-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text);
    font-size: 11.5px;
    padding: 6px 8px;
    border-radius: 8px;
    cursor: pointer;
    text-align: left;
  }
  .model-item:hover { background: var(--surface-subtle); }
  .model-item.active {
    background: var(--surface-subtle);
    border-color: var(--border-strong);
    font-weight: 600;
  }
  .model-name {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .model-tags { display: flex; gap: 3px; flex-shrink: 0; }
  .tag {
    font-size: 9px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 5px;
    background: var(--surface-subtle);
    color: var(--text-muted);
    border: 1px solid var(--border);
  }
  .pop-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 10px;
    border-top: 1px solid var(--border);
  }
  .foot-group { display: flex; align-items: center; gap: 5px; }
  .foot-btn {
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text);
    font-size: 10.5px;
    font-weight: 500;
    padding: 4px 8px;
    border-radius: 7px;
    cursor: pointer;
  }
  .foot-btn:hover { background: var(--surface-hover); }

  /* Interactive Mini Chat Preview Drawer */
  .prompt-body {
    padding: 8px 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .chat-feed {
    display: flex;
    flex-direction: column;
    gap: 7px;
    max-height: 176px;
    min-height: 54px;
    overflow-y: auto;
    padding: 2px 2px 4px;
    user-select: text;
  }
  .chat-empty {
    font-size: 11.5px;
    color: var(--text-muted);
    padding: 12px 4px;
    text-align: center;
  }
  .chat-msg {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 11.5px;
    line-height: 1.45;
    word-break: break-word;
    white-space: pre-wrap;
  }
  .chat-msg.user {
    align-items: flex-end;
  }
  .chat-msg.user .chat-bubble {
    background: var(--surface-subtle);
    color: var(--text);
    padding: 6px 10px;
    border-radius: 12px;
    max-width: 88%;
    border: 1px solid var(--border);
  }
  .chat-msg.assistant .chat-bubble {
    color: var(--text);
    padding: 2px 2px;
  }
  .chat-msg.system .chat-bubble {
    color: var(--text-muted);
    font-size: 10.5px;
    padding: 2px 2px;
  }
  .chat-thinking {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-muted);
    padding: 3px 2px;
  }
  .think-dot {
    width: 6px;
    height: 6px;
    border-radius: 9999px;
    background: #F59E0B;
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 0.35; }
    50% { opacity: 1; }
  }
  .foot-btn.active {
    border-color: var(--accent-bg);
    background: var(--accent-bg);
    color: var(--accent-text);
  }
  .prompt-form {
    display: flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--border-strong);
    background: var(--surface-subtle);
    border-radius: 11px;
    padding: 4px 6px 4px 10px;
  }
  .prompt-input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 12px;
    outline: none;
    user-select: text;
  }
  .prompt-send {
    border: none;
    background: var(--accent-bg);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 600;
    padding: 5px 10px;
    border-radius: 8px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .prompt-send.stop-mode {
    background: var(--danger-text);
    color: #FFFFFF;
  }
  .prompt-send:disabled { opacity: 0.4; cursor: default; }

  /* Smooth Sequential Live Action Stream Tray */
  .actions-tray {
    display: none;
    flex-direction: column;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    color: var(--text);
    box-shadow: var(--shadow);
    overflow: hidden;
    -webkit-app-region: no-drag;
    animation: trayReveal 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .actions-tray.open { display: flex; }
  @keyframes trayReveal {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .actions-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 11px;
    border-bottom: 1px solid var(--border);
    font-size: 11px;
  }
  .actions-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--text);
    min-width: 0;
  }
  .actions-count {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
  }
  .actions-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px 8px;
    max-height: 126px;
    overflow-y: auto;
  }
  .action-row {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 4px 6px;
    border-radius: 8px;
    font-size: 11px;
    line-height: 1.3;
    transition: background 150ms ease, opacity 150ms ease;
    animation: stepSlide 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .action-row.running {
    background: var(--surface-subtle);
    font-weight: 500;
  }
  .action-row.done {
    color: var(--text-muted);
  }
  @keyframes stepSlide {
    from { opacity: 0; transform: translateY(5px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .act-idx {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 9.5px;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    opacity: 0.75;
    width: 15px;
    flex-shrink: 0;
  }
  .act-icon {
    width: 12px;
    height: 12px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-size: 10px;
    font-weight: 700;
  }
  .act-icon.ok { color: var(--ok-text); }
  .act-icon.err { color: var(--danger-text); }
  .act-icon.warn { color: #D97706; }
  .act-spinner {
    width: 10px;
    height: 10px;
    border-radius: 9999px;
    border: 1.5px solid var(--border-strong);
    border-top-color: #F59E0B;
    animation: spin 720ms linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .act-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .act-dur {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .actions-tray, .action-row, .act-spinner, .think-dot { animation: none; }
  }

  /* Main Sleek Always-on-Top Capsule */
  .pill {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 42px;
    padding: 4px 6px 4px 12px;
    border-radius: 9999px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 11.5px;
    box-shadow: var(--shadow);
    -webkit-app-region: no-drag;
  }
  .pill.waiting { border-color: rgba(59, 130, 246, 0.7); }
  .pill.foreground { border-color: rgba(245, 158, 11, 0.75); }
  .pill.background { border-color: rgba(245, 158, 11, 0.45); }
  .pill.hard-stopped { border-color: rgba(239, 68, 68, 0.75); }

  .drag-zone {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding-right: 4px;
    height: 100%;
    cursor: grab;
    -webkit-app-region: drag;
    flex-shrink: 0;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 9999px;
    background: #10B981;
    flex-shrink: 0;
  }
  .dot.amber { background: #F59E0B; }
  .dot.blue { background: #3B82F6; }
  .dot.red { background: #EF4444; }
  .label {
    font-weight: 600;
    font-size: 11.5px;
    white-space: nowrap;
    max-width: 78px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .divider {
    width: 1px;
    height: 16px;
    background: var(--border);
    flex-shrink: 0;
  }
  button.model-chip {
    -webkit-app-region: no-drag;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: 1;
    min-width: 0;
    height: 30px;
    border: 1px solid transparent;
    background: var(--chip-bg);
    color: var(--text);
    font-size: 11px;
    font-weight: 500;
    padding: 0 9px;
    border-radius: 9999px;
    cursor: pointer;
    transition: background 120ms ease;
  }
  button.model-chip:hover { background: var(--chip-hover); }
  button.model-chip.open { border-color: var(--border-strong); }
  .chip-badge {
    font-weight: 700;
    font-size: 10.5px;
    color: #0284C7;
    flex-shrink: 0;
  }
  html.dark .chip-badge { color: #38BDF8; }
  .chip-model {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    text-align: left;
  }
  button.ctrl {
    -webkit-app-region: no-drag;
    height: 30px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text);
    font-size: 11px;
    font-weight: 500;
    padding: 0 9px;
    border-radius: 9999px;
    cursor: pointer;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background 120ms ease;
  }
  button.ctrl:hover { background: var(--surface-subtle); }
  button.ctrl.icon-only {
    width: 30px;
    padding: 0;
    border-color: transparent;
    color: var(--text-muted);
  }
  button.ctrl.icon-only:hover {
    background: var(--surface-subtle);
    color: var(--text);
  }
  button.ctrl.icon-only.active {
    background: var(--accent-bg);
    color: var(--accent-text);
  }
  button.ctrl.resume {
    background: var(--ok-bg);
    border-color: var(--ok-border);
    color: var(--ok-text);
  }
  button.ctrl.stop {
    background: var(--danger-bg);
    border-color: var(--danger-border);
    color: var(--danger-text);
    font-weight: 600;
  }
  button.ctrl.stop:hover { filter: brightness(0.95); }
</style>
</head>
<body>
  <div id="stage" class="stage">
    <!-- Live Sequential Action Stream Tray (auto-opens while controlling PC) -->
    <div id="actionsTray" class="actions-tray" aria-live="polite">
      <div class="actions-head">
        <span class="actions-title">
          <span id="actionsTitleText">Live Actions</span>
          <span id="actionsCount" class="actions-count"></span>
        </span>
        <div class="foot-group">
          <button id="actionsChatBtn" type="button" class="foot-btn" title="Open chat preview">Chat</button>
          <button id="actionsHideBtn" type="button" class="foot-btn" title="Collapse action stream">▾</button>
        </div>
      </div>
      <div id="actionsList" class="actions-list"></div>
    </div>

    <!-- Interactive Hover / Pinned Mini Chat Preview -->
    <div id="promptPopover" class="popover">
      <div class="pop-head">
        <span class="pop-title">Chat Preview</span>
        <div class="foot-group">
          <button id="pinPromptBtn" type="button" class="foot-btn" title="Pin chat preview open">Pin</button>
          <button id="expandFromChatBtn" type="button" class="foot-btn" title="Open full console">Console ↗</button>
          <button id="closePromptBtn" type="button" class="foot-btn">×</button>
        </div>
      </div>
      <div class="prompt-body">
        <div id="chatFeed" class="chat-feed">
          <div class="chat-empty">Ask anything — OmniDesk sees your screen automatically.</div>
        </div>
        <form id="promptForm" class="prompt-form">
          <input id="promptInput" class="prompt-input" type="text" placeholder="Ask OmniDesk anything..." />
          <button id="promptSendBtn" type="submit" class="prompt-send">Send</button>
        </form>
      </div>
    </div>

    <!-- Model & Provider Quick-Switcher Popover -->
    <div id="modelsPopover" class="popover">
      <div class="pop-head">
        <span id="popTitle" class="pop-title">Select Model</span>
        <span id="popTelemetry" class="pop-telemetry">unverified</span>
      </div>
      <div id="providerStrip" class="provider-strip"></div>
      <div id="tierRow" class="tier-row">
        <span class="tier-label">Google Tier</span>
        <div id="tierGroup" class="tier-group"></div>
      </div>
      <div class="search-wrap">
        <input id="modelSearch" class="search-input" type="text" placeholder="Filter models..." />
      </div>
      <div id="modelList" class="model-list"></div>
      <div class="pop-foot">
        <div class="foot-group">
          <button id="refreshBtn" type="button" class="foot-btn">Refresh</button>
          <button id="modeBtn" type="button" class="foot-btn">Direct MCP</button>
        </div>
        <div class="foot-group">
          <button id="themeBtn" type="button" class="foot-btn" title="Toggle capsule theme">Dark</button>
          <button id="keysBtn" type="button" class="foot-btn">Keys</button>
        </div>
      </div>
    </div>

    <!-- Compact Always-on-Top Capsule -->
    <div id="pill" class="pill" title="Drag left edge to move · Double-click status for Hard Stop">
      <div id="dragZone" class="drag-zone">
        <span id="dot" class="dot"></span>
        <span id="label" class="label">Ready</span>
      </div>
      <span class="divider"></span>
      <button id="modelChip" type="button" class="model-chip" title="Switch provider or model">
        <span id="chipBadge" class="chip-badge">AI</span>
        <span id="chipModel" class="chip-model">Model</span>
        <span>▾</span>
      </button>
      <button id="promptBtn" type="button" class="ctrl icon-only" title="Quick prompt">⌘</button>
      <button id="pauseBtn" type="button" class="ctrl">Pause</button>
      <button id="stopBtn" type="button" class="ctrl stop">Stop</button>
      <button id="openBtn" type="button" class="ctrl icon-only" title="Open OmniDesk Console">↗</button>
      <button id="hideBtn" type="button" class="ctrl icon-only" title="Hide capsule to system tray">×</button>
    </div>
  </div>

  <script>
    var API = '';
    var current = {
      overlayState: 'idle',
      hardStopped: false,
      hostPausedByUser: false,
      humanIdleYielding: false,
      hostMode: 'direct',
      chatBusy: false,
      recentMessages: [],
      recentActions: [],
      providers: null
    };
    var openPanel = 'none'; // 'none' | 'models' | 'prompt' | 'actions'
    var promptPinned = false;
    var actionsDismissedForRun = false;
    var actionsIdleTimer = null;
    var hoverOpenTimer = null;
    var hoverCloseTimer = null;
    var localSending = false;
    var chatAbortCtrl = null;
    var THEME_KEY = 'omnidesk_theme';
    var searchTerm = '';
    var darkTheme = false;
    try {
      darkTheme = window.localStorage.getItem(THEME_KEY) === 'dark';
    } catch (e) {
      darkTheme = false;
    }

    function applyTheme() {
      if (darkTheme) {
        document.documentElement.classList.add('dark');
        document.getElementById('themeBtn').textContent = 'Light';
      } else {
        document.documentElement.classList.remove('dark');
        document.getElementById('themeBtn').textContent = 'Dark';
      }
    }

    window.addEventListener('storage', function(ev) {
      if (ev.key === THEME_KEY) {
        darkTheme = ev.newValue === 'dark';
        applyTheme();
      }
    });

    function clearNode(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function updatePinButton() {
      var pinBtn = document.getElementById('pinPromptBtn');
      if (!pinBtn) return;
      pinBtn.classList.toggle('active', promptPinned);
      pinBtn.textContent = promptPinned ? 'Pinned' : 'Pin';
    }

    function renderChatFeed() {
      var feed = document.getElementById('chatFeed');
      var sendBtn = document.getElementById('promptSendBtn');
      if (!feed) return;
      clearNode(feed);

      var msgs = Array.isArray(current.recentMessages) ? current.recentMessages : [];
      var busy = Boolean(localSending || current.chatBusy);

      if (msgs.length === 0 && !busy) {
        var empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = 'Ask anything — hover anytime to preview replies.';
        feed.appendChild(empty);
      } else {
        msgs.forEach(function(m) {
          var row = document.createElement('div');
          var roleClass = m.role === 'user' ? 'user' : m.role === 'system' ? 'system' : 'assistant';
          row.className = 'chat-msg ' + roleClass;
          var bubble = document.createElement('div');
          bubble.className = 'chat-bubble';
          bubble.textContent = m.text || '';
          row.appendChild(bubble);
          feed.appendChild(row);
        });
      }

      if (busy) {
        var thinking = document.createElement('div');
        thinking.className = 'chat-thinking';
        var dot = document.createElement('span');
        dot.className = 'think-dot';
        var txt = document.createElement('span');
        txt.textContent = 'Thinking...';
        thinking.appendChild(dot);
        thinking.appendChild(txt);
        feed.appendChild(thinking);
      }

      if (sendBtn) {
        sendBtn.classList.toggle('stop-mode', busy);
        sendBtn.textContent = busy ? 'Stop' : 'Send';
        sendBtn.type = busy ? 'button' : 'submit';
      }

      feed.scrollTop = feed.scrollHeight;
    }

    function formatDur(ms) {
      if (typeof ms !== 'number' || !isFinite(ms)) return '';
      if (ms < 1000) return Math.round(ms) + 'ms';
      return (ms / 1000).toFixed(1) + 's';
    }

    function renderActionStream() {
      var list = document.getElementById('actionsList');
      var titleEl = document.getElementById('actionsTitleText');
      var countEl = document.getElementById('actionsCount');
      if (!list) return;
      clearNode(list);

      var acts = Array.isArray(current.recentActions) ? current.recentActions.slice(-6) : [];
      var running = null;
      for (var i = acts.length - 1; i >= 0; i--) {
        if (acts[i].status === 'running') { running = acts[i]; break; }
      }

      if (titleEl) {
        if (current.humanIdleYielding) {
          titleEl.textContent = 'Yielding to your mouse';
        } else if (running) {
          titleEl.textContent = 'Running sequence';
        } else {
          titleEl.textContent = 'Completed sequence';
        }
      }
      if (countEl) {
        countEl.textContent = acts.length > 0 ? '· ' + acts.length + (acts.length === 1 ? ' step' : ' steps') : '';
      }

      acts.forEach(function(step, idx) {
        var row = document.createElement('div');
        row.className = 'action-row ' + (step.status === 'running' ? 'running' : 'done');

        var num = document.createElement('span');
        num.className = 'act-idx';
        num.textContent = (idx + 1 < 10 ? '0' : '') + (idx + 1);
        row.appendChild(num);

        var icon = document.createElement('span');
        icon.className = 'act-icon';
        if (step.status === 'running') {
          var sp = document.createElement('span');
          sp.className = 'act-spinner';
          icon.appendChild(sp);
        } else if (step.status === 'error' || step.status === 'blocked' || step.status === 'aborted') {
          icon.classList.add('err');
          icon.textContent = '×';
        } else if (step.status === 'deviation') {
          icon.classList.add('warn');
          icon.textContent = '!';
        } else {
          icon.classList.add('ok');
          icon.textContent = '✓';
        }
        row.appendChild(icon);

        var lbl = document.createElement('span');
        lbl.className = 'act-label';
        lbl.textContent = step.label || step.toolName || 'Action';
        lbl.title = lbl.textContent;
        row.appendChild(lbl);

        var dur = document.createElement('span');
        dur.className = 'act-dur';
        dur.textContent = step.status === 'running' ? 'live' : formatDur(step.durationMs);
        row.appendChild(dur);

        list.appendChild(row);
      });

      list.scrollTop = list.scrollHeight;
    }

    function setPanel(nextPanel, opts) {
      opts = opts || {};
      if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
      if (actionsIdleTimer) { clearTimeout(actionsIdleTimer); actionsIdleTimer = null; }

      openPanel = nextPanel;
      if (nextPanel !== 'prompt') {
        promptPinned = false;
      } else if (opts.pin === true) {
        promptPinned = true;
      }
      updatePinButton();

      var mPop = document.getElementById('modelsPopover');
      var pPop = document.getElementById('promptPopover');
      var aTray = document.getElementById('actionsTray');
      var chip = document.getElementById('modelChip');
      var pBtn = document.getElementById('promptBtn');

      mPop.classList.toggle('open', openPanel === 'models');
      pPop.classList.toggle('open', openPanel === 'prompt');
      if (aTray) aTray.classList.toggle('open', openPanel === 'actions');
      chip.classList.toggle('open', openPanel === 'models');
      pBtn.classList.toggle('active', openPanel === 'prompt');

      if (window.omnideskPill && typeof window.omnideskPill.setExpanded === 'function') {
        window.omnideskPill.setExpanded(openPanel);
      }
      if (openPanel === 'models') {
        renderPopover();
      } else if (openPanel === 'prompt') {
        renderChatFeed();
        if (opts.focusInput) {
          setTimeout(function() {
            var inp = document.getElementById('promptInput');
            if (inp) inp.focus();
          }, 40);
        }
      } else if (openPanel === 'actions') {
        renderActionStream();
      }
    }

    function getActiveProviderItem() {
      if (!current.providers || !Array.isArray(current.providers.items)) return null;
      for (var i = 0; i < current.providers.items.length; i++) {
        if (current.providers.items[i].id === current.providers.activeProvider) {
          return current.providers.items[i];
        }
      }
      return current.providers.items[0] || null;
    }

    function renderPopover() {
      var prov = getActiveProviderItem();
      var popTitle = document.getElementById('popTitle');
      var popTelemetry = document.getElementById('popTelemetry');
      var strip = document.getElementById('providerStrip');
      var tierRow = document.getElementById('tierRow');
      var tierGroup = document.getElementById('tierGroup');
      var list = document.getElementById('modelList');
      var modeBtn = document.getElementById('modeBtn');

      modeBtn.textContent = current.hostMode === 'delegate' ? 'Worker' : 'Direct MCP';

      clearNode(strip);
      clearNode(tierGroup);
      clearNode(list);

      if (!current.providers || !prov) {
        popTitle.textContent = 'Select Model';
        popTelemetry.textContent = 'loading...';
        return;
      }

      popTitle.textContent = prov.name;
      popTelemetry.className = 'pop-telemetry';
      if (prov.status === 'verified') {
        popTelemetry.textContent = 'verified' + (prov.latencyMs != null ? ' · ' + prov.latencyMs + 'ms' : '');
      } else if (prov.status === 'rate_limited') {
        popTelemetry.classList.add('warn');
        popTelemetry.textContent = 'rate limited';
      } else if (prov.status === 'invalid' || prov.status === 'offline') {
        popTelemetry.classList.add('err');
        popTelemetry.textContent = prov.status;
      } else {
        popTelemetry.classList.add('warn');
        popTelemetry.textContent = 'not tested';
      }

      current.providers.items.forEach(function(item) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'prov-btn' + (item.id === current.providers.activeProvider ? ' active' : '');
        btn.textContent = item.badge;
        btn.title = item.name;
        if (item.status === 'verified') {
          var d = document.createElement('span');
          d.className = 'prov-dot';
          btn.appendChild(d);
        }
        btn.addEventListener('click', function() {
          fetch(API + '/api/providers', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ activeProvider: item.id })
          }).catch(function() {});
        });
        strip.appendChild(btn);
      });

      if (prov.id === 'google') {
        tierRow.classList.add('visible');
        var tiers = [
          { id: 'free', label: 'Free' },
          { id: 'billed', label: 'Billed' },
          { id: 'auto', label: 'Auto' }
        ];
        tiers.forEach(function(t) {
          var tb = document.createElement('button');
          tb.type = 'button';
          tb.className = 'tier-btn' + (current.providers.googleTierPreference === t.id ? ' active' : '');
          tb.textContent = t.label;
          tb.addEventListener('click', function() {
            fetch(API + '/api/providers', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ googleTierPreference: t.id })
            }).catch(function() {});
          });
          tierGroup.appendChild(tb);
        });
      } else {
        tierRow.classList.remove('visible');
      }

      var q = searchTerm.trim().toLowerCase();
      var models = Array.isArray(prov.models) ? prov.models : [];
      var filtered = models.filter(function(m) {
        if (!q) return true;
        return m.id.toLowerCase().indexOf(q) !== -1 || m.label.toLowerCase().indexOf(q) !== -1;
      });

      if (filtered.length === 0) {
        var empty = document.createElement('div');
        empty.style.fontSize = '11px';
        empty.style.color = 'var(--text-muted)';
        empty.style.padding = '10px 8px';
        empty.textContent = models.length === 0 ? 'Add an API key in Keys or click Refresh to load models.' : 'No matching models.';
        list.appendChild(empty);
      } else {
        filtered.forEach(function(m) {
          var row = document.createElement('button');
          row.type = 'button';
          var isSelected = m.id === current.providers.activeModel || m.id === prov.selectedModel;
          row.className = 'model-item' + (isSelected ? ' active' : '');

          var left = document.createElement('span');
          left.className = 'model-name';
          left.textContent = (isSelected ? '✓ ' : '') + m.id;
          row.appendChild(left);

          var tagsWrap = document.createElement('span');
          tagsWrap.className = 'model-tags';
          (m.tags || []).slice(0, 2).forEach(function(tag) {
            var tg = document.createElement('span');
            tg.className = 'tag';
            tg.textContent = tag;
            tagsWrap.appendChild(tg);
          });
          row.appendChild(tagsWrap);

          row.addEventListener('click', function() {
            fetch(API + '/api/providers', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ activeProvider: prov.id, selectedModel: m.id })
            }).catch(function() {});
          });
          list.appendChild(row);
        });
      }
    }

    function render(state) {
      current = state || current;
      var pill = document.getElementById('pill');
      var dot = document.getElementById('dot');
      var label = document.getElementById('label');
      var pauseBtn = document.getElementById('pauseBtn');
      var chipBadge = document.getElementById('chipBadge');
      var chipModel = document.getElementById('chipModel');

      pill.className = 'pill';
      dot.className = 'dot';
      pauseBtn.className = 'ctrl';

      if (current.hardStopped) {
        pill.classList.add('hard-stopped');
        dot.classList.add('red');
        label.textContent = 'Stopped';
        pauseBtn.textContent = 'Resume';
        pauseBtn.classList.add('resume');
      } else if (current.overlayState === 'waiting_for_user') {
        pill.classList.add('waiting');
        dot.classList.add('blue');
        label.textContent = 'Waiting';
        pauseBtn.textContent = current.hostPausedByUser ? 'Resume' : 'Pause';
      } else if (current.humanIdleYielding) {
        pill.classList.add('foreground');
        dot.classList.add('amber');
        label.textContent = 'Yielding';
        pauseBtn.textContent = 'Pause';
      } else if (current.overlayState === 'foreground') {
        pill.classList.add('foreground');
        dot.classList.add('amber');
        label.textContent = 'Active';
        pauseBtn.textContent = 'Pause';
      } else if (current.overlayState === 'background') {
        pill.classList.add('background');
        dot.classList.add('amber');
        label.textContent = 'Working';
        pauseBtn.textContent = 'Pause';
      } else if (current.hostPausedByUser) {
        pill.classList.add('background');
        dot.classList.add('amber');
        label.textContent = 'Paused';
        pauseBtn.textContent = 'Resume';
        pauseBtn.classList.add('resume');
      } else {
        label.textContent = 'Ready';
        pauseBtn.textContent = 'Pause';
      }

      var prov = getActiveProviderItem();
      if (prov && current.providers) {
        chipBadge.textContent = prov.badge;
        chipModel.textContent = current.providers.activeModel || prov.selectedModel || 'Model';
      }

      if (openPanel === 'models') {
        renderPopover();
      } else if (openPanel === 'prompt') {
        renderChatFeed();
      } else if (openPanel === 'actions') {
        renderActionStream();
      }

      // Auto-stream live action sequence when OmniDesk is actively controlling the computer
      var acts = Array.isArray(current.recentActions) ? current.recentActions : [];
      var hasRunningAction = acts.some(function(a) { return a.status === 'running'; });
      var isExecuting =
        !current.hardStopped &&
        (current.overlayState === 'foreground' ||
          current.overlayState === 'background' ||
          Boolean(current.chatBusy) ||
          hasRunningAction);

      if (isExecuting && acts.length > 0) {
        if (actionsIdleTimer) { clearTimeout(actionsIdleTimer); actionsIdleTimer = null; }
        if (openPanel === 'none' && !actionsDismissedForRun) {
          setPanel('actions');
        } else if (openPanel === 'actions') {
          renderActionStream();
        }
      } else if (!isExecuting) {
        actionsDismissedForRun = false;
        if (openPanel === 'actions') {
          renderActionStream();
          if (!actionsIdleTimer) {
            actionsIdleTimer = setTimeout(function() {
              actionsIdleTimer = null;
              if (openPanel === 'actions') {
                setPanel('none');
              }
            }, 2600);
          }
        }
      }
    }

    window.__setPillState = render;

    // Interactive Mouse-in-Range Hover Chat Preview on the always-on-top capsule
    var stageEl = document.getElementById('stage') || document.querySelector('.stage');
    window.__setExpandDirection = function(dir) {
      if (stageEl) {
        stageEl.classList.toggle('expand-down', dir === 'down');
      }
    };
    stageEl.addEventListener('mouseenter', function() {
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
      if (openPanel !== 'none') return;
      var hasMessages = Array.isArray(current.recentMessages) && current.recentMessages.length > 0;
      if (!hasMessages && !current.chatBusy && !localSending) return;
      hoverOpenTimer = setTimeout(function() {
        if (openPanel === 'none') {
          setPanel('prompt', { pin: false, focusInput: false });
        }
      }, 180);
    });

    stageEl.addEventListener('mouseleave', function() {
      if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
      if (openPanel !== 'prompt' || promptPinned || localSending || current.chatBusy) return;
      var inp = document.getElementById('promptInput');
      if (inp && (document.activeElement === inp || (inp.value || '').trim().length > 0)) return;
      hoverCloseTimer = setTimeout(function() {
        if (openPanel === 'prompt' && !promptPinned && !localSending && !current.chatBusy) {
          setPanel('none');
        }
      }, 320);
    });

    document.getElementById('modelChip').addEventListener('click', function() {
      setPanel(openPanel === 'models' ? 'none' : 'models');
    });

    document.getElementById('promptBtn').addEventListener('click', function() {
      if (openPanel === 'prompt' && promptPinned) {
        setPanel('none');
      } else {
        setPanel('prompt', { pin: true, focusInput: true });
      }
    });

    document.getElementById('pinPromptBtn').addEventListener('click', function() {
      promptPinned = !promptPinned;
      updatePinButton();
    });

    document.getElementById('expandFromChatBtn').addEventListener('click', function() {
      setPanel('none');
      if (window.omnideskPill && typeof window.omnideskPill.openConsole === 'function') {
        window.omnideskPill.openConsole();
      }
    });

    document.getElementById('closePromptBtn').addEventListener('click', function() {
      setPanel('none');
    });

    var actionsChatBtn = document.getElementById('actionsChatBtn');
    if (actionsChatBtn) {
      actionsChatBtn.addEventListener('click', function() {
        setPanel('prompt', { pin: true, focusInput: false });
      });
    }

    var actionsHideBtn = document.getElementById('actionsHideBtn');
    if (actionsHideBtn) {
      actionsHideBtn.addEventListener('click', function() {
        actionsDismissedForRun = true;
        setPanel('none');
      });
    }

    document.getElementById('promptSendBtn').addEventListener('click', function(ev) {
      if (localSending || current.chatBusy) {
        ev.preventDefault();
        if (chatAbortCtrl) { chatAbortCtrl.abort(); chatAbortCtrl = null; }
        localSending = false;
        fetch(API + '/api/arbiter/abort', { method: 'POST' }).catch(function() {});
        renderChatFeed();
      }
    });

    document.getElementById('promptForm').addEventListener('submit', function(ev) {
      ev.preventDefault();
      if (localSending || current.chatBusy) return;
      var inp = document.getElementById('promptInput');
      var text = (inp.value || '').trim();
      if (!text) return;
      inp.value = '';
      promptPinned = true;
      updatePinButton();
      localSending = true;
      renderChatFeed();

      if (chatAbortCtrl) chatAbortCtrl.abort();
      chatAbortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;

      fetch(API + '/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text }),
        signal: chatAbortCtrl ? chatAbortCtrl.signal : undefined
      })
        .then(function(r) { return r.json(); })
        .catch(function() {})
        .finally(function() {
          localSending = false;
          chatAbortCtrl = null;
          renderChatFeed();
        });
    });

    document.getElementById('modelSearch').addEventListener('input', function(ev) {
      searchTerm = ev.target.value || '';
      renderPopover();
    });

    document.getElementById('refreshBtn').addEventListener('click', function() {
      var prov = getActiveProviderItem();
      if (!prov) return;
      fetch(API + '/api/providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: prov.id })
      }).catch(function() {});
    });

    document.getElementById('modeBtn').addEventListener('click', function() {
      var nextMode = current.hostMode === 'delegate' ? 'direct' : 'delegate';
      fetch(API + '/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostMode: nextMode })
      }).catch(function() {});
    });

    document.getElementById('themeBtn').addEventListener('click', function() {
      darkTheme = !darkTheme;
      try {
        window.localStorage.setItem(THEME_KEY, darkTheme ? 'dark' : 'light');
      } catch (e) {
        // Ignore storage errors
      }
      applyTheme();
    });

    document.getElementById('keysBtn').addEventListener('click', function() {
      setPanel('none');
      if (window.omnideskPill && typeof window.omnideskPill.openProviderSettings === 'function') {
        window.omnideskPill.openProviderSettings();
      }
    });

    document.getElementById('openBtn').addEventListener('click', function() {
      setPanel('none');
      if (window.omnideskPill && typeof window.omnideskPill.openConsole === 'function') {
        window.omnideskPill.openConsole();
      }
    });

    document.getElementById('hideBtn').addEventListener('click', function() {
      setPanel('none');
      if (window.omnideskPill && typeof window.omnideskPill.hidePill === 'function') {
        window.omnideskPill.hidePill();
      }
    });

    document.getElementById('pauseBtn').addEventListener('click', function() {
      if (current.hardStopped) {
        fetch(API + '/api/arbiter/resume', { method: 'POST' }).catch(function() {});
      } else {
        fetch(API + '/api/arbiter/pause-host', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused: !current.hostPausedByUser }),
        }).catch(function() {});
      }
    });

    document.getElementById('stopBtn').addEventListener('click', function() {
      fetch(API + '/api/arbiter/abort', { method: 'POST' }).catch(function() {});
    });

    document.getElementById('dragZone').addEventListener('dblclick', function() {
      fetch(API + '/api/arbiter/hard-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Double-clicked desktop Floating Capsule' }),
      }).catch(function() {});
    });

    applyTheme();
  </script>
</body>
</html>`;
}
