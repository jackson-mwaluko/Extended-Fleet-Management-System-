import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

/// Company exchange rates on the phone: the same /preferences/fx-rates API as
/// the web's currency settings. Everyone sees the rates in force and recent
/// changes; Finance (Super Admin, GCFO, Finance Manager) sets new ones. Finance
/// converts each expense, fuel fill and invoice at the rate in force on its date.

/// Currencies Finance is offered first (as on the web).
const fxCurrencies = ['USD', 'KES', 'UGX', 'RWF', 'BIF', 'CDF', 'ZMW', 'MWK', 'MZN', 'ZAR', 'EUR', 'GBP'];

extension FxAccess on Session {
  /// The Exchange rates module is on for the company.
  bool get fxOn => moduleOn('fx');
}

final fxRatesProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJson(await ref.watch(apiProvider).get('/preferences/fx-rates', cache: false));
});

/// A rate as people write it: whole numbers with separators, small ones with up to 6 decimals (pure).
String fmtFxRate(num? n) {
  if (n == null) return '—';
  if (n >= 100) return fmtNum(n, decimals: n == n.roundToDouble() ? 0 : 2);
  final s = n.toStringAsFixed(6).replaceFirst(RegExp(r'0+$'), '');
  return s.endsWith('.') ? s.substring(0, s.length - 1) : s;
}

/// TZS for 1 unit of each currency in force (TZS itself is 1) (pure).
Map<String, double> tzsPerUnit(List<Json> current) => {
      'TZS': 1,
      for (final r in current)
        if (r.str('currency') != null && (r.number('tzsPerUnit') ?? 0) > 0) r.str('currency')!: r.number('tzsPerUnit')!.toDouble(),
    };

class ExchangeRatesScreen extends ConsumerWidget {
  const ExchangeRatesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final value = ref.watch(fxRatesProvider);
    Future<void> refresh() async => ref.invalidate(fxRatesProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Exchange rates'))),
      floatingActionButton: value.value?['canManage'] == true
          ? FloatingActionButton.extended(
              icon: const Icon(Iconsax.add),
              label: Text(tr('Set a rate')),
              onPressed: () => _openSetRate(context, value.value!),
            )
          : null,
      body: RefreshIndicator(
        onRefresh: refresh,
        child: value.when(
          loading: () => const SkeletonList(),
          error: (e, _) => ErrorView(message: '$e', onRetry: refresh),
          data: (data) {
            final current = data.list('current');
            final history = data.list('history');
            final per = tzsPerUnit(current);
            return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 120), children: [
              Text(
                tr('Finance converts each expense, fuel fill and invoice at the rate in force on its date, so costs and revenue add up in one currency.'),
                style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
              ),
              const SizedBox(height: 12),
              if (current.isEmpty)
                EmptyView(title: tr('No company rate yet'), subtitle: data['canManage'] == true ? tr('Use Set a rate to add one.') : tr('Finance has not set any exchange rate yet.'), icon: Iconsax.money_change)
              else
                for (final (i, r) in current.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: TileCard(
                      icon: Iconsax.money_change,
                      iconColor: Accents.green,
                      title: '1 ${r.str('currency')} = ${fmtFxRate(r.number('tzsPerUnit'))} TZS',
                      subtitle: [
                        if (r.str('currency') != 'USD' && per['USD'] != null && r.number('tzsPerUnit') != null) '= ${fmtFxRate(r.number('tzsPerUnit')! / per['USD']!)} USD',
                        if (DateTime.tryParse(r.str('effectiveFrom') ?? '') case final d?) '${tr('since')} ${fmtDate(d)}',
                        if (r['groupWide'] == true) tr('group-wide'),
                      ].join(' · '),
                    ).animateIn(i),
                  ),
              if (history.isNotEmpty) ...[
                const SizedBox(height: 8),
                SectionHeader(tr('Recent changes')),
                SectionCard(
                  child: Column(children: [
                    for (final h in history.take(20))
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 6),
                        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text('1 ${h.str('baseCurrency')} = ${fmtFxRate(h.number('rate'))} ${h.str('quoteCurrency') ?? 'TZS'}', style: const TextStyle(fontWeight: FontWeight.w700)),
                              Text(
                                [if (DateTime.tryParse(h.str('effectiveFrom') ?? '') case final d?) fmtDate(d), h.str('setBy'), if (h['groupWide'] == true) tr('group-wide'), h.str('note')].whereType<String>().join(' · '),
                                style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
                              ),
                            ]),
                          ),
                        ]),
                      ),
                  ]),
                ),
              ],
            ]);
          },
        ),
      ),
    );
  }

  Future<void> _openSetRate(BuildContext context, Json data) => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) => _SetRateSheet(current: data.list('current')),
      );
}

