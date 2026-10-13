/// Build-time configuration.
///
/// Point the app at a backend with:
///   flutter run --dart-define=API_URL=https://fleet.example.com/api
/// The default targets a backend on the host machine from the Android emulator.
class AppConfig {
  static const apiUrl = String.fromEnvironment('API_URL', defaultValue: 'https://fl-a630f43344e44494b6c1e4fe353b033c.ecs.us-east-1.on.aws/api');

  /// Tag stored on every journey update so the office can tell mobile
  /// submissions apart from web quick actions and coordinator calls.
  static const updateSource = 'MOBILE_APP';
}
