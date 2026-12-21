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

  test('a TC sees mileage and posts route charges; a driver cannot (the server decides who pays mileage)', () {
    final tc = _session('TRANSPORT_COORDINATOR', fleet: ['fleet.trip.update', 'fleet.trip.view', 'fleet.expense.submit']);
    expect(canPayMileage(tc), isTrue);
    expect(canPostRouteCharges(tc), isTrue);
    final driver = _session('DRIVER', fleet: ['fleet.trip.update', 'fleet.expense.submit', 'fleet.trip.view']);
    expect(canPayMileage(driver), isFalse);
    expect(canPostRouteCharges(driver), isFalse);
  });

  test('mileage legs read where they stand, net of advances', () {
    final waiting = {'kind': 'ONGOING_MILEAGE', 'amount': 450000, 'net': 350000, 'advanceDeducted': 100000, 'state': 'OWED', 'status': 'MANAGER_APPROVED'};
    expect(legState(waiting, tr).$1, 'Waiting for Finance');
    expect(legToPay(waiting), 350000);
    expect(legPayable(waiting), isTrue);
    final queued = {...waiting, 'status': 'APPROVED'};
    expect(legState(queued, tr).$1, 'With Treasury to pay');
    expect(legPayable(queued), isFalse);
    expect(legState({...waiting, 'state': 'PAID', 'status': 'PAID', 'paidVia': 'ADVANCE'}, tr).$1, 'Covered by advance');
    expect(legState({...waiting, 'state': 'PAID', 'status': 'PAID', 'paidVia': 'DIRECT'}, tr).$1, 'Paid');
    expect(legToPay({'amount': 300000}), 300000);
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
