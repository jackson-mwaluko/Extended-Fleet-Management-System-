import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/bookings.dart';
import 'package:fleetops_mobile/features/ops/shipment_panel.dart';
import 'package:fleetops_mobile/features/sheq/driver_tests.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:flutter_test/flutter_test.dart';

Session _session(String role, {List<String> fleet = const []}) =>
    Session(ApiClient(TokenStore()))..user = {'role': role, 'fleetPermissions': fleet, 'permissions': <String>[]};

void main() {
  test('a system-made shipment number is temporary until the TC types the real one', () {
    expect(isAutoShipmentNumber('SHP-202611-0003'), isTrue);
    expect(isAutoShipmentNumber('12345678'), isFalse);
    expect(isAutoShipmentNumber(null), isFalse);
  });

  test('a booked truck shipment needs its route before loading', () {
    expect(needsRouteDetails({'status': 'ALLOCATED', 'loadingLocationId': null, 'destinationLocationId': 'd', 'cargoTypeId': 'c'}), isTrue);
    expect(needsRouteDetails({'status': 'ALLOCATED', 'loadingLocationId': 'l', 'destinationLocationId': 'd', 'cargoTypeId': 'c'}), isFalse);
    expect(needsRouteDetails({'status': 'LOADED', 'loadingLocationId': null}), isFalse);
  });

  test('fault sheet marking matches the server: minor −2, serious −15, dangerous −40', () {
    final clean = previewModule({}, 15);
    expect(clean.score, 100);
    expect(clean.passed, isTrue);
    final some = previewModule({'D1': {'minor': 3}, 'D2': {'serious': 1}}, 15);
    expect(some.score, 100 - 6 - 15);
    expect(some.passed, isFalse);
    expect(previewModule({'R1': {'minor': 6}}, 5).passed, isFalse);
    expect(previewModule({'R1': {'dangerous': 3}}, 5).score, 0);
  });

  test('each skill gets its average score and pass rate', () {
    final rows = [
      {'modules': [{'code': 'DRIVING', 'score': 80, 'passed': true}, {'code': 'PARKING', 'score': 60, 'passed': false}]},
      {'modules': [{'code': 'DRIVING', 'score': 90, 'passed': true}]},
    ];
    final s = {for (final f in skillFigures(rows)) f.code: f};
    expect(s['DRIVING']!.average, 85);
    expect(s['DRIVING']!.passRate, 100);
    expect(s['PARKING']!.passRate, 0);
    expect(s['REVERSING']!.tested, 0);
    expect(s['REVERSING']!.average, isNull);
  });

  test('a Booking Officer lands on bookings; who may run driver tests', () {
    expect(personaFor(_session('EMPLOYEE', fleet: ['fleet.booking.manage', 'fleet.booking.view'])), Persona.booking);
    expect(personaFor(_session('TRANSPORT_MANAGER', fleet: ['fleet.booking.manage'])), Persona.opsManager);
    expect(canMakeBookings(_session('EMPLOYEE', fleet: ['fleet.booking.manage'])), isTrue);
    expect(canRunDriverTests(_session('SHEQ_OFFICER')), isTrue);
    expect(canRunDriverTests(_session('TRANSPORT_COORDINATOR', fleet: ['fleet.myfleet.view'])), isFalse);
    expect(canSeeDriverTests(_session('TRANSPORT_COORDINATOR', fleet: ['fleet.myfleet.view'])), isTrue);
  });
}
