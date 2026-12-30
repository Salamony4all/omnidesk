# OmniDesk MCP (v2.0.35)

OmniDesk runs a local MCP server and desktop console for Windows — plus a full **Standalone Android Phone App** where pairing with a PC is optional. Directly voice (Gemini Live) and chat (Gemini REST + tool calling + 0ms offline Custom Actions & media controls) your phone without a PC, or optionally pair over Wi-Fi, Phone Hotspot, or 4G/5G via one-scan QR code to toggle live between **PC** and **Phone** with 30–60 FPS WebRTC desktop streaming and a system-wide Android Floating Voice Orb while minimized.

## Download for Windows 10 / 11

| Package | Best For | Download |
| --- | --- | --- |
| **Installer (NSIS)** | Recommended — tray icon, shortcuts, and automatic updates | [**`OmniDesk-MCP-Setup-2.0.35.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/OmniDesk-MCP-Setup-2.0.35.exe) |
| **Portable** | Run directly from any folder with zero install | [**`OmniDesk-MCP-Portable-2.0.35.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/OmniDesk-MCP-Portable-2.0.35.exe) |
| **Checksums** | SHA-256 verification for Windows executables and Android APKs | [**`SHA256SUMS.txt`**](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/SHA256SUMS.txt) |
| **All Releases** | Latest builds and release notes | [**Releases Page**](https://github.com/Salamony4all/omnidesk/releases/latest) |

> **Windows SmartScreen:** Personal releases are unsigned by default. On first launch, click **More info → Run anyway**.

## Auto-Updates & Startup Update Detection

OmniDesk automatically checks GitHub Releases shortly after startup (plus every 4 hours and on PC wake/resume when stale) using `electron-updater` and `latest.yml`.

- **Automatic Startup Detection:** Enabled by default and configurable under **Settings → Updates & Shell → Check for Updates Automatically on Startup** (supports both **Stable** and **Beta** channels).
- **In-Console & Tray Notifications:** When a newer release is detected, a dismissible banner appears in the Console and the Windows System Tray menu/tooltip updates automatically.
- **Automatic install:** **Settings → Updates & Shell → Download and Install Updates Automatically** is on by default. A newer Setup release downloads and installs without **Download** or **Restart & Install**. If an external MCP host task is mid-flight, installation waits until idle. All configuration, sessions, and DPAPI-encrypted provider keys under `%APPDATA%\OmniDesk MCP\` are preserved. Turn the setting off to keep the manual Download and Restart buttons.
- **Portable Edition:** Startup detection alerts you when a new version is published; close the running copy and replace it with the new `OmniDesk-MCP-Portable-*.exe`. Portable builds do not replace themselves.
- **Phone app update:** OmniDesk Phone downloads a newer APK when one is published. Android cannot install a normal app silently. The first time, Android may ask to allow installs from OmniDesk Phone, then asks for one **UPDATE** tap. Pairing stays on the phone.

## Clean reinstall

Use this when you want a fresh PC app and a fresh phone app.

1. Close OmniDesk on the PC. Uninstall **OmniDesk MCP** from Windows Settings → Apps.
2. To clear saved settings, pairing, and provider keys, delete `%APPDATA%\OmniDesk MCP\` after the uninstall. Skip this step if you want the new installer to keep those files.
3. Install [**`OmniDesk-MCP-Setup-2.0.35.exe`**](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/OmniDesk-MCP-Setup-2.0.35.exe). On the SmartScreen prompt, click **More info → Run anyway**.
4. On the phone, uninstall **OmniDesk Phone**, then install [**`OmniDeskPhone-0.5.35-omni-release.apk`**](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/OmniDeskPhone-0.5.35-omni-release.apk). Allow installs from the file manager if Android asks.
5. **Standalone (no PC needed):** Open OmniDesk Phone — it launches directly into phone Voice & Chat. Enable **Accessibility → OmniDesk** when prompted, and add your Gemini API key under **Settings (⚙) → AI** for full Gemini chat & Live Voice (instant Actions, media controls, and basic `open <app>` commands work even without a key). *Optional PC pairing:* Open OmniDesk on the PC, turn on **Connect → Phone Remote** (the Hotspot / 5G HTTPS tunnel starts automatically on Windows), tap **Connect PC** on your phone, and scan the QR code. Developer options and wireless debugging are not required.
6. Tap the target switch so it says **Phone**, or say **Hey Omni** or **switch to phone**. Commands then control the phone itself. Say **switch to PC** to control the computer again.
7. Enable hands-free voice wake or tap the floating Voice Orb. Gemini Live starts with spoken replies on, stays connected even when OmniDesk Phone is minimized to Home or another app (showing a draggable floating Voice Orb capsule on screen), executes quick actions in under a second, and delegates complex multi-step workflows to your picked reasoning model.
8. Open the phone Controls drawer to pick a **Live API** model such as `gemini-live-1` or `gemini-4-live`, copy your session code, or reconnect.

An in-place update keeps settings, API keys, sessions, and pairing — and automatically clears stale Chromium/WebView caches and legacy ServiceWorkers so you never need `Ctrl+Shift+R` or a manual refresh after updating. A clean reinstall after deleting the app data folder starts unpaired, with no saved keys.

## What's New in v2.0.35

### Unified PC ↔ Phone Real-Time Sync, Stale-Context & Live-Session Isolation, and Phone React #310 Crash Fix (Android 0.5.35)

- **Unified PC ↔ Phone real-time sync (WebSocket + SSE parity):** Consolidated forwarded events (`sessions`, `messages_replaced`, `chat_cleared`, `live_quota`, `action_event`, `remote_endpoints`, `settings`, `model`, `arbiter`) and payload builders into `shared/remote-sync.ts` so WebSocket (`live-stream-hub.ts`) and SSE (`remote-router.ts`) broadcast identical Light/Dark theme, Safety Policy, `freshSessionPerTask`, `autoCompactSessions`, Live Voice settings (`liveModel`, `liveOutputMuted`, `liveThinkingLevel`, `liveGoogleSearch`, `liveProactiveVideo`, `liveAutoDelegate`), `hostMode`, `coSupportCursor`, and `activeTier` updates live with ping-pong-safe theme reconciliation.
- **Zero stale-context / old-text conflicts with active models:** Active Gemini Live sessions now reset cleanly on Clear Chat, session switch/create/delete, or model/Live-model change (`resetActiveLiveSessions`); fresh independent tasks typed into an open Live session are wrapped with an explicit fresh-task boundary (`formatFreshLiveTurnPrompt`) across both PC bridge and Standalone Phone; Live history seeding stays isolated when `freshSessionPerTask` is on; poisoned error filters and Arabic greeting/follow-up rules were expanded in `shared/task-context-utils.ts`; and standalone safety-block retries now preserve attached user images.
- **Fixed Phone React error #310 (`Rendered more hooks than during the previous render`):** Hoisted React hooks in `PhoneRemoteView.tsx` above the unpaired early return so transitioning smoothly between Unpaired, Standalone (`Use Phone Only`), Paired, and Disconnect never triggers the `"OmniDesk UI needs a quick refresh"` error screen; also exits standalone mode and stops in-flight standalone requests/Live sessions cleanly when pairing, clearing chat, or switching models.
- **Android 0.5.35 / v2.0.35:** versionCode 46 and package versionName `0.5.35-omni`.

## What's New in v2.0.34

### Live Model Header Badge & Failover Tracking, Capsule Close Button, Zero Mock Empty Text & Upgraded Quick Model Picker (Android 0.5.34)

- **Live model header badge, mid-session failover tracking & clean dropdown copy:** Added a subtle `Live` badge (`Zap` icon) beside the active Live model in `HeaderModelDropdown.tsx`; tracked mid-session failover models from `useVoice.ts` `status` events (`activeLiveModel`) through `DesktopConsoleApp.tsx` into the header, working card, provider context, and capsule; aligned `ProviderContext.tsx`, Electron, and Web capsule fallbacks to `gemini-live-1`; and updated the **Gemini Live Only** dropdown subtitle (`Live-first voice & text · auto failover across Live models` / `Hybrid · Live voice + standard model delegation`).
- **Capsule `×` close button & zero mock empty text:** Added direct `×` close buttons on both collapsed Electron (`#closeCapsuleBtn` in `server/core/capsule-html.ts`) and Web (`data-testid="close-capsule-btn"` in `src/components/MinimizedCapsule.tsx`) capsules; changed the popover header `#hideBtn` to collapse only; and removed the `'Ready · Type or speak a task'` mock copy and its empty space (`prompt-compact` height in `desktop/overlay.ts` / `desktop/pill-preload.ts`).
- **Upgraded quick model selection in capsule:** Opening the chevron while idle with no steps opens the model picker directly; added a model search/filter input (`#modelSearchInput`), a **`Live API`** section with 1-tap **Gemini Live Only** toggle and interactive Live models (populated from `desktop/main.ts` and `partitionGoogleModels`), and a **`Chat & Computer Use`** section (active provider first, up to 16 per provider or all search matches — removing the `.slice(0, 4)` cutoff). Selecting a non-live Google model automatically turns off `liveOnly` so the choice takes effect immediately.
- **Android 0.5.34 / v2.0.34:** versionCode 45 and package versionName `0.5.34-omni`.

## What's New in v2.0.33

### Instant Live Voice Activation, High-Limit `gemini-live-1` Multi-Model Failover, Paired Disconnect, Synced Light/Dark Theme & Embedded Play Music Button (Android 0.5.33)

- **Instant 1-tap Live Voice activation (no text required first):** Wired the Phone composer mic button directly to `phoneLive.start()` in both Standalone and Paired modes (moving `Auto Wake` to its own toggle pill and lowering Android AEC/NS VAD `minThreshold` to `0.045`); registered server `clientWs.on('message')` *before* Gemini handshake completion to buffer early `voice`/`output_mute`/audio frames without loss; switched server & standalone VAD to `START_SENSITIVITY_HIGH` (`silenceDurationMs: 1000`); and unmuted interactive Live Voice by default while keeping typed Live text turns 100% silent.
- **High-limit Google Live API default (`gemini-live-1`) & automatic multi-model failover:** Defaults to Google's highest-limit Stable Live model (`gemini-live-1` → `gemini-4-live` → discovered interactive `BidiGenerateContent` models → `gemini-2.5-flash-native-audio-preview-12-2025`, excluding Live-Interactions-only `gemini-live-duplex-1` and shut-down models); adds per-model quota cooldown filtering plus automatic startup and mid-session `1011`/quota failover across PC bridge, standalone Live Voice, and typed Live chat.
- **Paired `Disconnect` replacement, native Light/Dark theme sync & Standalone settings polish:** Replaced paired `Phone Only` buttons with labeled **Disconnect** (2.5s timeout + clean standalone transition on Android); added `OmniActivity.getTheme()`, light `Theme.Omni` defaults, and `colorScheme`/`theme-color` syncing so Phone settings & native dropdowns always match the active theme toggle; fixed standalone settings guards; and removed the mobile `Watch` toggle while adding a cost/privacy warning on Desktop (off by default).
- **Embedded `Play Music` automation on the Play button & Live-first typed chat:** Embedded matching saved music launch workflows directly into the Play button (with emerald indicator dot and `Play: <name>` label); removed pre-LLM `"play music"` → `"Paused media"` hijacking across PC, Phone, and Android `LocalPhoneVoice`; routed typed text (including attachments) through Live first on both Free and Billed tiers whenever Live quota is available; and aligned Desktop `ControlStrip` ↔ Floating Capsule `BroadcastChannel` state sync.
- **Android 0.5.33 / v2.0.33:** versionCode 44 and package versionName `0.5.33-omni`.

## What's New in v2.0.32

### 1-Tap Phone Only & Network Failover, `:a11y` Process Isolation, Direct-Chat Capsule & Media Play/Pause Toggle (Android 0.5.32)

- **1-tap `Phone Only` mode & automatic network-switch failover:** Pushes live PC endpoint updates (`endpoints` on `/pair/exchange`, `/revive`, `/bootstrap`, and `remote_endpoints` SSE) and replaces stale `*.trycloudflare.com` entries in `OmniPairing`; adds a `ConnectivityManager.NetworkCallback` inside `OmniActivity` to transparently re-probe saved HTTPS tunnel / Tailscale / LAN endpoints when switching networks; and places 1-tap `Phone Only` buttons on the reconnecting strip, disconnect error banner, Controls drawer, pairing card, and native retry screen (preserving saved PC pairing).
- **Dedicated `:a11y` Accessibility process isolation (permanent malfunctioning fix):** Moves `AutoControlService` and non-exported `A11yControlProvider` into `android:process=":a11y"` with Binder IPC (`A11yIpcClient`), package-scoped `RECEIVER_NOT_EXPORTED` broadcasts, and JPEG `<= 260 KB` screenshot guards so repeatedly terminating or crashing the main UI/WebView process never kills Accessibility or triggers Android's malfunctioning flag.
- **Direct small text-chat capsule & removed `"Switching to..."`:** Collapsed single-row Desktop (`capsule-html.ts` / `overlay.ts`) and Web (`MinimizedCapsule.tsx`) capsules embed the text chat input directly with zero expand required, a left drag grip, compact inline reply bubble, and live status only while actively running/listening/stopped (replacing `"Switching to..."` fallback captions with `"Using ..."`).
- **Integrated `"play music"` Media Control & real Play/Pause icon toggle:** Unified `matchQuickMediaCommand()` integrates `"play music"` (and generic media controls with strict PC/Phone isolation, never hijacking named song/app prompts) into native Media Control across PC, paired Phone, standalone Phone, and Android `LocalPhoneVoice`; returns real Android `AudioManager.isMusicActive()` playback state and dynamically toggles the Play ↔ Pause icon.
- **Android 0.5.32 / v2.0.32:** versionCode 43 and package versionName `0.5.32-omni`.

## What's New in v2.0.31

### Full PC Feature Parity & Synced Theme on Phone, Clean Chat Context Isolation & Live-Activity Floating Capsule (Android 0.5.31)

- **Full PC feature parity on Phone App & synced Light/Dark theme:** Adds a 1-tap Light/Dark theme toggle synced live across PC Console, Floating Capsule, and Phone App (including native Android WebView background & status/navigation bars); synced Sessions list/switch/new/compact/delete; composer screenshot/image attachments; Provider switcher & Google Free/Billed tier toggle; Safety Policy, Pause/Resume AI, Hard Stop/Clear Stop, and No Vision controls; full Live Voice controls (AI mute, Thinking depth, Google Search, Proactive Watch) in both paired and standalone modes; and non-native mobile browser/PWA Voice Orb support.
- **Clean chat context isolation & zero model conflict:** Provider, model, and Live-model switches mark a non-destructive `contextBoundaryIndex` (keeping visible chat history intact while preventing stale context from conflicting with the new model); enforces `freshSessionPerTask` across PC REST, Live Voice (`live-voice-bridge`), paired sync, and standalone Phone; preserves natural follow-ups and confirmations (`"yes"`, `"ok"`, `"sure"`) after an assistant question; and sanitizes stale error blocks (`BROWSER_MISMATCH`, CDP/HTTP timeouts).
- **Compact live-activity Desktop Floating Capsule & build/runtime hardening:** Redesigned floating micro-capsule with smart corner/edge placement (`desktop/capsule-placement.ts`), persistent Hide and zero startup flash, fixed capsule provider/settings/pause/resume API payloads and `BroadcastChannel` Live Voice + AI Mute sync, honest active Live model & quota tracking across PC and standalone Phone, fixed `BROWSER_MISMATCH` interpolation, and Android `AutoControlService` / `FloatingVoiceOrbOverlay` concurrency & off-thread obstacle-rect caching.
- **Android 0.5.31 / v2.0.31:** versionCode 42 and package versionName `0.5.31-omni`.

## What's New in v2.0.30

### Strict PC/Phone Separation, Zero Text Deduction, Permanent Accessibility Fix & Zero-Refresh Updates (Android 0.5.30)

- **Strict PC vs. Phone separation & zero text deduction:** Saying `"Play music on my PC"` (or `"Hey Omni, play music on my PC"`) no longer strips `"on my PC"` from your chat message and never fires a Phone saved action (`phone_*`). Removed greedy multi-word substring hijack matching and added automatic migration removing legacy bare `"Play"` triggers while preserving your saved steps.
- **Android Accessibility "Malfunctioning" fix (Android 14–16 / targetSdk 36):** Removed `dataSync` from `PhoneBridgeService`'s FGS type, ensured `onStartCommand` and `onTimeout` never trigger `ForegroundServiceDidNotStartInTimeException`, made `BootReceiver` non-blocking with zero background `startForegroundService`, added a zero-FGS `AccessibilityWsRelay` inside `AutoControlService`, switched Accessibility events to `typeWindowStateChanged`, and wrapped all service lifecycle callbacks defensively.
- **Zero-refresh updates (no white screen on Windows, no black screen on Android):** Switched Vite PWA to `selfDestroying: true`, added `no-store` headers for `index.html` / `sw.js` / `registerSW.js` and strict `404` responses for missing `/assets/*` chunks, made Google Fonts non-render-blocking, added `RootErrorBoundary` + one-time chunk-reload recovery, added automatic upgrade cache cleaners in Electron (`desktop/main.ts` + NSIS `desktop/installer.nsh`) and Android (`OmniActivity.cleanOlderInstallStateIfNeeded()`), added `onRenderProcessGone` / `onReceivedHttpError` / 5s mount watchdogs, and stopped `onCreate()` from clobbering `MODE_PC`.
- **Android 0.5.30 / v2.0.30:** versionCode 41 and package versionName `0.5.30-omni`.

## What's New in v2.0.29

- **Voice routing fixed:** “on my PC” / “on the PC” now targets the PC (and switches the control target) instead of falling through to the phone’s local saved actions or media commands; “on my phone” targets the phone. If the PC isn’t connected, it says so instead of running a phone action. This fixes “Play music on my PC” being executed as a phone “play music” action.
- **Black screen with live frames:** the phone renderer now samples the incoming stream and, if the screen stays black/locked for 2s, shows “PC screen is black or locked — unlock or reconnect” instead of leaving a black frame. The device display is held on while the app is foreground.
- **Accessibility mark:** the phone UI rechecks the accessibility service every 4s on resume and while it is listed but not running, shows “Checking accessibility…”, and only suggests the off/on toggle after 30s — so stale “malfunctioning/toggle” marks clear when the service binds late.
- **Android 0.5.29 / v2.0.29:** versionCode 40 and package versionName `0.5.29-omni`. Same signing key; existing installs update in place.

## What's New in v2.0.28

- **Fixed black/frozen remote screen:** the phone's native renderer now draws only new frames, shows “Waiting for PC stream…” before the first frame, and overlays “Signal lost — reconnecting…” after 6s without a frame instead of leaving a black or frozen surface. The phone web screen stage shows a full-screen signal-lost overlay (with the reason and a Reconnect button) when frames stop for >6s, the socket drops, or a locked/unavailable notice arrives.
- **Fixed accessibility malfunctioning:** removed the foreground-service start from the accessibility bind (the known trigger for Android marking the service malfunctioning), stopped `onUnbind` rebind churn, and made screenshots return immediately instead of blocking the accessibility/UI thread for up to 8s.
- **Android 0.5.28 / v2.0.28:** versionCode 39 and package versionName `0.5.28-omni`. Same signing key, so existing installs update in place; if accessibility was already disabled before this update, re-enable it (or toggle it off/on once) in Android Settings.

## What's New in v2.0.27

- **Live setup fallback with automatic model switching:** If Gemini Live setup fails or `connect()` hangs on an early setup close (`1007`), the PC bridge and standalone phone retry with `gemini-live-1` and any other configured interactive Google Live model before falling back to REST chat. Setup is bounded by an 8s timeout so a wedged WebSocket cannot stall a session.
- **Custom ASR vocabulary routed correctly:** `inputAudioTranscription.customVocabulary` is only sent for `gemini-transcribe-live*` models; conversational Live models (`gemini-4-live` / `gemini-live-1`) receive pinned apps and saved automation phrases in the system instruction instead, avoiding `1007` setup rejections.
- **Shared chat working card (PC & Phone):** New `ChatWorkingCard` shows the active Live model chip, elapsed time, and running/completed/failed steps with durations, with expandable command/stdout/stderr/args/result details. The phone groups completed tool bursts into `ChatCompletedStepsCard` with a retry action, replacing the old inline thinking/throbber blocks.
- **Android 0.5.27 / v2.0.27:** versionCode 38 and package versionName `0.5.27-omni`.

## What's New in v2.0.26

- **`⚡ Live Only` enabled by default across PC & Mobile.** Defaults to direct Gemini Live execution on Windows PC, Paired Mobile (`liveAutoDelegate: false`), and Standalone Android Phone (`liveOnly: true`), displaying the active Live model (`gemini-4-live` / `gemini-live-1`) on the top-bar and phone `Quick` model chips whenever `Live Only` is active.
- **Silent Text-to-Live chat execution (AI voice muted on text turns).** Typed chat now routes directly through Gemini Live across PC, Paired Mobile (`runSilentLiveChatTurn` / `runActiveLiveTextTurn`), and Standalone Android Phone (`runStandaloneGeminiLiveTextTurn`) with full tool execution, history seeding, and screen/image attachment forwarding—keeping **AI voice audio 100% muted** whenever the input is typed text (even while an unmuted Voice session is open, resuming spoken audio automatically on the next microphone turn).
- **Safe mid-session updates & REST fallback.** Guards turn completion while tools are in flight, updates live `tools` cleanly on mid-session `Live Only` ↔ `Hybrid` toggles, runs 0ms offline phone commands first, and falls back to the REST text model only if initial Live setup fails before any tool executes.
- **Android 0.5.26 APKs.** Built and signed automatically in CI alongside Windows installers (see the APK links in the Android Phone App section below).

## What's New in v2.0.25

- **`gemini-4-live` Chat ↔ Voice history seeding & mid-session `text_turn`.** Automatically seeds recent chat turns (plus rolling memory) into `gemini-4-live` on connect via `sendClientContent({ turns, turnComplete: false })` and forwards mid-session `text_turn` updates (`gemini-live-1` receives a concise recent-session summary in system instructions).
- **Selectable Live Thinking Depth (`Minimal` / `Low` / `Medium` / `High`).** Keeps `Minimal` for `<1s` fast native audio while letting `Low` / `Medium` / `High` unlock real reasoning inside `Live Only` across PC (`Settings → Voice`) and standalone Phone (`AI` tab). Automatically sends uppercase `thinkingLevel`, omits `FunctionResponse.scheduling` while thinking is enabled, and flushes transcripts on `interactionStatus === "IDLE"` after appending `outputTranscription.text` so Google never rejects the socket with `1007`.
- **Native Live Google Search grounding.** Passes `tools: [{ functionDeclarations }, { googleSearch: {} }]` to `gemini-4-live` and `gemini-live-1` so live voice answers current web facts, docs, weather, and prices directly alongside PC/Phone tools.
- **Proactive Screen Watch Mode (Co-Pilot).** Adds a compact `Watch` pill beside `Screen on` in the PC Control Strip (visible only when Screen is on), plus toggles in **Settings → Voice** and the standalone Phone `AI` tab, enabling `proactiveVideo: true` + `TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO` so Omni watches quietly and speaks up only on meaningful changes, completions, or errors.
- **Custom app/action ASR vocabulary & zero-drop Live sessions.** Feeds pinned taskbar/desktop apps and saved automation phrases into `inputAudioTranscription.customVocabulary`, rotates transparently on `GoAway` using `SessionResumptionConfig` handles without dropping the client, retries once with `minimalFallback` on `1007`/`INVALID_ARGUMENT`, and sends an 85s silent PCM keepalive so long calls never hit Google's 120s media timeout.
- **Android 0.5.25 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.25-omni-release.apk` and `OmniDeskPhone-0.5.25-omni-debug.apk`).

## What's New in v2.0.24

- **Natural unrestricted PC/Phone control & live Windows 11 taskbar awareness.** Exposes `Shell_TrayWnd` taskbar buttons as clickable UIA elements (`TaskbarButton`) and `taskbarApps` in desktop snapshots; adds `desktop_action(action="list_apps")` (taskbar, running windows, User/OneDrive/Public Desktop shortcuts, `Get-StartApps`, Start Menu `.lnk`, `%LOCALAPPDATA%\Programs`) and `desktop_action(action="open_url", url, browser)`; upgrades `Resolve-AndLaunchNativeApp` to launch taskbar pins, Desktop shortcuts, live `Shell_TrayWnd` `Appid:*` entries (`ChatGPT`, `Claude`, `YouTube Music`), Spotify, and per-user installs; defers friendly app names cleanly in `desktop/main.ts`; injects 15s-cached pinned/desktop shortcuts into pre-turn chat context; and adds OneDrive-aware `~/Desktop/...` resolution plus smarter proactive auto-minimize and `checkAiAssistantWindowGuard` handling.
- **Removed artificial taskbar, browser & batching restrictions.** Removes the prompt ban against clicking taskbar/desktop icons (keeping only top-right Close `X` and OmniDesk self-UI protection), enforces **Installed Apps First** and **Phone Home-Screen self-navigation** (`HOME` key before reading `android_phone_screen`), expands `run_steps` and `run_plan` (plus MCP schemas in `register-tools.ts`) to allow `switch_control_target`, `file_system`, `run_command`, `observe_screen`, `get_desktop_state`, `find_element`, `android_phone_*`, and `run_custom_automation`, and stops throwing on `controlAvailable === false` in `browser_cdp_control` / `runDelegatedBrowserLoop` when CDP remote debugging is off.
- **Gemini Live direct wiring, `Live Only` guard & Hybrid delegation guide.** Wires `run_plan`, `desktop_action` (`list_apps`, `open_url`), full `file_system` (`mkdir`, `append`), and expanded `run_steps` directly into Gemini Live; adds an explicit `DIRECT vs DELEGATION GUIDE` across PC, standalone Android, and `README.md`; adds `{ includeDelegation?: boolean }` plus a runtime `Live Only` guard blocking unprompted `delegate_*` calls; upgrades delegated desktop/browser/phone workers (including seamless zero-CDP fallback from `delegate_browser_task` to visual/UIA control of the user's signed-in browser); and logs `reply.modelUsed` on fallback replies.
- **Android 0.5.24 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.24-omni-release.apk` and `OmniDeskPhone-0.5.24-omni-debug.apk`).

