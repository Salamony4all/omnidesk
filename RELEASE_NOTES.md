## OmniDesk MCP v2.0.35

### Unified PC ↔ Phone Real-Time Sync, Stale-Context & Live-Session Isolation, and Phone React #310 Crash Fix (Android 0.5.35)

- **Unified PC ↔ Phone real-time sync (WebSocket + SSE parity):** Consolidated forwarded real-time events (`sessions`, `messages_replaced`, `chat_cleared`, `live_quota`, `action_event`, `remote_endpoints`, `settings`, `model`, `arbiter`) and payload builders into `shared/remote-sync.ts` so WebSocket (`live-stream-hub.ts`) and SSE (`remote-router.ts`) sync Light/Dark theme, Safety Policy, `freshSessionPerTask`, `autoCompactSessions`, Live Voice settings, `hostMode`, `coSupportCursor`, and `activeTier` live with ping-pong-safe theme reconciliation.
- **Zero stale-context / old-text conflicts with active models:** Active Gemini Live sessions now reset cleanly on Clear Chat, session switch/create/delete, or model/Live-model change (`resetActiveLiveSessions`); fresh independent tasks typed into an open Live session get an explicit fresh-task boundary (`formatFreshLiveTurnPrompt`) across both PC bridge and Standalone Phone; Live history seeding stays isolated when `freshSessionPerTask` is on; poisoned error filters and Arabic greeting/follow-up rules were expanded in `shared/task-context-utils.ts`; and standalone safety-block retries preserve attached images.
- **Fixed Phone React error #310 (`Rendered more hooks than during the previous render`):** Hoisted hooks in `PhoneRemoteView.tsx` above the unpaired early return so switching between Unpaired, Standalone (`Use Phone Only`), Paired, and Disconnect transitions smoothly without triggering `"OmniDesk UI needs a quick refresh"`; also exits standalone mode and stops in-flight standalone requests/Live sessions cleanly on pairing, chat clear, or model switch.
- **Android 0.5.35 / v2.0.35:** versionCode 46, versionName `0.5.35-omni`.

### Included from v2.0.34
## OmniDesk MCP v2.0.34

### Live Model Header Badge & Failover Tracking, Capsule Close Button, Zero Mock Empty Text & Upgraded Quick Model Picker (Android 0.5.34)

- **Live model header badge, mid-session failover tracking & clean dropdown copy:** Added a subtle `Live` badge (`Zap` icon) beside the active Live model in `HeaderModelDropdown.tsx`; tracked mid-session failover models from `useVoice.ts` `status` events (`activeLiveModel`) through `DesktopConsoleApp.tsx` into the header, working card, provider context, and capsule; aligned `ProviderContext.tsx`, Electron, and Web capsule fallbacks to `gemini-live-1`; and updated the **Gemini Live Only** dropdown subtitle (`Live-first voice & text · auto failover across Live models` / `Hybrid · Live voice + standard model delegation`).
- **Capsule `×` close button & zero mock empty text:** Added direct `×` close buttons on both collapsed Electron (`#closeCapsuleBtn` in `server/core/capsule-html.ts`) and Web (`data-testid="close-capsule-btn"` in `src/components/MinimizedCapsule.tsx`) capsules; changed the popover header `#hideBtn` to collapse only; and removed the `'Ready · Type or speak a task'` mock copy and its empty space (`prompt-compact` height in `desktop/overlay.ts` / `desktop/pill-preload.ts`).
- **Upgraded quick model selection in capsule:** Opening the chevron while idle with no steps opens the model picker directly; added a model search/filter input (`#modelSearchInput`), a **`Live API`** section with 1-tap **Gemini Live Only** toggle and interactive Live models (populated from `desktop/main.ts` and `partitionGoogleModels`), and a **`Chat & Computer Use`** section (active provider first, up to 16 per provider or all search matches — removing the `.slice(0, 4)` cutoff). Selecting a non-live Google model automatically turns off `liveOnly` so the choice takes effect immediately.
- **Android 0.5.34 / v2.0.34:** versionCode 45, versionName `0.5.34-omni`.

### Included from v2.0.33
## OmniDesk MCP v2.0.33

### Instant Live Voice Activation, High-Limit `gemini-live-1` Multi-Model Failover, Paired Disconnect, Synced Light/Dark Theme & Embedded Play Music Button (Android 0.5.33)

- **Instant 1-tap Live Voice activation (no text required first):** Phone composer mic button now calls `phoneLive.start()` directly in both Standalone and Paired modes (with a separate `Auto Wake` toggle pill and lower Android AEC/NS VAD `minThreshold: 0.045`); `live-voice-bridge.ts` registers `clientWs.on('message')` before Gemini handshake completion and buffers early `voice`/`output_mute`/audio frames; VAD uses `START_SENSITIVITY_HIGH` (`silenceDurationMs: 1000`); and interactive Live Voice defaults unmuted while typed Live text turns stay 100% silent.
- **High-limit Google Live API default (`gemini-live-1`) & automatic multi-model failover:** Defaults to `gemini-live-1` with a deduplicated high-limit fallback chain (`gemini-live-1` → `gemini-4-live` → discovered interactive `BidiGenerateContent` models → `gemini-2.5-flash-native-audio-preview-12-2025`, excluding Live-Interactions-only `gemini-live-duplex-1` & shut-down models), per-model quota cooldown filtering, and automatic startup + mid-session `1011`/quota failover across PC bridge, standalone Live Voice, and typed Live chat.
- **Paired `Disconnect` replacement, native Light/Dark theme sync & Standalone settings polish:** Replaces paired `Phone Only` buttons with labeled **Disconnect** (2.5s timeout + clean standalone transition on Android); adds `OmniActivity.getTheme()`, light `Theme.Omni` defaults, and `colorScheme`/`theme-color` syncing so Phone settings & native dropdowns match the active theme toggle; fixes standalone settings guards; and removes the mobile `Watch` toggle while adding a cost/privacy warning on Desktop (off by default).
- **Embedded `Play Music` automation on the Play button & Live-first typed chat:** Embeds matching saved music launch workflows directly into the Play button (with emerald indicator & `Play: <name>` label); removes pre-LLM `"play music"` → `"Paused media"` hijacking across PC, Phone, and Android `LocalPhoneVoice`; routes typed text (including attachments) through Live first on both Free and Billed tiers whenever Live quota is available; and aligns Desktop `ControlStrip` ↔ Floating Capsule `BroadcastChannel` state sync.
- **Android 0.5.33 / v2.0.33:** versionCode 44, versionName `0.5.33-omni`.

### Included from v2.0.32
## OmniDesk MCP v2.0.32

### 1-Tap Phone Only & Network Failover, `:a11y` Process Isolation, Direct-Chat Capsule & Media Play/Pause Toggle (Android 0.5.32)

- **1-tap `Phone Only` mode & automatic network-switch failover:** Live PC endpoint sync (`endpoints` on `/pair/exchange`, `/revive`, `/bootstrap`, and `remote_endpoints` SSE) replacing stale `*.trycloudflare.com` URLs in `OmniPairing`; `ConnectivityManager.NetworkCallback` auto-failover inside `OmniActivity` when switching Wi-Fi ↔ 5G/other networks; and 1-tap `Phone Only` buttons on the reconnecting strip, disconnect error banner, Controls drawer, pairing card, and native retry screen (preserving saved PC pairing).
- **Dedicated `:a11y` Accessibility process isolation (permanent malfunctioning fix):** Moves `AutoControlService` and non-exported `A11yControlProvider` into `android:process=":a11y"` with Binder IPC (`A11yIpcClient`), package-scoped `RECEIVER_NOT_EXPORTED` broadcasts, background `requestRemoteAbort`, and JPEG `<= 260 KB` screenshot guards so repeatedly terminating or crashing the main UI/WebView process never kills Accessibility or triggers Android's malfunctioning flag.
- **Direct small text-chat capsule & no stuck `"Switching to..."`:** Collapsed single-row Desktop (`capsule-html.ts` / `overlay.ts`) and Web (`MinimizedCapsule.tsx`) capsules embed the text chat input directly with zero expand required, a left drag grip, compact inline reply bubble, and live status only while actively running/listening/stopped (replacing `"Switching to..."` fallback captions with `"Using ..."`).
- **Integrated `"play music"` Media Control & real Play/Pause icon toggle:** Unified `matchQuickMediaCommand()` integrates `"play music"` (and other generic media controls with strict PC/Phone isolation, never hijacking named song/app prompts) into native Media Control across PC, paired Phone, standalone Phone, and Android `LocalPhoneVoice`; returns real Android `AudioManager.isMusicActive()` playback state and toggles the Play ↔ Pause icon dynamically.
- **Android 0.5.32 / v2.0.32:** versionCode 43, versionName `0.5.32-omni`.

