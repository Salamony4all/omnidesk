# OmniDesk Phone — Android client

Native Android client for OmniDesk. It reuses the PC app's existing pairing, WebSocket
stream, input, voice and target-swap protocols; it does not define a new remote protocol.

- Package: `com.omnidesk.phone`
- Version: `0.5.9-omni` (versionCode 20)
- minSdk 29 / targetSdk 36 / compileSdk 36
- App label: `OmniDesk Phone`

## Download / install

| Artifact | Size | SHA-256 | Signing |
| --- | ---: | --- | --- |
| `dist/OmniDeskPhone-0.5.9-omni-debug.apk` | 15,034,370 | `49af97b8bc0170889e0b08447f1453cba14dd8ddbe9eded7561cc5b3e9f0d667` | Android debug key; allows cleartext LAN HTTP for testing |
| `dist/OmniDeskPhone-0.5.9-omni-release.apk` | 12,426,183 | `2be5947a7973737776540ca21dc54fd95e122fa6fc6c303a69ed3950c834e45b` | Demo release key (`android/release.keystore`); LAN HTTP and HTTPS tunnel pairing |

The v2.0.9 GitHub release attaches these APKs:

- Release: `https://github.com/Salamony4all/omnidesk/releases/download/v2.0.9/OmniDeskPhone-0.5.9-omni-release.apk`
- Debug: `https://github.com/Salamony4all/omnidesk/releases/download/v2.0.9/OmniDeskPhone-0.5.9-omni-debug.apk`

For a clean reinstall, uninstall the old OmniDesk Phone, install the 0.5.9 release APK, enable Accessibility when asked, and pair again from the PC QR.

Install with a file manager (allow unknown sources) or `adb install -r <apk>`.
The debug and release APKs are signed with different keys: uninstall one before
installing the other on the same device.

The debug and release builds both allow LAN HTTP pairing to the PC address, for example
`http://192.168.1.5:3841`. The release build still prefers the HTTPS tunnel when the
pairing QR includes both a LAN address and a tunnel address: the phone tries LAN first,
then the tunnel. See "Pairing" below.

`OmniActivity` is the only launcher activity. It shows the pairing screen first; the
**Phone bridge (no ADB)** button in the connected controls opens `BridgeActivity`,
which enables accessibility and starts the local bridge without USB/wireless debugging.
`BridgeActivity` is intentionally not a second launcher icon.

## What the app does

- **Pairing:** QR scan or manual pairing link / 6‑digit code plus the PC address.
  The pairing QR carries the PC address, the one-time pairing token, and the 6-digit
  code. The app exchanges that payload for a bearer token and session code, stores
  both, and opens chat with the session already paired.
  It calls the existing `/api/remote/pair/exchange`, `/api/remote/sse-ticket` and
  `/api/remote/ws` endpoints, stores the bearer token in Android Keystore-backed
  encrypted preferences, and opens the live stream.
- **Action throbber:** While a PC task is running, chat shows a spinner and the live
  action list. The native screen shows the same working panel.
- **Live screen:** binary JPEG frames from the WS; tap/drag/type/hotkey/scroll input,
  with move coalescing, the stale-tap guard and drag cancel.
- **Voice:** push-to-talk and live microphone start Gemini Live on the paired session.
  Spoken AI replies turn on when the mic is active. A movable meter shows both the
  user's voice and Gemini Live's voice. While the target is Phone, Live Voice controls
  the phone itself. The phone model menu lists Gemini Live models separately from chat
  models. **Hey Omni**, **switch to phone**, or **control this phone** switches
  to phone control. **switch to PC** switches back.
- **Phone snapshots:** Accessibility can return named controls, and the bridge can click,
  long-press, or set the value of one matched control.
- **Target switching:** PC ↔ Phone via `/api/remote/target`. Phone target keeps commands on the phone.
- **Session handling:** lock-screen/offline handling, reconnect and the PC's
  revoke/revive flow; re-pair when the token is rejected.
- The app sends `stream_config` with `paused:false` and `forceFrame:true` when the
  server's `stream_hello` arrives, so the live capture starts/unpauses.

The app is derived from Skydive Mobile's Android client patterns (MIT) and adapts them
to OmniDesk's protocol. The Skydive Mobile license/notice is included as
`LICENSE-SKYDIVE-MOBILE.txt`; third-party Android libraries keep their own licenses.

## Build

Toolchain used: JDK 21, Android SDK platform 36, build-tools 36.0.0, platform-tools
37.0.3, cmdline-tools 19, Gradle 9.6.0, AGP 9.4.0. The local SDK path is in
`android/local.properties` (`sdk.dir=.../android-toolchain/sdk`).

