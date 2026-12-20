# Obfuscated Android release APK

The Android release build enables R8 code shrinking and resource shrinking. Flutter's Dart obfuscation is enabled by the build command below; the symbol map is required to decode production crash stack traces.

## One-time signing setup

Create a private upload keystore, then copy `android/key.properties.example` to `android/key.properties` and set its values. Keep both the properties file and keystore private and backed up. The Gradle release build uses that key when the properties file exists. Without it, Gradle creates an unsigned APK that cannot be distributed as-is.

## Build

From the `mobile` directory, run:

```powershell
flutter build apk --release --obfuscate --split-debug-info=build\app\outputs\symbols
```

The APK is written to `build\app\outputs\flutter-apk\app-release.apk`. Preserve the generated symbol files for every shipped build; use the matching symbols to decode Dart stack traces. Do not commit symbol files or signing credentials.

For smaller device-specific APKs, replace `apk` with `apk --split-per-abi` only if needed; this creates multiple APKs rather than one universal APK.

Obfuscation raises the effort required to inspect the app but does not protect embedded secrets or replace server-side access controls.

## Releasing an update to phones

The app checks the server for a newer build when it opens (and every few hours while in use), downloads it and opens Android's installer; the person taps **Install**. The first time, Android also asks them to allow FleetOps to install apps.

1. Raise `version:` in `pubspec.yaml` — the number after `+` must go up (for example `0.1.3+4` → `0.1.4+5`). Phones compare that number.
2. Build: `flutter build apk --release --split-per-abi --obfuscate --split-debug-info=build\app\outputs\symbols`
3. Upload: `cd ..\backend; node scripts/upload-mobile-apk.mjs` (it refuses a build number that is not higher than the live one).

Every release must be signed with the same key, or Android refuses to install it over the old app.
