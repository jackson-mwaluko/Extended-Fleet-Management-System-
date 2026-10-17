import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/api_client.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/settings.dart';
import '../leadership/leadership_data.dart';

// Rates are good for the Tanzanian calendar day they were entered on (EAT, UTC+3).
String _eatDay(DateTime d) => d.toUtc().add(const Duration(hours: 3)).toIso8601String().substring(0, 10);

/// True when the user picked a currency but hasn't entered today's rate yet.
bool currencyRateExpired(Json user) {
  if (user.str('displayCurrency') == null) return false;
  if (user['currencyRateExpired'] == true) return true;
  final at = DateTime.tryParse(user.str('usdTzsRateUpdatedAt') ?? '');
  return at == null || _eatDay(at) != _eatDay(DateTime.now());
}

final _promptedDays = <String>{};

/// Opens the currency sheet once a day when the saved rate is from an earlier day.
void maybePromptDailyRate(BuildContext context, WidgetRef ref) {
  final user = ref.read(sessionProvider).user ?? const {};
  if (user['canChooseCurrency'] != true || !currencyRateExpired(user)) return;
  final key = '${user.str('id')}:${_eatDay(DateTime.now())}';
  if (!_promptedDays.add(key)) return;
  showCurrencySheet(context, ref);
}

String _fmtRate(num? n) {
  if (n == null) return '';
  return n == n.roundToDouble() ? n.toInt().toString() : n.toString();
}

/// Settings row for the revenue display currency. Shown only to people
/// allowed to see revenue (leadership, finance, offloading officers).
class CurrencySettingRow extends ConsumerWidget {
  const CurrencySettingRow({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final user = ref.watch(sessionProvider).user ?? const {};
    final current = user.str('displayCurrency');
    final rate = user.number('usdTzsRate');
    final expired = currencyRateExpired(user);
    return SettingsRow(
      icon: Iconsax.money_change,
      color: Accents.green,
      title: tr('Revenue currency'),
      subtitle: current == null
          ? tr('Recorded currency — tap to choose USD or TZS')
          : expired
              ? tr("Rate expired — enter today's rate")
              : '${tr('Showing')} $current · 1 USD = ${_fmtRate(rate)} TZS',
      onTap: () => showCurrencySheet(context, ref),
    );
  }
}

Future<void> showCurrencySheet(BuildContext context, WidgetRef ref) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => const _CurrencySheet(),
    );

class _CurrencySheet extends ConsumerStatefulWidget {
  const _CurrencySheet();

  @override
  ConsumerState<_CurrencySheet> createState() => _CurrencySheetState();
}

class _CurrencySheetState extends ConsumerState<_CurrencySheet> {
  late String _currency;
  late final TextEditingController _rate;
  late final bool _expired;
  num? _lastRate;
  String? _error;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final user = ref.read(sessionProvider).user ?? const {};
    _currency = user.str('displayCurrency') ?? 'USD';
    _expired = currencyRateExpired(user);
    _lastRate = user.number('usdTzsRate');
    // Yesterday's rate has to be re-entered, not carried over.
    _rate = TextEditingController(text: _expired ? '' : _fmtRate(_lastRate));
  }

  @override
  void dispose() {
    _rate.dispose();
    super.dispose();
  }

  double? get _value {
    final v = double.tryParse(_rate.text.trim());
    return v != null && v > 0 ? v : null;
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final rate = _value;
    // A switch only goes through once the exchange rate is entered.
    if (rate == null) {
      setState(() => _error = tr('Enter the exchange rate before switching currency.'));
      return;
    }
    setState(() { _saving = true; _error = null; });
    try {
      final session = ref.read(sessionProvider);
      final res = asJson(await session.api.put('/preferences/currency', {'currency': _currency, 'rate': rate}));
      await session.updateUser({
        'displayCurrency': res.str('displayCurrency'),
        'usdTzsRate': res.number('usdTzsRate'),
        'usdTzsRateUpdatedAt': res.str('usdTzsRateUpdatedAt'),
        'currencyRateExpired': false,
      });
      ref.invalidate(executiveQuickProvider);
      ref.invalidate(executiveProvider);
      ref.invalidate(cfoProvider);
      if (!mounted) return;
      Navigator.of(context).pop();
      showMessage(context, '${tr('Revenue now shown in')} $_currency');
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = tr('Could not save the currency'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final rate = _value;
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 24),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('Revenue currency'), style: headingStyle(20, color: scheme.onSurface)),
        const SizedBox(height: 6),
        Text(
          _expired
              ? '${tr("Exchange rates change daily. Enter today's rate to keep viewing figures in")} $_currency${_lastRate != null ? ' (${tr('last rate')}: 1 USD = ${_fmtRate(_lastRate)} TZS)' : ''}.'
              : tr('Revenue, costs and profit are shown in this currency. Figures recorded in the other currency are converted with your exchange rate.'),
          style: TextStyle(color: _expired ? Accents.amber : scheme.onSurfaceVariant, fontSize: 13, fontWeight: _expired ? FontWeight.w700 : FontWeight.w400),
        ),
        const SizedBox(height: 16),
        SlidingToggle<String>(
          options: const ['USD', 'TZS'],
          value: _currency,
          label: (c) => c == 'USD' ? 'USD · US Dollar' : 'TZS · Shilling',
          onChanged: (c) => setState(() => _currency = c),
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _rate,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
          onChanged: (_) => setState(() => _error = null),
          decoration: InputDecoration(
            labelText: '${tr('Exchange rate')} *',
            prefixText: '1 USD = ',
            suffixText: 'TZS',
            helperText: rate != null ? '1 TZS = ${(1 / rate).toStringAsFixed(6)} USD' : tr("Required — today's rate: shillings for one US dollar"),
            errorText: _error,
            errorMaxLines: 3,
          ),
        ),
        const SizedBox(height: 20),
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            onPressed: _saving || rate == null ? null : _save,
            child: _saving
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : Text('${tr('Convert to')} $_currency'),
          ),
        ),
      ]),
    );
  }
}