## What's New in v2.0.23

- **Zero-FGS in-process Android phone control & process-termination resilience (`OmniDesk Phone 0.5.23`).** Introduces `LocalPhoneControlDispatcher` so standalone phone control talks directly in-process to `AutoControlService` without idle ForegroundService, loopback port, or WakeLock overhead; survives Recents swipe-away (`onTaskRemoved`, live in-memory bridge state, cold-start Accessibility rebind polling); removes overlapping cold-boot permission popups; and preserves paired PC WebView `phone_bridge_request` relay fallback across Cloudflare Tunnel, Tailscale, and LAN while isolating standalone Keystore secrets to `omnidesk.local`.
- **Natural breathing-room Gemini Live Voice, acoustic echo gating & complete speech playback.** Combines Android hardware `AcousticEchoCanceler` + `NoiseSuppressor` with a playback-clock-driven `SpeakerEchoGate` (sending continuous silent PCM frames during AI speech while allowing close-talk barge-in), `START_SENSITIVITY_LOW` + `1100ms` VAD breathing room, `WHEN_IDLE` non-blocking tool scheduling, a `75ms` initial jitter cushion + `64-sample` fade-in ramp, normal-close playback draining, and desktop idle-timer speech hold so spoken replies never self-interrupt or clip.
- **Smooth, minimal Standalone Phone UI/UX & full feature parity.** Adds standalone `run_steps` batching, Hybrid `delegate_phone_task` + automatic failure escalation, live mid-session `Hybrid` ↔ `Live Only` / model / custom-action sync, persistent Keystore-migrated API key & sanitized chat history with **Clear Chat**, live sticky task throbber with human-friendly mobile step captions (`Reading phone screen…`, `Tapping "Play"…`), calm idle Stop / thumb-zone running Stop spinner with physical `POST /stop` gesture cancellation, lightweight inline Markdown + RTL/LTR formatting in phone chat, and an isolated dev-mode `0.0.0.0:3001` Phone Remote LAN/Tailscale bridge while keeping `server.ts` locked to `127.0.0.1`.
- **Android 0.5.23 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.23-omni-release.apk` and `OmniDeskPhone-0.5.23-omni-debug.apk`).

## What's New in v2.0.22

- **Full Standalone Android Phone App (`OmniDesk Phone 0.5.22`, PC pairing optional).** Bundles the code-split mobile web UI directly inside the APK (`https://omnidesk.local/remote?standalone=1`) so the phone app launches straight into Voice & Chat with zero PC required. Adds Android Keystore storage for your Gemini API key and standalone settings (preserved when disconnecting a PC), direct Gemini Live Voice + Floating Voice Orb over other apps, direct Gemini REST chat with multi-step tool calling, 0ms offline Custom Actions / media / navigation commands, dynamic installed-browser detection (`Brave - Beta`), and 1-tap optional **Connect PC** / **Use Phone Without PC** switching.
- **Modular refactor & route code-splitting.** Adds single-source version constants (`shared/version.ts` + `scripts/sync-version.mjs`), browser-safe shared phone observation and Android app/browser modules, decomposed `runtime.ts` runners (`phone-shortcut-runner.ts`, `custom-automation-runner.ts`), extracted `PhonePairingCard` / `PhoneControlsDrawer` components, lazy-loaded `DesktopConsoleApp` routes and drawers (zero `> 500 kB` Vite chunks), and 5 new unit / UI smoke test suites (254+ tests).
- **Android 0.5.22 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.22-omni-release.apk` and `OmniDeskPhone-0.5.22-omni-debug.apk`).

## What's New in v2.0.21

- **Zero-re-pair Phone session recovery & auto-revive.** Coalesces concurrent `401` responses in `remoteFetch()` onto a single silent `/api/remote/revive` call and retries seamlessly with the fresh Bearer token; preserves the saved `sessionCode` across network drops, `5xx` tunnel glitches, and paused PCs—clearing it only on a confirmed host revoke.
- **Connection-failure Refresh throbber & Revoke controls.** Adds a spinning **Refresh** button and recovery card (**Reconnect Session (`XXXX-XXXX`)** / **Refresh Connection**, **Revoke Saved Session**, and **Scan QR / Switch PC**) on the disconnected screen, a slim in-chat **`Reconnecting to PC…` + Refresh** strip when WS/SSE drops, and hides the redundant **Install on Phone** PWA button inside the native Android app.
- **Android Keystore token sync & multi-base failover (`OmniDesk Phone 0.5.21`).** Syncs rotated tokens back to `OmniPairing` / `PhoneBridgeService`, fails over across Wi-Fi LAN and HTTPS Tunnel bases on main-frame WebView load errors with a dark native retry/throbber screen, and aligns the Gemini Live `User-Agent` version header.
- **Android 0.5.21 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.21-omni-release.apk` and `OmniDeskPhone-0.5.21-omni-debug.apk`).

