# In-app Mac sign-in

**English** · [简体中文](README.zh-CN.md) · [Project home](../../README.md) · [Set up Screen Sharing](../../mac/README.md#sign-in-to-a-locked-mac)

The Android and iOS clients share a self-contained `Viewer.html`. The Android app loads the local resource into an isolated WebView. The iOS app uses a nonpersistent WKWebView. The primary video decoder, pairing and microphone remain native. No web server or browser account is required.

## Session boundaries

- Only a signed resume on a previously paired Tailscale Mac can unlock the entry point. The streaming host must explicitly report a locked session, Screen Sharing and tailnet mode. The phone obtains the destination from its saved pairing. No redirect or caller-specified URL is accepted.
- A user action opens the built-in viewer. Native code validates all DNS results as Tailscale private addresses, checks the selected address against the one reported by the paired host, then opens one TCP connection to that address on port 5900. Do not publish Screen Sharing on the internet. Enable only your own user and restrict network access independently.
- The viewer accepts Apple Remote Desktop user authentication only. The local page takes the credentials in memory for the current attempt. The RFB library handles the authentication exchange directly with macOS. Credentials are not stored as app settings or added to the host pairing protocol. The transport runs through Tailscale. This is separate from the WSS video connection.
- The page cannot fetch remote scripts or initiate network requests. It uses a fixed message channel, disables clipboard exchange, and never requests or receives the WSS pairing secret. Authentication errors terminate the attempt. There is no retry loop for a login.
- When the Mac unlocks or the user requests HD playback, the viewer stops sending input and requesting new frames. Only a fresh lock notification from the same paired peer can return to the shared desktop. A timeout, a lost pairing or a network failure closes the login session. A successful handoff leaves the read-only session connected to avoid immediately relocking the Mac. Backgrounding or explicitly disconnecting closes it.
- A locked screen, switching users, and FileVault preboot are different states. Test from a physical device before relying on the app. No real Mac password is used in the automated tests.

A separate authenticated status connection checks the existing pairing before the login view can contact the Mac and monitors it until the view closes. It carries pairing proofs, acknowledgments, lock state and display geometry. If the phone stops receiving status updates for four seconds, it closes the in-app viewer. The separate desktop connection carries the Mac sign-in exchange. External viewers have independent sessions.

The build plugin in `build.mjs` disables the optional WebCodecs H.264 startup check in noVNC’s `core/util/browser.js`. Some Android WebViews leave the probe pending and block the local account page. The native HD decoder is independent. The pinned upstream source and the build-time change are included in the rebuild instructions below.

## Display selection and rendering

After authentication the viewer requests updates for the selected monitor. The Mac supplies its display arrangement, including the physical bounds of compatible mixed-density pairs. The viewer uses the server’s display descriptors or a layout matching the complete framebuffer. Unrecognized layouts keep the full desktop available. Native readers overlap up to four ordered 64 KiB chunks with rendering. The viewer stops requesting video after HD playback takes over.

## Rebuild

Run these commands here in a clean checkout with Node.js and npm. The checked-in bundle means neither platform needs Node.js to build its app.

```sh
npm ci --ignore-scripts
npm run build
node displays.test.mjs
git diff --exit-code -- Viewer.html
```

The wrapper relies on version-specific negotiation and framebuffer hooks. Review them and rerun the Android and iOS offline tests before changing the dependency. The test APK uses an in-memory peer and never opens a desktop socket.

## Third-party software

The pinned [noVNC 1.7.0 source archive](https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz) provides the RFB implementation under MPL-2.0. The source is also available from [noVNC](https://github.com/novnc/noVNC/tree/v1.7.0). The package lock records its integrity. The source for the app-specific adapter is in `viewer.js` and `displays.mjs`. The generated HTML contains the upstream notices, authors, MPL-2.0 text and bundled pako notice.
