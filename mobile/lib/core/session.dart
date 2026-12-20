import 'package:flutter/foundation.dart';
import 'role_ladder.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_client.dart';
import 'json.dart';

enum SessionStatus { restoring, signedOut, signedIn }

/// Who is signed in. A ChangeNotifier so go_router can re-run its redirect
/// whenever the session changes (login, logout, expiry, password change).
class Session extends ChangeNotifier {
  Session(this.api) {
    api.onSessionExpired = _expire;
  }

  final ApiClient api;
  SessionStatus status = SessionStatus.restoring;
  Json? user;
  bool mustChangePassword = false;

  /// Runs at the start of [logout], while the access token still works
  /// (main() uses it to detach this phone from push notifications).
  Future<void> Function()? onSigningOut;

  /// Signed in from the phone's saved profile because the server was unreachable.
  bool openedOffline = false;

  /// The role the app works with: for the new ladder levels (Assistants,
  /// Interns …) their department role, so homes and menus follow it; the
  /// server refuses what the level may not do.
  String get role => workingRole(actualRole, baseRole: user?.str('baseRole'));

  /// The user's own role (their title).
  String get actualRole => user?.str('role') ?? '';
  bool get isDriver => role == 'DRIVER';

  /// Whether a module (finance, fx, fleet …) is switched on for this user's
  /// company in Settings; unknown modules count as on — except opt-in modules
  /// (HR & Payroll), which are on only when the server says so.
  bool moduleOn(String key) {
    final v = (user?['modules'] as Map?)?[key];
    return optInModules.contains(key) ? v == true : v != false;
  }

  static const optInModules = {'hr', 'treasury'};

  /// HR, leave, advance and attendance keys (`hr.*`, `leave.*` …) from
  /// /auth/me hrPermissions. The server enforces everything.
  bool hrCan(String permission) {
    if (role == 'SUPER_ADMIN') return true;
    final hr = user?['hrPermissions'];
    return hr is List && hr.contains(permission);
  }
  String get displayName => [user?.str('firstName'), user?.str('lastName')].whereType<String>().join(' ');

  /// Fleet permission keys (`fleet.*`) and dynamic RBAC keys from /auth/me.
  /// The server enforces everything; this only decides what to show.
  bool can(String permission) {
    if (role == 'SUPER_ADMIN') return true;
    final fleet = user?['fleetPermissions'];
    final rbac = user?['permissions'];
    return (fleet is List && fleet.contains(permission)) || (rbac is List && rbac.contains(permission));
  }

  bool canAny(Iterable<String> permissions) => permissions.any(can);

  /// Companies this user may switch between (group executives, multi-company staff).
  List<Json> get companies => user?.list('companies') ?? const [];
  bool get isMultiCompany => user?.flag('allCompanies') == true || role == 'SUPER_ADMIN' || companies.length > 1;
  String? get actingCompanyId => api.tokens.actingCompanyId;

  /// Narrows every request to one company (or ALL), as the web top bar does.
  Future<void> setActingCompany(String? companyId) async {
    await api.tokens.saveActingCompany(companyId == 'ALL' ? null : companyId);
    notifyListeners();
  }

  /// True when this session began with a password sign-in rather than a
  /// restored one, so the device check-in is not logged twice (the server
  /// already logged the sign-in).
  bool signedInNow = false;

  /// Restores the previous session from the stored refresh token. With no
  /// connection, the last signed-in profile saved on the phone is used so a
  /// driver on the road can still open the app and queue updates.
  Future<void> restore() async {
    signedInNow = false;
    await api.tokens.loadActingCompany();
    final lastUser = await api.tokens.readLastUser();
    api.userId = lastUser;
    try {
      await api.refresh();
      await _loadMe();
      status = SessionStatus.signedIn;
    } on ApiException catch (e) {
      final saved = e.isUnreachable && lastUser != null && await api.tokens.readRefreshToken() != null ? await api.recall('me', forUser: lastUser) : null;
      if (saved is Map) {
        user = Map<String, dynamic>.from(saved);
        mustChangePassword = user!['mustChangePassword'] == true;
        openedOffline = true;
        status = SessionStatus.signedIn;
      } else {
        status = SessionStatus.signedOut;
      }
    } catch (_) {
      status = SessionStatus.signedOut;
    }
    notifyListeners();
  }

  /// Drivers sign in with their truck registration number; staff use email.
  Future<void> login(String identifier, String password) async {
    final data = await api.post('/auth/login', {'identifier': identifier.trim(), 'password': password}) as Map;
    api.tokens.accessToken = data['accessToken'] as String?;
    await api.tokens.saveRefreshToken(data['refreshToken'] as String?);
    user = Map<String, dynamic>.from(data['user'] as Map);
    api.userId = user!.str('id');
    signedInNow = true;
    await _pinCompany();
    await _loadMe();
    status = SessionStatus.signedIn;
    notifyListeners();
  }

