import 'package:intl/intl.dart';

String fmtNum(num? value, {int decimals = 1}) {
  if (value == null) return '—';
  final f = NumberFormat.decimalPattern()
    ..maximumFractionDigits = decimals
    ..minimumFractionDigits = 0;
  return f.format(value);
}

String fmtMoney(num? value, [String? currency]) => '${currency ?? 'TZS'} ${fmtNum(value ?? 0, decimals: 0)}';

/// Money with cents (always two decimals), e.g. fuel costs: "TZS 1,250,400.50".
String fmtMoneyCents(num? value, [String? currency]) {
  final f = NumberFormat.decimalPattern()
    ..minimumFractionDigits = 2
    ..maximumFractionDigits = 2;
  return '${currency ?? 'TZS'} ${f.format(value ?? 0)}';
}

/// Same compact rule as the web CFO dashboard: 1.25B, 12.5M, 950K, with a
/// true minus sign for losses.
String fmtCompact(num? value) {
  if (value == null) return '—';
  final abs = value.abs();
  final sign = value < 0 ? '−' : '';
  String scaled(double v, String unit, {int big = 1, int small = 2}) => '$sign${v.toStringAsFixed(v >= 10 ? big : small)}$unit';
  if (abs >= 1e9) return scaled(abs / 1e9, 'B');
  if (abs >= 1e6) return scaled(abs / 1e6, 'M');
  if (abs >= 1e3) return scaled(abs / 1e3, 'K', big: 0, small: 1);
  return '$sign${abs.round()}';
}

String fmtMoneyCompact(num? value, [String? currency]) => '${currency ?? 'TZS'} ${fmtCompact(value)}';

String fmtDateTime(DateTime? value, {String lang = 'en'}) {
  if (value == null) return '—';
  return DateFormat('d MMM yyyy, HH:mm', lang == 'sw' ? 'sw' : 'en').format(value);
}

/// A date without the time: "26 Nov 2026".
String fmtDate(DateTime? value, {String lang = 'en'}) {
  if (value == null) return '—';
  return DateFormat('d MMM yyyy', lang == 'sw' ? 'sw' : 'en').format(value.toLocal());
}

String fmtAgo(DateTime? value) {
  if (value == null) return '';
  final diff = DateTime.now().difference(value);
  if (diff.inMinutes < 1) return 'now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m';
  if (diff.inHours < 24) return '${diff.inHours}h';
  if (diff.inDays < 7) return '${diff.inDays}d';
  return DateFormat('d MMM').format(value);
}
