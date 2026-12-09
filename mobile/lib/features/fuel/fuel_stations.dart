import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/resource.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/contact_actions.dart';
import '../../widgets/ui.dart';
import 'fuel_data.dart';
import 'fuel_form.dart';

/// Petrol stations the company works with: credit or cash, credit used and
/// left, contacts to call, the current price and the routes they serve.
/// Adding or editing a station stays on the web; a price can be added here.
class StationsScreen extends ConsumerStatefulWidget {
  const StationsScreen({super.key});

  @override
  ConsumerState<StationsScreen> createState() => _StationsScreenState();
}

class _StationsScreenState extends ConsumerState<StationsScreen> {
  String _q = '';
  String _term = '';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Stations'))),
      body: AsyncBody<List<Json>>(
        skeletonHeader: false,
        value: ref.watch(fuelStationsProvider),
        resource: fuelStationsResource,
        provider: fuelStationsProvider,
        onRefresh: () async => ref.invalidate(fuelStationsProvider),
        builder: (all) {
          final needle = _q.trim().toLowerCase();
          List<String> terms(Json s) => ((s['paymentTerms'] as List?) ?? const []).map((e) => '$e').toList();
          final rows = all.where((s) => (_term.isEmpty || terms(s).contains(_term)) && (needle.isEmpty || '${s.str('name')} ${s.str('brand')} ${s.str('location')} ${s.str('region')} ${s.str('country')}'.toLowerCase().contains(needle))).toList();
          return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
            SearchField(hint: tr('Station, brand, town'), onChanged: (v) => setState(() => _q = v)),
            const SizedBox(height: 10),
            FilterPills<String>(
              options: const ['', 'CREDIT', 'CASH', 'CARD', 'VOUCHER'],
              value: _term,
              label: (v) => v.isEmpty ? tr('All') : tr(termLabel[v] ?? v),
              counts: {'': all.length, for (final t in ['CREDIT', 'CASH', 'CARD', 'VOUCHER']) t: all.where((s) => terms(s).contains(t)).length},
              onChanged: (v) => setState(() => _term = v),
            ),
            const SizedBox(height: 8),
            if (rows.isEmpty) EmptyView(title: tr('No stations here'), subtitle: tr('Stations are added on the web, under Fuel → Stations.'), icon: Iconsax.shop),
            for (final (i, s) in rows.indexed) Padding(padding: const EdgeInsets.only(bottom: 8), child: _StationCard(station: s).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _StationCard extends ConsumerWidget {
  const _StationCard({required this.station});
  final Json station;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = station;
    final terms = ((s['paymentTerms'] as List?) ?? const []).map((e) => '$e').toList();
    final price = s.obj('currentPrice');
    final alert = s.str('creditAlert');
    return TileCard(
      icon: Iconsax.shop,
      iconColor: alert != null ? Accents.red : termColor(s.str('defaultPaymentTerm')),
      title: s.str('name') ?? '—',
      subtitle: [s.str('brand'), s.str('location'), s.str('region'), s.str('country')].whereType<String>().join(' · '),
      trailing: price == null ? null : Text('${fmtNum(price.number('pricePerLitre'), decimals: 0)} ${price.str('currency') ?? ''}/L', style: const TextStyle(fontWeight: FontWeight.w900)),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        for (final t in terms) Tag(tr(termLabel[t] ?? t), color: termColor(t)),
        if (s.number('creditLimit') != null)
          Tag('${tr('credit left')} ${fmtMoneyCompact(s.number('creditAvailable'), s.str('currency'))}', color: alert == null ? Accents.slate : Accents.red, icon: alert == null ? Iconsax.card : Iconsax.danger),
        if (s.flag('contractExpired')) Tag(tr('Contract expired'), color: Accents.red),
      ]),
      onTap: () => showActionSheet<void>(context, title: s.str('name') ?? '', builder: (_) => _StationSheet(station: s)),
    );
  }
}

class _StationSheet extends ConsumerWidget {
  const _StationSheet({required this.station});
  final Json station;

