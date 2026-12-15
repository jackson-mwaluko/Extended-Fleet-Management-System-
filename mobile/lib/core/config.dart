/// Build-time configuration.
///
/// Point the app at a backend with:
///   flutter run --dart-define=API_URL=https://fleet.example.com/api
/// The default uses the same production API as the FleetOps website.
class AppConfig {
  static const apiUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'https://extended-fleet-management-system.onrender.com/api',
  );

  /// Tag stored on every journey update so the office can tell mobile
  /// submissions apart from web quick actions and coordinator calls.
  static const updateSource = 'MOBILE_APP';
}