## What's New in v2.0.20

- **Multi-page Home-screen shortcut discovery & tap verification (`OmniDesk Phone 0.5.20`).** Navigates to Home, prioritizes active app windows over system bars, blocks oversized container clicks, sweeps multiple launcher pages (handling `"YT Music, Brave - Beta"`, `"YT\nMusic"`, and `yt` ↔ `youtube`), verifies foreground app launch across node click → center tap → icon-above-label tap, and shows per-step automation summaries.
- **Dynamic installed-browser detection & `Brave - Beta` support.** Detects installed browsers on both Phone (`GET /browsers`, with `/apps` fallback for older APKs) and PC, adds **`Brave - Beta`** (`com.brave.browser_beta`) as a first-class browser with fallback resolution, and groups `Installed` vs `Presets` with a live Refresh button in Custom Actions.
- **Minimalist Phone chat, unified `AI` settings & compact mobile Actions editor.** Removes mock starter prompts, instructional clutter, and idle Recent Actions cards; collapses successful tool calls to compact single-line rows; streamlines Phone controls into **`Quick` · `Actions` · `AI`** without duplicated `Gemini Live Only` toggles; and upgrades the mobile Custom Actions editor with collapsible presets, full-width thumb-friendly 16px inputs, and compact 2-line saved rows.
- **Android 0.5.20 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.20-omni-release.apk` and `OmniDeskPhone-0.5.20-omni-debug.apk`).

## What's New in v2.0.19

- **1-Click `Gemini Live Only` surfaced across PC & Phone.** Positive **`ON` = Live Only / `OFF` = Hybrid** toggles now live directly in the PC Control Strip & Capsule (`Live only` / `Hybrid`), the Header AI Model Dropdown, **Settings → Voice**, the Phone `Quick` tab, Phone Model Picker, and Active Voice Strip—syncing mid-session via `sendContextUpdate` without dropping voice.
- **Enriched minimalist Phone App (`Quick` · `Automations` · `Session`) & synced Custom Actions.** Keeps the single-row header uncluttered while putting media controls, quick Phone navigation keys, 1-tap routines, and the mobile-friendly Custom Actions editor one tap away—live-synced with your PC over `/api/remote/automations`.
- **Media playback controls across Phone, PC, Automations & Voice (`OmniDesk Phone 0.5.19`).** Adds `Play/Pause`, `Play`, `Pause`, `Next`, `Previous`, `Stop`, `Mute`, and `Vol+/−` via Android `AudioManager.dispatchMediaKeyEvent`, Windows extended virtual keys (`0xAD`–`0xB3`), `phone_media` / `pc_media` custom automation steps and presets, the Phone `Quick` transport bar, and instant spoken voice commands.
- **Frozen top Split Screen + independent auto-scrolling chat on Phone.** Portrait Split mode pins the live screen stage at the top (`max-h-[25dvh]`, `overscroll-contain`) while chat scrolls independently and always tracks the latest message (never dragging the screen off-frame).
- **Android 0.5.19 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.19-omni-release.apk` and `OmniDeskPhone-0.5.19-omni-debug.apk`).

