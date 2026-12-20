import 'package:fleetops_mobile/core/session_location.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('says the location is pending before the first fix', () {
    expect(SessionLocation().headers, {'X-Geo-Status': 'pending'});
  });
}