### Included from v2.0.31
## OmniDesk MCP v2.0.31

### Full PC Feature Parity & Synced Theme on Phone, Clean Chat Context Isolation & Live-Activity Floating Capsule (Android 0.5.31)

- **Full PC feature parity on Phone App & synced Light/Dark theme:** 1-tap Light/Dark theme toggle synced live between PC Console, Floating Capsule, and Phone App (including native Android WebView & status/navigation bars); synced Sessions list/switch/new/compact/delete; composer screenshot/image attachments; Provider switcher & Google Free/Billed tier toggle; Safety Policy, Pause/Resume AI, Hard Stop/Clear Stop, and No Vision controls; full Live Voice controls (AI mute, Thinking depth, Google Search, Proactive Watch) in both paired and standalone modes; and non-native mobile browser/PWA Voice Orb support.
- **Clean chat context isolation & zero model conflict:** Provider, model, and Live-model switches mark a non-destructive `contextBoundaryIndex` (keeping chat history visible while preventing stale context from conflicting with the new model); enforces `freshSessionPerTask` across PC REST, Live Voice (`live-voice-bridge`), paired sync, and standalone Phone; preserves natural follow-ups and confirmations (`"yes"`, `"ok"`, `"sure"`) after an assistant question; and sanitizes stale error blocks (`BROWSER_MISMATCH`, CDP/HTTP timeouts).
- **Compact live-activity Desktop Floating Capsule & build/runtime hardening:** Redesigned floating micro-capsule with smart corner/edge placement (`desktop/capsule-placement.ts`), persistent Hide & zero startup flash, fixed capsule provider/settings/pause/resume API calls and `BroadcastChannel` Live Voice + AI Mute sync, honest active Live model & quota tracking across PC and standalone Phone, fixed `BROWSER_MISMATCH` interpolation, and Android `AutoControlService` / `FloatingVoiceOrbOverlay` concurrency & off-thread obstacle-rect caching.
- **Android 0.5.31 / v2.0.31:** versionCode 42, versionName `0.5.31-omni`.

### Included from v2.0.30
## OmniDesk MCP v2.0.30

### Strict PC/Phone Separation, Zero Text Deduction, Permanent Accessibility Fix & Zero-Refresh Updates (Android 0.5.30)

- **Strict PC vs. Phone separation & zero text deduction:** `"Play music on my PC"` and `"Hey Omni, play music on my PC"` preserve full chat text (never deducting `"on my PC"`) and never execute Phone saved actions (`phone_*`). Removed greedy multi-word substring hijack matching and auto-migrated legacy bare `"Play"` triggers while preserving saved steps.
- **Android Accessibility "Malfunctioning" fix (Android 14–16 / targetSdk 36):** Removed `dataSync` from `PhoneBridgeService`, ensured `onStartCommand` and `onTimeout` never trigger `ForegroundServiceDidNotStartInTimeException`, removed background `startForegroundService` and synchronous Keystore reads from `BootReceiver`, added zero-FGS `AccessibilityWsRelay` inside `AutoControlService`, narrowed Accessibility events to `typeWindowStateChanged`, and wrapped all lifecycle callbacks defensively.
- **Zero-refresh updates (no white screen on Windows, no black screen on Android):** Configured Vite PWA `selfDestroying: true`, added `no-store` headers for `index.html`/`sw.js`/`registerSW.js` and `404` for missing `/assets/*` chunks, made Google Fonts non-blocking, added `RootErrorBoundary` + one-time chunk recovery, added upgrade cache cleaners in Electron (`desktop/main.ts` + NSIS `installer.nsh`) and Android (`OmniActivity.cleanOlderInstallStateIfNeeded()`), added `onRenderProcessGone`/`onReceivedHttpError`/5s mount watchdogs, and fixed `onCreate()` clobbering `MODE_PC`.
- **Android 0.5.30 / v2.0.30:** versionCode 41, versionName `0.5.30-omni`.

### Included from v2.0.29
## OmniDesk MCP v2.0.29

### Fixed Voice Routing, Black Screen With Live Frames, and Stale Accessibility Marks (Android 0.5.29)

- **Voice routing fixed:** “on my PC” / “on the PC” now targets the PC (and switches the control target) instead of falling through to the phone’s local saved actions or media commands; “on my phone” targets the phone. If the PC isn’t connected, it says so instead of running a phone action. Fixes “Play music on my PC” being executed as a phone “play music” action.
- **Black screen with live frames:** the phone renderer samples the incoming stream and, if the screen stays black/locked for 2s, shows “PC screen is black or locked — unlock or reconnect” instead of leaving a black frame. The device display is held on while the app is foreground.
- **Accessibility mark:** the phone UI rechecks the accessibility service every 4s on resume and while it is listed but not running, shows “Checking accessibility…”, and only suggests the off/on toggle after 30s — so stale “malfunctioning/toggle” marks clear when the service binds late.
- **Android 0.5.29 / v2.0.29:** versionCode 40, versionName `0.5.29-omni`. Same signing key; existing installs update in place.

### Included from v2.0.28
## OmniDesk MCP v2.0.28

### Fixed Black/Frozen Remote Screen and Accessibility Malfunctions (Android 0.5.28)

- **Black/frozen screen fixed:** the phone's native renderer draws only new frames, shows “Waiting for PC stream…” before the first frame, and overlays “Signal lost — reconnecting…” after 6s without a frame instead of leaving a black/frozen surface. The phone web screen stage shows a full-screen signal-lost overlay (reason + Reconnect) when frames stop >6s, the socket drops, or a locked/unavailable notice arrives.
- **Accessibility malfunctioning fixed:** removed the foreground-service start from the accessibility bind (the known trigger for Android marking the service malfunctioning), stopped `onUnbind` rebind churn, and made screenshots return immediately instead of blocking the accessibility/UI thread for up to 8s.
- **Android 0.5.28 / v2.0.28:** versionCode 39, versionName `0.5.28-omni`. Same signing key, so existing installs update in place; if accessibility was already disabled before this update, re-enable it (or toggle it off/on once) in Android Settings. Settings and pairing are preserved.

### Included from v2.0.27
## OmniDesk MCP v2.0.27

### Robust Live Setup Fallback, Correct Custom-Vocabulary Routing and a Shared Chat Working Card (PC & Phone)

- **Live setup fallback with automatic model switching:** If Gemini Live setup fails or the SDK `connect()` promise never settles on an early setup close (`1007`), the PC bridge and the standalone phone now retry with `gemini-live-1` and any other configured interactive Google Live model before falling back to REST chat. Setup is bounded by an 8s timeout so a wedged WebSocket cannot stall a session.
- **Custom ASR vocabulary routed correctly:** `inputAudioTranscription.customVocabulary` is only sent for `gemini-transcribe-live*` models. Conversational Live models (`gemini-4-live`, `gemini-live-1`) receive pinned apps and saved automation phrases in the system instruction instead, avoiding `1007` setup rejections.
- **Shared chat working card (PC & Phone):** New `ChatWorkingCard` shows the active model (highlighted when Live), elapsed time, running/completed/failed steps with durations, and expandable command/stdout/stderr/arguments/result details. The phone groups completed tool bursts into `ChatCompletedStepsCard` with a retry action, replacing the old inline thinking/throbber blocks.
- **Android 0.5.27 / v2.0.27:** versionCode 38 and package versionName `0.5.27-omni`.