## What's New in v2.0.18

- **Custom Action Automations (`Settings → Custom Actions`).** Instant zero-delegation voice & chat routines across Phone and PC with 1-click presets (including **Play YT Music (Phone Brave Shortcut)** with automatic Brave URL fallback), an inline multi-step editor, trigger phrase matching across Gemini Live, Text Chat, and Phone Voice, and a 1-click **Run** test button.
- **Direct Live Only mode (`Settings → Voice`).** Toggle off **Auto-Delegate Complex or Failed Actions to Picked Model** to keep Gemini Live executing PC, Phone, batched `run_steps`, and custom actions directly with lowest latency (auto-escalation disabled unless you explicitly ask to delegate).
- **Phone actions inside `run_steps` batching.** Batch multi-step `android_phone_action`, `android_phone_screen`, and `wait` sequences in one fast local round-trip without switching off the phone lane or capturing desktop screenshots.
- **Specific-browser URL opening on Android & Windows (`OmniDesk Phone 0.5.18`).** `open_url` now accepts an optional `browser` target (`brave`, `chrome`, `edge`, `firefox`, `samsung`, `opera`, or package ID) on both Android (`AutoControlService.openUrl`) and Windows PC (`pc_open_url`, launched safely via direct `spawn` with fallback to the default browser).
- **Android 0.5.18 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.18-omni-release.apk` and `OmniDeskPhone-0.5.18-omni-debug.apk`).

## What's New in v2.0.17

- **Live Voice sees full phone controls & installed app lists.** Fixes `summarizeLiveToolOutput` truncation so `android_phone_screen` always keeps `snapshot_id` + compact `elements` (instead of dropping them behind raw `uiTree`), and `list_apps` returns compact app labels/packages with `totalApps` and `text="<query>"` search filtering.
- **Automatic Live Voice → Execution Model escalation.** Hands off directly to `delegate_phone_task` (or `delegate_desktop_task`) using your picked model when `launch_app` hits `package_missing`, after 2 consecutive action failures, or after 2 repeated identical blind taps/clicks—streaming progress labels and speaking the final delegated report.
- **Home-screen browser shortcut fallback & full-screen Android tap accuracy (`OmniDesk Phone 0.5.17`).** When `launch_app` returns `package_missing` (e.g., Brave/Chrome PWA shortcuts like `"YT Music"`), OmniDesk inspects the current screen or Home screen and taps the matching shortcut label directly. Uses `WindowManager.getMaximumWindowMetrics()` (API 30+) / `Display.getRealMetrics()` (API 29) across `/status`, UI bounds, `scroll`, and `dispatchGesture` so visual taps align with full physical screen coordinates.
- **Android 0.5.17 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.17-omni-release.apk` and `OmniDeskPhone-0.5.17-omni-debug.apk`).

