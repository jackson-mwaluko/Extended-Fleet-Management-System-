import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/api_client.dart';
import '../../core/display_currency.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/settings.dart';
import '../../widgets/ui.dart';
import '../leadership/leadership_data.dart';

class CurrencyHeroAction extends ConsumerWidget {
  const CurrencyHeroAction({super.key, this.shown});
  final String? shown;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final currency = ref.watch(appCurrencyProvider) ?? shown;
    return HeroAction(
      icon: Iconsax.dollar_circle,
      tooltip: currency == null ? tr('Change currency') : '${tr('Change currency')} ($currency)',
      onPressed: () async {
        final current = ref.read(appCurrencyProvider);
        final picked = await showActionSheet<String>(
          context,
          title: tr('Display currency'),
          builder: (ctx) => Column(mainAxisSize: MainAxisSize.min, children: [
            for (final (value, label) in [('', tr('Company currency')), ('TZS', 'TZS'), ('USD', 'USD')])
              ListTile(
                title: Text(label),
                trailing: (current ?? '') == value ? const Icon(Iconsax.tick_circle) : null,
                onTap: () => Navigator.of(ctx).pop(value),
              ),
          ]),
        );
        if (picked != null && context.mounted) await ref.read(appCurrencyProvider.notifier).set(picked.isEmpty ? null : picked);
      },
    );
  }
}

final _reportingRatesProvider = FutureProvider.autoDispose<Map<String, num>>((ref) async {
  ref.watch(actingCompanyProvider);
  final data = asJson(await ref.watch(apiProvider).get('/preferences/fx-rates'));
  return {
    'TZS': 1,
    for (final row in data.list('current'))
      if (row.str('currency') case final String code)
        if (row.number('tzsPerUnit') case final num rate when rate > 0) code: rate,
  };
});

final _companyReportingCurrencyProvider = FutureProvider.autoDispose<String?>((ref) async {
  ref.watch(actingCompanyProvider);
  final data = asJson(await ref.watch(apiProvider).get('/finance/settings'));
  return data.obj('settings')?.str('reportingCurrency');
});

/// Executive endpoints return already-aggregated money and its source currency.
/// Re-express those totals using the available rates for the current company.
class DashboardCurrency {
  const DashboardCurrency(this.target, this.rates);
  final String? target;
  final Map<String, num> rates;

  factory DashboardCurrency.watch(WidgetRef ref) {
    final target = ref.watch(appCurrencyProvider) ?? ref.watch(_companyReportingCurrencyProvider).asData?.value;
    return DashboardCurrency(target, target == null ? const {} : ref.watch(_reportingRatesProvider).asData?.value ?? const {});
  }

  String code(String source) => target != null && rates[source] != null && rates[target] != null ? target! : source;

  num? amount(num? value, String source) {
    final destination = code(source);
    if (value == null || source == destination) return value;
    return value * rates[source]! / rates[destination]!;
  }
}

// Rates are good for the Tanzanian calendar day they were entered on (EAT, UTC+3).
String _eatDay(DateTime d) => d.toUtc().add(const Duration(hours: 3)).toIso8601String().substring(0, 10);

/// GET /preferences/currency — the user's choice plus the company rates
/// Finance has set (companyUsdRate: TZS for 1 USD) and whether they may set them.
final currencyPrefProvider = FutureProvider.autoDispose<Json>(
  (ref) async => asJson(await ref.read(sessionProvider).api.get('/preferences/currency', cache: false)),
);

/// True when the user's own rate is from an earlier day. With a company rate
/// it never expires: figures fall back to the company rate.
bool _ownRateExpired(Json user) {
  if (user['currencyRateExpired'] == true) return true;
  final at = DateTime.tryParse(user.str('usdTzsRateUpdatedAt') ?? '');
  return at == null || _eatDay(at) != _eatDay(DateTime.now());
}

/// True when the user picked a currency but hasn't entered today's rate yet
/// and Finance hasn't set a company rate to fall back on.
bool currencyRateExpired(Json user, {num? companyRate}) {
  if (user.str('displayCurrency') == null || companyRate != null) return false;
  return _ownRateExpired(user);
}

final _promptedDays = <String>{};