  Future<void> _addPrice(BuildContext context, WidgetRef ref) async {
    final s = station;
    final types = ((s['fuelTypes'] as List?) ?? const ['DIESEL']).map((e) => '$e').toList();
    final saved = await openFuelForm(
      context,
      ref,
      title: 'New price',
      intro: s.str('name'),
      fields: [
        FuelField('fuelType', 'Fuel', kind: FuelFieldKind.choice, required: true, initial: types.contains('DIESEL') ? 'DIESEL' : types.firstOrNull, options: [for (final t in types.isEmpty ? ['DIESEL'] : types) (t, ref.read(trProvider).code(t))]),
        FuelField('pricePerLitre', 'Price per litre', kind: FuelFieldKind.number, required: true, suffix: s.str('currency') ?? 'TZS'),
        const FuelField('note', 'Note'),
      ],
      submitLabel: 'Save price',
      successMessage: 'Price saved',
      onSubmit: (v) => ref.read(apiProvider).post(FuelApi.prices(), {'stationId': s.str('id'), 'currency': s.str('currency') ?? 'TZS', 'source': 'MANUAL', ...v}),
    );
    if (!saved) return;
    if (context.mounted) Navigator.of(context).maybePop();
    await reloadAfterChange(ref, fuelStationsResource, fuelStationsProvider);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final s = station;
    final price = s.obj('currentPrice');
    final ccy = s.str('currency');
    final terms = ((s['paymentTerms'] as List?) ?? const []).map((e) => tr(termLabel['$e'] ?? '$e')).join(', ');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      InfoGrid(children: [
        InfoTile(label: tr('Payment'), value: terms.isEmpty ? '—' : terms, icon: Iconsax.wallet_money),
        InfoTile(label: tr('Usually'), value: tr(termLabel[s.str('defaultPaymentTerm')] ?? (s.str('defaultPaymentTerm') ?? '—')), icon: Iconsax.tick_circle),
        if (s.number('creditLimit') != null) ...[
          InfoTile(label: tr('Credit limit'), value: fmtMoney(s.number('creditLimit'), ccy), icon: Iconsax.card),
          InfoTile(label: tr('Credit left'), value: '${fmtMoney(s.number('creditAvailable'), ccy)} · ${fmtNum(s.number('creditUsedPct'), decimals: 0)}% ${tr('used')}', icon: Iconsax.chart_2),
          InfoTile(label: tr('Pay within'), value: s.number('creditDays') == null ? '—' : '${fmtNum(s.number('creditDays'), decimals: 0)} ${tr('days')}', icon: Iconsax.calendar_1),
          InfoTile(label: tr('Fills not reconciled'), value: fmtNum(s.number('unreconciledFills'), decimals: 0), icon: Iconsax.receipt_2),
        ],
        InfoTile(label: tr('Price now'), value: price == null ? '—' : '${fmtNum(price.number('pricePerLitre'), decimals: 0)} ${price.str('currency') ?? ''}/L', icon: Iconsax.gas_station),
        InfoTile(label: tr('Contract until'), value: s.date('contractEnd') == null ? '—' : fmtDate(s.date('contractEnd'), lang: tr.lang), icon: Iconsax.document_text),
      ]),
      if (price?.number('changePct') != null) ...[
        const SizedBox(height: 8),
        Text('${tr('Was')} ${fmtNum(price!.number('previousPrice'), decimals: 0)} · ${price.number('changePct')! >= 0 ? '+' : ''}${fmtNum(price.number('changePct'))}%', style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ],
      if (s.str('creditAlert') != null) ...[
        const SizedBox(height: 8),
        AlertStrip(tone: s.str('creditAlert') == 'OVER' ? AlertTone.error : AlertTone.warning, message: tr(s.str('creditAlert') == 'OVER' ? 'Credit limit passed: pay the station before more fills on credit.' : 'Credit nearly used up.')),
      ],
      if (s.str('accountNumber') != null || s.str('paymentDetails') != null) ...[
        const SizedBox(height: 8),
        InfoTile(label: tr('Account / how to pay'), value: [s.str('accountNumber'), s.str('paymentDetails')].whereType<String>().join(' · '), icon: Iconsax.bank),
      ],
      if (s.list('contacts').isNotEmpty) ...[
        const SizedBox(height: 14),
        Text(tr('Contacts'), style: const TextStyle(fontWeight: FontWeight.w800)),
        for (final c in s.list('contacts'))
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Iconsax.user),
            title: Text(c.str('name') ?? c.str('phone') ?? ''),
            subtitle: Text([c.str('role'), c.str('phone'), c.str('email')].whereType<String>().join(' · ')),
            trailing: c.str('phone') == null ? null : IconButton(icon: const Icon(Iconsax.call), onPressed: () => callNumber(c.str('phone')!)),
          ),
      ],
      if (s.list('routes').isNotEmpty) ...[
        const SizedBox(height: 8),
        Text(tr('On routes'), style: const TextStyle(fontWeight: FontWeight.w800)),
        const SizedBox(height: 6),
        Wrap(spacing: 6, runSpacing: 6, children: [for (final r in s.list('routes')) Tag(r.str('name') ?? '', color: Accents.teal, icon: Iconsax.routing)]),
      ],
      if (s.str('notes') != null) ...[const SizedBox(height: 10), Text(s.str('notes')!)],
      if (ref.watch(sessionProvider).can('fleet.fuel.price.manage')) ...[
        const SizedBox(height: 14),
        FilledButton.icon(onPressed: () => _addPrice(context, ref), icon: const Icon(Iconsax.add_circle), label: Text(tr('New price'))),
      ],
    ]);
  }
}
