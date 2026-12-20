# Pika Chat Android shell

Capacitor 9 app (Android 8.0+, target API 37) that bundles `native/shell-ui` (server list, connection checks) and loads the chosen server top-level in the WebView. Design and decisions: `.trellis/tasks/11-16-native-mobile/`; contracts: `.trellis/spec/guides/native-shell.md`.

## Toolchain (no Android Studio)

- JDK 21 (set `JAVA_HOME` to the JDK directory). The Gradle wrapper uses 9.8.2 and AGP 9.4.1 provides Kotlin support.
- Android SDK command-line tools in `~/Android/Sdk`:

```bash
export ANDROID_HOME=$HOME/Android/Sdk
sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "emulator" "system-images;android-37.2;google_apis;x86_64"
avdmanager create avd -n pika-api37 -k "system-images;android-37.2;google_apis;x86_64"
emulator -avd pika-api37
```

## Build and run

```bash
pnpm -C native install
pnpm -C native/mobile build                # vite -> dist (Capacitor webDir)
pnpm -C native/mobile exec cap sync android
cd native/mobile/android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

`versionName` / `versionCode` come from the root `package.json`. A release build is signed only when `ANDROID_KEYSTORE_PATH` and `ANDROID_KEYSTORE_PASSWORD` are set (PKCS12, alias `pika-chat`, key password = store password); CI supplies them from the `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` secrets. Losing the keystore means installed users must uninstall before updating.

## Testing against `pnpm dev`

The Next dev server answers 403 to client chunks requested from an unlisted host (`10.0.2.2`), so the page never hydrates and `window.pikaNative` consumers (server chip, switcher) stay hidden. Forward the port instead and use `http://localhost:3000` as the server URL:

```bash
adb reverse tcp:3000 tcp:3000
```

Loopback does not exercise Android 17's local network permission. To test it, use a LAN server or `http://10.0.2.2:<port>` with a production build on the host. Deny **Nearby devices**, open app settings from the error, grant it under Permissions, then retry. Check the actual downloaded file, not just the app's initial HEAD request.

Inspect the WebView through `adb forward tcp:9229 localabstract:webview_devtools_remote_<pid>` and `http://localhost:9229/json`.
