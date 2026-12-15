import 'package:fleetops_mobile/core/api_client.dart';
import 'package:fleetops_mobile/core/session.dart';
import 'package:fleetops_mobile/features/ops/ops_data.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

/// Server double: a Transport Manager who is the line manager of two people.
class _Api extends ApiClient {
  _Api() : super(TokenStore());
  final posts = <(String, Object?)>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query, bool cache = true, Duration? timeout, bool fresh = false, bool fallbackToCache = true}) async {
    if (path == '/leave/approvals') {
      return [
        {
          'id': 'lr1', 'status': 'PENDING_MANAGER', 'totalDays': 3, 'startDate': '2026-12-20', 'endDate': '2026-12-22', 'submittedAt': '2026-12-15T08:00:00Z',
          'employee': {'firstName': 'Juma', 'lastName': 'K'}, 'leaveType': {'name': 'Annual leave'},
        },
      ];
    }
    if (path == '/advances/queue' && query?['stage'] == 'MANAGER') {
      return [
        {'id': 'sa1', 'status': 'PENDING_MANAGER', 'approvedAmount': 200000, 'submittedAt': '2026-12-14T08:00:00Z', 'employee': {'firstName': 'Asha', 'lastName': 'M'}},
      ];
    }
    return <dynamic>[];
  }

  @override
  Future<dynamic> post(String path, [Object? body, Map<String, String>? headers]) async {
    posts.add((path, body));
    return {};
  }
}

void main() {
  test("a line manager of any role finds their team's leave and advances in Approvals", () async {
    final api = _Api();
    final session = Session(api)
      ..user = {
        'role': 'TRANSPORT_MANAGER',
        'modules': {'hr': true},
        'fleetPermissions': <String>[],
        'permissions': <String>[],
        // Added by the server for people who have others reporting to them.
        'hrPermissions': ['leave.self.view', 'leave.team.approve', 'advance.team.review'],
      };
    final container = ProviderContainer(overrides: [sessionProvider.overrideWithValue(session)]);
    addTearDown(container.dispose);

    final items = await container.read(approvalsProvider.future);
    final leave = items.firstWhere((i) => i.kind == ApprovalKind.leave);
    expect(leave.title, 'Juma K · 3 days');
    final advance = items.firstWhere((i) => i.kind == ApprovalKind.advance);
    expect(advance.amount, 200000);

    await leave.approve();
    await advance.reject!('Too soon after the last one');
    expect(api.posts[0].$1, '/leave/requests/lr1/approve');
    expect(api.posts[1].$1, '/advances/sa1/decide');
    expect(Map.of(api.posts[1].$2! as Map), {'stage': 'MANAGER', 'decision': 'REJECTED', 'comment': 'Too soon after the last one'});
  });
}