class _SetRateSheet extends ConsumerStatefulWidget {
  const _SetRateSheet({required this.current});
  final List<Json> current;

  @override
  ConsumerState<_SetRateSheet> createState() => _SetRateSheetState();
}

class _SetRateSheetState extends ConsumerState<_SetRateSheet> {
  String _currency = 'USD';
  String _quote = 'TZS';
  DateTime _from = DateTime.now();
  bool _groupWide = false;
  final _rate = TextEditingController();
  final _note = TextEditingController();
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    _rate.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final tr = ref.read(trProvider);
    final value = double.tryParse(_rate.text.trim());
    if (value == null || value <= 0) {
      setState(() => _error = '${tr('Enter how many')} $_quote ${tr('make')} 1 $_currency');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(sessionProvider).api.post('/preferences/fx-rates', {
        'currency': _currency,
        'quoteCurrency': _quote,
        'rate': value,
        'effectiveFrom': '${_from.year}-${_from.month.toString().padLeft(2, '0')}-${_from.day.toString().padLeft(2, '0')}',
        'groupWide': _groupWide,
        if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
      });
      ref.invalidate(fxRatesProvider);
      if (mounted) {
        Navigator.of(context).pop();
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${tr('Company rate saved')}: 1 $_currency = ${fmtFxRate(value)} $_quote')));
      }
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final per = tzsPerUnit(widget.current);
    final currencies = {...fxCurrencies, ...per.keys}.where((c) => c != 'TZS').toList();
    final quotes = ['TZS', ...per.keys.where((c) => c != 'TZS' && c != _currency)];
    final value = double.tryParse(_rate.text.trim());
    final inTzs = value != null && value > 0 && _quote != 'TZS' && per[_quote] != null ? value * per[_quote]! : null;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 0, 16, 16 + MediaQuery.viewInsetsOf(context).bottom),
      child: SingleChildScrollView(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          Text(tr('Set a company rate'), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w900)),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              child: DropdownButtonFormField<String>(
                initialValue: _currency,
                decoration: InputDecoration(labelText: tr('Currency')),
                items: [for (final c in currencies) DropdownMenuItem(value: c, child: Text(c))],
                onChanged: (v) => setState(() {
                  _currency = v ?? _currency;
                  if (_quote == _currency) _quote = 'TZS';
                }),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: DropdownButtonFormField<String>(
                key: ValueKey('quote-$_currency'),
                initialValue: quotes.contains(_quote) ? _quote : 'TZS',
                decoration: InputDecoration(labelText: tr('In')),
                items: [for (final c in quotes) DropdownMenuItem(value: c, child: Text(c))],
                onChanged: (v) => setState(() => _quote = v ?? 'TZS'),
              ),
            ),
          ]),
          const SizedBox(height: 10),
          TextField(
            key: const Key('fx-rate'),
            controller: _rate,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            onChanged: (_) => setState(() => _error = null),
            decoration: InputDecoration(labelText: tr('Rate'), prefixText: '1 $_currency = ', suffixText: _quote, helperText: inTzs == null ? null : '= ${fmtFxRate(inTzs)} TZS'),
          ),
          const SizedBox(height: 10),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Iconsax.calendar_1),
            title: Text(tr('In force from')),
            subtitle: Text(fmtDate(_from)),
            onTap: () async {
              final picked = await showDatePicker(context: context, initialDate: _from, firstDate: DateTime(2020), lastDate: DateTime.now());
              if (picked != null) setState(() => _from = picked);
            },
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _groupWide,
            onChanged: (v) => setState(() => _groupWide = v),
            title: Text(tr('Group-wide')),
            subtitle: Text(tr('For every company that has no rate of its own')),
          ),
          TextField(controller: _note, decoration: InputDecoration(labelText: tr('Note (optional)'))),
          if (_error != null) ...[const SizedBox(height: 10), Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error))],
          const SizedBox(height: 16),
          FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? tr('Saving…') : tr('Save rate'))),
        ]),
      ),
    );
  }
}