### Included from v2.0.26
## OmniDesk MCP v2.0.26

### Default Live Only Mode, Silent Text-to-Live Execution (PC & Mobile) and Android 0.5.26

- **`⚡ Live Only` enabled by default across PC & Mobile:** Defaults `liveAutoDelegate` to `false` on Windows PC / Paired Mobile and `liveOnly` to `true` on Standalone Android Phone, showing the active Live model (`gemini-4-live` / `gemini-live-1`) on the top-bar and phone `Quick` model chips whenever `Live Only` is active.
- **Silent Text-to-Live chat execution:** Routes typed chat directly through Gemini Live across PC, Paired Mobile (`runSilentLiveChatTurn` / `runActiveLiveTextTurn`), and Standalone Android Phone (`runStandaloneGeminiLiveTextTurn`) with full tool execution, history seeding, and screen/image attachment forwarding—keeping **AI voice audio 100% muted** on typed text turns (even while an unmuted Voice session is open, resuming spoken audio automatically on the next microphone turn).
- **Safe mid-session updates & REST fallback:** Guards turn completion while tools are in flight, updates live `tools` cleanly on mid-session `Live Only` ↔ `Hybrid` toggles, runs 0ms offline phone commands first, and falls back to the REST text model only if initial Live setup fails before any tool executes.
- **Updater feed & Android 0.5.26 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.26.exe`, and the release attaches `OmniDeskPhone-0.5.26-omni-release.apk` and `OmniDeskPhone-0.5.26-omni-debug.apk`.

### Included from v2.0.25
## OmniDesk MCP v2.0.25

### Full Gemini 4 Live & Gemini Live 1 Capabilities (PC & Standalone Phone) and Android 0.5.25

- **`gemini-4-live` Chat ↔ Voice history seeding & mid-session `text_turn`:** Seeds recent chat turns and rolling memory on connect via `sendClientContent({ turns, turnComplete: false })` and forwards mid-session `text_turn` updates (`gemini-live-1` receives a concise recent-session summary in system instructions).
- **Selectable Live Thinking Depth (`Minimal` / `Low` / `Medium` / `High`):** Defaults to `Minimal` for `<1s` fast native audio while letting `Low` / `Medium` / `High` enable real reasoning inside `Live Only` across PC (`Settings → Voice`) and standalone Phone (`AI` tab). Uses uppercase `thinkingLevel`, omits `FunctionResponse.scheduling` while thinking is enabled, and flushes transcripts on `interactionStatus === "IDLE"` after appending `outputTranscription.text` to avoid `1007` rejections.
- **Native Live Google Search grounding:** Passes `tools: [{ functionDeclarations }, { googleSearch: {} }]` so live voice answers current web facts, docs, weather, and prices alongside PC/Phone tools.
- **Proactive Screen Watch Mode (Co-Pilot):** Adds a compact `Watch` pill beside `Screen on` in the PC Control Strip (visible only when Screen is on), plus settings toggles in **Settings → Voice** and the standalone Phone `AI` tab, enabling `proactiveVideo: true` + `TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO`.
- **Custom app/action ASR vocabulary & zero-drop Live sessions:** Feeds pinned taskbar/desktop apps and saved automation phrases into `inputAudioTranscription.customVocabulary`, rotates transparently on `GoAway` using `SessionResumptionConfig` handles without dropping the client, retries once with `minimalFallback` on `1007`/`INVALID_ARGUMENT`, and sends an 85s silent PCM keepalive so long calls stay alive past Google's 120s media timeout.
- **Updater feed & Android 0.5.25 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.25.exe`, and the release attaches `OmniDeskPhone-0.5.25-omni-release.apk` and `OmniDeskPhone-0.5.25-omni-debug.apk`.

### Included from v2.0.24
## OmniDesk MCP v2.0.24

### Natural Unrestricted PC/Phone Control, Live Taskbar Awareness, Direct Gemini Live Wiring & Android 0.5.24

