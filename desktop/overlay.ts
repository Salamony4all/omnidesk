import path from 'node:path';
import { BrowserWindow, ipcMain, screen } from 'electron';

export interface OverlayProviderItem {
  id: string;
  badge: string;
  name: string;
  status: string;
  latencyMs: number | null;
  selectedModel: string;
  models: Array<{
    id: string;
    label: string;
    tags: string[];
  }>;
}

export interface OverlayProvidersSnapshot {
  activeProvider: string;
  activeModel: string;
  googleTierPreference: 'free' | 'billed' | 'auto';
  items: OverlayProviderItem[];
}

export interface OverlaySyncState {
  overlayState: 'idle' | 'background' | 'foreground' | 'waiting_for_user';
  hardStopped: boolean;
  hostPausedByUser: boolean;
  humanIdleYielding: boolean;
  waitingMessage: string | null;
  hostMode?: 'direct' | 'delegate';
  providers?: OverlayProvidersSnapshot;
}

export interface DesktopOverlayController {
  update: (state: OverlaySyncState) => void;
  destroy: () => void;
}

export interface DesktopOverlayOptions {
  onOpenProviderSettings?: () => void;
}

function buildEdgeGlowHtml(): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>OmniDesk Edge Glow</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    pointer-events: none;
  }
  #frame {
    box-sizing: border-box;
    width: 100vw;
    height: 100vh;
    transition: box-shadow 180ms ease, border-color 180ms ease;
    border: 0px solid transparent;
  }
  #frame.background {
    border: 3px solid rgba(245, 158, 11, 0.78);
    box-shadow: inset 0 0 10px rgba(245, 158, 11, 0.25);
  }
  #frame.foreground {
    border: 4px solid rgba(251, 191, 36, 0.95);
    box-shadow: inset 0 0 42px rgba(245, 158, 11, 0.45);
  }
  #frame.waiting_for_user {
    border: 4px solid rgba(96, 165, 250, 0.95);
    box-shadow: inset 0 0 46px rgba(59, 130, 246, 0.5);
  }
  #frame.hard_stopped {
    border: 3px solid rgba(239, 68, 68, 0.85);
    box-shadow: inset 0 0 24px rgba(239, 68, 68, 0.3);
  }
</style>
</head>
<body>
  <div id="frame"></div>
  <script>
    window.__setEdgeState = function(cls) {
      var el = document.getElementById('frame');
      if (el) el.className = cls || '';
    };
  </script>
</body>
</html>`;
}

function buildFloatingPillHtml(port: number): string {
  const apiBase = `http://127.0.0.1:${port}`;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>OmniDesk Status Pill</title>
