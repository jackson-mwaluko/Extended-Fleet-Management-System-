import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/role_ladder.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/shell/role_home.dart';
import 'package:flutter_test/flutter_test.dart';

Session _as(String role, {String? baseRole}) => Session(ApiClient(TokenStore()))
  ..user = {'role': role, 'baseRole': ?baseRole, 'modules': {'stores': true, 'fuel': true}, 'fleetPermissions': <String>[], 'permissions': <String>[], 'hrPermissions': <String>[]};

void main() {
  test('every department lists Manager, Officer, Assistant and Intern', () {
    expect(roleGroups.first.$1, 'Leadership');
    expect(roleGroups.firstWhere((g) => g.$1 == 'SHEQ').$2, ['SHEQ_MANAGER', 'SHEQ_OFFICER', 'SHEQ_ASSISTANT', 'SHEQ_INTERN']);
    expect(roleLabels['TRANSPORT_COORDINATOR'], 'Transport Officer (Coordinator)');
    expect(roleLabels['PROCUREMENT_TRAINEE'], 'Procurement Intern');
    expect(allRoleCodes.toSet().length, allRoleCodes.length);
  });

  test('a new level gets its department home, and keeps its own title', () {
    final assistant = _as('PROCUREMENT_ASSISTANT');
    expect(assistant.role, 'PROCUREMENT_OFFICER');
    expect(assistant.actualRole, 'PROCUREMENT_ASSISTANT');
    expect(personaFor(assistant), Persona.procurement);
    expect(_as('HR_OFFICER', baseRole: 'HR_MANAGER').role, 'HR_MANAGER');
    expect(_as('SHEQ_OFFICER').role, 'SHEQ_OFFICER');
  });
}