/// Opens the currency sheet once a day when the saved rate is from an earlier
/// day, unless a company rate covers it.
Future<void> maybePromptDailyRate(BuildContext context, WidgetRef ref) async {
  final user = ref.read(sessionProvider).user ?? const {};
  if (user['canChooseCurrency'] != true || !currencyRateExpired(user)) return;
  final key = '${user.str('id')}:${_eatDay(DateTime.now())}';
  if (!_promptedDays.add(key)) return;
  try {
    final pref = await ref.read(currencyPrefProvider.future);
    if (pref.number('companyUsdRate') != null) return;
  } catch (_) {
    // Offline: prompt as before.
  }
  if (context.mounted) showCurrencySheet(context, ref);
}

String _fmtRate(num? n) {
  if (n == null) return '';
  return n == n.roundToDouble() ? fmtNum(n, decimals: 0) : n.toString();
}

/// Settings row for the revenue display currency. Shown only to people
/// allowed to see revenue (leadership, finance, offloading officers).
class CurrencySettingRow extends ConsumerWidget {
  const CurrencySettingRow({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final user = ref.watch(sessionProvider).user ?? const {};
    final company = ref.watch(currencyPrefProvider).value?.number('companyUsdRate');
    final current = ref.watch(appCurrencyProvider);
    final own = user.number('usdTzsRate');
    final ownFresh = own != null && !_ownRateExpired(user);
    final rateText = ownFresh
        ? '1 USD = ${_fmtRate(own)} TZS (${tr('your rate')})'
        : company != null
            ? '1 USD = ${_fmtRate(company)} TZS (${tr('company rate')})'
            : null;
    return SettingsRow(
      icon: Iconsax.money_change,
      color: Accents.green,
      title: tr('Revenue currency'),
      subtitle: current == null
          ? company != null
              ? '${tr('Recorded currency')} · $rateText'
              : tr('Recorded currency — tap to choose USD or TZS')
          : rateText == null
              ? tr("Rate expired — enter today's rate")
              : '${tr('Showing')} $current · $rateText',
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
  final _companyRate = TextEditingController();
  late final bool _ownExpired;
  num? _lastRate;
  String? _error;
  String? _companyError;
  bool _saving = false;
  bool _savingCompany = false;
  bool _settingCompany = false;

  @override
  void initState() {
    super.initState();
    final user = ref.read(sessionProvider).user ?? const {};
    _currency = ref.read(appCurrencyProvider) ?? 'USD';
    _ownExpired = _ownRateExpired(user);
    _lastRate = user.number('usdTzsRate');
    // Yesterday's rate has to be re-entered, not carried over.
    _rate = TextEditingController(text: _ownExpired ? '' : _fmtRate(_lastRate).replaceAll(',', ''));
  }

  @override
  void dispose() {
    _rate.dispose();
    _companyRate.dispose();
    super.dispose();
  }

  static double? _parse(TextEditingController c) {
    final v = double.tryParse(c.text.replaceAll(',', '').trim());
    return v != null && v > 0 ? v : null;
  }

  void _refreshFigures() {
    ref.invalidate(currencyPrefProvider);
    ref.invalidate(executiveQuickProvider);
    ref.invalidate(executiveProvider);
    ref.invalidate(cfoProvider);
  }

  Future<void> _save(num? companyRate) async {
    final tr = ref.read(trProvider);
    final rate = _parse(_rate);
    // Without a company rate, a switch only goes through once a rate is entered.
    if (rate == null && companyRate == null) {
      setState(() => _error = tr('Enter the exchange rate before switching currency.'));
      return;
    }
    setState(() { _saving = true; _error = null; });
    try {
      final session = ref.read(sessionProvider);
      final res = asJson(await session.api.put('/preferences/currency', {'currency': _currency, 'rate': ?rate}));
      await session.updateUser({
        'displayCurrency': res.str('displayCurrency'),
        'usdTzsRate': res.number('usdTzsRate'),
        'usdTzsRateUpdatedAt': res.str('usdTzsRateUpdatedAt'),
        'currencyRateExpired': false,
      });
      await ref.read(appCurrencyProvider.notifier).set(res.str('displayCurrency'));
      _refreshFigures();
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

  Future<void> _saveCompanyRate() async {
    final tr = ref.read(trProvider);
    final rate = _parse(_companyRate);
    if (rate == null) return;
    setState(() { _savingCompany = true; _companyError = null; });
    try {
      await ref.read(sessionProvider).api.post('/preferences/fx-rates', {'currency': 'USD', 'tzsPerUnit': rate});
      _refreshFigures();
      if (!mounted) return;
      setState(() { _settingCompany = false; _companyRate.clear(); });
      showMessage(context, '${tr('Company rate saved')}: 1 USD = ${_fmtRate(rate)} TZS');
    } on ApiException catch (e) {
      setState(() => _companyError = e.message);
    } catch (_) {
      setState(() => _companyError = tr('Could not save the company rate'));
    } finally {
      if (mounted) setState(() => _savingCompany = false);
    }
  }

  Widget _companyRateCard(Json? pref, Tr tr) {
    final scheme = Theme.of(context).colorScheme;
    final company = pref?.number('companyUsdRate');
    final rates = pref?['companyRates'] is List ? (pref!['companyRates'] as List).map(asJson).toList() : const <Json>[];
    final usd = rates.where((r) => r.str('currency') == 'USD').firstOrNull;
    final since = DateTime.tryParse(usd?.str('effectiveFrom') ?? '');
    final canManage = pref?['canManageFx'] == true;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: scheme.surfaceContainerHighest.withValues(alpha: 0.5), borderRadius: BorderRadius.circular(16)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Iconsax.building_4, size: 18, color: Accents.green),
          const SizedBox(width: 8),
          Expanded(child: Text(tr('Company rate (set by Finance)'), style: TextStyle(fontWeight: FontWeight.w700, color: scheme.onSurface))),
          if (canManage && !_settingCompany)
            TextButton(onPressed: () => setState(() => _settingCompany = true), child: Text(company == null ? tr('Set') : tr('Change'))),
        ]),
        const SizedBox(height: 4),
        if (pref == null)
          const LinearProgressIndicator()
        else if (company == null)
          Text(tr('Not set yet — enter your own rate below.'), style: TextStyle(color: Accents.amber, fontSize: 13))
        else
          Text(
            '1 USD = ${_fmtRate(company)} TZS${since != null ? ' · ${tr('since')} ${_eatDay(since)}' : ''}${usd?['groupWide'] == true ? ' · ${tr('group-wide')}' : ''}',
            style: headingStyle(16, color: scheme.onSurface),
          ),
        if (_settingCompany) ...[
          const SizedBox(height: 12),
          TextField(
            controller: _companyRate,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            onChanged: (_) => setState(() => _companyError = null),
            decoration: InputDecoration(
              labelText: tr('New company rate'),
              prefixText: '1 USD = ',
              suffixText: 'TZS',
              helperText: tr('Everyone viewing revenue converts with this rate.'),
              errorText: _companyError,
              errorMaxLines: 3,
            ),
          ),
          const SizedBox(height: 8),
          Row(mainAxisAlignment: MainAxisAlignment.end, children: [
            TextButton(onPressed: _savingCompany ? null : () => setState(() => _settingCompany = false), child: Text(tr('Cancel'))),
            const SizedBox(width: 8),
            FilledButton.tonal(
              onPressed: _savingCompany || _parse(_companyRate) == null ? null : _saveCompanyRate,
              child: _savingCompany
                  ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                  : Text(tr('Save company rate')),
            ),
          ]),
        ],
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final pref = ref.watch(currencyPrefProvider).value;
    final company = pref?.number('companyUsdRate');
    final expired = company == null && _ownExpired && _lastRate != null && pref != null;
    final rate = _parse(_rate);
    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 24),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('Revenue currency'), style: headingStyle(20, color: scheme.onSurface)),
        const SizedBox(height: 6),
        Text(
          expired
              ? '${tr("Exchange rates change daily. Enter today's rate to keep viewing figures in")} $_currency (${tr('last rate')}: 1 USD = ${_fmtRate(_lastRate)} TZS).'
              : tr('Revenue, costs and profit are shown in this currency. Figures recorded in the other currency are converted with the company rate, or your own rate if you enter one.'),
          style: TextStyle(color: expired ? Accents.amber : scheme.onSurfaceVariant, fontSize: 13, fontWeight: expired ? FontWeight.w700 : FontWeight.w400),
        ),
        const SizedBox(height: 16),
        _companyRateCard(pref, tr),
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
            labelText: company != null ? tr('Your own rate for today (optional)') : '${tr('Exchange rate')} *',
            prefixText: '1 USD = ',
            suffixText: 'TZS',
            helperText: rate != null
                ? '1 TZS = ${(1 / rate).toStringAsFixed(6)} USD'
                : company != null
                    ? tr('Leave empty to use the company rate')
                    : tr("Required — today's rate: shillings for one US dollar"),
            errorText: _error,
            errorMaxLines: 3,
          ),
        ),
        const SizedBox(height: 20),
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            onPressed: _saving || (rate == null && company == null) ? null : () => _save(company),
            child: _saving
                ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
                : Text('${tr('Convert to')} $_currency'),
          ),
        ),
      ]),
    );
  }
}
