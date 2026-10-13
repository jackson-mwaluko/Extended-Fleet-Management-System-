import 'package:fleetops_mobile/features/driver/journey.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  int stage(String status, {Map<String, dynamic> milestones = const {}}) =>
      currentStageIndex({'status': status, 'milestones': milestones});

  test('trip before loading has no completed stage', () {
    expect(stage('ACCEPTED'), -1);
    expect(stage('OFFERED_TO_DRIVER'), -1);
    expect(currentStageIndex(null), -1);
  });

  test('in-transit trip is placed before or after the border by the exit timestamp', () {
    expect(journeyStages[stage('IN_TRANSIT')].code, 'STARTED_JOURNEY');
    expect(journeyStages[stage('IN_TRANSIT', milestones: {'borderExitAt': '2026-10-01T10:00:00Z'})].code, 'BORDER_EXIT');
    expect(journeyStages[stage('AT_BORDER')].code, 'BORDER_ARRIVAL');
  });

  test('delivery stages map to the closing steps', () {
    expect(journeyStages[stage('OFFLOADING')].code, 'OFFLOADING');
    expect(journeyStages[stage('DELIVERED')].code, 'DELIVERY_COMPLETED');
    expect(journeyStages[stage('RETURN_JOURNEY', milestones: {'offloadingEndAt': '2026-10-01T10:00:00Z'})].code, 'DELIVERY_COMPLETED');
  });

  test('stage codes follow the backend STAGE_ORDER', () {
    const backendOrder = ['LOADING', 'LOADED', 'STARTED_JOURNEY', 'BORDER_ARRIVAL', 'BORDER_EXIT', 'ARRIVED_OFFLOADING_SITE', 'OFFLOADING', 'DELIVERY_COMPLETED'];
    expect(journeyStages.take(backendOrder.length).map((s) => s.code), backendOrder);
    expect(journeyStages.last.code, 'TRIP_COMPLETED');
  });
}