## What's New in v2.0.16

- **Persistent background phone relay & survival (`OmniDesk Phone 0.5.16`).** Moves the PC ⇄ Phone WebSocket relay (`role=phone_bridge`) directly into `PhoneBridgeService` with `specialUse` foreground service type on Android 14+ (avoiding the 6-hour `dataSync` limit), `PARTIAL_WAKE_LOCK` + `WifiLock`, `ConnectivityManager.NetworkCallback`, `BootReceiver` auto-restart, direct-LAN unreachable backoff, and relay fallback fixes across both chat and voice.
- **Zero-ADB phone screenshots & full phone controls.** Enables `flagReportViewIds`, `flagRetrieveInteractiveWindows`, `flagIncludeNotImportantViews`, and `canTakeScreenshot` on Android 11+ (API 30+) for live visual phone screenshots over Wi-Fi / 5G without ADB. Adds `scroll`, `open_url` (including `settings:*` shortcuts), `wake`, `list_apps` with fuzzy label launch verification, clipboard sync (`clipboard_read` / `clipboard_write`), IME Enter (`press_enter`), `append`, expanded hardware/navigation keys, and hardened typing & node-click fallbacks.
- **Dual-device concurrent execution & Live Voice auto-reconnect.** Splits `PriorityArbiter` locking into independent `pc` and `phone` lanes with cross-lane re-entrancy so PC and Phone tasks execute simultaneously without 409 conflicts, adds optional always-on Live Voice (`idleTimeoutSec <= 0`), and automatically reconnects Phone Live Voice across transient Wi-Fi ↔ 5G handoffs.
- **Unified active PC Capsule & Android Floating Execution Orb.** Tags live action steps with `device: 'pc' | 'phone'`, keeps the PC Capsule visible during active runs with a clickable `PC` / `PHONE` target chip and teal phone edge glow, and upgrades the Android overlay to auto-appear in `EXEC · PHONE` / `EXEC · PC` mode even without Live Voice—complete with gesture touch-through and bidirectional Stop / long-press Hard-Stop.
- **Android 0.5.16 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.16-omni-release.apk` and `OmniDeskPhone-0.5.16-omni-debug.apk`).

## What's New in v2.0.15

- **Background Phone Live Voice survival (`OmniDesk Phone 0.5.15`).** Minimizing OmniDesk Phone or switching to Home, YouTube Music, Chrome, or Settings during phone-wide control no longer closes your Gemini Live voice session. Promotes the Android bridge to an Android 14+ `dataSync|microphone` foreground service with **Open** / **Stop** controls and keeps `AudioRecord` + WebView live while an active voice session is running.
- **System-wide Android Floating Voice Orb capsule.** Whenever OmniDesk Phone is minimized during an active live conversation, a draggable PC-capsule-style Voice Orb floats over other apps (via Accessibility overlay with zero extra permissions and hidden from UI inspection scans)—showing reactive User/AI voice levels, `LIVE · PHONE` / `LIVE · PC` target badge, live action status captions, AI mute/unmute, tap-to-return, and Stop.
- **Suppress NVIDIA GeForce Overlay & transient GPU/OS HUDs.** Filters `NVIDIA GeForce Overlay`, `NVIDIA Overlay`, `NVIDIA Share`, `CEF-OSC-WIDGET`, `Xbox Game Bar`, `RTSS`, and `Windows Input Experience` out of Windows desktop inspection and window lists, adjusts the OmniDesk Edge Glow overlay height by 1px so NVIDIA ShadowPlay stops mistaking it for a fullscreen 3D game, and instructs Gemini Live to ignore transient GPU/recording HUDs unless asked.
- **Android 0.5.15 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.15-omni-release.apk` and `OmniDeskPhone-0.5.15-omni-debug.apk`).