<style>
  * { box-sizing: border-box; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; }
  html, body {
    margin: 0;
    padding: 4px;
    width: 100%;
    height: 100%;
    background: transparent;
    overflow: hidden;
    user-select: none;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 8px;
  }
  .popover {
    display: none;
    flex-direction: column;
    background: rgba(15, 23, 42, 0.98);
    border: 1px solid rgba(71, 85, 105, 0.75);
    border-radius: 14px;
    color: #F8FAFC;
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.65);
    overflow: hidden;
    -webkit-app-region: no-drag;
  }
  .popover.open { display: flex; }
  .pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 11px;
    border-bottom: 1px solid rgba(51, 65, 85, 0.75);
    background: rgba(11, 15, 23, 0.85);
    font-size: 11px;
  }
  .pop-title { font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #94A3B8; font-size: 10px; }
  .pop-telemetry { font-family: ui-monospace, monospace; font-size: 10px; color: #34D399; }
  .pop-telemetry.warn { color: #FBBF24; }
  .pop-telemetry.err { color: #F87171; }
  .provider-strip {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
    padding: 8px 10px 6px;
  }
  .prov-btn {
    position: relative;
    border: 1px solid rgba(71, 85, 105, 0.6);
    background: rgba(30, 41, 59, 0.75);
    color: #CBD5E1;
    font-size: 10px;
    font-weight: 700;
    padding: 5px 0;
    border-radius: 7px;
    cursor: pointer;
    text-align: center;
  }
  .prov-btn:hover { background: #334155; }
  .prov-btn.active {
    border-color: rgba(56, 189, 248, 0.9);
    background: rgba(14, 165, 233, 0.22);
    color: #E0F2FE;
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
  .tier-label { font-size: 10px; color: #94A3B8; font-weight: 600; }
  .tier-group { display: flex; gap: 4px; }
  .tier-btn {
    border: 1px solid rgba(71, 85, 105, 0.6);
    background: rgba(30, 41, 59, 0.75);
    color: #CBD5E1;
    font-size: 10px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 6px;
    cursor: pointer;
  }
  .tier-btn.active {
    border-color: rgba(56, 189, 248, 0.9);
    background: rgba(14, 165, 233, 0.24);
    color: #E0F2FE;
  }
  .search-wrap { padding: 4px 10px 6px; }
  .search-input {
    width: 100%;
    border: 1px solid rgba(71, 85, 105, 0.7);
    background: rgba(11, 15, 23, 0.9);
    color: #F1F5F9;
    border-radius: 7px;
    padding: 5px 8px;
    font-size: 11px;
    outline: none;
  }
  .search-input:focus { border-color: #38BDF8; }
  .model-list {
    max-height: 182px;
    overflow-y: auto;
    padding: 0 8px 6px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .model-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    border: 1px solid transparent;
    background: transparent;
    color: #E2E8F0;
    font-size: 11px;
    padding: 5px 7px;
    border-radius: 7px;
    cursor: pointer;
    text-align: left;
  }
  .model-item:hover { background: rgba(51, 65, 85, 0.55); }
  .model-item.active {
    background: rgba(14, 165, 233, 0.18);
    border-color: rgba(56, 189, 248, 0.55);
    color: #F0F9FF;
  }
  .model-name {
    font-family: ui-monospace, monospace;
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .model-tags { display: flex; gap: 3px; flex-shrink: 0; }
  .tag {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(51, 65, 85, 0.85);
    color: #CBD5E1;
  }
  .tag.Vision { background: rgba(139, 92, 246, 0.25); color: #DDD6FE; }
  .tag.Live { background: rgba(16, 185, 129, 0.25); color: #6EE7B7; }
  .tag.Free { background: rgba(34, 197, 94, 0.25); color: #86EFAC; }
  .tag.Local { background: rgba(245, 158, 11, 0.25); color: #FDE68A; }
  .pop-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 10px;
    border-top: 1px solid rgba(51, 65, 85, 0.75);
    background: rgba(11, 15, 23, 0.85);
  }
  .foot-btn {
    border: 1px solid rgba(71, 85, 105, 0.65);
    background: #1E293B;
    color: #E2E8F0;
    font-size: 10px;
    font-weight: 600;
    padding: 4px 8px;
    border-radius: 6px;
    cursor: pointer;
  }
  .foot-btn:hover { background: #334155; }
  .pill {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-radius: 9999px;
    background: rgba(17, 24, 39, 0.96);
    border: 1px solid rgba(100, 116, 139, 0.55);
    color: #F8FAFC;
    font-size: 11px;
    -webkit-app-region: drag;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  }
  .pill.waiting { border-color: rgba(59, 130, 246, 0.85); }
  .pill.foreground { border-color: rgba(251, 191, 36, 0.85); }
  .pill.background { border-color: rgba(245, 158, 11, 0.65); }
  .pill.hard-stopped { border-color: rgba(239, 68, 68, 0.85); }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 9999px;
    background: #64748B;
    flex-shrink: 0;
  }
  .dot.amber { background: #F59E0B; }
  .dot.blue { background: #60A5FA; }
  .dot.red { background: #EF4444; }
  .label {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 104px;
  }
  button.ctrl {
    -webkit-app-region: no-drag;
    border: 1px solid rgba(148, 163, 184, 0.3);
    background: #1E293B;
    color: #F1F5F9;
    font-size: 10px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 9999px;
    cursor: pointer;
    flex-shrink: 0;
  }
  button.ctrl:hover { background: #334155; }
  button.model-chip {
    -webkit-app-region: no-drag;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: 1;
    min-width: 0;
    border: 1px solid rgba(56, 189, 248, 0.45);
    background: rgba(15, 23, 42, 0.92);
    color: #E0F2FE;
    font-size: 10px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 9999px;
    cursor: pointer;
  }
  button.model-chip:hover { background: rgba(30, 41, 59, 0.95); border-color: rgba(56, 189, 248, 0.8); }
  .chip-badge {
    font-weight: 700;
    color: #38BDF8;
    flex-shrink: 0;
  }
  .chip-model {
    font-family: ui-monospace, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    text-align: left;
  }
  button.resume {
    background: rgba(16, 185, 129, 0.2);
    border-color: rgba(16, 185, 129, 0.5);
    color: #6EE7B7;
  }
  button.stop {
    background: rgba(239, 68, 68, 0.2);
    border-color: rgba(239, 68, 68, 0.55);
    color: #FCA5A5;
  }
</style>
</head>
<body>
  <div id="popover" class="popover">
    <div class="pop-head">
      <span id="popTitle" class="pop-title">SELECT AI MODEL</span>
      <span id="popTelemetry" class="pop-telemetry">unverified</span>
    </div>
    <div id="providerStrip" class="provider-strip"></div>
    <div id="tierRow" class="tier-row">
      <span class="tier-label">Google Tier</span>
      <div id="tierGroup" class="tier-group"></div>
    </div>
    <div class="search-wrap">
      <input id="modelSearch" class="search-input" type="text" placeholder="Filter live models..." />
    </div>
    <div id="modelList" class="model-list"></div>
    <div class="pop-foot">
      <button id="refreshBtn" type="button" class="foot-btn">↻ Refresh</button>
      <button id="modeBtn" type="button" class="foot-btn">Direct MCP</button>
      <button id="keysBtn" type="button" class="foot-btn">⚙ Keys</button>
    </div>
  </div>

  <div id="pill" class="pill" title="Double-click pill for persisted Hard Stop">
    <span id="dot" class="dot"></span>
    <span id="label" class="label">Idle · Ready</span>
    <button id="modelChip" type="button" class="model-chip" title="Switch active AI provider & model">
      <span id="chipBadge" class="chip-badge">[AI]</span>
      <span id="chipModel" class="chip-model">gemini-4-neon</span>
      <span>▾</span>
    </button>
    <button id="pauseBtn" type="button" class="ctrl">Pause</button>
    <button id="stopBtn" type="button" class="ctrl stop">Stop</button>
  </div>

  <script>
    var API = ${JSON.stringify(apiBase)};
    var current = {
      overlayState: 'idle',
      hardStopped: false,
      hostPausedByUser: false,
      humanIdleYielding: false,
      hostMode: 'direct',
      providers: null
    };
    var popoverOpen = false;
    var searchTerm = '';

    function clearNode(node) {
      while (node.firstChild) node.removeChild(node.firstChild);
    }

    function setExpanded(nextOpen) {
      popoverOpen = Boolean(nextOpen);
      var pop = document.getElementById('popover');
      if (popoverOpen) {
        pop.classList.add('open');
      } else {
        pop.classList.remove('open');
      }
      if (window.omnideskPill && typeof window.omnideskPill.setExpanded === 'function') {
        window.omnideskPill.setExpanded(popoverOpen);
      }
      if (popoverOpen) {
        renderPopover();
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

      modeBtn.textContent = current.hostMode === 'delegate' ? 'Mode: Worker' : 'Mode: Direct MCP';

      clearNode(strip);
      clearNode(tierGroup);
      clearNode(list);

      if (!current.providers || !prov) {
        popTitle.textContent = 'SELECT AI MODEL';
        popTelemetry.textContent = 'loading...';
        return;
      }

      popTitle.textContent = 'SELECT AI MODEL (' + prov.name.toUpperCase() + ')';
      popTelemetry.className = 'pop-telemetry';
      if (prov.status === 'verified') {
        popTelemetry.textContent = 'verified' + (prov.latencyMs != null ? ' · ' + prov.latencyMs + 'ms' : '');
      } else if (prov.status === 'rate_limited') {
        popTelemetry.classList.add('warn');
        popTelemetry.textContent = 'rate_limited';
      } else if (prov.status === 'invalid' || prov.status === 'offline') {
        popTelemetry.classList.add('err');
        popTelemetry.textContent = prov.status;
      } else {
        popTelemetry.classList.add('warn');
        popTelemetry.textContent = 'unverified';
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
        empty.style.color = '#94A3B8';
        empty.style.padding = '8px';
        empty.textContent = models.length === 0 ? 'No models fetched yet — click Refresh or Manage Keys.' : 'No matching models.';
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
            tg.className = 'tag ' + tag;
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
        label.textContent = 'Hard Stopped';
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
        label.textContent = 'Foreground';
        pauseBtn.textContent = 'Pause';
      } else if (current.overlayState === 'background') {
        pill.classList.add('background');
        dot.classList.add('amber');
        label.textContent = 'Background';
        pauseBtn.textContent = 'Pause';
      } else if (current.hostPausedByUser) {
        pill.classList.add('background');
        dot.classList.add('amber');
        label.textContent = 'Paused';
        pauseBtn.textContent = 'Resume';
        pauseBtn.classList.add('resume');
      } else {
        label.textContent = 'Idle';
        pauseBtn.textContent = 'Pause';
      }

      var prov = getActiveProviderItem();
      if (prov && current.providers) {
        var tierSuffix = prov.id === 'google'
          ? ' · ' + (current.providers.googleTierPreference === 'free' ? 'Free' : current.providers.googleTierPreference === 'billed' ? 'Billed' : 'Auto')
          : '';
        chipBadge.textContent = '[' + prov.badge + tierSuffix + ']';
        chipModel.textContent = current.providers.activeModel || prov.selectedModel || 'select model';
      }

      if (popoverOpen) {
        renderPopover();
      }
    }

    window.__setPillState = render;

    document.getElementById('modelChip').addEventListener('click', function() {
      setExpanded(!popoverOpen);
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

    document.getElementById('keysBtn').addEventListener('click', function() {
      setExpanded(false);
      if (window.omnideskPill && typeof window.omnideskPill.openProviderSettings === 'function') {
        window.omnideskPill.openProviderSettings();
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

    document.getElementById('pill').addEventListener('dblclick', function(ev) {
      var target = ev.target;
      while (target && target !== document.body) {
        if (target.tagName === 'BUTTON') return;
        target = target.parentElement;
      }
      fetch(API + '/api/arbiter/hard-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Double-clicked desktop Floating Status Pill' }),
      }).catch(function() {});
    });
  </script>
</body>
</html>`;
}

export function createDesktopOverlayController(
  port: number,
  options: DesktopOverlayOptions = {},
): DesktopOverlayController {
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.bounds;
  const workArea = display.workArea;

  // 1) Click-through frameless screen-edge glow overlay
  const edgeWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    hasShadow: false,
    show: false,
    title: 'OmniDesk Edge Glow',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  edgeWindow.setAlwaysOnTop(true, 'screen-saver');
  edgeWindow.setIgnoreMouseEvents(true, { forward: true });
  edgeWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildEdgeGlowHtml())}`);

  // 2) Always-on-top Floating Status Pill with expandable Quick-Switcher popover
  const pillWidth = 450;
  const collapsedHeight = 50;
  const expandedHeight = 440;

  const pillWindow = new BrowserWindow({
    x: workArea.x + workArea.width - pillWidth - 18,
    y: workArea.y + workArea.height - collapsedHeight - 18,
    width: pillWidth,
    height: collapsedHeight,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    hasShadow: false,
    show: true,
    title: 'OmniDesk Status Pill',
    webPreferences: {
      preload: path.join(__dirname, 'pill-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  pillWindow.setAlwaysOnTop(true, 'screen-saver');
  pillWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(buildFloatingPillHtml(port))}`);

  // Smoothly resize the frameless pill window upward while pinning its bottom edge
  const handlePillResize = (event: Electron.IpcMainEvent, expanded: boolean) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    const bounds = pillWindow.getBounds();
    const bottomEdge = bounds.y + bounds.height;
    const targetHeight = expanded ? expandedHeight : collapsedHeight;
    const nextY = Math.max(workArea.y + 8, bottomEdge - targetHeight);
    pillWindow.setBounds(
      {
        x: bounds.x,
        y: nextY,
        width: pillWidth,
        height: targetHeight,
      },
      true,
    );
  };

  const handleOpenSettings = (event: Electron.IpcMainEvent) => {
    if (pillWindow.isDestroyed() || event.sender !== pillWindow.webContents) return;
    options.onOpenProviderSettings?.();
  };

  ipcMain.on('omnidesk:pill-resize', handlePillResize);
  ipcMain.on('omnidesk:open-provider-settings', handleOpenSettings);

  let lastState: OverlaySyncState = {
    overlayState: 'idle',
    hardStopped: false,
    hostPausedByUser: false,
    humanIdleYielding: false,
    waitingMessage: null,
    hostMode: 'direct',
  };

  const applyToWindows = (state: OverlaySyncState) => {
    lastState = state;
    const edgeClass = state.hardStopped
      ? 'hard_stopped'
      : state.overlayState !== 'idle'
        ? state.overlayState
        : '';

    if (!edgeWindow.isDestroyed()) {
      if (edgeClass) {
        if (!edgeWindow.isVisible()) edgeWindow.showInactive();
        edgeWindow.webContents
          .executeJavaScript(`window.__setEdgeState && window.__setEdgeState(${JSON.stringify(edgeClass)});`)
          .catch(() => {});
      } else {
        edgeWindow.hide();
      }
    }

    if (!pillWindow.isDestroyed()) {
      pillWindow.webContents
        .executeJavaScript(`window.__setPillState && window.__setPillState(${JSON.stringify(state)});`)
        .catch(() => {});
    }
  };

  edgeWindow.webContents.once('did-finish-load', () => applyToWindows(lastState));
  pillWindow.webContents.once('did-finish-load', () => applyToWindows(lastState));

  return {
    update: applyToWindows,
    destroy: () => {
      ipcMain.removeListener('omnidesk:pill-resize', handlePillResize);
      ipcMain.removeListener('omnidesk:open-provider-settings', handleOpenSettings);
      if (!edgeWindow.isDestroyed()) edgeWindow.destroy();
      if (!pillWindow.isDestroyed()) pillWindow.destroy();
    },
  };
}
