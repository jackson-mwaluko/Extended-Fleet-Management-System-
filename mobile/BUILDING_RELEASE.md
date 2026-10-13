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
