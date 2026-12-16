import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'session.dart';

/// An explicit choice for app reports, or null to follow the company default.
final appCurrencyProvider = NotifierProvider<AppCurrency, String?>(AppCurrency.new);

class AppCurrency extends Notifier<String?> {
  String? _key;
  bool _changed = false;

  @override
  String? build() {
    final id = ref.watch(sessionProvider.select((session) => session.user?['id']));
    final initial = ref.read(sessionProvider).user?['displayCurrency'];
    _key = id == null ? null : 'reporting_currency.$id';
    _changed = false;
    final key = _key;
    if (key != null) unawaited(_restore(key));
    return initial == 'USD' || initial == 'TZS' ? initial as String : null;
  }

  Future<void> _restore(String key) async {
    final saved = (await SharedPreferences.getInstance()).getString(key);
    if (!ref.mounted || _key != key || _changed || saved == null) return;
    state = saved == 'USD' || saved == 'TZS' ? saved : null;
  }

  Future<void> set(String? currency) async {
    _changed = true;
    state = currency;
    final key = _key;
    if (key != null) await (await SharedPreferences.getInstance()).setString(key, currency ?? 'company');
  }
}
