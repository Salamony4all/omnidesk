# OmniDesk Phone App — native Android controller

## Goal

A real, downloadable Android APK that pairs with the OmniDesk PC app and gives
full remote control: view the PC/phone screen, tap/drag/scroll/type/hotkeys,
voice commands, and switch control target between PC and phone. Android first.
NOCA (research/benchmark) and Skydive iOS are separate phases, only if required.

## Architecture

- **Host:** existing OmniDesk PC app/server. It already exposes:
  - `/api/remote/pair/exchange` — QR token / 6-digit code / session code -> bearer token.
  - `/api/remote/sse-ticket` — single-use WebSocket ticket.
  - `/api/remote/ws?ticket=...` — binary JPEG frames (4-byte BE header length +
    JSON meta + JPEG) and JSON `input` actions (`move`, `click`,
    `double_click`, `right_click`, `drag`, `scroll`, `type`, `hotkey`),
    `input_ack`, `control_target`, `stream_hello`, `locked`, etc.
  - `/api/remote/voice-command` — transcript -> PC/phone voice action.
  - Existing ADB Android self-control, safety/arbiter, sessions/audit, remote
    access (Tailscale/tunnel/LAN).
- **Client:** native Android app (Kotlin/Java), derived from the MIT Skydive
  Mobile Android app (DiveRelay) for the proven surface/control/voice UX.
  Replace its DiveRelay transport/pairing/H.264 decoder with OmniDesk pairing,
  `/api/remote/ws`, JPEG decoding, and input mapping. Keep attribution/license.
- **Voice:** Android `SpeechRecognizer` (PTT on release, live partial/final)
  -> `/api/remote/voice-command`; mic test. No server-side audio stream required
  for v1; if live streaming is needed later, add an audio endpoint.
- **Target swap:** send `control_target` (`pc`/`phone`); the PC runtime/ADB
  switches the capture/input target. PC-side ADB phone self-control remains.

## App scope (v1)

1. Pair: scan QR / enter 6-digit code / paste pairing link or session code;
   store bearer token securely (Keystore/EncryptedSharedPreferences).
2. Stream: binary JPEG frames, fit/zoom/pan, tap/drag/scroll, keyboard,
   hotkeys, input acks/retry, reconnect with last-frame freeze.
3. Voice: PTT (hold to speak, release to send) and live mic (partial/final),
   mic test, mute/auto-stop when backgrounded.
4. Target swap PC <-> phone; status/errors; foreground service/notification so
   the stream/voice survives backgrounding (phase 1.5).
5. Safe input: normalized 0..1000 coordinates, drag/idle cancel, rate limits
   inherited from the server, no hidden clicks.

## Integration with the referenced repos

- **Skydive Mobile (MIT):** Android client base/UI/control/voice/pairing UX.
  Adapt to OmniDesk; retain LICENSE/NOTICE and attribution. Not a Mac host.
- **NVIDIA/NOCA (Apache-2.0):** not needed for phone control. Optional separate
  research/eval module (planner/executor/assessor, multi-VM/parallel, benchmarks,
  Lite mode, VM/sandbox, traces). Add only if the user wants research features.
- **skydive-ios:** iPhone controller; separate iOS phase. Not required for the
  Android APK; do not mix Swift/iOS into the Android build.

## Build

- JDK 21 (Temurin), Android command-line tools, SDK 37 + build-tools 37.0.0
  (fallback 36), Gradle 9.6.0 wrapper, AGP 9.4.0, compileSdk 37/targetSdk 36,
  minSdk 29.
- Build debug/release APK; generate/install a release keystore; document that
  changing signing keys requires re-pairing.
- Optional GitHub Actions workflow to build/publish the APK without local SDK.

## Testing

- Local OmniDesk dev server (`127.0.0.1:3999` or packaged `3840`) + Android
  emulator/device: pair, stream, tap/type/scroll, swap target, voice PTT/live,
  reconnect, background/foreground.
- Measure latency/frame rate/input ack; verify no misdirected input; verify
  token storage/revocation; verify APK build/signature.
- Without a physical device, claim build/handshake/protocol verification only;
  device smoothness needs a real phone test.

## Risks / notes

- Android speech recognizer behavior varies by device/provider; live mic may be
  less reliable than PTT; degrade gracefully.
- LAN http vs https: support http for private LAN/localhost, HTTPS otherwise;
  self-signed TLS needs a documented trust path or tunnel URL.
- Foreground service/notification and battery/background behavior need device
  tuning.
- Screen recording/save and locked-machine sign-in remain separate gaps/phases.