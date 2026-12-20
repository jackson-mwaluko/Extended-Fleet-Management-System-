import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:uuid/uuid.dart';

import 'api_client.dart';

/// This install of the app and the phone it is on, as the server's activity
/// log and mobile device register see it.
///
/// The install id is made the first time the app runs and kept in the
/// keystore, so it lasts until the app is uninstalled; a reinstall shows up
/// as a new install.
class DeviceIdentity {
  DeviceIdentity._(this.installId, this.platform, this.manufacturer, this.model, this.osVersion, this.appVersion, this.appBuild);

  static const _key = 'fleetops.installId';

  final String installId;
  final String platform;
  final String? manufacturer;
  final String? model;
  final String? osVersion;
  final String appVersion;
  final String appBuild;

  /// Sent on every API call (see ApiClient), so each logged action names the phone.
  Map<String, String> get headers => {
        'X-Client': 'mobile',
        'X-Device-Id': installId,
        'X-Device-Platform': platform,
        if (model != null) 'X-Device-Model': _ascii(manufacturer != null && !model!.toLowerCase().startsWith(manufacturer!.toLowerCase()) ? '$manufacturer $model' : model!),
        if (osVersion != null) 'X-OS-Version': _ascii(osVersion!),
        'X-App-Version': appVersion,
      };

  Map<String, dynamic> toJson() => {
        'installId': installId,
        'platform': platform,
        'manufacturer': manufacturer,
        'model': model,
        'osVersion': osVersion,
        'appVersion': appVersion,
        'appBuild': appBuild,
      };

  // Header values must be plain ASCII; phone names sometimes are not.
  static String _ascii(String s) => s.replaceAll(RegExp(r'[^\x20-\x7E]'), '').trim();

  static Future<DeviceIdentity> load() async {
    const secure = FlutterSecureStorage();
    var id = await secure.read(key: _key).catchError((_) => null);
    if (id == null || id.isEmpty) {
      id = const Uuid().v4();
      try {
        await secure.write(key: _key, value: id);
      } catch (_) {/* keystore unavailable: a fresh id next run is acceptable */}
    }

    String? manufacturer;
    String? model;
    String? osVersion;
    final platform = defaultTargetPlatform.name;
    try {
      final info = DeviceInfoPlugin();
      if (defaultTargetPlatform == TargetPlatform.android) {
        final a = await info.androidInfo;
        manufacturer = a.manufacturer;
        model = a.model;
        osVersion = 'Android ${a.version.release} (SDK ${a.version.sdkInt})';
      } else if (defaultTargetPlatform == TargetPlatform.iOS) {
        final i = await info.iosInfo;
        manufacturer = 'Apple';
        model = i.modelName.isNotEmpty ? i.modelName : i.model;
        osVersion = '${i.systemName} ${i.systemVersion}';
      }
    } catch (e) {
      debugPrint('Device info unavailable: $e');
    }

    var appVersion = '';
    var appBuild = '';
    try {
      final p = await PackageInfo.fromPlatform();
      appVersion = p.version;
      appBuild = p.buildNumber;
    } catch (_) {}

    return DeviceIdentity._(id, platform, manufacturer, model, osVersion, appVersion, appBuild);
  }
}

/// Tells the server the app is in use: after every sign-in or session
/// restore, and each time the app comes back to the foreground. The server
/// counts at most one "opened the app" per half hour, so this can fire freely.
/// Failures are silent: the register is a record, not something the driver needs.
class DeviceCheckin with WidgetsBindingObserver {
  DeviceCheckin(this.api, this.device, {this.pushEnabled});

  final ApiClient api;
  final DeviceIdentity device;

  /// Whether this phone has a push token on the server.
  final bool Function()? pushEnabled;

  void start() => WidgetsBinding.instance.addObserver(this);

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) send();
  }

  Future<void> send({bool login = false}) async {
    if (api.userId == null || api.tokens.accessToken == null) return;
    try {
      await api.post('/mobile/devices/checkin', {
        ...device.toJson(),
        'event': login ? 'login' : 'open',
        'pushEnabled': pushEnabled?.call() ?? false,
      });
    } catch (e) {
      debugPrint('Device check-in failed: $e');
    }
  }
}
