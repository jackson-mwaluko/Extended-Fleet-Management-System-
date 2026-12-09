import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderOrFamily;

import 'api_client.dart';
import 'session.dart';

/// A heavy GET (dashboards, fleet board) loaded stale-while-revalidate.
class Resource {
  const Resource(this.path, {this.query = const {}, this.timeout = const Duration(seconds: 90), this.freshOnRefresh = true});
  final String path;
  final Map<String, Object> query;

  /// Dashboards can take well over the default 30 s to compute server-side.
  final Duration timeout;

  /// Whether pull-to-refresh asks the server to recompute (`?fresh=1`).
  final bool freshOnRefresh;

  String get key => '$path?${(query.entries.toList()..sort((a, b) => a.key.compareTo(b.key))).map((e) => '${e.key}=${e.value}').join('&')}';
}

/// How current the data on screen is, for the status line above it.
class ResourceStatus extends ChangeNotifier {
  DateTime? updatedAt;
  bool refreshing = false;
  String? error;

  void _set({DateTime? updatedAt, bool? refreshing, String? error, bool clearError = false}) {
    if (updatedAt != null) this.updatedAt = updatedAt;
    if (refreshing != null) this.refreshing = refreshing;
    if (clearError) this.error = null;
    if (error != null) this.error = error;
    notifyListeners();
  }
}

final _statuses = <String, ResourceStatus>{};
ResourceStatus resourceStatus(Resource r) => _statuses.putIfAbsent(r.key, ResourceStatus.new);

/// Copies saved this recently are treated as current: no background fetch.
const _freshWindow = Duration(seconds: 20);

/// Loader for a provider: returns the phone's saved copy immediately and
/// fetches the latest in the background, rebuilding the provider when it
/// arrives. Only the very first load (nothing saved yet) waits for the server.
Future<dynamic> loadResource(Ref ref, Resource r) async {
  ref.watch(actingCompanyProvider);
  final api = ref.watch(apiProvider);
  final status = resourceStatus(r);
  // A change refused with 409 means someone else changed the data: reload.
  void onConflict() {
    if (ref.mounted) ref.invalidateSelf();
  }
  api.conflicts.addListener(onConflict);
  ref.onDispose(() => api.conflicts.removeListener(onConflict));
  final saved = await api.peek(r.path, query: r.query);
  if (saved != null) {
    status._set(updatedAt: saved.savedAt);
    final lastConflict = api.conflicts.value;
    final outdated = DateTime.now().difference(saved.savedAt) > _freshWindow || (lastConflict != null && saved.savedAt.isBefore(lastConflict));
    if (outdated && !status.refreshing) {
      unawaited(_fetch(api, r, fresh: false).then((ok) {
        if (ok && ref.mounted) ref.invalidateSelf();
      }));
    }
    return saved.data;
  }
  status._set(refreshing: true, clearError: true);
  try {
    final data = await api.get(r.path, query: r.query, timeout: r.timeout);
    status._set(updatedAt: DateTime.now(), refreshing: false);
    return data;
  } catch (_) {
    status._set(refreshing: false);
    rethrow;
  }
}

/// Fetches and saves the latest copy. Returns false (and records why) on failure.
Future<bool> _fetch(ApiClient api, Resource r, {required bool fresh}) async {
  final status = resourceStatus(r);
  status._set(refreshing: true, clearError: true);
  try {
    await api.get(r.path, query: r.query, timeout: r.timeout, fresh: fresh && r.freshOnRefresh, fallbackToCache: false);
    // Let the cache write land before the provider re-reads it.
    await Future<void>.delayed(const Duration(milliseconds: 50));
    status._set(updatedAt: DateTime.now(), refreshing: false);
    return true;
  } on ApiException catch (e) {
    status._set(refreshing: false, error: e.message);
    return false;
  }
}

/// Pull-to-refresh: starts the update and returns at once, so the spinner
/// does not hang for the minute a heavy dashboard can take. Progress and
/// failures show in the status line; the data stays on screen meanwhile.
Future<void> refreshResource(WidgetRef ref, Resource r, ProviderOrFamily provider) async {
  final api = ref.read(apiProvider);
  unawaited(_fetch(api, r, fresh: true).then((ok) {
    if (!ok) return;
    try {
      ref.invalidate(provider);
    } catch (_) {
      // The screen was closed meanwhile; the saved copy is already updated.
    }
  }));
  await Future<void>.delayed(const Duration(milliseconds: 350));
}

/// After the user changes something (assigns a driver, moves a job card):
/// fetch the latest from the server, then rebuild, so the screen never shows
/// the pre-change saved copy.
Future<void> reloadAfterChange(WidgetRef ref, Resource r, ProviderOrFamily provider) async {
  await _fetch(ref.read(apiProvider), r, fresh: true);
  try {
    ref.invalidate(provider);
  } catch (_) {}
}