```
cd android
cmd.exe /c call gradlew.bat assembleDebug
cmd.exe /c call gradlew.bat assembleRelease
```

The debug build is auto-signed. The unsigned release is
`app/build/outputs/apk/release/app-release-unsigned.apk`; sign it with the demo
keystore (see `SIGNING.md`) or your own release key. The debug build uses the
cleartext-overlay manifest (`app/src/debug/AndroidManifest.xml` +
`app/src/debug/res/xml/network_debug.xml`) for LAN HTTP testing. The release
`network.xml` also allows LAN HTTP pairing.

The app sources are `OmniActivity.java` (UI/pairing/controls/mic/voice), `OmniLink.java`
(WS frames/input/acks/target/lock) and `OmniPairing.java` (encrypted token storage and
HTTP helpers). The original Skydive Mobile Java sources are also present.

## Pairing with the PC app

1. On the PC, enable **Phone Remote** and generate a QR code / 6‑digit code
   (`/api/remote-admin/enable` + `/api/remote-admin/generate-code` in the source).
2. On the phone, tap **Scan QR** or paste the pairing link/code. If using the manual
   path, enter the PC address (for example `http://<pc-lan-ip>:3841`) and the code,
   then tap **Pair / Connect**.
3. The app exchanges the code for a bearer token, fetches a single-use WebSocket
   ticket, and opens `/api/remote/ws`. The PC QR URL uses the bridge port `3841`; the
   app parses the URL/query and accepts a bare code as well.
4. Use **Target: PC/Phone** to switch the controlled target, **Hold to speak** /
   **Live mic** for voice, and **Pair / re-pair** or **Disconnect** as needed. The PC
   can revoke/revive; if the token is rejected the app returns to the pairing screen.

Scan QR opens the camera and pairs from the PC QR code. If that QR includes both a LAN
address and an HTTPS tunnel address, the phone tries the LAN address first and then the
tunnel. A manual `http://<pc-lan-ip>:3841` address works on the release build.

## Verified / not verified

Verified in this environment:

- `assembleDebug` and `assembleRelease` build successfully (Gradle 9.6.0 / AGP 9.4.0,
  JDK 21, SDK 36). The debug APK was rebuilt with the cleartext overlay and the
  `paused:false/forceFrame` stream-config fix.
- APK metadata: package/version/min/target SDK and permissions as above; `apksigner
  verify` passes for both (debug key; release demo key). The release APK was rebuilt
  after the launcher fix and re-signed.
- Emulator test: the release APK was installed with `adb install -r`, launched, and
  showed the OmniDesk pairing screen (**OmniDesk / Phone Remote / Pair with your
  OmniDesk PC to begin** / **SCAN QR** / **PAIR / CONNECT**). The audio permission
  dialog was accepted; the app resumed in `OmniActivity`. `aapt2` reports
  `launchable-activity: OmniActivity` only, so Phone Bridge is not a second launcher.
- Server protocol unit tests: `server/remote/live-stream-engine.test.ts` and
  `server/remote/remote-pairing.test.ts` — **14/14 pass** (ticket single-use, replay
  rejection, pairing exchange, rate limiting, input validation, frame packet round-trip,
  paused mode, revocation).
- Real source server probe: `/api/remote-admin/generate-code` 200,
  `/api/remote/pair/exchange` 200, `/api/remote/sse-ticket` 200, WebSocket open,
  `stream_hello` and `pong` received. The probe also sent `stream_config` with
  `paused:false` and `forceFrame:true`; the source server's `packaged-exe` runtime
  emitted **0 binary frames in 8 seconds**, so live video/input over the real runtime
  was not confirmed end-to-end here. The hub's capture path is covered by the passing
  unit test with a mock runtime.

Not verified:

- No physical Android phone was connected in this environment, so install/launch on
  the user's actual phone and touch/keyboard/voice/rendering there are not device-tested.
  The APK is real and installable; pairing/WS is wired and the server-side protocol
  tests pass.
- The release APK is signed with a demo key, not a production key.
- NOCA and skydive-ios are not merged: NOCA is a separate research/eval stack, and
  skydive-ios is iOS-only. Neither is required for this Android APK; use them as
  separate phases if research control or iOS is needed.

## Files

- `phone-app/android/app/src/main/java/io/github/kisara115522/diverelay/OmniActivity.java`
- `.../OmniLink.java`
- `.../OmniPairing.java`
- `phone-app/android/app/src/main/AndroidManifest.xml`, `res/layout/activity_omni.xml`
- `phone-app/dist/` — installable APKs
- `phone-app/android/release.keystore` — demo signing key (see `SIGNING.md`)
- `phone-app/LICENSE-SKYDIVE-MOBILE.txt` — Skydive Mobile MIT license/notice