## What's New in v2.0.14

- **One-scan Wi-Fi, Phone Hotspot & 4G/5G pairing.** Enabling Phone Remote on Windows now automatically starts the Cloudflare HTTPS Tunnel in the background and upgrades the QR live to embed your LAN addresses plus the HTTPS tunnel URL—preventing Windows Public Firewall and cellular-tethering connection failures when your PC is connected to your phone's hotspot.
- **Network-aware fast failover on Android (`OmniDesk Phone 0.5.14`).** Automatically detects Wi-Fi vs. Mobile Data/Hotspot: tries the HTTPS tunnel first on 5G/hotspot, uses a fast 2.5s LAN connect timeout on Wi-Fi (eliminating 10s hangs), supports multi-LAN fallback (`lans=`), and ranks the phone's Wi-Fi/hotspot IP ahead of carrier cellular (`rmnet`) when registering the local phone bridge.
- **Streamlined 1-tap Android pairing screen & plain-English diagnostics.** Promotes **Scan QR Code** to the hero button, stops auto-hijacking the microphone on launch while unpaired, collapses manual link/code entry behind a toggle, adds 1-tap clipboard link paste, shows a live network badge + connecting progress spinner, and replaces raw socket exceptions with actionable troubleshooting hints.
- **Android 0.5.14 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.14-omni-release.apk` and `OmniDeskPhone-0.5.14-omni-debug.apk`).

## What's New in v2.0.13

- **Sub-second Gemini Live execution (fixes 26s hang & `"A system error occurred"`).** Connects `gemini-4-live` in fast native mode without the background-thinker stall, batches multi-tool responses with `INTERRUPT` scheduling so spoken answers always read real screen/tool data, forwards on-demand screenshots even when continuous **Screen** sharing is off, and keeps PC ⇄ Phone target context synced mid-session via `sendContextUpdate`.
- **Hybrid Live Voice → Picked Model handoff for both PC and Phone.** Quick 1–2 step commands execute directly through `gemini-4-live` in <1s, while complex multi-step workflows automatically hand off via `delegate_desktop_task`, `delegate_browser_task`, and the new `delegate_phone_task` to your currently selected top-bar reasoning model—keeping the voice session alive and streaming live sub-step progress labels to both the PC Console and Android Phone Voice Orb.
- **Smoother PC & Android live audio.** Pre-warms 24 kHz playback audio contexts on user tap on both desktop and Android WebView, tunes mic activity thresholds, resets idle countdowns across active delegation steps, and surfaces live tool errors cleanly.
- **Android 0.5.13 APKs.** Built and signed automatically in CI alongside Windows installers (`OmniDeskPhone-0.5.13-omni-release.apk` and `OmniDeskPhone-0.5.13-omni-debug.apk`).

## What's New in v2.0.12

- **Seamless PC ⇄ Phone switching & full paired control.** Natural voice/chat switches in both directions preserve the full task (e.g., *"switch to PC and open Chrome"* or *"open YouTube on my phone"*), with direct full control for paired devices and a built-in `switch_control_target` tool.
- **Speech-activated Voice Orb & 16 kHz mic resampling.** Properly resamples 48 kHz / 44.1 kHz Android & desktop mics to 16 kHz PCM without loopback echo, with adaptive hands-free voice wake for the floating Voice Orb.
- **Minimal 1–2 step pairing & mobile UX.** Clean 2-step QR pairing on desktop and a compact single-row mobile header with direct `PC | Phone` switching and a Controls drawer.
- **Android 0.5.12 APKs (built automatically in CI).** Fixes UTF-8 byte parsing, Accessibility `SET_TEXT` input, node recycling, and WebView bridge endpoints (`/health`, `/node_action`, `/key`), automatically built and signed on GitHub Actions alongside Windows installers.

## What's New in v2.0.11

- **Phone Home, Back and Recents.** Phone Self-Control can press HOME, BACK, RECENTS and NOTIFICATIONS, so go to my phone home screen works. Update the phone app to 0.5.11 for this.
- **No false lockouts after a failed phone action.** When the phone reports a failure, the next action is no longer blocked by the interrupted-action guard. The guard still protects against timeouts and crashes.
- **Pairing QR uses a live PC address** (from v2.0.10). The QR uses the current Wi-Fi address or a newly started tunnel instead of a stopped Cloudflare host.
- **Android 0.5.11 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.11-omni-release.apk`. Pairing and remote authentication stay the same.

## What's New in v2.0.9

- **Phone Live model picker.** The paired phone model menu lists Gemini Live models under **Live API · Voice and Screen**. Selecting one changes the Live session without changing the chat model.
- **Snapshot-bound desktop and phone actions.** Desktop and phone taps stay tied to a fresh observation. A stale or moved control is refused instead of clicked at the old point.
- **Window OCR stays on the requested window.** `compile_ui` and `find_element` read the named window instead of the whole virtual screen.
- **Android 0.5.9 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.9-omni-release.apk`. The phone app can act on named Accessibility controls from a phone snapshot.

## What's New in v2.0.8

- **Phone mic starts Gemini Live.** Live Mic and Hold to Talk open a Gemini Live session on the paired phone. Spoken AI replies turn on as soon as the mic is active.
- **Gemini Live can control the phone.** While Phone is the target, Live Voice inspects and operates the phone itself.
- **Movable voice meter.** A small draggable indicator shows both your voice and Gemini Live's voice. Tap it to mute or unmute the AI.
- **Android 0.5.8 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.8-omni-release.apk`. The phone app grants microphone access to Gemini Live.

## What's New in v2.0.7

- **Phone working text follows the target.** While Phone is selected, the phone chat says **Working on your phone...**.
- **Phone control uses the paired session.** When the phone is connected through the HTTPS tunnel, the PC sends phone screen and action requests back over that session. OmniDesk Phone 0.5.7 answers them on the phone, so phone control does not need the PC to open the phone's local bridge address.
- **Android 0.5.7 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.7-omni-release.apk`.

## What's New in v2.0.6

- **Phone control stays on the phone.** Switching the target to Phone, or saying **Hey Omni**, **switch to phone**, or **control this phone**, moves control onto the phone. PC mouse and keyboard actions are blocked while the phone is the target.
- **Cleaner phone chat.** Model, session, voice, and screen controls sit in dropdown menus so the chat stays visible. The Accessibility bar hides after Accessibility is granted.
- **Android 0.5.6 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.6-omni-release.apk`.

## What's New in v2.0.5

- **Phone connection and self-control.** Pair OmniDesk Phone, then control this PC from the phone. Phone self-control uses Accessibility on the phone. Developer options, USB debugging, and wireless debugging are not required.
- **Standalone phone voice.** OmniDesk Phone can take a spoken task on the phone without a PC session. Opening the app listens once after the microphone is allowed, runs the task, then turns the microphone off. There is no always-on listener.
- **Short What's new.** The update screen shows a short list of what changed.
- **Automatic PC update.** With automatic install on, a newer packaged Setup release downloads and installs without Download or Restart. Phone updates still need the Android **UPDATE** tap.
- **Android 0.5.5 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.5-omni-release.apk`.

## What's New in v2.0.4

- **Phone chat clears the top bar.** Paired chat no longer stacks the native OmniDesk header and Show screen above the Phone Remote header. Chat, the model picker, the session code, and the action stream start below the status bar.
- **The bottom bar is used.** The unused band under the composer is now the Native screen button, with padding above the navigation bar and the keyboard.
- **Android 0.5.3 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.3-omni-release.apk`.