- **Live Windows 11 taskbar awareness & upgraded app discovery/launching:** Exposes `Shell_TrayWnd` taskbar buttons as clickable UIA elements (`TaskbarButton`, `actions: []`) and `taskbarApps` in desktop snapshots without suppressing WinRT OCR; adds `desktop_action(action="list_apps")` (taskbar, running windows, User/OneDrive/Public Desktop shortcuts, `Get-StartApps`, Start Menu `.lnk`, `%LOCALAPPDATA%\Programs`) and `desktop_action(action="open_url", url, browser)`; upgrades `Resolve-AndLaunchNativeApp` to resolve taskbar pins, Desktop shortcuts, live `Shell_TrayWnd` `Appid:*` entries (`ChatGPT`, `Claude`, `YouTube Music`), Spotify, and per-user installs; defers friendly app names cleanly in `desktop/main.ts`; injects 15s-cached pinned/desktop shortcuts into pre-turn chat context; and adds OneDrive-aware `~/Desktop/...` resolution plus smarter proactive auto-minimize and `checkAiAssistantWindowGuard` handling.
- **Removed artificial taskbar, browser & batching limits:** Removes the prompt ban on clicking taskbar/desktop icons (preserving top-right Close `X` and OmniDesk self-UI protection), enforces **Installed Apps First** and **Phone Home-Screen self-navigation** (`HOME` key before `android_phone_screen`), expands `run_steps` / `run_plan` (and MCP schemas in `register-tools.ts`) to allow `switch_control_target`, `file_system`, `run_command`, `observe_screen`, `get_desktop_state`, `find_element`, `android_phone_*`, and `run_custom_automation`, and stops throwing on `controlAvailable === false` in `browser_cdp_control` / `runDelegatedBrowserLoop` when CDP remote debugging is off.
- **Gemini Live direct wiring, `Live Only` guard & Hybrid delegation guide:** Wires `run_plan`, `desktop_action` (`list_apps`, `open_url`), full `file_system` (`mkdir`, `append`), and expanded `run_steps` directly into Gemini Live; adds an explicit `DIRECT vs DELEGATION GUIDE` across PC, standalone Android, and `README.md`; adds `{ includeDelegation?: boolean }` and a runtime `Live Only` guard blocking unprompted `delegate_*` calls; upgrades delegated desktop/browser/phone workers (including seamless zero-CDP fallback from `delegate_browser_task` to visual/UIA control of the user's signed-in browser); and logs `reply.modelUsed` on fallback replies.
- **Updater feed & Android 0.5.24 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.24.exe`, and the release attaches `OmniDeskPhone-0.5.24-omni-release.apk` and `OmniDeskPhone-0.5.24-omni-debug.apk`.

### Included from v2.0.23
## OmniDesk MCP v2.0.23

### Smooth Minimal Standalone Phone UI/UX, In-Process Android Control, Echo-Gated Breathing-Room Live Voice & Android 0.5.23

- **Zero-FGS in-process Android control & process-termination resilience (`OmniDesk Phone 0.5.23`):** Introduces `LocalPhoneControlDispatcher` so standalone phone control talks directly in-process to `AutoControlService` without idle ForegroundService, loopback TCP port, or WakeLock overhead. Survives Recents swipe-away (`onTaskRemoved`, live in-memory bridge state, `detachActivityCallbacks()`, and cold-start Accessibility rebind polling); eliminates overlapping cold-boot permission dialogs; and restores paired PC WebView `phone_bridge_request` relay fallback across Cloudflare Tunnel, Tailscale, and LAN while isolating standalone Keystore secrets strictly to `omnidesk.local`.
- **Natural breathing-room Gemini Live Voice, echo gating & complete speech playback:** Combines Android hardware `AcousticEchoCanceler` + `NoiseSuppressor` with a playback-clock-driven `SpeakerEchoGate` (sending continuous zeroed PCM frames during AI speech while allowing close-talk barge-in), `START_SENSITIVITY_LOW` + `1100ms` VAD breathing room, `WHEN_IDLE` non-blocking tool scheduling, a `75ms` initial jitter cushion + `64-sample` fade-in ramp, normal-close playback draining, and desktop idle-timer speech hold so spoken replies never self-interrupt or clip.
- **Smooth, minimal Standalone Phone UI/UX & full feature parity:** Adds standalone `run_steps` batching, Hybrid `delegate_phone_task` + automatic failure escalation, live mid-session `Hybrid` ↔ `Live Only` / model / custom-action sync (`StandaloneGeminiLiveSession.updateConfig`), persistent Keystore-migrated API key & sanitized chat history with **Clear Chat**, live sticky task throbber with human-friendly mobile step captions (`Reading phone screen…`, `Tapping "Play"…`), calm idle Stop / thumb-zone running Stop spinner with physical `POST /stop` gesture cancellation, lightweight inline Markdown + RTL/LTR formatting in phone chat, deduplicated desktop double-`Escape` handling, and an isolated dev-mode `0.0.0.0:3001` Phone Remote LAN/Tailscale bridge while keeping `server.ts` locked to `127.0.0.1`.
- **Updater feed & Android 0.5.23 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.23.exe`, and the release attaches `OmniDeskPhone-0.5.23-omni-release.apk` and `OmniDeskPhone-0.5.23-omni-debug.apk`.

### Included from v2.0.22
## OmniDesk MCP v2.0.22

### Full Standalone Android Phone App (Optional PC Pairing), Modular Refactor, Code-Splitting & Android 0.5.22

- **Full Standalone Android Phone App (`OmniDesk Phone 0.5.22`, PC pairing optional):** Bundles the code-split mobile web app inside the APK (served over virtual HTTPS origin `https://omnidesk.local/remote?standalone=1`) so OmniDesk Phone launches straight into phone-friendly Voice & Chat without requiring a PC. Stores your Gemini API key and standalone settings in Android Keystore (preserved when disconnecting a PC), supports direct Gemini Live Voice + Floating Voice Orb over other apps, direct Gemini REST chat with multi-step tool calling, 0ms offline Custom Actions and media/navigation commands, dynamic installed-browser detection (`Brave - Beta`), and 1-tap optional **Connect PC** / **Use Phone Without PC** switching.
- **Architecture refactor & code-splitting:** Adds single-source version constants (`shared/version.ts` + `scripts/sync-version.mjs`), browser-safe shared phone observation and Android app/browser modules (`shared/phone-observation-core.ts`, `shared/android-apps.ts`), decomposed `runtime.ts` runners (`phone-shortcut-runner.ts`, `custom-automation-runner.ts`), extracted `PhonePairingCard` and `PhoneControlsDrawer` components, lazy-loaded `App.tsx` / `DesktopConsoleApp.tsx` routes and drawers (zero `> 500 kB` Vite chunks), and 5 new unit / UI smoke test suites.
- **Updater feed & Android 0.5.22 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.22.exe`, and the release attaches `OmniDeskPhone-0.5.22-omni-release.apk` and `OmniDeskPhone-0.5.22-omni-debug.apk`.

### Included from v2.0.21
## OmniDesk MCP v2.0.21

### Zero-Re-Pair Phone Session Recovery, Refresh/Revoke Throbber & Android 0.5.21

- **Transparent auto-revive on rotated `401` tokens:** `remoteFetch()` now coalesces concurrent `401` responses onto a single silent `/api/remote/revive` call using the saved `sessionCode`, retries the request seamlessly with the fresh Bearer token, and preserves `lastSessionCode` on network errors, `5xx` tunnel glitches, `403` (paused on PC), and token-only `401`—clearing it only on a confirmed host revoke.
- **Connection-failure Refresh throbber & Revoke controls:** Adds a spinning **Refresh** button and recovery card (**Reconnect Session (`XXXX-XXXX`)** / **Refresh Connection**, **Revoke Saved Session**, and **Scan QR / Switch PC**) on the disconnected screen, a slim in-chat **`Reconnecting to PC…` + Refresh** strip when WS/SSE drops, and hides the redundant **Install on Phone** PWA button inside the native Android app.
- **Android Keystore token sync & multi-base failover (`OmniDesk Phone 0.5.21`):** Adds `OmniPairing.revive()`, `onSessionUpdated`, `reconnectSession`, and `clearSavedSession` JS bridge handlers so rotated tokens stay synced with `PhoneBridgeService`, trusts all saved Wi-Fi LAN / HTTPS Tunnel bases during failover, and replaces raw WebView main-frame load errors with a dark native retry/throbber screen.
- **Updater feed & Android 0.5.21 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.21.exe`, and the release attaches `OmniDeskPhone-0.5.21-omni-release.apk` and `OmniDeskPhone-0.5.21-omni-debug.apk`.

### Included from v2.0.20
## OmniDesk MCP v2.0.20

### Multi-Page Home Shortcut Tapping, Dynamic Browser Detection (`Brave - Beta`), Minimalist Phone Chat & AI Settings, and Android 0.5.20

- **Multi-page Home-screen shortcut discovery & foreground verification (`OmniDesk Phone 0.5.20`):** Prioritizes active/focused `TYPE_APPLICATION` windows over system bars, blocks oversized parent container clicks (`> 72%` width / `> 45%` height), wakes the screen on navigation keys, reports `launcherApp` on `/status` and `/ui`, navigates to Home and sweeps multiple launcher pages (with `yt` ↔ `youtube` and multi-line / `"YT Music, Brave - Beta"` matching), verifies foreground app launch across node click → center tap → icon-above-label tap, and outputs explicit per-step automation summaries.
- **Dynamic installed-browser detection & `Brave - Beta` support:** Adds `GET /browsers` on Android (with automatic `GET /apps` fallback for older `0.5.18`/`0.5.19` APKs), `GET /api/automations/browsers`, `GET /api/remote/browsers`, desktop Windows browser detection, and first-class `Brave - Beta` (`com.brave.browser_beta`) resolution across Android, ADB, Windows, and Custom Actions (with a live Refresh button and grouped `Installed` / `Presets` pickers).
- **Streamlined minimalist Phone chat, unified `AI` settings & compact mobile Actions editor:** Removes mock starter prompts, instructional empty-state clutter, and the idle Recent Actions accordion; collapses successful tool calls to compact single-line rows; unifies Phone controls into **`Quick` · `Actions` · `AI`** without duplicated `Gemini Live Only` toggles; and optimizes the mobile Custom Actions editor with collapsible presets, concise step labels, full-width thumb-friendly 16px inputs, and compact 2-line saved action rows.
- **Updater feed & Android 0.5.20 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.20.exe`, and the release attaches `OmniDeskPhone-0.5.20-omni-release.apk` and `OmniDeskPhone-0.5.20-omni-debug.apk`.

### Included from v2.0.19
## OmniDesk MCP v2.0.19

### Surfaced Gemini Live Only Mode, Phone Custom Actions & Media Controls, Frozen Split-Screen Chat & Android 0.5.19

- **1-Click `Gemini Live Only` across PC & Phone:** Positive `ON` = Live Only / `OFF` = Hybrid toggles in the PC Control Strip & Capsule, Header AI Model Dropdown, **Settings → Voice**, Phone `Quick` tab, Phone Model Picker, and Active Voice Strip—with live mid-session `sendContextUpdate` sync so changes apply without reconnecting voice.
- **Minimalist tabbed Phone App (`Quick` · `Automations` · `Session`) & Phone Custom Actions:** Authenticated `/api/remote/automations` endpoints with live SSE/WS sync let you create, edit, enable/disable, and run Custom Actions directly from your phone.
- **Media playback controls (`OmniDesk Phone 0.5.19`):** `Play/Pause`, `Play`, `Pause`, `Next`, `Previous`, `Stop`, `Mute`, and `Vol+/−` across Android (`AudioManager.dispatchMediaKeyEvent`), Windows extended virtual keys (`0xAD`–`0xB3`), `phone_media` / `pc_media` automation steps and presets, Phone `Quick` transport bar, and spoken voice commands. Also aligns the `OmniActivity` WebView bridge path allowlist with all relay endpoints.
- **Frozen top Split Screen + independent auto-scrolling chat:** Portrait Split mode pins the live screen stage at the top while chat scrolls independently and always jumps to the latest message without pulling the screen off-frame.
- **Updater feed & Android 0.5.19 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.19.exe`, and the release attaches `OmniDeskPhone-0.5.19-omni-release.apk` and `OmniDeskPhone-0.5.19-omni-debug.apk`.

### Included from v2.0.18
## OmniDesk MCP v2.0.18

### Custom Action Automations, Direct Live Only Mode, Phone `run_steps` Batching, Specific-Browser URL Opening & Android 0.5.18

- **Custom Action Automations (`Settings → Custom Actions`):** Create instant, zero-delegation voice & chat routines across Phone and PC with 1-click presets (including **Play YT Music (Phone Brave Shortcut)** with automatic Brave URL fallback), an inline multi-step builder/reordering UI, trigger phrase matching across Gemini Live, Text Chat, and Phone Voice, and a 1-click **Run** test button (`POST /api/automations/:id/run`).
- **Direct Live Only toggle (`Settings → Voice`):** Turn off **Auto-Delegate Complex or Failed Actions to Picked Model** to disable automatic `tryAutoEscalate` failure handoff and keep Gemini Live executing PC, Phone, batched `run_steps`, and custom actions directly with lowest latency.
- **Phone actions in `run_steps` batching:** Supports `android_phone_action`, `android_phone_screen`, and abortable `wait` steps inside `run_steps` without switching off the phone control lane or triggering desktop screenshots.
- **Specific-browser URL opening on Android & Windows (`OmniDesk Phone 0.5.18`):** `open_url` accepts an optional `browser` target (`brave`, `chrome`, `edge`, `firefox`, `samsung`, `opera`, or package ID) in `AutoControlService.openUrl` / `POST /open_url` and on Windows PC (`pc_open_url`), falling back safely to the default browser if unavailable.
- **Updater feed & Android 0.5.18 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.18.exe`, and the release attaches `OmniDeskPhone-0.5.18-omni-release.apk` and `OmniDeskPhone-0.5.18-omni-debug.apk`.

### Included from v2.0.17
## OmniDesk MCP v2.0.17

### Live Voice Auto-Escalation, Full-Screen Android Tap Accuracy, Shortcut Fallback & Android 0.5.17

- **Live Voice tool output no longer drops phone controls or app lists:** `summarizeLiveToolOutput` drops redundant raw `uiTree` when compiled `elements` exist, keeps `snapshot_id` + compact `elements` (`id`, `name`, `x`, `y`, `actions`), compacts `list_apps` into searchable `"Label (packageName)"` entries with `totalApps` and `filterHint`, and raises the Live response cap to 7,500 chars.
- **Automatic Live Voice → Execution Model escalation:** Automatically invokes `delegate_phone_task` (or `delegate_desktop_task`) using your picked reasoning model on `package_missing`, after 2 consecutive failures, or after 2 repeated identical blind taps/clicks—streaming progress labels and speaking the delegated report.
- **Home-screen shortcut fallback & `list_apps` search:** When `launch_app` returns `package_missing` (e.g., Brave/Chrome PWA shortcuts like `"YT Music"`), OmniDesk checks the current screen (then presses `HOME` once if needed) and taps the matching shortcut label directly. `list_apps` now accepts `text="<query>"` for case-insensitive filtering.
- **Full physical display metrics on Android (`OmniDesk Phone 0.5.17`):** Uses `WindowManager.getMaximumWindowMetrics()` (API 30+) / `Display.getRealMetrics()` (API 29) across `/status`, UI bounds, `scroll`, and `dispatchGesture` so taps match `takeScreenshot()` coordinates accurately without system-bar offset.
- **Updater feed & Android 0.5.17 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.17.exe`, and the release attaches `OmniDeskPhone-0.5.17-omni-release.apk` and `OmniDeskPhone-0.5.17-omni-debug.apk`.

### Included from v2.0.16
## OmniDesk MCP v2.0.16

### Seamless Cross-Device Control, Background Phone Relay, Zero-ADB Screenshots & Android 0.5.16

- **Persistent background phone bridge WebSocket (`OmniDesk Phone 0.5.16`):** Moves the PC ⇄ Phone relay (`role=phone_bridge`) directly into `PhoneBridgeService` using `specialUse` foreground service type on Android 14+ (no 6-hour `dataSync` cap), `PARTIAL_WAKE_LOCK` + `WifiLock`, `ConnectivityManager.NetworkCallback`, `BootReceiver` auto-start, and a 30s direct-LAN backoff so minimized/backgrounded phone control stays fast across Wi-Fi, Hotspot, and 4G/5G.
- **Zero-ADB phone screenshots & expanded phone controls:** Enables `flagReportViewIds`, `flagRetrieveInteractiveWindows`, `flagIncludeNotImportantViews`, and `canTakeScreenshot` for live JPEG screenshots over the bridge (Android 11+ / API 30+) without ADB. Adds `scroll`, `open_url` (including `settings:*` shortcuts), `wake`, `list_apps` with fuzzy app launching and foreground check, clipboard sync (`clipboard_read` / `clipboard_write`), IME Enter (`press_enter`), `append`, expanded keys (`RECENTS`, `NOTIFICATIONS`, `QUICK_SETTINGS`, `POWER_DIALOG`, `LOCK_SCREEN`, `TAKE_SCREENSHOT`, `ENTER`, `DEL`, `VOLUME_UP`, `VOLUME_DOWN`, `WAKEUP`), and hardened typing & node-action fallbacks.
- **Dual-device concurrency & Live Voice auto-reconnect:** Splits `PriorityArbiter` locking into independent `pc` and `phone` lanes with cross-lane `parentTaskId` re-entrancy so PC and Phone tasks run simultaneously without 409 conflicts. Adds phone target routing and 4,000-char typing on `/touch`, optional always-on Live Voice (`idleTimeoutSec <= 0`), and automatic Phone Live Voice reconnect (up to 5 attempts with exponential backoff) on transient network drops.
- **Unified PC Capsule & Android Floating Execution Orb:** Adds `device: 'pc' | 'phone'` on live action steps, forwards `action_event` to phones, keeps the PC Capsule visible during active execution with a clickable `PC` / `PHONE` toggle chip and teal phone edge glow, upgrades the Android overlay to auto-show in `EXEC · PHONE` / `EXEC · PC` mode even without voice (with gesture touch-through and bidirectional Stop / long-press Hard-Stop), and wires PC abort/hard-stop to `POST /stop`.
- **Updater feed & Android 0.5.16 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.16.exe`, and the release attaches `OmniDeskPhone-0.5.16-omni-release.apk` and `OmniDeskPhone-0.5.16-omni-debug.apk`.

### Included from v2.0.15
## OmniDesk MCP v2.0.15

### Background Phone Live Voice, System-Wide Android Floating Voice Orb Capsule, GeForce Overlay Suppression & Android 0.5.15

- **Background Phone Live Voice survival (`OmniDesk Phone 0.5.15`):** Minimizing OmniDesk Phone or switching to Home, YouTube Music, Chrome, or Settings during phone-wide control no longer closes the active Gemini Live voice session. Promotes `PhoneBridgeService` to an Android 14+ `dataSync|microphone` foreground service with **Open** / **Stop** notification controls and keeps `AudioRecord` + WebView timers alive while a live voice conversation is active or connecting.
- **System-wide Android Floating Voice Orb capsule:** When minimized during an active live conversation, OmniDesk Phone displays a draggable PC-capsule-style Voice Orb (`TYPE_ACCESSIBILITY_OVERLAY` — zero extra permissions, excluded from Accessibility UI scans) over other apps with reactive dual-bar User/AI voice levels, `LIVE · PHONE` / `LIVE · PC` badge, live action status captions, AI mute/unmute toggle, tap-to-return, and Stop.
- **Suppress NVIDIA GeForce Overlay & transient GPU/OS HUDs:** Filters `NVIDIA GeForce Overlay`, `NVIDIA Overlay`, `NVIDIA Share`, `CEF-OSC-WIDGET`, `Xbox Game Bar`, `RTSS`, and `Windows Input Experience` from Windows desktop window/UIA inspection, trims `OmniDesk Edge Glow` height by 1px so NVIDIA ShadowPlay stops treating it as a fullscreen 3D game, and instructs Gemini Live to ignore transient GPU/recording HUDs unless explicitly asked.
- **Updater feed & Android 0.5.15 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.15.exe`, and the release attaches `OmniDeskPhone-0.5.15-omni-release.apk` and `OmniDeskPhone-0.5.15-omni-debug.apk`.

### Included from v2.0.14
## OmniDesk MCP v2.0.14

### One-scan Wi-Fi, Phone Hotspot & 4G/5G pairing, network-aware Android failover & Android 0.5.14

- **Automatic Hotspot / 5G HTTPS tunnel on PC pairing:** Enabling **Connect → Phone Remote** on Windows now starts the Cloudflare HTTPS Tunnel automatically in the background (without blocking the local QR), upgrades the QR live via SSE with both multi-LAN fallbacks (`lan=` / `lans=`) and the HTTPS tunnel (`tunnel=`), and shows a clear reachability banner (`Wi-Fi, Hotspot & 4G/5G ready` or 1-click `Enable Hotspot / 5G`) right inside the QR card.
- **Fixes Phone Hotspot & 5G pairing hangs (`OmniDesk Phone 0.5.14`):** Detects Wi-Fi vs. Mobile Data/Hotspot via `ConnectivityManager`—connecting via the HTTPS tunnel immediately on 5G/hotspot instead of waiting 10s on an unreachable private LAN IP, using a fast 2.5s LAN connect timeout on Wi-Fi with automatic tunnel failover, and ranking Wi-Fi/hotspot interfaces ahead of carrier cellular (`rmnet`) when registering the local phone bridge.
- **Clean 1-tap Android pairing UX & friendly errors:** Promotes **Scan QR Code** to the hero button, stops auto-hijacking the microphone on launch while unpaired, collapses manual entry behind a toggle, detects copied pairing links for 1-tap paste & pair, displays a live network badge and connecting progress spinner, and translates raw socket timeouts into clear Wi-Fi/Hotspot troubleshooting steps.
- **Updater feed & Android 0.5.14 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.14.exe`, and the release attaches `OmniDeskPhone-0.5.14-omni-release.apk` and `OmniDeskPhone-0.5.14-omni-debug.apk`.

### Included from v2.0.13
## OmniDesk MCP v2.0.13

### Sub-second Gemini Live execution, hybrid PC/Phone reasoning delegation & Android 0.5.13

- **Fixed PC Gemini Live 26s hang & `"A system error occurred"`:** Connects `gemini-4-live` in fast native mode (omitting the stalling background-thinker config), dispatches direct live tool calls in under 1 second, batches multi-tool responses with `INTERRUPT` scheduling so spoken answers read real tool output, forwards on-demand screenshots even with continuous Screen sharing off, and syncs PC ⇄ Phone target changes mid-session via `sendContextUpdate`.
- **Hybrid Live Voice → Picked Model delegation for both PC & Phone:** Keeps `gemini-4-live` ultra-responsive for quick 1–2 step commands while handing off complex multi-step PC, browser, and Android phone workflows (`delegate_desktop_task`, `delegate_browser_task`, and the new `delegate_phone_task`) to your selected top-bar reasoning model in the background.
- **Keep-alive & live sub-step progress streaming:** Prevents live voice idle disconnects during long multi-step delegations, streams real-time sub-step progress labels to both the PC Console and the Android Phone Voice Orb, pre-warms 24 kHz audio output on tap for both desktop and Android WebView, and surfaces tool errors cleanly.
- **Updater feed & Android 0.5.13 APKs:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.13.exe`, and the release attaches `OmniDeskPhone-0.5.13-omni-release.apk` and `OmniDeskPhone-0.5.13-omni-debug.apk`.

### Included from v2.0.12
## OmniDesk MCP v2.0.12

### Seamless PC ⇄ Phone switching, speech-activated Voice Orb, 1–2 step pairing & Android 0.5.12

- **Seamless PC ⇄ Phone switching & full paired control:** Say or type natural device switches in either direction (e.g., *"switch to PC and open Chrome"* or *"open YouTube on my phone"*) without dropping your task. Added a native `switch_control_target` tool for both chat and Gemini Live, and removed mid-task guard friction on paired devices.
- **Speech-activated Voice Orb & 16 kHz mic resampling:** Resamples 48 kHz / 44.1 kHz Android WebView and desktop microphones to clean 16 kHz PCM without loopback echo, adds adaptive hands-free voice activity detection that wakes the persistent floating Voice Orb as soon as you speak, and syncs live PC/Phone target badges across screens.
- **Minimal 1–2 step pairing & mobile UX:** Streamlined **Connect → Phone Remote** to a clean 2-step QR flow with collapsible network/tunnel settings and a compact APK card, and simplified the phone remote header to a single row with a direct `PC | Phone` switcher and Controls drawer.
- **Android 0.5.12 bridge & security fixes:** Fixed UTF-8 byte body reading for Arabic/emoji/Unicode payloads, fixed Accessibility `SET_TEXT` input and node recycling, added `/health`, `/node_action`, and `/key` to the WebView bridge allowlist, tightened WebView origin checks and constant-time token comparison, and wired CI to automatically build and sign both Android APKs alongside Windows installers.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.12.exe`, and the release attaches `OmniDeskPhone-0.5.12-omni-release.apk` and `OmniDeskPhone-0.5.12-omni-debug.apk`.

### Included from v2.0.11
## OmniDesk MCP v2.0.11

### Phone Home/Back control and safer failure handling (Android 0.5.11)

- **Home, Back, Recents on the phone:** Phone Self-Control can now press HOME, BACK, RECENTS and NOTIFICATIONS through the accessibility service, so "go to my phone home screen" works. Install `OmniDeskPhone-0.5.11-omni-release.apk` to get the new `/key` bridge endpoint; older phone apps return a clear "update the phone app" message.
- **No more false "unknown outcome" lockouts:** When the phone explicitly reports that an action failed, nothing was applied, so OmniDesk no longer blocks the following phone actions with `confirm_interrupted_action`. That guard still applies after a timeout or crash, when the outcome is truly unknown.
- **Android 0.5.11 APKs:** The release includes `OmniDeskPhone-0.5.11-omni-release.apk` and `OmniDeskPhone-0.5.11-omni-debug.apk`. Pairing and authentication are unchanged.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.11.exe`, so installed v2.0.10 builds can fetch this release.

### Included from v2.0.10
## OmniDesk MCP v2.0.10

### Pairing QR host fix and Android 0.5.10

- **Pairing QR uses a live PC address:** After a Cloudflare tunnel stops, Phone Remote drops the old tunnel hostname. The QR uses the current Wi-Fi address or a newly started tunnel.
- **Unable to resolve host:** The phone no longer receives a pairing QR whose host is a stopped `trycloudflare.com` name.
- **Clean reinstall:** Uninstall OmniDesk MCP on the PC and OmniDesk Phone on the phone, then install `OmniDesk-MCP-Setup-2.0.10.exe` and `OmniDeskPhone-0.5.10-omni-release.apk`. Delete `%APPDATA%\OmniDesk MCP\` only if you want settings, pairing, and provider keys cleared. Pair again from **Connect → Phone Remote**.
- **Android 0.5.10 APKs:** The v2.0.10 release includes `OmniDeskPhone-0.5.10-omni-release.apk` and `OmniDeskPhone-0.5.10-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.10 release APK. Pairing and remote authentication stay the same.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.10.exe`, so installed v2.0.9 builds can fetch this release.

### Included from v2.0.9

## OmniDesk MCP v2.0.9

### Phone Live models, snapshot-bound actions, and Android 0.5.9

- **Phone Live model picker:** The paired phone model menu lists Gemini Live models under Live API. Selecting one changes the Live session without changing the chat model.
- **Snapshot-bound actions:** Desktop and phone taps stay tied to a fresh observation. A stale or moved control is refused instead of clicked at the old point.
- **Window OCR:** `compile_ui` and `find_element` read the named window instead of the whole virtual screen.
- **Clean reinstall:** Uninstall OmniDesk MCP on the PC and OmniDesk Phone on the phone, then install `OmniDesk-MCP-Setup-2.0.9.exe` and `OmniDeskPhone-0.5.9-omni-release.apk`. Delete `%APPDATA%\OmniDesk MCP\` only if you want settings, pairing, and provider keys cleared. Pair again from **Connect → Phone Remote**.
- **Android 0.5.9 APKs:** The v2.0.9 release includes `OmniDeskPhone-0.5.9-omni-release.apk` and `OmniDeskPhone-0.5.9-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.9 release APK. The phone app can act on named Accessibility controls from a phone snapshot.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.9.exe`, so installed v2.0.8 builds can fetch this release.

### Included from v2.0.8

## OmniDesk MCP v2.0.8

### Phone Gemini Live mic and Android 0.5.8

- **Phone mic starts Gemini Live:** Live Mic and Hold to Talk open Gemini Live on the paired phone. Spoken AI replies turn on when the mic is active.
- **Phone control from Live Voice:** While Phone is the target, Gemini Live inspects and operates the phone with the phone screen and phone action tools.
- **Movable voice meter:** A small draggable indicator shows both your voice and Gemini Live's voice. Drag it to move it, or tap it to mute or unmute the AI.
- **Clean reinstall:** Uninstall OmniDesk MCP on the PC and OmniDesk Phone on the phone, then install `OmniDesk-MCP-Setup-2.0.8.exe` and `OmniDeskPhone-0.5.8-omni-release.apk`. Delete `%APPDATA%\OmniDesk MCP\` only if you want settings, pairing, and provider keys cleared. Pair again from **Connect → Phone Remote**.
- **Android 0.5.8 APKs:** The v2.0.8 release includes `OmniDeskPhone-0.5.8-omni-release.apk` and `OmniDeskPhone-0.5.8-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.8 release APK.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.8.exe`, so installed v2.0.7 builds can fetch this release.

### Included from v2.0.7

## OmniDesk MCP v2.0.7

### Phone session control and Android 0.5.7

- **Phone working text follows the target:** While Phone is selected, the phone chat says **Working on your phone...**.
- **Phone control uses the paired session:** When the phone is connected through the HTTPS tunnel, the PC sends phone screen and action requests back over that session. OmniDesk Phone 0.5.7 answers them on the phone.
- **Clean reinstall:** Uninstall OmniDesk MCP on the PC and OmniDesk Phone on the phone, then install `OmniDesk-MCP-Setup-2.0.7.exe` and `OmniDeskPhone-0.5.7-omni-release.apk`. Delete `%APPDATA%\OmniDesk MCP\` only if you want settings, pairing, and provider keys cleared. Pair again from **Connect → Phone Remote**.
- **Android 0.5.7 APKs:** The v2.0.7 release includes `OmniDeskPhone-0.5.7-omni-release.apk` and `OmniDeskPhone-0.5.7-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.7 release APK.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.7.exe`, so installed v2.0.6 builds can fetch this release.

### Included from v2.0.6

## OmniDesk MCP v2.0.6

### Phone control, cleaner phone chat, and Android 0.5.6

- **Phone control stays on the phone:** Switching the target to Phone, or saying **Hey Omni**, **switch to phone**, or **control this phone**, moves control onto the phone. While the phone is the target, PC mouse and keyboard actions are blocked. Say **switch to PC** to control the computer again.
- **Cleaner phone chat:** Model, session, voice, and screen controls sit in dropdown menus so the chat stays visible. The Accessibility bar hides after Accessibility is granted.
- **Clean reinstall:** Uninstall OmniDesk MCP on the PC and OmniDesk Phone on the phone, then install `OmniDesk-MCP-Setup-2.0.6.exe` and `OmniDeskPhone-0.5.6-omni-release.apk`. Delete `%APPDATA%\OmniDesk MCP\` only if you want settings, pairing, and provider keys cleared. Pair again from **Connect → Phone Remote**.
- **Android 0.5.6 APKs:** The v2.0.6 release includes `OmniDeskPhone-0.5.6-omni-release.apk` and `OmniDeskPhone-0.5.6-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.6 release APK.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.6.exe`, so installed v2.0.5 builds can fetch this release.

### Included from v2.0.5

## OmniDesk MCP v2.0.5

### Phone voice, connection, and automatic update

- **Phone connection and self-control:** Pair OmniDesk Phone and control this PC from the phone. Phone self-control uses Accessibility on the phone. Developer options, USB debugging, and wireless debugging are not required. Pairing and remote authentication stay in place.
- **Standalone phone voice:** OmniDesk Phone can run a spoken phone task without a PC session. The app listens once after the microphone is allowed, runs the task, and turns the microphone off. There is no always-on listener.
- **Short What's new:** The update screen shows a short list of what changed in this release.
- **Automatic PC update:** With **Download and Install Updates Automatically** on, a newer packaged Setup release downloads and installs without **Download** or **Restart & Install**. Settings, pairing, and API keys stay in place. A running MCP task finishes first.
- **Phone update tap:** OmniDesk Phone downloads a newer APK when one is published. Android cannot install a normal phone app silently. The first update may ask to allow installs from OmniDesk Phone, then Android asks for one **UPDATE** tap.
- **Android 0.5.5 APKs:** The v2.0.5 release includes `OmniDeskPhone-0.5.5-omni-release.apk` and `OmniDeskPhone-0.5.5-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.5 release APK.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.5.exe`, so installed v2.0.4 builds can fetch this release.

### Included from v2.0.4

### Phone chat layout and Android 0.5.3

- **Phone chat clears the top bar:** Paired chat no longer stacks the native OmniDesk header and Show screen above the Phone Remote header. The chat, model picker, session code, and action stream start below the status bar.
- **Bottom bar holds Native screen:** The unused band under the composer is now the Native screen button, with padding above the navigation bar and the keyboard.
- **Android 0.5.3 APKs:** The v2.0.4 release includes `OmniDeskPhone-0.5.3-omni-release.apk` and `OmniDeskPhone-0.5.3-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.3 release APK.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.4.exe`, so installed v2.0.3 builds can fetch this release.

### Included from v2.0.3

### QR session code, phone action throbber, and Android 0.5.2

- **QR pairing saves the session code:** The pairing QR carries the PC address, the one-time pairing token, and the 6-digit code. Phone pairing stores the session code returned by the PC, and the phone chat continues with that session instead of asking for the code again.
- **Phone action throbber:** While a task is running, OmniDesk Phone shows a spinner and the live list of actions.
- **Android 0.5.2 APKs:** The v2.0.3 release includes `OmniDeskPhone-0.5.2-omni-release.apk` and `OmniDeskPhone-0.5.2-omni-debug.apk`. Connect → Phone Remote downloads the 0.5.2 release APK.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.3.exe`, so installed v2.0.2 builds can fetch this release.

### Included from v2.0.2

### Minimized window list, release APKs, and updater feed

- **Minimized windows stay listed:** Desktop inspection that requests windows without the UI tree now uses the Win32 window list, so minimized taskbar apps remain visible.
- **Android APKs attached by the release workflow:** The v2.0.2 release includes `OmniDeskPhone-0.5.1-omni-release.apk` and `OmniDeskPhone-0.5.1-omni-debug.apk`.
- **Checksums cover the APKs:** `SHA256SUMS.txt` includes the Windows executables and both APKs.
- **Updater feed:** `latest.yml` names `OmniDesk-MCP-Setup-2.0.2.exe`, so installed v2.0.1 builds can fetch this release.

### Included from v2.0.1

### Phone Scan QR, LAN pairing, and LAN-then-tunnel fallback

- **Scan QR opens the camera:** OmniDesk Phone 0.5.1 connects Scan QR to the camera and pairs from the PC QR code.
- **Release APK LAN pairing:** The release APK can pair to the PC LAN HTTP address instead of failing with a network security policy error.
- **LAN first, then tunnel:** When Phone Remote has both a LAN address and a Cloudflare HTTPS tunnel, the pairing QR includes both. The phone tries LAN first and the tunnel second.
- **Android 0.5.1 APKs:** Debug and release APKs are attached to this release. The in-app Phone Remote download points at the 0.5.1 release APK.

### Included from v2.0.0

### Phone Remote APK download, phone/tunnel model switching, and rebuilt Android APKs

- **Phone Remote APK download:** Connect → Phone Remote now shows a Download APK button, copyable URL, and QR code for the signed release APK.
- **Phone and tunnel model switching:** Paired Phone Remote sessions can list and change the PC agent model over LAN or Cloudflare tunnel. The phone uses the same provider setting as the desktop console and does not call `/api/providers`.
- **Android APKs rebuilt without unused guide assets:** The unused Skydive/Mac guide images and login viewer are no longer copied into the APK. Debug and release APKs are attached to this release.

### Included from v1.9.0

### Floating capsule fix, Phone Bridge onboarding, and Android 0.5.0 APK

- **Floating capsule fixed:** minimizing now hides the main window before showing the pill; expanding restores a normal console-sized window instead of a broken 190×60 window.
- **Phone Bridge with no developer options:** a dedicated Android screen enables accessibility, starts the local bridge, and copies its address/token. No USB debugging or wireless debugging is required. Phone Bridge is opened from the main app toolbar and is not a second launcher.
- **Android 0.5.0 APK rebuilt:** debug and release APKs rebuilt; debug installs and launches on an emulator; release signed with the demo key and attached to this release.

### Included from v1.8.0

### Installable Phone Remote App via QR, Control PC from Phone, Autonomous Phone Self-Control & Specialized Google Live / Computer Use Models

- **Installable Android & iPhone App via QR Code (PWA):** Scan the Phone Remote QR code from **Connect → Phone Remote** and tap **Install on Phone** (or Safari **Share → Add to Home Screen** on iPhone) to install **OmniDesk Remote** onto your Home Screen as a standalone full-screen app—with custom app icons, adaptive maskable Android icon, offline banner, and automatic Screen Wake Lock while streaming.
- **Control PC from Phone (Pinch-to-Zoom, Safety Guards & Last-Frame Freeze):** Stream your live Windows desktop on demand with two-finger pinch-to-zoom (`1×–3×`) + `Fit` reset, a **300ms post-zoom/fullscreen stale-tap guard**, automatic `cancel_drag` release if a gesture cancels or disconnects mid-drag, and a **last-frame freeze overlay** with 1-tap Reconnect if the connection pauses.
- **Autonomous Phone Self-Control (`PC ⇄ Phone` Swap + AI/MCP/Voice Tools):** Tap the `PC ⇄ Phone` target toggle on your phone (or say *"Swap to phone"* / *"Swap to PC"*) to switch AI & voice tasks directly to controlling your Android phone itself. Pair Android 11+ Wireless Debugging once under **Connect → Phone Remote** to give AI chat, Gemini Live, and MCP hosts (`android_phone_screen` & `android_phone_action`) full screen inspection, tap/swipe/type/hardware-key control, and natural app launching (*"Open WhatsApp"*, *"Open YouTube"*, *"Open Maps"*).
- **Hold-to-Talk (350ms Dead-Man Guard) + Continuous Live Mic Toggle & Test Mic:** Switch effortlessly between **Hold to Talk** (auto-releases if your finger lifts or tab backgrounds) and **Live Mic** (always starts muted, auto-mutes on hide or hard stop), plus a built-in **Test Mic** audio-level check right inside the Phone Remote composer.
- **Google Live API (`gemini-4-live`, `gemini-live-1`) & Computer Use (`computer-use-preview` + Native `Computer Use`) Model Upgrade:** Upgraded Google model discovery to paginate `/v1beta/models` (`pageSize=1000` + `nextPageToken`) and automatically surface specialized **Computer Use** (`computer-use-preview` + native Gemini Computer Use badges) and **Live API · Voice & Screen** (`gemini-4-live`, `gemini-live-1`) models across the Header switcher, Providers & Models (`All` / `Computer Use` / `Live API` filters), Minimized Capsule, Floating Pill, and **Settings → Voice**, complete with dedicated `safety_decision` confirmation handoffs and per-model Live API capability negotiation.

### Included from v1.7.0

- **Automatic Startup Update Detection & In-Console Update Banner:** Automatically checks GitHub Releases shortly after startup (and every 4 hours / on OS resume) with a 1-click **Download** and **Restart & Install** banner plus Windows System Tray status.
- **1-Click Phone Remote Connection Revive & Reconnect Codes:** Revive the phone-to-PC bridge in one click even when the PC screen is locked or sleeping, with live PC lock telemetry and session codes.
- **Double-`Esc` Hard Stop, 300ms Calm Pre-Click Guard, `Guide` & `Dry Run` Modes, Screenshot-Excluded HUD & System Doctor.**

### Update on Windows

**Installed edition (Auto-Update)** — OmniDesk automatically detects new releases on startup. With **Download and Install Updates Automatically** on, the packaged Setup app downloads and installs the update without **Download** or **Restart & Install**. Turn that setting off to use the manual buttons. All settings, encrypted provider keys, pairing, and sessions in `%APPDATA%\OmniDesk MCP\` are preserved across updates. For a manual installation, download `OmniDesk-MCP-Setup-2.0.15.exe`.

**Portable edition** — Startup update detection notifies you when a new release is available. Close the running copy and replace it with `OmniDesk-MCP-Portable-2.0.15.exe`.

**Clean reinstall** — Uninstall OmniDesk MCP, optionally delete `%APPDATA%\OmniDesk MCP\`, then run `OmniDesk-MCP-Setup-2.0.15.exe`. On the phone, uninstall OmniDesk Phone and install `OmniDeskPhone-0.5.15-omni-release.apk`, then pair again.

**Phone app** — OmniDesk Phone downloads a newer APK when one is published. Android still asks for one **UPDATE** tap. A silent phone install is not available.

**Verify checksums** — Compare SHA-256 hashes against `SHA256SUMS.txt` attached to this release.
