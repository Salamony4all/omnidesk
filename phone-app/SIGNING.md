# Signing (demo key)

The release APK in `dist/` is signed with a throwaway demo key so it can be installed
and distributed locally. This is not a production/public signing key.

- Keystore: `android/release.keystore`
- Alias: `omnidesk`
- Store password: `omnidesk`
- Key password: `omnidesk`
- Certificate SHA-256: `e1af19ef9f441256d09e062a693ea27b5c914b926f6249e2b94750731a383142`

Re-sign the unsigned release APK:

```
apksigner sign \
  --ks android/release.keystore \
  --ks-pass pass:omnidesk \
  --key-pass pass:omnidesk \
  --ks-key-alias omnidesk \
  --out dist/OmniDeskPhone-0.5.13-omni-release.apk \
  app/build/outputs/apk/release/app-release-unsigned.apk
```

For public distribution, generate a new keystore with `keytool`, back it up, and re-sign.
The demo key cannot be reused for updates after switching to a production key. The debug
APK is signed by the Android debug key, not this keystore.