## What's New in v2.0.3

- **QR pairing finishes in one step.** The pairing QR carries the PC address, the one-time pairing token, and the 6-digit code. OmniDesk Phone 0.5.2 saves the session code returned by pairing and opens chat with that session, so the code does not have to be typed again.
- **Phone action throbber.** While a task is running, the phone shows a spinner and the live list of actions.
- **Android 0.5.2 APKs.** Debug and release APKs are attached to this release. Connect → Phone Remote downloads `OmniDeskPhone-0.5.2-omni-release.apk`.

## What's New in v2.0.2

- **Minimized windows stay in the window list.** Desktop inspection that asks only for windows now uses the Win32 window list, so minimized taskbar apps remain visible when the UI tree is not requested.
- **Release workflow attaches the Android APKs.** The Windows release publishes the debug and release APKs and writes `SHA256SUMS.txt` entries for the installers and both APKs.
- **Updater feed.** Installed Windows builds can fetch `latest.yml` from this release and update from v2.0.1.

## What's New in v2.0.1

- **Phone Scan QR opens the camera.** OmniDesk Phone 0.5.1 connects the Scan QR button to the camera and pairs from the PC QR code.
- **Release APK LAN pairing.** The release APK can pair to the PC LAN address, for example `http://192.168.1.5:3841`, instead of failing with a network security policy error.
- **LAN first, then tunnel.** When Phone Remote has both a LAN address and a Cloudflare HTTPS tunnel, the pairing QR includes both. The phone tries the LAN address first and the tunnel second.

## What's New in v2.0.0

- **Phone Remote APK download.** Connect → Phone Remote now has a Download APK button, copyable release URL, and QR code for `OmniDeskPhone-0.5.0-omni-release.apk`.
- **Phone and tunnel model switching.** Paired Phone Remote sessions, including Cloudflare tunnel sessions, can list and change the PC agent model through authenticated `/api/remote/models` and `/api/remote/model`. The change uses the same provider setting as the desktop console. `/api/providers` stays off the remote API.
- **Unused guide assets removed from the Android package.** Debug and release APKs were rebuilt without the unused Skydive/Mac guide PNGs and login viewer.

## What's New in v1.9.0

- **Floating capsule fixed on minimize/expand.** Minimizing now hides the window before showing the pill; expanding restores a console-sized window instead of leaving a broken 190×60 window on screen.
- **Phone Bridge onboarding with no developer options.** The Android app has a dedicated Phone Bridge screen: enable accessibility once, start the local bridge, and copy its address/token. No USB debugging or wireless debugging is required. The main app remains the launcher; Phone Bridge opens from the app toolbar and is not a second launcher icon.
- **Android 0.5.0 APK rebuilt and tested.** Debug and release APKs rebuilt; debug installs and launches on an emulator, and the release is signed with the demo key. See the Android Phone App section below.

## Android Phone App (direct APK)

