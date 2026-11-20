import 'package:flutter_test/flutter_test.dart';
import 'package:fleetops_mobile/features/ops/add_driver_form.dart';

void main() {
  test('Tanzanian phone numbers are written with +255', () {
    expect(normalisePhone('0754 123 456'), '+255754123456');
    expect(normalisePhone('754123456'), '+255754123456');
    expect(normalisePhone('255754123456'), '+255754123456');
    expect(normalisePhone('+254700000000'), '+254700000000');
    expect(normalisePhone(''), '');
  });
}