  /// Applies fields the server returned (e.g. a new avatar) to the
  /// signed-in user and keeps the offline copy in step.
  Future<void> updateUser(Map<String, dynamic> changes) async {
    if (user == null) return;
    user = {...user!, ...changes};
    await api.remember('me', user!);
    notifyListeners();
  }

  Future<void> changePassword(String current, String next) async {
    await api.post('/profile/change-password', {'currentPassword': current, 'newPassword': next});
    mustChangePassword = false;
    notifyListeners();
  }

  Future<void> logout() async {
    await onSigningOut?.call();
    try {
      final refreshToken = await api.tokens.readRefreshToken();
      await api.post('/auth/logout', {'refreshToken': refreshToken});
    } catch (_) {
      // Signing out locally must work even when offline.
    }
    // Saved screen data is personal; drop it. Unsent changes stay in the
    // outbox and sync next time the same user signs in.
    await api.clearCache();
    await api.tokens.clear();
    _reset();
  }

  DateTime? _meReadAt;

  /// Reads /auth/me again (when the app comes back to the front), so a module
  /// switched on or off in Settings, a new role or new permissions show
  /// without signing out. At most every [minGap]; offline it keeps what it had.
  Future<void> refreshMe({Duration minGap = const Duration(seconds: 30)}) async {
    if (status != SessionStatus.signedIn || user == null) return;
    final now = DateTime.now();
    if (_meReadAt != null && now.difference(_meReadAt!) < minGap) return;
    _meReadAt = now;
    final before = user;
    try {
      await _loadMe();
    } catch (_) {
      // No connection, or the server is busy: keep the saved profile.
    } finally {
      // Saving the offline copy can fail after the profile was updated: redraw anyway.
      if (!identical(before, user)) notifyListeners();
    }
  }

  Future<void> _loadMe() async {
    _meReadAt = DateTime.now();
    final me = await api.get('/auth/me', cache: false) as Map;
    user = {...?user, ...Map<String, dynamic>.from(me)};
    mustChangePassword = me['mustChangePassword'] == true;
    openedOffline = false;
    api.userId = user!.str('id');
    await api.tokens.saveLastUser(api.userId);
    await api.remember('me', user!);
    await _pinCompany();
  }

  /// Single-company users (every driver) are pinned to their own company, the
  /// same default the web app applies, so company-scoped endpoints resolve.
  Future<void> _pinCompany() async {
    final u = user;
    if (u == null) return;
    final multi = u.flag('allCompanies') || role == 'SUPER_ADMIN' || u.list('companies').length > 1;
    if (multi) return;
    final own = u.str('companyId') ?? (u.list('companies').isNotEmpty ? u.list('companies').first.str('id') : null);
    if (own != null) await api.tokens.saveActingCompany(own);
  }

  void _expire() {
    if (status == SessionStatus.signedOut) return;
    _reset();
  }

  void _reset() {
    user = null;
    api.userId = null;
    openedOffline = false;
    mustChangePassword = false;
    status = SessionStatus.signedOut;
    notifyListeners();
  }
}

/// The company the app is focused on. Data providers watch this so switching
/// company refetches every screen.
class ActingCompanyNotifier extends Notifier<String?> {
  @override
  String? build() => ref.watch(sessionProvider).actingCompanyId;

  Future<void> set(String? companyId) async {
    await ref.read(sessionProvider).setActingCompany(companyId);
    state = ref.read(sessionProvider).actingCompanyId;
  }
}

final actingCompanyProvider = NotifierProvider<ActingCompanyNotifier, String?>(ActingCompanyNotifier.new);

/// Created in main() and injected with an override.
final sessionProvider = Provider<Session>((ref) => throw UnimplementedError('sessionProvider must be overridden'));

/// Changes whenever the session does (signed in, profile re-read, company
/// switched). Watch it next to [sessionProvider] where what is shown depends on
/// the user's modules or permissions, so the screen redraws when they change.
final sessionRevisionProvider = NotifierProvider<SessionRevision, int>(SessionRevision.new);

class SessionRevision extends Notifier<int> {
  @override
  int build() {
    final session = ref.watch(sessionProvider);
    void bump() => state = state + 1;
    session.addListener(bump);
    ref.onDispose(() => session.removeListener(bump));
    return 0;
  }
}
final apiProvider = Provider<ApiClient>((ref) => ref.watch(sessionProvider).api);
