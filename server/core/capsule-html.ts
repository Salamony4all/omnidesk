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
    --surface: rgba(255, 255, 255, 0.97);
    --surface-subtle: #F4F4F5;
    --surface-hover: #E4E4E7;
    --border: rgba(24, 24, 27, 0.11);
    --border-strong: rgba(24, 24, 27, 0.22);
    --text: #18181B;
    --text-muted: #71717A;
    --accent-bg: #18181B;
    --accent-text: #FFFFFF;
    --chip-bg: #F4F4F5;
    --chip-hover: #E4E4E7;
    --shadow: 0 10px 30px rgba(0, 0, 0, 0.13), 0 1px 4px rgba(0, 0, 0, 0.08);
    --danger-bg: rgba(239, 68, 68, 0.1);
    --danger-border: rgba(239, 68, 68, 0.28);
    --danger-text: #DC2626;
    --ok-bg: rgba(16, 185, 129, 0.12);
    --ok-border: rgba(16, 185, 129, 0.35);
    --ok-text: #059669;
    --ai-accent: #4F46E5;
    --ai-bg: rgba(79, 70, 229, 0.08);
    --ai-border: rgba(79, 70, 229, 0.24);
  }
  html.dark {
    --surface: rgba(15, 15, 18, 0.97);
    --surface-subtle: rgba(255, 255, 255, 0.06);
    --surface-hover: rgba(255, 255, 255, 0.12);
    --border: rgba(255, 255, 255, 0.11);
    --border-strong: rgba(255, 255, 255, 0.22);
    --text: #F4F4F5;
    --text-muted: #A1A1AA;
    --accent-bg: #F4F4F5;
    --accent-text: #09090B;
    --chip-bg: rgba(255, 255, 255, 0.07);
    --chip-hover: rgba(255, 255, 255, 0.13);
    --shadow: 0 14px 36px rgba(0, 0, 0, 0.56), 0 1px 4px rgba(0, 0, 0, 0.36);
    --danger-bg: rgba(239, 68, 68, 0.16);
    --danger-border: rgba(239, 68, 68, 0.38);
    --danger-text: #FCA5A5;
    --ok-bg: rgba(16, 185, 129, 0.18);
    --ok-border: rgba(16, 185, 129, 0.42);
    --ok-text: #6EE7B7;
    --ai-accent: #818CF8;
    --ai-bg: rgba(99, 102, 241, 0.14);
    --ai-border: rgba(129, 140, 248, 0.34);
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
  .stage.entering .pill {
    animation: capsuleEnter 240ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  @keyframes capsuleEnter {
    from { opacity: 0; transform: translateY(10px) scale(0.95); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }
  @keyframes panelReveal {
    from { opacity: 0; transform: translateY(8px) scale(0.985); }
    to { opacity: 1; transform: translateY(0) scale(1); }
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
    min-height: 0;
  }
  .popover.open {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    animation: panelReveal 200ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 9px 12px;
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    flex-shrink: 0;
  }
  .pop-title {
    font-weight: 600;
    color: var(--text);
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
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
    flex-shrink: 0;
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
    flex-shrink: 0;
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
  .search-wrap { padding: 4px 10px 6px; flex-shrink: 0; }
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
    flex: 1 1 auto;
    min-height: 0;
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
    flex-shrink: 0;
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
    transition: background 120ms ease;
  }
  .foot-btn:hover { background: var(--surface-hover); }
  .foot-btn.active {
    border-color: var(--accent-bg);
    background: var(--accent-bg);
    color: var(--accent-text);
  }

  /* Interactive Mini Chat Preview Drawer — strict flex layout so composer NEVER clips */
  .prompt-body {
    flex: 1 1 auto;
    min-height: 0;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow: hidden;
  }
  .chat-feed {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
    padding: 2px 4px 6px 2px;
    user-select: text;
  }
  .chat-feed::-webkit-scrollbar,
  .actions-list::-webkit-scrollbar,
  .model-list::-webkit-scrollbar {
    width: 5px;
  }
  .chat-feed::-webkit-scrollbar-thumb,
  .actions-list::-webkit-scrollbar-thumb,
  .model-list::-webkit-scrollbar-thumb {
    background: var(--border-strong);
    border-radius: 9999px;
  }
  .chat-empty {
    font-size: 12px;
    color: var(--text-muted);
    padding: 20px 8px;
    text-align: center;
    line-height: 1.5;
  }
  .chat-msg {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    line-height: 1.48;
    word-break: break-word;
  }
  .chat-msg.user { align-items: flex-end; }
  .chat-msg.assistant { align-items: flex-start; }
  .chat-speaker {
    font-size: 10px;
    font-weight: 600;
    color: var(--text-muted);
    padding: 0 4px;
  }
  .chat-bubble {
    white-space: pre-wrap;
    word-break: break-word;
  }
  .chat-msg.user .chat-bubble {
    background: var(--surface-subtle);
    color: var(--text);
    padding: 7px 11px;
    border-radius: 13px;
    max-width: 90%;
    border: 1px solid var(--border);
  }
  .chat-msg.assistant .chat-bubble {
    color: var(--text);
    padding: 2px 4px;
    max-width: 100%;
  }
  .chat-att-badge {
    font-size: 10px;
    font-family: ui-monospace, Consolas, monospace;
    color: var(--ai-accent);
    padding: 0 4px;
  }
  .chat-thinking {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 11.5px;
    color: var(--text-muted);
    padding: 4px 2px;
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

  /* Multi-line Capsule Composer with Screenshot Upload & Bullet Support */
  .composer-box {
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    border: 1px solid var(--border-strong);
    background: var(--surface-subtle);
    border-radius: 12px;
    padding: 7px 8px 6px 10px;
  }
  .composer-box:focus-within {
    border-color: var(--accent-bg);
  }
  .att-strip {
    display: none;
    flex-wrap: wrap;
    gap: 6px;
  }
  .att-strip.has-items { display: flex; }
  .att-thumb {
    position: relative;
    width: 44px;
    height: 36px;
    border-radius: 7px;
    overflow: hidden;
    border: 1px solid var(--border-strong);
    background: var(--surface);
  }
  .att-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .att-remove {
    position: absolute;
    top: 1px;
    right: 1px;
    width: 15px;
    height: 15px;
    border: none;
    border-radius: 9999px;
    background: rgba(9, 9, 11, 0.78);
    color: #fff;
    font-size: 10px;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .prompt-input {
    width: 100%;
    min-height: 22px;
    max-height: 82px;
    resize: none;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 12px;
    line-height: 1.42;
    outline: none;
    user-select: text;
    padding: 0;
    font-family: inherit;
  }
  .composer-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .composer-tools {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .tool-icon-btn {
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 600;
    height: 24px;
    padding: 0 7px;
    border-radius: 6px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: background 120ms ease, color 120ms ease;
  }
  .tool-icon-btn:hover {
    background: var(--surface-hover);
    color: var(--text);
  }
  .composer-hint {
    font-size: 10px;
    color: var(--text-muted);
    opacity: 0.75;
  }
  .prompt-send {
    border: none;
    background: var(--accent-bg);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 600;
    padding: 4px 11px;
    border-radius: 8px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .prompt-send.stop-mode {
    background: var(--danger-text);
    color: #FFFFFF;
  }
  .prompt-send:disabled { opacity: 0.4; cursor: default; }

  /* Smooth Sequential Live Action Stream + Separate AI Cursor Indicator */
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
    min-height: 0;
  }
  .actions-tray.open {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    animation: panelReveal 200ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .actions-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 11px;
    border-bottom: 1px solid var(--border);
    font-size: 11px;
    flex-shrink: 0;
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
  .ai-cursor-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 11px;
    background: var(--ai-bg);
    border-bottom: 1px solid var(--ai-border);
    font-size: 10.5px;
    flex-shrink: 0;
  }
  .ai-cursor-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--text);
    font-weight: 500;
  }
  .ai-cursor-icon {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
  }
  .ai-cursor-meta {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10px;
    color: var(--ai-accent);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .actions-list {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px 8px;
    overflow-y: auto;
  }
  .action-row {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 5px 7px;
    border-radius: 8px;
    font-size: 11.5px;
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
    width: 16px;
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
    .popover.open, .actions-tray.open, .action-row, .act-spinner, .throbber, .action-ticker.tick-flash, .think-dot, .stage.entering .pill, .pill.foreground, .pill.waiting, .pill:not(.compact) > :not(#dragZone) {
      animation: none;
    }
  }

  /* Main Sleek Always-on-Top Capsule */
  .pill {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    width: 100%;
    max-width: 800px;
    margin: 0 auto;
    height: 42px;
    padding: 4px 6px 4px 12px;
    border-radius: 9999px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 11.5px;
    box-shadow: var(--shadow);
    overflow: hidden;
    -webkit-app-region: no-drag;
    transition:
      max-width 220ms cubic-bezier(0.22, 1, 0.36, 1),
      padding 200ms cubic-bezier(0.22, 1, 0.36, 1),
      border-color 280ms ease,
      box-shadow 280ms ease,
      background-color 220ms ease,
      transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes pillSubtleGlow {
    0%, 100% {
      box-shadow: var(--shadow), 0 0 0 1px rgba(56, 189, 248, 0.16), 0 0 14px rgba(56, 189, 248, 0.12);
    }
    50% {
      box-shadow: var(--shadow), 0 0 0 2px rgba(56, 189, 248, 0.22), 0 0 22px rgba(56, 189, 248, 0.19);
    }
  }
  @keyframes pillCtrlReveal {
    from { opacity: 0; transform: translateX(-3px); }
    to { opacity: 1; transform: translateX(0); }
  }
  .pill.waiting {
    border-color: rgba(56, 189, 248, 0.42);
    animation: pillSubtleGlow 3.6s ease-in-out infinite;
  }
  .pill.foreground {
    border-color: rgba(56, 189, 248, 0.48);
    animation: pillSubtleGlow 3.6s ease-in-out infinite;
  }
  .pill.background {
    border-color: rgba(56, 189, 248, 0.30);
    box-shadow: var(--shadow), 0 0 0 1px rgba(56, 189, 248, 0.12), 0 0 12px rgba(56, 189, 248, 0.09);
  }
  .pill.hard-stopped {
    border-color: rgba(239, 68, 68, 0.45);
    box-shadow: var(--shadow), 0 0 0 1px rgba(239, 68, 68, 0.16), 0 0 12px rgba(239, 68, 68, 0.10);
  }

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
  .dot.teal { background: #14B8A6; }
  .dot.red { background: #EF4444; }
  .target-chip {
    -webkit-app-region: no-drag;
    height: 24px;
    padding: 0 8px;
    border-radius: 9999px;
    border: 1px solid var(--border);
    background: var(--surface-subtle);
    color: var(--text-muted);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.03em;
    cursor: pointer;
    flex-shrink: 0;
  }
  .target-chip.phone {
    border-color: rgba(20, 184, 166, 0.55);
    background: rgba(20, 184, 166, 0.14);
    color: #0F766E;
  }
  html.dark .target-chip.phone {
    color: #5EEAD4;
  }
  .throbber {
    display: none;
    width: 12px;
    height: 12px;
    border-radius: 9999px;
    border: 2px solid rgba(56, 189, 248, 0.24);
    border-top-color: #0284C7;
    animation: spin 760ms linear infinite;
    flex-shrink: 0;
  }
  html.dark .throbber {
    border-color: rgba(56, 189, 248, 0.22);
    border-top-color: #38BDF8;
  }
  .pill.executing .dot { display: none; }
  .pill.executing .throbber { display: inline-block; }
  .label {
    font-weight: 600;
    font-size: 11.5px;
    white-space: nowrap;
    max-width: 78px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .action-ticker {
    display: none;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text);
    white-space: nowrap;
    max-width: 224px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .action-ticker-step {
    display: none;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    flex-shrink: 0;
  }
  @keyframes tickerFade {
    from { opacity: 0.35; transform: translateY(2px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .action-ticker.tick-flash {
    animation: tickerFade 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .divider {
    width: 1px;
    height: 16px;
    background: var(--border);
    flex-shrink: 0;
  }
  /* Compact (idle or active throbber) representation: tiny unobtrusive pill; expands smoothly on hover. */
  .pill.compact {
    max-width: 170px;
    width: fit-content;
    padding: 4px 14px;
    justify-content: center;
  }
  .pill.compact.executing {
    max-width: 316px;
    padding: 4px 14px 4px 11px;
  }
  .pill.compact.executing .label { display: none; }
  .pill.compact.executing .action-ticker { display: inline-block; }
  .pill.compact.executing .action-ticker-step.has-steps { display: inline-block; }
  .pill.compact > :not(#dragZone) { display: none !important; }
  .pill:not(.compact) > :not(#dragZone) {
    transition: opacity 110ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
    animation: pillCtrlReveal 190ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .pill.collapsing > :not(#dragZone) {
    opacity: 0;
    transform: translateX(-3px);
    pointer-events: none;
  }
  .pill.compact .drag-zone { -webkit-app-region: no-drag; cursor: pointer; padding-right: 0; }
  .pill.compact .label { max-width: 110px; }
  .policy-select {
    -webkit-app-region: no-drag;
    height: 28px;
    padding: 0 7px;
    border: 1px solid transparent;
    border-radius: 9999px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    outline: none;
    flex-shrink: 0;
    transition: background 120ms ease, border-color 120ms ease;
  }
  .policy-select:hover, .policy-select:focus {
    background: var(--surface-hover);
    border-color: var(--border);
  }
  .policy-select option {
    background: var(--surface);
    color: var(--text);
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
    <!-- Live Sequential Action Stream Tray with Separate AI Cursor Status -->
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
      <div id="aiCursorStrip" class="ai-cursor-strip">
        <span class="ai-cursor-left">
          <svg class="ai-cursor-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M4.2 2.8L19.8 11.4L12.8 13.5L10.2 20.6L4.2 2.8Z" fill="#4F46E5" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round"/>
          </svg>
          <span id="aiCursorStatusText">AI Controller Cursor · Your mouse stays free</span>
        </span>
        <span id="aiCursorMeta" class="ai-cursor-meta">co-support</span>
      </div>
      <div id="actionsList" class="actions-list"></div>
    </div>

    <!-- Interactive Hover / Pinned Mini Chat Preview (Zero-Clipping Flex Layout) -->
    <div id="promptPopover" class="popover">
      <div class="pop-head">
        <span class="pop-title">Chat Preview</span>
        <div class="foot-group">
          <button id="pinPromptBtn" type="button" class="foot-btn" title="Pin chat preview open">Pin</button>
          <button id="expandFromChatBtn" type="button" class="foot-btn" title="Open full console">Console ↗</button>
          <button id="closePromptBtn" type="button" class="foot-btn" aria-label="Close chat preview">×</button>
        </div>
      </div>
      <div class="prompt-body">
        <div id="chatFeed" class="chat-feed">
          <div class="chat-empty">Describe a task for OmniDesk. Screen sharing is optional.</div>
        </div>
        <form id="promptForm" class="composer-box">
          <div id="attStrip" class="att-strip"></div>
          <textarea
            id="promptInput"
            class="prompt-input"
            rows="1"
            placeholder="Ask OmniDesk anything... (Shift+Enter for new line)"
          ></textarea>
          <div class="composer-bar">
            <div class="composer-tools">
              <input id="capsuleFileInput" type="file" accept="image/*" multiple style="display:none" />
              <button id="attachImgBtn" type="button" class="tool-icon-btn" title="Attach screenshot or image">+ Image</button>
              <button id="bulletBtn" type="button" class="tool-icon-btn" title="Toggle bullet list">• List</button>
              <span class="composer-hint">Shift+↵</span>
            </div>
            <button id="promptSendBtn" type="submit" class="prompt-send">Send</button>
          </div>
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
    <div id="pill" class="pill compact" title="Hover to expand controls · Drag left edge to move · Double-click status for Hard Stop">
      <div id="dragZone" class="drag-zone">
        <span id="dot" class="dot"></span>
        <span id="throbber" class="throbber" aria-hidden="true"></span>
        <span id="label" class="label">Ready</span>
        <span id="actionTicker" class="action-ticker"></span>
        <span id="actionTickerStep" class="action-ticker-step"></span>
      </div>
      <span class="divider"></span>
      <button id="targetChip" type="button" class="target-chip" title="Toggle active device (PC / Phone)">PC</button>
      <button id="modelChip" type="button" class="model-chip" title="Switch provider or model">
        <span id="chipBadge" class="chip-badge">AI</span>
        <span id="chipModel" class="chip-model">Model</span>
        <span>▾</span>
      </button>
      <button id="promptBtn" type="button" class="ctrl icon-only" title="Chat preview & prompt">⌘</button>
      <button id="stepsBtn" type="button" class="ctrl" style="display:none" title="View live action steps">Steps</button>
      <span id="controlOwner" style="max-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>
      <select id="policySelect" class="policy-select" aria-label="Automation safety policy" title="Automation safety policy">
        <option value="full">Full access</option>
        <option value="confirm_risky">Confirm risky</option>
        <option value="guide">Guide only</option>
        <option value="dry_run">Dry run</option>
        <option value="read_only">Read only</option>
      </select>
      <button id="screenToggle" type="button" class="ctrl" disabled>Screen off</button>
      <button id="voiceToggle" type="button" class="ctrl" disabled>Voice off</button>
      <button id="muteToggle" type="button" class="ctrl" title="Unmute AI voice output (listening and control remain active)" aria-pressed="true">AI muted</button>
      <button id="pauseBtn" type="button" class="ctrl">Pause</button>
      <button id="stopBtn" type="button" class="ctrl stop">Stop</button>
      <button id="openBtn" type="button" class="ctrl icon-only" title="Open OmniDesk Console">↗</button>
      <button id="hideBtn" type="button" class="ctrl icon-only" title="Hide capsule to system tray">×</button>
    </div>
  </div>

  <script>
    var API = '';
    if (window.BroadcastChannel) {
      var controls = new BroadcastChannel('omni-desktop-controls');
      var setupShown = false;
      controls.onmessage = function(event) {
        var state = event.data;
        if (!state || typeof state !== 'object') return;
        var owner = document.getElementById('controlOwner');
        if (owner) {
          owner.textContent = state.owner || '';
          owner.title = (state.owner || '') + (state.policy ? ' · ' + state.policy : '');
        }
        var polSel = document.getElementById('policySelect');
        if (polSel && state.policyValue && polSel.value !== state.policyValue && document.activeElement !== polSel) {
          polSel.value = state.policyValue;
        }
        ['voice','screen'].forEach(function(key) {
          var btn = document.getElementById(key + 'Toggle');
          if (!btn) return;
          var name = key === 'voice' ? 'Voice' : 'Screen';
          btn.textContent = name + (state[key + 'Pending'] ? '…' : state[key] ? ' on' : ' off');
          btn.disabled = !state[key] && (key === 'voice' ? state.blockVoice : state.blockScreen);
          btn.setAttribute('aria-pressed', String(Boolean(state[key])));
          btn.classList.toggle('resume', Boolean(state[key]));
          btn.title = key === 'screen' && state.observing ? 'View only · Stop sharing' :
            (state[key] ? 'Stop Live ' : 'Start Live ') + name;
        });
        var muteBtn = document.getElementById('muteToggle');
        if (muteBtn && typeof state.outputMuted === 'boolean') {
          muteBtn.textContent = state.outputMuted ? 'AI muted' : 'AI voice';
          muteBtn.setAttribute('aria-pressed', String(state.outputMuted));
          muteBtn.classList.toggle('stop', state.outputMuted);
          muteBtn.title = state.outputMuted
            ? 'Unmute AI voice output (listening and control remain active)'
            : 'Mute AI voice output (keeps listening and control active)';
        }
        if (state.setup && !setupShown && window.omnideskPill && window.omnideskPill.openConsole) {
          window.omnideskPill.openConsole();
        }
        setupShown = Boolean(state.setup);
      };
      ['voice','screen'].forEach(function(key) {
        var btn = document.getElementById(key + 'Toggle');
        if (btn) btn.onclick = function() { controls.postMessage(key); };
      });
      var muteToggleBtn = document.getElementById('muteToggle');
      if (muteToggleBtn) {
        muteToggleBtn.onclick = function() { controls.postMessage('output_mute'); };
      }
      controls.postMessage('sync');
    }
    var current = {
      overlayState: 'idle',
      hardStopped: false,
      hostPausedByUser: false,
      humanIdleYielding: false,
      hostMode: 'direct',
      chatBusy: false,
      coSupportCursor: true,
      lastAiCursor: null,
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
    var pendingAttachments = [];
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

    function autoGrowTextarea() {
      var inp = document.getElementById('promptInput');
      if (!inp) return;
      inp.style.height = '22px';
      var nextH = Math.min(82, Math.max(22, inp.scrollHeight));
      inp.style.height = nextH + 'px';
    }

    function renderAttachments() {
      var strip = document.getElementById('attStrip');
      if (!strip) return;
      clearNode(strip);
      strip.classList.toggle('has-items', pendingAttachments.length > 0);
      pendingAttachments.forEach(function(att, idx) {
        var card = document.createElement('div');
        card.className = 'att-thumb';
        var img = document.createElement('img');
        img.src = att.dataUrl;
        img.alt = att.name || 'screenshot';
        card.appendChild(img);
        var rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'att-remove';
        rm.textContent = '×';
        rm.title = 'Remove image';
        rm.addEventListener('click', function() {
          pendingAttachments.splice(idx, 1);
          renderAttachments();
        });
        card.appendChild(rm);
        strip.appendChild(card);
      });
    }

    function addImageFiles(files) {
      if (!files || !files.length) return;
      for (var i = 0; i < files.length && pendingAttachments.length < 4; i++) {
        var file = files[i];
        if (!file || !file.type || file.type.indexOf('image/') !== 0) continue;
        (function(f) {
          var reader = new FileReader();
          reader.onload = function() {
            if (typeof reader.result === 'string' && pendingAttachments.length < 4) {
              pendingAttachments.push({
                id: 'cap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                name: f.name || 'screenshot.png',
                mimeType: f.type,
                dataUrl: reader.result
              });
              renderAttachments();
            }
          };
          reader.readAsDataURL(f);
        })(file);
      }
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

      var msgs = Array.isArray(current.recentMessages)
        ? current.recentMessages.filter(function(m) { return m.role !== 'system'; })
        : [];
      var busy = Boolean(localSending || current.chatBusy);

      if (msgs.length === 0 && !busy) {
        var empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = 'Ask anything or paste a screenshot — OmniDesk responds directly.';
        feed.appendChild(empty);
      } else {
        msgs.forEach(function(m) {
          var row = document.createElement('div');
          var roleClass = m.role === 'user' ? 'user' : 'assistant';
          row.className = 'chat-msg ' + roleClass;

          var sp = document.createElement('span');
          sp.className = 'chat-speaker';
          sp.textContent = roleClass === 'user' ? 'You' : 'OmniDesk';
          row.appendChild(sp);

          var bubble = document.createElement('div');
          bubble.className = 'chat-bubble';
          bubble.textContent = m.text || '';
          row.appendChild(bubble);

          if (m.attachmentCount && m.attachmentCount > 0) {
            var attNote = document.createElement('span');
            attNote.className = 'chat-att-badge';
            attNote.textContent = m.attachmentCount === 1 ? '1 screenshot attached' : m.attachmentCount + ' screenshots attached';
            row.appendChild(attNote);
          }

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
      var cursorStatus = document.getElementById('aiCursorStatusText');
      var cursorMeta = document.getElementById('aiCursorMeta');
      if (!list) return;
      clearNode(list);

      var acts = Array.isArray(current.recentActions) ? current.recentActions.slice(-7) : [];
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
      if (cursorStatus && cursorMeta) {
        if (current.humanIdleYielding) {
          cursorStatus.textContent = 'AI Cursor paused · Waiting for your mouse';
          cursorMeta.textContent = 'yielding';
        } else if (current.lastAiCursor && typeof current.lastAiCursor.x === 'number') {
          cursorStatus.textContent = 'AI Cursor: ' + (current.lastAiCursor.label || current.lastAiCursor.action || 'Acting');
          cursorMeta.textContent = '(' + Math.round(current.lastAiCursor.x) + ', ' + Math.round(current.lastAiCursor.y) + ') · free';
        } else {
          cursorStatus.textContent = current.coSupportCursor !== false
            ? 'AI Controller Cursor · Your mouse stays free'
            : 'Desktop automation active';
          cursorMeta.textContent = current.coSupportCursor !== false ? 'separate' : 'direct';
        }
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
      if (nextPanel !== 'none') {
        cancelCompactCollapse();
        setCompact(false);
      } else if (!hovering && !policyInteracting) {
        scheduleCompactCollapse(280);
      }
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
      var sBtn = document.getElementById('stepsBtn');

      mPop.classList.toggle('open', openPanel === 'models');
      pPop.classList.toggle('open', openPanel === 'prompt');
      if (aTray) aTray.classList.toggle('open', openPanel === 'actions');
      chip.classList.toggle('open', openPanel === 'models');
      pBtn.classList.toggle('active', openPanel === 'prompt');
      if (sBtn) sBtn.classList.toggle('active', openPanel === 'actions');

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

      pill.className = isCompact ? 'pill compact' : (compactFadeTimer ? 'pill collapsing' : 'pill');
      dot.className = 'dot';
      pauseBtn.className = 'ctrl';

      var targetChipEl = document.getElementById('targetChip');
      var targetDev = current.targetDevice === 'phone' ? 'phone' : 'pc';
      if (targetChipEl) {
        targetChipEl.textContent = targetDev === 'phone' ? 'PHONE' : 'PC';
        targetChipEl.classList.toggle('phone', targetDev === 'phone');
        targetChipEl.title = targetDev === 'phone'
          ? (current.phoneReady ? 'Active: Android Phone (tap to switch to PC)' : 'Active: Phone (open OmniDesk Phone / enable Accessibility)')
          : 'Active: Windows PC (tap to switch to Phone)';
      }

      if (current.hardStopped) {
        pill.classList.add('hard-stopped');
        dot.classList.add('red');
        label.textContent = 'Stopped';
        pauseBtn.classList.add('resume');
      } else if (current.overlayState === 'waiting_for_user') {
        pill.classList.add('waiting');
        dot.classList.add('blue');
        label.textContent = 'Waiting';
      } else if (current.humanIdleYielding) {
        pill.classList.add('foreground');
        dot.classList.add('blue');
        label.textContent = 'Yielding';
      } else if (current.overlayState === 'foreground') {
        pill.classList.add('foreground');
        dot.classList.add(targetDev === 'phone' && current.phoneBusy ? 'teal' : 'blue');
        label.textContent = current.phoneBusy && targetDev === 'phone' ? 'Phone' : 'Active';
      } else if (current.phoneBusy && current.overlayState === 'idle' && !current.chatBusy) {
        pill.classList.add('background');
        dot.classList.add('teal');
        label.textContent = 'Phone';
      } else if (current.overlayState === 'background' || current.chatBusy || current.isInAction) {
        pill.classList.add('background');
        dot.classList.add(current.phoneBusy && !current.chatBusy ? 'teal' : 'blue');
        label.textContent = current.phoneBusy && !current.chatBusy ? 'Phone' : 'Working';
      } else if (current.hostPausedByUser) {
        pill.classList.add('background');
        dot.classList.add('amber');
        label.textContent = 'Host paused';
        pauseBtn.classList.add('resume');
      } else {
        label.textContent = 'Ready';
      }

      pauseBtn.textContent = current.hardStopped ? 'Resume' : current.hostPausedByUser ? 'Resume host' : 'Pause host';
      var polEl = document.getElementById('policySelect');
      if (polEl && current.safetyPolicy && polEl.value !== current.safetyPolicy && document.activeElement !== polEl) {
        polEl.value = current.safetyPolicy;
      }
      var prov = getActiveProviderItem();
      if (label.textContent === 'Ready' && (!prov || prov.status !== 'verified' || !prov.selectedModel)) {
        label.textContent = 'Setup';
        dot.classList.add('amber');
      }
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

      // Compute live execution state & compact action stream ticker
      var acts = Array.isArray(current.recentActions) ? current.recentActions : [];
      var hasRunningAction = acts.some(function(a) { return a.status === 'running'; });
      var isExecuting =
        !current.hardStopped &&
        (current.overlayState === 'foreground' ||
          current.overlayState === 'background' ||
          Boolean(current.chatBusy) ||
          Boolean(current.isInAction) ||
          hasRunningAction);

      if (isExecuting) {
        pill.classList.add('executing');
      }

      var tickerEl = document.getElementById('actionTicker');
      var tickerStepEl = document.getElementById('actionTickerStep');
      if (tickerEl) {
        var latestRunning = null;
        for (var ai = acts.length - 1; ai >= 0; ai--) {
          if (acts[ai].status === 'running') { latestRunning = acts[ai]; break; }
        }
        var latestAct = latestRunning || (acts.length > 0 ? acts[acts.length - 1] : null);
        var nextTickerText = '';
        if (current.humanIdleYielding) {
          nextTickerText = 'Yielding to mouse…';
        } else if (current.overlayState === 'waiting_for_user') {
          nextTickerText = current.waitingMessage || 'Waiting for you…';
        } else if (latestAct && (latestAct.label || latestAct.toolName)) {
          var rawTick = latestAct.label || latestAct.toolName;
          var devPrefix = latestAct.device === 'phone' ? 'Phone · ' : (targetDev === 'phone' ? 'PC · ' : '');
          nextTickerText = devPrefix + rawTick;
        } else if (isExecuting) {
          nextTickerText = current.phoneBusy ? 'Phone working…' : 'Working…';
        }
        if (tickerEl.textContent !== nextTickerText) {
          tickerEl.textContent = nextTickerText;
          tickerEl.title = nextTickerText;
          tickerEl.classList.remove('tick-flash');
          void tickerEl.offsetWidth;
          tickerEl.classList.add('tick-flash');
        }
      }
      if (tickerStepEl) {
        if (isExecuting && acts.length > 0) {
          tickerStepEl.textContent = '#' + acts.length;
          tickerStepEl.classList.add('has-steps');
        } else {
          tickerStepEl.textContent = '';
          tickerStepEl.classList.remove('has-steps');
        }
      }
      var stepsBtn = document.getElementById('stepsBtn');
      if (stepsBtn) {
        stepsBtn.style.display = acts.length > 0 ? '' : 'none';
        stepsBtn.textContent = isExecuting ? acts.length + ' live' : acts.length + (acts.length === 1 ? ' step' : ' steps');
      }

      // Keep the floating capsule unobtrusive while in action:
      // NEVER auto-open the large actions drawer when unhovered — stream directly inside the small throbber pill.
      var desiredCompactWidth = isExecuting ? 316 : 190;
      if (isCompact && desiredCompactWidth !== lastCompactWidth) {
        lastCompactWidth = desiredCompactWidth;
        if (window.omnideskPill && window.omnideskPill.setCompact) {
          window.omnideskPill.setCompact(true, desiredCompactWidth);
        }
      }

      if (isExecuting) {
        if (actionsIdleTimer) { clearTimeout(actionsIdleTimer); actionsIdleTimer = null; }
        if (openPanel === 'actions') {
          renderActionStream();
        }
      } else {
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

    var stageEl = document.getElementById('stage') || document.querySelector('.stage');
    window.__setExpandDirection = function(dir) {
      if (stageEl) {
        stageEl.classList.toggle('expand-down', dir === 'down');
      }
    };
    window.__setExpandDirection('down');
    var pillEl = document.getElementById('pill');
    var hovering = false;
    var isCompact = true;
    var lastCompactWidth = 190;
    var policyInteracting = false;
    var compactDelayTimer = null;
    var compactFadeTimer = null;

    function getCompactWidthForState() {
      return pillEl && pillEl.classList.contains('executing') ? 316 : 190;
    }

    function cancelCompactCollapse() {
      if (compactDelayTimer) { clearTimeout(compactDelayTimer); compactDelayTimer = null; }
      if (compactFadeTimer) { clearTimeout(compactFadeTimer); compactFadeTimer = null; }
      if (pillEl) pillEl.classList.remove('collapsing');
    }

    function canCollapseToSmall() {
      if (isCompact || hovering || openPanel !== 'none' || policyInteracting) return false;
      var ae = document.activeElement;
      if (ae && (ae.id === 'policySelect' || ae.id === 'promptInput' || ae.id === 'modelSearch')) return false;
      return true;
    }

    function setCompact(c) {
      if (!c) cancelCompactCollapse();
      var targetCompactWidth = getCompactWidthForState();
      if (c === isCompact) {
        if (c && targetCompactWidth !== lastCompactWidth) {
          lastCompactWidth = targetCompactWidth;
          if (window.omnideskPill && window.omnideskPill.setCompact) {
            window.omnideskPill.setCompact(true, targetCompactWidth);
          }
        }
        return;
      }
      isCompact = c;
      pillEl.classList.remove('collapsing');
      pillEl.classList.toggle('compact', c);
      if (c) lastCompactWidth = targetCompactWidth;
      if (window.omnideskPill && window.omnideskPill.setCompact) {
        window.omnideskPill.setCompact(c, c ? targetCompactWidth : undefined);
      }
    }

    function scheduleCompactCollapse(delayMs) {
      cancelCompactCollapse();
      if (!canCollapseToSmall()) return;
      compactDelayTimer = setTimeout(function() {
        compactDelayTimer = null;
        if (!canCollapseToSmall()) return;
        pillEl.classList.add('collapsing');
        compactFadeTimer = setTimeout(function() {
          compactFadeTimer = null;
          if (!canCollapseToSmall()) {
            pillEl.classList.remove('collapsing');
            return;
          }
          setCompact(true);
        }, 105);
      }, typeof delayMs === 'number' ? delayMs : 320);
    }

    pillEl.addEventListener('mouseenter', function() {
      hovering = true;
      cancelCompactCollapse();
      setCompact(false);
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
    });
    stageEl.addEventListener('mouseenter', function() {
      if (!isCompact || openPanel !== 'none') {
        hovering = true;
        cancelCompactCollapse();
        if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
      }
    });
    pillEl.addEventListener('mouseleave', function() {
      if (openPanel === 'none' && !policyInteracting) {
        hovering = false;
        scheduleCompactCollapse(320);
      }
    });
    stageEl.addEventListener('mouseleave', function() {
      hovering = false;
      if (hoverOpenTimer) { clearTimeout(hoverOpenTimer); hoverOpenTimer = null; }
      if (openPanel === 'prompt' && !promptPinned && !localSending && !current.chatBusy) {
        var inp = document.getElementById('promptInput');
        if (!inp || (document.activeElement !== inp && (inp.value || '').trim().length === 0 && pendingAttachments.length === 0)) {
          hoverCloseTimer = setTimeout(function() {
            if (openPanel === 'prompt' && !promptPinned && !localSending && !current.chatBusy) {
              setPanel('none');
            }
          }, 300);
        }
        return;
      }
      scheduleCompactCollapse(320);
    });
    stageEl.addEventListener('focusin', function() {
      cancelCompactCollapse();
      setCompact(false);
    });
    stageEl.addEventListener('focusout', function() {
      setTimeout(function() {
        if (!hovering && !policyInteracting) scheduleCompactCollapse(340);
      }, 30);
    });
    var policySel = document.getElementById('policySelect');
    if (policySel) {
      policySel.addEventListener('mousedown', function() {
        policyInteracting = true;
        cancelCompactCollapse();
      });
      policySel.addEventListener('focus', function() {
        policyInteracting = true;
        cancelCompactCollapse();
      });
      policySel.addEventListener('blur', function() {
        policyInteracting = false;
        if (!hovering) scheduleCompactCollapse(340);
      });
      policySel.addEventListener('change', function() {
        var nextPolicy = policySel.value;
        current.safetyPolicy = nextPolicy;
        policyInteracting = false;
        fetch(API + '/api/settings', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ safetyPolicy: nextPolicy }),
        }).catch(function() {});
        if (!hovering) scheduleCompactCollapse(420);
      });
    }
    window.__animateCapsuleEnter = function() {
      if (!stageEl) return;
      stageEl.classList.remove('entering');
      void stageEl.offsetWidth;
      stageEl.classList.add('entering');
      setTimeout(function() {
        stageEl.classList.remove('entering');
      }, 280);
    };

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

    var stepsBtnEl = document.getElementById('stepsBtn');
    if (stepsBtnEl) {
      stepsBtnEl.addEventListener('click', function() {
        setPanel(openPanel === 'actions' ? 'none' : 'actions');
      });
    }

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

    // Multi-line textarea: Enter sends, Shift+Enter inserts newline + auto-continues bullets/numbers
    var promptInputEl = document.getElementById('promptInput');
    promptInputEl.addEventListener('input', autoGrowTextarea);
    promptInputEl.addEventListener('paste', function(ev) {
      if (!ev.clipboardData || !ev.clipboardData.items) return;
      var imgs = [];
      for (var i = 0; i < ev.clipboardData.items.length; i++) {
        var item = ev.clipboardData.items[i];
        if (item.type && item.type.indexOf('image/') === 0) {
          var f = item.getAsFile();
          if (f) imgs.push(f);
        }
      }
      if (imgs.length > 0) {
        ev.preventDefault();
        addImageFiles(imgs);
      }
    });
    promptInputEl.addEventListener('keydown', function(ev) {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        document.getElementById('promptForm').dispatchEvent(new Event('submit', { cancelable: true }));
        return;
      }
      if (ev.key === 'Enter' && ev.shiftKey) {
        ev.preventDefault();
        var val = promptInputEl.value;
        var s = promptInputEl.selectionStart || 0;
        var e = promptInputEl.selectionEnd || 0;
        var before = val.slice(0, s);
        var after = val.slice(e);
        var lineStart = before.lastIndexOf('\\n') + 1;
        var curLine = before.slice(lineStart);
        var ins = '\\n';
        var emptyMatch = curLine.match(/^(\\s*)(?:[-*•]|\\d+\\.)\\s*$/);
        if (emptyMatch && curLine.trim().length > 0) {
          promptInputEl.value = before.slice(0, lineStart) + after;
          promptInputEl.selectionStart = promptInputEl.selectionEnd = lineStart;
          autoGrowTextarea();
          return;
        }
        var numM = curLine.match(/^(\\s*)(\\d+)\\.\\s+/);
        var bulM = curLine.match(/^(\\s*)([-*•])\\s+/);
        if (numM) {
          ins = '\\n' + numM[1] + (Number(numM[2]) + 1) + '. ';
        } else if (bulM) {
          ins = '\\n' + bulM[1] + bulM[2] + ' ';
        }
        promptInputEl.value = before + ins + after;
        var pos = before.length + ins.length;
        promptInputEl.selectionStart = promptInputEl.selectionEnd = pos;
        autoGrowTextarea();
      }
    });

    document.getElementById('attachImgBtn').addEventListener('click', function() {
      var fi = document.getElementById('capsuleFileInput');
      if (fi) fi.click();
    });
    document.getElementById('capsuleFileInput').addEventListener('change', function(ev) {
      addImageFiles(ev.target.files);
      ev.target.value = '';
    });
    document.getElementById('bulletBtn').addEventListener('click', function() {
      var val = promptInputEl.value;
      var s = promptInputEl.selectionStart || 0;
      var e = promptInputEl.selectionEnd || 0;
      if (!val) {
        promptInputEl.value = '- ';
        promptInputEl.selectionStart = promptInputEl.selectionEnd = 2;
      } else {
        var bStart = val.lastIndexOf('\\n', Math.max(0, s - 1)) + 1;
        var nextNl = val.indexOf('\\n', e);
        var bEnd = nextNl === -1 ? val.length : nextNl;
        var lines = val.slice(bStart, bEnd).split('\\n');
        var allBul = lines.every(function(l) { return /^\\s*[-*•]\\s/.test(l); });
        var rep = lines.map(function(l) {
          return allBul ? l.replace(/^(\\s*)[-*•]\\s+/, '$1') : (/^\\s*[-*•]\\s/.test(l) ? l : '- ' + l);
        }).join('\\n');
        promptInputEl.value = val.slice(0, bStart) + rep + val.slice(bEnd);
        promptInputEl.selectionStart = promptInputEl.selectionEnd = bStart + rep.length;
      }
      promptInputEl.focus();
      autoGrowTextarea();
    });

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
      var text = (promptInputEl.value || '').trim();
      var atts = pendingAttachments.slice();
      if (!text && atts.length === 0) return;
      promptInputEl.value = '';
      pendingAttachments = [];
      renderAttachments();
      autoGrowTextarea();
      promptPinned = true;
      updatePinButton();
      localSending = true;
      renderChatFeed();

      if (chatAbortCtrl) chatAbortCtrl.abort();
      chatAbortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;

      fetch(API + '/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: text, attachments: atts }),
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
      } catch (e) {}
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

    var targetChipBtn = document.getElementById('targetChip');
    if (targetChipBtn) {
      targetChipBtn.addEventListener('click', function() {
        fetch(API + '/api/remote-admin/target', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toggle: true }),
        }).catch(function() {});
      });
    }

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

    // When opened directly in browser preview (without Electron IPC), hydrate from /api/bootstrap
    if (!window.omnideskPill) {
      fetch(API + '/api/bootstrap')
        .then(function(r) { return r.json(); })
        .then(function(boot) {
          var providerOrder = ['google', 'anthropic', 'ollama', 'openrouter', 'nvidia', 'openai'];
          render({
            overlayState: boot.arbiter ? boot.arbiter.overlayState : 'idle',
            hardStopped: Boolean(boot.arbiter && boot.arbiter.hardStopped),
            hostPausedByUser: Boolean(boot.arbiter && boot.arbiter.hostPausedByUser),
            humanIdleYielding: Boolean(boot.arbiter && boot.arbiter.humanIdleYielding),
            hostMode: boot.settings ? boot.settings.hostMode : 'direct',
            safetyPolicy: (boot.arbiter && boot.arbiter.safetyPolicy) || (boot.settings && boot.settings.safetyPolicy) || 'confirm_risky',
            chatBusy: Boolean(boot.arbiter && boot.arbiter.activeController === 'text_chat'),
            coSupportCursor: boot.settings ? boot.settings.coSupportCursor !== false : true,
            lastAiCursor: boot.lastAiCursor || null,
            recentMessages: (boot.messages || []).filter(function(m) { return m.role !== 'system' && !m.toolCall; }).slice(-8),
            recentActions: (boot.recentActions || []).slice(-8),
            providers: boot.providers ? {
              activeProvider: boot.providers.activeProvider,
              activeModel: boot.providers.activeModel,
              googleTierPreference: (boot.providers.providers.google && boot.providers.providers.google.googleTierPreference) || 'auto',
              items: providerOrder.map(function(id) { return boot.providers.providers[id]; }).filter(Boolean).map(function(p) {
                return {
                  id: p.id,
                  badge: p.badge,
                  name: p.name,
                  status: p.verified ? 'verified' : 'untested',
                  latencyMs: p.lastLatencyMs,
                  selectedModel: p.selectedModel,
                  models: (p.models || []).map(function(m) { return { id: m.id, label: m.label, tags: m.tags }; })
                };
              })
            } : null
          });
        })
        .catch(function() {});
    }

    applyTheme();
  </script>
</body>
</html>`;
}