| Artifact | Install | Notes |
| --- | --- | --- |
| **Release APK** | [`OmniDeskPhone-0.5.35-omni-release.apk`](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/OmniDeskPhone-0.5.35-omni-release.apk) | Signed release key; standalone phone mode, background Live Voice, floating Voice Orb capsule & optional Wi-Fi/Hotspot/5G PC pairing |
| **Debug APK** | [`OmniDeskPhone-0.5.35-omni-debug.apk`](https://github.com/Salamony4all/omnidesk/releases/download/v2.0.35/OmniDeskPhone-0.5.35-omni-debug.apk) | Allows cleartext LAN HTTP for trusted-LAN testing |

Install with a file manager (allow unknown sources) or `adb install -r <apk>`. For a clean phone reinstall, uninstall the old OmniDesk Phone first, then install the 0.5.33 release APK. On launch, OmniDesk Phone opens directly in **Standalone Mode** with no PC required — add your Gemini API key under **Settings (⚙) → AI** for direct Gemini Live voice & tool-calling chat (offline Actions, media controls, and basic app launches work right away). Enable **Accessibility → OmniDesk** only when the phone asks. Developer options and wireless debugging are not required. To optionally pair with a PC, tap **Connect PC** and scan the QR code under **Connect → Phone Remote** on Windows. The pairing QR carries the PC LAN addresses, HTTPS tunnel URL, pairing token, and 6-digit code. On Wi-Fi, the phone tries LAN first (2.5s fast timeout) then HTTPS tunnel; on Phone Hotspot or 4G/5G mobile data, it connects over the HTTPS tunnel immediately. After pairing, the phone keeps the session code and does not ask for it again. Tap **PC | Phone**, or say *"switch to phone"* / *"switch to PC"*, to control either device smoothly. Enable hands-free voice wake or tap the floating Voice Orb to run fast Gemini Live voice commands and multi-step delegated workflows across screens—when OmniDesk Phone is minimized during an active conversation, the session stays live and a draggable Floating Voice Orb capsule appears over other apps. The APK is attached to the v2.0.33 GitHub release, and Connect → Phone Remote offers the same release APK with a download button and QR code.

## What's New in v1.8.0

- **Installable Android & iPhone App via QR Code (PWA).** Scan the QR code in **Connect → Phone Remote** and tap **Install on Phone** (or Safari **Share → Add to Home Screen**) to install **OmniDesk Remote** full-screen onto your Home Screen with offline detection and Screen Wake Lock while streaming.
- **Control PC from Phone with Pinch-to-Zoom & Safety Guards.** Two-finger pinch-to-zoom (`1×–3×`) + `Fit` reset, 300ms post-zoom/fullscreen stale-tap guard, automatic `cancel_drag` release on cancel/disconnect, and a last-frame freeze overlay with 1-tap Reconnect.
- **Autonomous Phone Self-Control (`PC ⇄ Phone` Swap + AI/MCP/Voice Tools).** Toggle between **PC** and **Phone** mode from your phone or Console Control Strip. Pair Android 11+ Wireless Debugging once under **Connect → Phone Remote** to give AI chat, Gemini Live, and MCP hosts (`android_phone_screen`, `android_phone_action`) full phone inspection, tap/swipe/type control, and natural app launching (*"Open WhatsApp"*, *"Open YouTube"*).
- **Hold-to-Talk (350ms Dead-Man Guard) & Continuous Live Mic Toggle.** Choose between Hold-to-Talk and Continuous Live Mic (always starting muted, auto-muting on hide or hard stop), with a built-in **Test Mic** audio check right in the Phone Remote composer.
- **Google Live API & Computer Use Models Built-In.** Paginated Google AI model discovery now surfaces **Computer Use Preview** (`computer-use-preview`, with `safety_decision` confirmation support), native **Computer Use** badges on Gemini 3/4 models, and **Live API · Voice & Screen** models (`gemini-4-live`, `gemini-live-1`) directly in the Header switcher, Providers & Models filters, Floating Capsule, and **Settings → Voice**.

## Key Features

- **Priority Control Model** — MCP hosts have first priority, followed by local chat and then voice. Passive sharing can continue during a handoff.
- **24 MCP Tools (`stdio` & HTTP)** — UI Automation compiler (`compile_ui`, `find_element`, `inspect_element`, `smart_click`), snapshot-bound actions, `annotate_screen`, batched `run_steps` and `run_plan`, delegated reasoning workers (`delegate_desktop_task`, `delegate_browser_task`, `delegate_phone_task`), desktop & Chrome/Edge CDP control, Android phone self-control with snapshot-bound taps (`android_phone_screen`, `android_phone_action`), clipboard, shell/filesystem, `pause_for_user`, `recall_context`, `confirm_interrupted_action`, and background dev servers.
- **Installable Phone Remote, 30–60 FPS WebRTC & `PC ⇄ Phone` Swap** — Install via QR code on Android/iOS, control your PC from your phone with pinch-to-zoom, Hold-to-Talk / Live Mic voice, and swap seamlessly to autonomous Android phone self-control via Wireless Debugging.
- **Multi-Provider Keys & Live Switcher** — Encrypted local keys for Google AI (Free/Billed auto-fallback), Anthropic, Ollama, OpenRouter, NVIDIA NIM, and OpenAI-compatible endpoints, mirrored live across Settings, Header, and Floating Capsule.
- **Built-in Safeguards** — Cheapest-first observation (UIA → WinRT OCR → optional in-memory screenshot, never written to disk), `NO_VISION` privacy mode, 1s human-idle yield, double-`Esc` hard stop, 300ms pre-click guard, password redaction, and `Win+L` / `Ctrl+Alt+Del` hard blocks.

## Quick Setup

### Development
```bash
npm install
npm test
npm run test:e2e
npm run dev
```
Console & HTTP MCP run on `http://127.0.0.1:3000` (dev) or `http://127.0.0.1:3840` (Windows `.exe`). Local `stdio` MCP: `npm run mcp:stdio`.

The end-to-end test runs the built server on loopback with a temporary profile and a simulated browser connection. It exercises MCP handoff, delayed controls, batch verification, hard stop, and resume. It requires no provider keys or desktop capture.

### Live controls, voice & handoffs

The console and floating capsule show who has control, the active safety policy dropdown, and the state of screen sharing, voice, and AI voice output mute.
- **Hybrid Gemini Live Voice / Screen** uses a Google AI key and runs **Gemini 4 Live** (`gemini-4-live`, default) or **Gemini Live 1** (`gemini-live-1`) in fast native mode for sub-second direct actions, while automatically delegating complex multi-step PC, browser, and Android phone workflows (`delegate_desktop_task`, `delegate_browser_task`, `delegate_phone_task`) to your selected top-bar reasoning model with live sub-step progress streaming. Starting **Screen** alone sends changed frames to Gemini without opening the microphone, playing audio, or accepting live tool calls. Muting **AI voice** silences spoken output while keeping voice commands and tool execution active.
- **Local ASR (optional)** can be downloaded after install in **Settings → Voice** (Whisper Tiny / Base / Small) to transcribe spoken commands locally and route them through your currently selected text/agent provider.

When an MCP host takes control, voice stops and an existing screen stream continues in view-only mode. Restart voice explicitly after the host releases control. **Pause host** only pauses external MCP actions. **Stop** ends automation and the live session.

If a batch stops, its recovery details identify the last verified step, steps with uncertain results, and the first unattempted step. Inspect the current state before continuing to avoid repeating an action that already took effect.

#### Gemini Live Direct Wiring vs. Hybrid Delegation Guide

Gemini Live (`gemini-4-live` / `gemini-live-1`) is wired directly to native PC and Android tools with `NON_BLOCKING` function calls — no forced delegation is required for everyday control. Choose between **`Live Only`** (direct) and **`Hybrid`** (direct + background delegation) right from the Control Strip, Header model menu, Phone `Quick` tab, or **Settings → Voice**:

| Mode | Best For | How It Executes |
| --- | --- | --- |
| **Direct Native Wiring** *(always active in both modes)* | Instant `<1s` control: app checks (`list_apps`), launching/focusing apps, clicking live taskbar & desktop icons (`smart_click`), opening URLs in your signed-in browser (`open_url`), native `file_system` (`~/Desktop/...`), media/volume keys, clipboard, `run_command`, `PC ⇄ Phone` switches (`switch_control_target`), `run_custom_automation`, and known multi-step `run_steps` (64 steps) / `run_plan` (32 steps) | Runs natively in-process through OmniDesk's tools without waking a second reasoning model. |
| **`⚡ Live Only` ON** *(Default)* | Lowest latency & lowest token usage across both Voice and Text Chat | Gemini Live executes 100% of single and multi-step workflows natively itself for both Voice and typed Text Chat (AI voice stays **100% muted** on typed text turns, even while an unmuted Voice session is open) and refuses background `delegate_*` calls unless you explicitly say *"delegate"*. |
| **`Hybrid` (Auto-Delegate ON)** | Complex, open-ended multi-screen workflows | Executes direct actions & deterministic `run_steps`/`run_plan` batches directly in `<1s`, routes typed text to the selected top-bar reasoning model when Voice is off (or silently into the active Live session when Voice is open), and hands off exploratory visual-reasoning loops (`delegate_desktop_task`, `delegate_browser_task`, `delegate_phone_task`) — or auto-escalates after 2 failures / repeated blind taps — with live sub-step progress captions. |

- **Installed Apps First & Free Taskbar Control:** Both Gemini Live and delegated workers see live Windows 11 `Shell_TrayWnd` taskbar buttons and Desktop shortcuts directly and can click or launch installed apps (ChatGPT, Claude, Antigravity, Cursor, Spotify, YouTube Music) without guessing website URLs.
- **Phone Home-Screen Self-Navigation:** When asked what is on the phone Home screen while OmniDesk Phone or another app is open, the model presses `HOME` itself before reading `android_phone_screen`.
- **Full Gemini 4 Live / Live 1 Capabilities (PC & Standalone Phone):**
  - **Chat ↔ Voice History Seeding (`gemini-4-live`):** Automatically seeds recent chat turns (and rolling memory) on connect via `sendClientContent` so voice inherits active text-chat context seamlessly (`gemini-live-1` receives a concise summary in system instructions).
  - **Selectable Live Thinking (`Minimal` / `Low` / `Medium` / `High`):** `Minimal` keeps `<1s` fast native audio; `Low` / `Medium` / `High` unlock real background reasoning inside `Live Only` (automatically omitting `FunctionResponse.scheduling` and waiting for `interactionStatus === "IDLE"` to avoid `1007` errors).
  - **Native Live Google Search Grounding:** Enabled alongside desktop/phone tools (`tools: [{ functionDeclarations }, { googleSearch: {} }]`) for instant voice answers on live web facts, docs, weather, and prices.
  - **Proactive Screen Watch Mode (Co-Pilot):** Optional `Watch` toggle (shown on the Control Strip while Screen is on, in **Settings → Voice**, and in the standalone Phone `AI` tab) enables `proactiveVideo: true` + `TURN_INCLUDES_AUDIO_ACTIVITY_AND_ALL_VIDEO` so Omni watches quietly and speaks up only on errors, completions, or meaningful changes.
  - **Custom App/Action Vocabulary & Zero-Drop Sessions:** Feeds pinned taskbar/desktop apps and saved automation phrases into `inputAudioTranscription.customVocabulary`, rotates seamlessly on `GoAway` using `SessionResumptionConfig` handles without dropping the client, and sends an 85s silent PCM keepalive so long calls never hit Google's 120s media timeout.

### Browser control

OmniDesk first checks for a running Chrome, Edge, or Brave profile with remote debugging enabled. Approve the browser prompt only for a profile you want OmniDesk to control. Set `OMNIDESK_BROWSER_USER_DATA` to select a specific user data directory for profile discovery. OmniDesk also checks local debugging ports 9333 and 9222.

Without a controllable session, navigation opens the URL in your default signed-in browser (Brave, Chrome, Edge, or Firefox) and reports `controlAvailable: false`. Both direct tools (`desktop_action(action="open_url", url=..., browser=...)`) and `delegate_browser_task` work seamlessly without CDP by opening the URL in your real signed-in browser and automatically falling back to visual + UIA desktop control. To allow OmniDesk to launch a separate signed-out browser when it cannot connect, set `OMNIDESK_ALLOW_ISOLATED_BROWSER=1` before starting the server.

### Build Windows `.exe` & Connect MCP Clients
```powershell
# Build NSIS Setup + Portable .exe
powershell -ExecutionPolicy Bypass -File .\scripts\build-exe.ps1

# Auto-configure Codex, Claude Desktop, and Google Antigravity
powershell -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1
```

## Publishing a Release

Keep the root and desktop package versions, server version, download links, and release notes in sync. Run the tests and build, then push a matching version tag such as `v2.0.28` (or trigger **Release Windows (.exe) & Android (.apk)** via GitHub Actions). The release workflow automatically builds and signs both Windows executables (`latest.yml` + blockmap) and both Android APKs, generates `SHA256SUMS.txt`, and publishes everything to GitHub Releases so existing Windows and Android installs auto-detect the update.
