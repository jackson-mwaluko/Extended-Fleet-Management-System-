import 'package:flutter_test/flutter_test.dart';
import 'package:fleetops_mobile/features/driver/my_pay_screen.dart';

void main() {
  test('offers next payroll, 3/6/9 months and 1–5 years', () {
    expect(repaymentTerms, [1, 3, 6, 9, 12, 24, 36, 48, 60]);
    expect(termChoices(const []).map((c) => c.$2).toList(),
        ['Next payroll', '3 months', '6 months', '9 months', '1 year', '2 years', '3 years', '4 years', '5 years']);
  });

  test('caps advance terms and prefers the list the server sent', () {
    expect(termChoices(const [], max: 6).map((c) => c.$1).toList(), ['1', '3', '6']);
    final server = termChoices([
      {'months': 1, 'label': 'Next payroll'},
      {'months': 3, 'label': '3 months'},
    ]);
    expect(server, [('1', 'Next payroll'), ('3', '3 months')]);
  });
}
