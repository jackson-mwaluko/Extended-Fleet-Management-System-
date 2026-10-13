import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n.dart';
import '../../../core/json.dart';
import '../../../widgets/common.dart';
import '../driver_data.dart';
import 'form_scaffold.dart';

final _catalogProvider = FutureProvider.autoDispose<List<Json>>((ref) => ref.watch(driverRepositoryProvider).workshopCatalog());

Future<void> openWorkshopForm(BuildContext context, WidgetRef ref, DriverHome home) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Request Workshop spare or asset'), builder: (_) => _WorkshopForm(home: home));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _WorkshopForm extends ConsumerStatefulWidget {
  const _WorkshopForm({required this.home});
  final DriverHome home;

  @override
  ConsumerState<_WorkshopForm> createState() => _WorkshopFormState();
}

class _WorkshopFormState extends ConsumerState<_WorkshopForm> with SheetSubmit {
  String? _itemId;
  int _quantity = 1;
  final _reason = TextEditingController();

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final catalog = ref.watch(_catalogProvider);
    final open = widget.home.workshopRequests.where((r) => !const {'REJECTED', 'RETURNED', 'CANCELLED', 'FULFILLED'}.contains(r.str('status'))).toList();

    return catalog.when(
      loading: () => const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
      error: (e, _) => ErrorView(message: e.toString(), onRetry: () => ref.invalidate(_catalogProvider)),
      data: (items) {
        if (items.isEmpty) return EmptyView(title: tr('No Workshop items available'));
        final selected = items.where((x) => x.str('id') == _itemId).firstOrNull;
        final available = selected?.number('quantity')?.round() ?? 999;
        return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          DropdownButtonFormField<String>(
            initialValue: _itemId,
            isExpanded: true,
            decoration: InputDecoration(labelText: tr('Workshop item')),
            items: [
              for (final item in items)
                DropdownMenuItem(
                  value: item.str('id'),
                  child: Text('${item.str('name')} · ${item.number('quantity')?.round() ?? 0} ${item.str('unit') ?? ''} ${tr('available')}', overflow: TextOverflow.ellipsis),
                ),
            ],
            onChanged: (v) => setState(() {
              _itemId = v;
              _quantity = 1;
            }),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Text(tr('Quantity'), style: const TextStyle(fontWeight: FontWeight.w700)),
            const Spacer(),
            IconButton.outlined(onPressed: _quantity > 1 ? () => setState(() => _quantity--) : null, icon: const Icon(Icons.remove)),
            SizedBox(width: 48, child: Text('$_quantity', textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800))),
            IconButton.outlined(onPressed: _quantity < available ? () => setState(() => _quantity++) : null, icon: const Icon(Icons.add)),
          ]),
          const SizedBox(height: 14),
          TextField(controller: _reason, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Why do you need it?'))),
          const SizedBox(height: 16),
          submitArea(tr('Send request'), () {
            if (_itemId == null) return fail(tr('Select an item from Workshop stock'));
            if (_reason.text.trim().length < 5) return fail(tr('Explain why the item is needed'));
            submitWith(
              () => ref.read(driverRepositoryProvider).requestWorkshopItem({
                'itemId': _itemId,
                'quantityRequested': _quantity,
                'reason': _reason.text.trim(),
                'tripId': ?widget.home.trip?.str('id'),
              }),
              successMessage: tr('Request sent to Workshop'),
            );
          }),
          if (open.isNotEmpty) ...[
            const SizedBox(height: 20),
            Text(tr('My open Workshop requests'), style: const TextStyle(fontWeight: FontWeight.w800)),
            for (final r in open)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(r.obj('item')?.str('name') ?? '—'),
                subtitle: Text('${tr('Requested')} ${r.number('quantityRequested')?.round() ?? 0} · ${tr('Issued')} ${r.number('quantityIssued')?.round() ?? 0}'),
                trailing: StatusChip(r.str('status')),
              ),
          ],
        ]);
      },
    );
  }
}
