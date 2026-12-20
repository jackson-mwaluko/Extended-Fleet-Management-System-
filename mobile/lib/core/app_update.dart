import 'dart:async';
import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';

import 'config.dart';

/// Keeps the Android app up to date without the Play Store.
///
/// The server says which app it hands out (GET /public/app/android, the same
/// file as the website's "Get the mobile app" card). When its build number is
/// higher than this app's, a banner offers the update; the APK downloads in the
/// app and Android's installer opens on it. Android always asks the person to
/// confirm the install, and the first time also to allow FleetOps to install
/// apps — no app installed outside the Play Store can skip those.
///
/// Each release needs a higher build number: raise `version:` in
/// pubspec.yaml (0.1.3+4 → 0.1.4+5) before building.
enum UpdateStage { none, available, downloading, installing, needsPermission, failed }

@immutable
class AppUpdateState {
  const AppUpdateState(this.stage, {this.version, this.progress, this.error});
  final UpdateStage stage;
  final String? version;
  /// 0–1 while downloading, null when the size is unknown.
  final double? progress;
  final String? error;
  static const none = AppUpdateState(UpdateStage.none);
}

/// Split-per-ABI builds add 1000 × the ABI to the version code (2004 for a
/// 64-bit build 4): the release number is what is left.
int releaseNumber(String buildNumber) => (int.tryParse(buildNumber) ?? 0) % 1000;

/// Whether the server's app (GET /public/app/android data) is newer than [installed].
bool offersNewer(Map<String, dynamic>? info, int installed) {
  final build = info?['build'];
  return info?['available'] == true && build is num && build.toInt() > installed && info?['downloadUrl'] is String;
}

/// The download address: the server gives it as a path on its own host.
String resolveDownloadUrl(String apiUrl, String path) => Uri.parse(apiUrl).resolve(path).toString();

class AppUpdater extends ValueNotifier<AppUpdateState> with WidgetsBindingObserver {
  AppUpdater({Dio? dio, this.apiUrl = AppConfig.apiUrl})
      : _dio = dio ?? Dio(BaseOptions(connectTimeout: const Duration(seconds: 15), receiveTimeout: const Duration(minutes: 10))),
        super(AppUpdateState.none);

  final String apiUrl;
  final Dio _dio;
  static const _channel = MethodChannel('fleetops/app_update');
  static const _checkEvery = Duration(hours: 3);

  int? _installed;
  Map<String, dynamic>? _offer;
  int? _laterBuild;
  DateTime? _lastCheck;
  String? _file;
  bool _checking = false;

  /// Checks now and each time the app comes back to the screen (every few hours at most).
  Future<void> start() async {
    if (!Platform.isAndroid) return;
    // The download is the 64-bit phone build; older 32-bit phones keep installing by hand.
    final abis = (await DeviceInfoPlugin().androidInfo).supportedAbis;
    if (!abis.contains('arm64-v8a')) return;
    _installed = releaseNumber((await PackageInfo.fromPlatform()).buildNumber);
    WidgetsBinding.instance.addObserver(this);
    await check();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    // Back from "Install unknown apps" in Settings: carry on with the install.
    if (value.stage == UpdateStage.needsPermission) {
      unawaited(install());
    } else {
      unawaited(check());
    }
  }

  Future<void> check({bool force = false}) async {
    final installed = _installed;
    if (installed == null || _checking) return;
    if (value.stage == UpdateStage.downloading || value.stage == UpdateStage.installing) return;
    final now = DateTime.now();
    if (!force && _lastCheck != null && now.difference(_lastCheck!) < _checkEvery) return;
    _checking = true;
    try {
      final res = await _dio.get<Map<String, dynamic>>(
        '${apiUrl.replaceAll(RegExp(r'/+$'), '')}/public/app/android',
        options: Options(headers: {'Cache-Control': 'no-cache'}),
      );
      _lastCheck = now;
      final info = res.data?['data'] as Map<String, dynamic>?;
      if (!offersNewer(info, installed)) {
        _offer = null;
        if (value.stage == UpdateStage.available) value = AppUpdateState.none;
        return;
      }
      _offer = info;
      if ((info!['build'] as num).toInt() == _laterBuild) return;
      if (value.stage != UpdateStage.failed && value.stage != UpdateStage.needsPermission) {
        value = AppUpdateState(UpdateStage.available, version: info['version']?.toString());
      }
    } catch (_) {
      // Offline or server asleep: try again on the next open.
    } finally {
      _checking = false;
    }
  }

  /// Hides the banner until the next release (or the app is restarted).
  void later() {
    _laterBuild = (_offer?['build'] as num?)?.toInt();
    value = AppUpdateState.none;
  }

  /// Downloads the new app, then opens Android's installer on it.
  Future<void> update() async {
    final offer = _offer;
    if (offer == null) return;
    final version = offer['version']?.toString();
    final build = (offer['build'] as num).toInt();
    value = AppUpdateState(UpdateStage.downloading, version: version, progress: 0);
    try {
      final dir = Directory('${(await getTemporaryDirectory()).path}/updates');
      if (dir.existsSync()) dir.deleteSync(recursive: true);
      dir.createSync(recursive: true);
      final file = '${dir.path}/FleetOps-$build.apk';
      await _dio.download(
        resolveDownloadUrl(apiUrl, offer['downloadUrl'] as String),
        file,
        onReceiveProgress: (got, total) {
          final size = total > 0 ? total : (offer['sizeBytes'] as num?)?.toInt() ?? 0;
          value = AppUpdateState(UpdateStage.downloading, version: version, progress: size > 0 ? (got / size).clamp(0, 1).toDouble() : null);
        },
      );
      final expected = (offer['sizeBytes'] as num?)?.toInt();
      final got = File(file).lengthSync();
      if (expected != null && expected > 0 && got != expected) {
        throw StateError('Downloaded $got bytes, expected $expected');
      }
      _file = file;
      await install();
    } catch (e) {
      value = AppUpdateState(UpdateStage.failed, version: version, error: '$e');
    }
  }

  /// Opens the installer on the downloaded app (asking for the install permission first if needed).
  Future<void> install() async {
    final file = _file;
    final version = value.version ?? _offer?['version']?.toString();
    if (file == null || !File(file).existsSync()) {
      await update();
      return;
    }
    try {
      final outcome = await _channel.invokeMethod<String>('install', {'path': file});
      value = AppUpdateState(
        outcome == 'needs_permission' ? UpdateStage.needsPermission : UpdateStage.installing,
        version: version,
      );
    } catch (e) {
      value = AppUpdateState(UpdateStage.failed, version: version, error: '$e');
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }
}

final appUpdaterProvider = Provider<AppUpdater>((ref) => throw UnimplementedError('appUpdaterProvider must be overridden'));

/// Swahili for the update banner.
const appUpdateSw = <String, String>{
  'A new version of FleetOps is ready': 'Toleo jipya la FleetOps liko tayari',
  'Update': 'Sasisha',
  'Later': 'Baadaye',
  'Downloading the update': 'Inapakua sasisho',
  'Allow FleetOps to install apps, then come back here': 'Ruhusu FleetOps kusakinisha programu, kisha urudi hapa',
  'Open settings': 'Fungua mipangilio',
  'Tap Install on the screen that opened': 'Gusa Sakinisha kwenye skrini iliyofunguka',
  'Install': 'Sakinisha',
  'The update could not be downloaded': 'Sasisho halikuweza kupakuliwa',
  'Try again': 'Jaribu tena',
};
