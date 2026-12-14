import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/format.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/ops_data.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:fleetops_mobile/core/theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Session _session(String role, {List<String> fleet = const [], bool hrOn = false}) => Session(ApiClient(TokenStore()))
  ..user = {'role': role, 'fleetPermissions': fleet, 'permissions': <String>[], 'modules': {'fleet': true, if (hrOn) 'hr': true}};

void main() {
  test('each role lands on its own experience', () {
    expect(personaFor(_session('TRANSPORT_COORDINATOR')), Persona.coordinator);
    expect(personaFor(_session('TRANSPORT_MANAGER')), Persona.opsManager);
    expect(personaFor(_session('OPERATIONS_MANAGER')), Persona.opsManager);
    expect(personaFor(_session('GCEO')), Persona.executive);
    expect(personaFor(_session('GENERAL_MANAGER')), Persona.executive);
    expect(personaFor(_session('GCFO')), Persona.finance);
    expect(personaFor(_session('FINANCE_MANAGER')), Persona.finance);
    expect(personaFor(_session('SHEQ_OFFICER')), Persona.sheq);
    expect(personaFor(_session('SHEQ_MANAGER')), Persona.sheq);
    expect(personaFor(_session('DEPARTMENT_MANAGER')), Persona.workshop);
    expect(personaFor(_session('EMPLOYEE', fleet: ['fleet.workshop.job.manage'])), Persona.workshop);
    // HR Manager gets the HR workspace only where HR & Payroll is switched on.
    expect(personaFor(_session('HR_MANAGER')), Persona.general);
    expect(personaFor(_session('HR_MANAGER', hrOn: true)), Persona.hr);
    // HR on does not move anyone else.
    expect(personaFor(_session('DEPARTMENT_MANAGER', hrOn: true)), Persona.workshop);
    expect(personaFor(_session('SUPER_ADMIN', hrOn: true)), Persona.executive);
    expect(personaFor(_session('EMPLOYEE', hrOn: true)), Persona.general);
  });

  test('permission checks read fleet and RBAC keys', () {
    final s = _session('TRANSPORT_MANAGER', fleet: ['fleet.trip.offer']);
    expect(s.can('fleet.trip.offer'), isTrue);
    expect(s.can('fleet.fine.approve'), isFalse);
    expect(_session('SUPER_ADMIN').can('anything'), isTrue);
  });

  test('payables stages split between managers and finance', () {
    // Since 2026-10-06 every Fleet approval rests with the Operations Manager; the Transport Manager approves nothing.
    expect(payableStagesFor('OPERATIONS_MANAGER'), ['SUBMITTED', 'COORDINATOR_APPROVED']);
    expect(payableStagesFor('TRANSPORT_MANAGER'), isEmpty);
    expect(payableStagesFor('GCFO'), ['MANAGER_APPROVED', 'FINANCE_APPROVED']);
    expect(payableStagesFor('TRANSPORT_COORDINATOR'), isEmpty);
  });

  test('compact money matches the web dashboard', () {
    expect(fmtCompact(1250000000), '1.25B');
    expect(fmtCompact(12500000), '12.5M');
    expect(fmtCompact(950000), '950K');
    expect(fmtCompact(1500), '1.5K');
    expect(fmtCompact(-3200000), '−3.20M');
    expect(fmtCompact(42), '42');
  });

  test('fleet rows needing attention follow the server rule', () {
    final ok = {
      'driver': {'id': 'd'},
      'trailer': {'id': 't'},
      'readiness': {'eligible': true, 'status': 'READY'},
    };
    expect(rowNeedsAttention(ok), isFalse);
    expect(rowNeedsAttention({...ok, 'driver': null}), isTrue);
    expect(rowNeedsAttention({...ok, 'readiness': {'eligible': false, 'status': 'WORKSHOP_HOLD'}}), isTrue);
    expect(rowNeedsAttention({...ok, 'trip': {'expectedArrival': '2020-01-01T00:00:00Z'}}), isTrue);
  });

  test('brand colours are darkened until white text on them is readable', () {
    double contrast(Color c) => 1.05 / (c.computeLuminance() + 0.05);
    for (final c in const [Color(0xFFFFEB3B), Color(0xFFB2EBF2), Color(0xFFFFFFFF), Color(0xFF2547D0)]) {
      expect(contrast(AppTheme.readable(c)), greaterThanOrEqualTo(3), reason: c.toString());
    }
    // A colour that is already dark enough is left alone.
    expect(AppTheme.readable(const Color(0xFF1D4ED8)).toARGB32(), const Color(0xFF1D4ED8).toARGB32());
  });

  test('Bento theme: ink surfaces and a readable accent from the chosen colour', () {
    const chosen = Color(0xFF0D9488);
    final brand = AppTheme.brand(chosen, const Color(0xFF115E59));
    expect(brand.primary.toARGB32(), AppTheme.ink.toARGB32());
    // Same hue, lifted until ink text on it is easy to read.
    expect(HSLColor.fromColor(brand.accent).hue, closeTo(HSLColor.fromColor(chosen).hue, 1));
    expect((brand.accent.computeLuminance() + .05) / (AppTheme.ink.computeLuminance() + .05), greaterThanOrEqualTo(7));
    // In dark mode the accent stands in for ink, which would vanish.
    expect(AppTheme.brand(chosen, chosen, dark: true).primary.toARGB32(), brand.accent.toARGB32());
  });
}
