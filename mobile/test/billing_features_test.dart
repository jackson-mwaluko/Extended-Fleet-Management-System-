import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/i18n.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/finance/invoices_screen.dart';
import 'package:fleetops_mobile/features/ops/mileage_paid.dart';
import 'package:fleetops_mobile/features/ops/route_charges.dart';
import 'package:fleetops_mobile/features/ops/trip_dates.dart';
import 'package:flutter_test/flutter_test.dart';

Session _session(String role, {List<String> fleet = const [], Map<String, dynamic>? modules}) =>
    Session(ApiClient(TokenStore()))..user = {'role': role, 'fleetPermissions': fleet, 'permissions': <String>[], 'modules': ?modules};

void main() {
  final tr = Tr('en', Strings.empty);

  test('the tonnage difference reads in plain words, whichever way round', () {
    expect(diffWords(tr, -0.8, -2.6667), '0.8 t short (2.7%)');
    expect(diffWords(tr, 0.3, 1.0), '0.3 t over (1.0%)');
    expect(diffWords(tr, 0, 0), 'no difference');
    expect(diffWords(tr, -1.25, null), '1.25 t short');
  });

  test('a TC can post mileage and route charges; a driver cannot', () {
    final tc = _session('TRANSPORT_COORDINATOR', fleet: ['fleet.trip.update', 'fleet.trip.view', 'fleet.expense.submit']);
    expect(canPayMileage(tc), isTrue);
    expect(canPostRouteCharges(tc), isTrue);
    final driver = _session('DRIVER', fleet: ['fleet.trip.update', 'fleet.expense.submit', 'fleet.trip.view']);
    expect(canPayMileage(driver), isFalse);
    expect(canPostRouteCharges(driver), isFalse);
  });

  test('invoices are for Finance and leadership, and follow the Finance module switch', () {
    expect(canSeeInvoices(_session('FINANCE_MANAGER')), isTrue);
    expect(canSeeInvoices(_session('GCFO')), isTrue);
    expect(canSeeInvoices(_session('SUPER_ADMIN')), isTrue);
    expect(canSeeInvoices(_session('TRANSPORT_COORDINATOR')), isFalse);
    expect(canSeeInvoices(_session('DRIVER')), isFalse);
    expect(canSeeInvoices(_session('FINANCE_MANAGER', modules: {'finance': false})), isFalse);
  });
}
