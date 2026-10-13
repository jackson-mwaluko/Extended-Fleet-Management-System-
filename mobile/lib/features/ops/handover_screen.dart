import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../core/resource.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import 'ops_data.dart';

final _handoversProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  return ref.watch(apiProvider).getRaw('/fleet/handovers');
});

/// Truck handovers: a coordinator lends trucks to another TC (leave,
/// emergency, training); the recipient accepts in Approvals; a manager ends it.
class HandoverScreen extends ConsumerWidget {
  const HandoverScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final canCreate = session.can('fleet.handover.create');
    return Scaffold(
      appBar: AppBar(title: Text(tr('Handovers'))),
      floatingActionButton: canCreate
          ? FloatingActionButton.extended(
              onPressed: () async {
                final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const NewHandoverScreen()));
                if (created == true) ref.invalidate(_handoversProvider);
              },
              icon: const Icon(Iconsax.convert_card),
              label: Text(tr('New handover')),
            )
          : null,
      body: AsyncBody<Json>(
        value: ref.watch(_handoversProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(_handoversProvider.future).then((_) {}),
        builder: (raw) {
          final rows = asJsonList(raw['data']);
          final meta = asJson(raw['meta']);
          final me = meta.str('myEmployeeId');
          final canManageAll = meta.flag('canManageAll');
          if (rows.isEmpty) return ListView(children: [EmptyView(title: tr('No handovers'), subtitle: tr('Hand trucks to another coordinator while you are away.'), icon: Iconsax.convert_card)]);
          return ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
            for (var i = 0; i < rows.length; i++)
              Padding(padding: const EdgeInsets.only(bottom: 10), child: _HandoverCard(handover: rows[i], me: me, canEnd: canManageAll).animateIn(i)),
          ]);
        },
      ),
    );
  }
}

class _HandoverCard extends ConsumerWidget {
  const _HandoverCard({required this.handover, required this.me, required this.canEnd});
  final Json handover;
  final String? me;
  final bool canEnd;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final outgoing = handover.str('sourceCoordinatorId') == me;
    final status = handover.str('status');
    final active = const {'ACTIVE', 'PARTIALLY_ACCEPTED', 'INVITED'}.contains(status);
    return TileCard(
      icon: outgoing ? Iconsax.export : Iconsax.import,
      iconColor: outgoing ? Accents.violet : Accents.teal,
      title: outgoing ? tr('Handed out') : '${tr('From')} ${handover.obj('sourceCoordinator')?.str('name') ?? ''}',
      subtitle: '${handover.str('startDate')?.substring(0, 10) ?? ''} → ${handover.str('endDate')?.substring(0, 10) ?? ''} · ${tr.code(handover.str('reasonType'))}${handover.str('reason') != null ? ' · ${handover.str('reason')}' : ''}',
      trailing: StatusChip(status),
      footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final invite in handover.list('invites'))
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(children: [
              const Icon(Iconsax.user, size: 16),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  '${invite.obj('recipientCoordinator')?.str('name') ?? [invite.obj('recipientCoordinator')?.str('firstName'), invite.obj('recipientCoordinator')?.str('lastName')].whereType<String>().join(' ')}: '
                  '${invite.list('vehicles').map((v) => v.obj('vehicle')?.str('registrationNumber')).whereType<String>().join(', ')}',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              StatusChip(invite.str('status')),
            ]),
          ),
        if (canEnd && active)
          DecisionButtons(
            approveLabel: tr('End handover & return trucks'),
            onApprove: () async {
              await ref.read(apiProvider).post('/fleet/handovers/${handover.str('id')}/restore', {});
              ref.invalidate(_handoversProvider);
              unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
            },
          ),
      ]),
    );
  }
}

/// Create a handover: choose trucks, recipient coordinator, dates and reason.
class NewHandoverScreen extends ConsumerStatefulWidget {
  const NewHandoverScreen({super.key});

  @override
  ConsumerState<NewHandoverScreen> createState() => _NewHandoverScreenState();
}

class _NewHandoverScreenState extends ConsumerState<NewHandoverScreen> {
  List<Json>? _trucks;
  List<Json>? _recipients;
  final _selected = <String>{};
  String? _recipientId;
  String _reasonType = 'LEAVE';
  DateTimeRange? _range;
  final _reason = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final api = ref.read(apiProvider);
    try {
      final raw = await api.getRaw('/fleet/handovers', cache: false);
      final me = asJson(raw['meta']).str('myEmployeeId');
      final results = await Future.wait([
        api.get('/fleet/handovers/recipients', cache: false),
        if (me != null) api.get('/fleet/handovers/source-vehicles', query: {'sourceCoordinatorId': me}, cache: false),
      ]);
      if (!mounted) return;
      setState(() {
        _recipients = asJsonList(results[0]);
        _trucks = results.length > 1 ? asJsonList(results[1]) : const [];
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  Future<void> _submit() async {
    final tr = ref.read(trProvider);
    if (_selected.isEmpty) return setState(() => _error = tr('Choose at least one truck'));
    if (_recipientId == null) return setState(() => _error = tr('Choose who will take the trucks'));
    if (_range == null) return setState(() => _error = tr('Choose the handover dates'));
    if (_reason.text.trim().length < 3) return setState(() => _error = tr('Give a short reason'));
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/fleet/handovers', {
        'reasonType': _reasonType,
        'reason': _reason.text.trim(),
        'startDate': _range!.start.toIso8601String(),
        'endDate': _range!.end.add(const Duration(hours: 23, minutes: 59)).toIso8601String(),
        'invites': [
          {'recipientCoordinatorId': _recipientId, 'vehicleIds': _selected.toList()},
        ],
      });
      unawaited(reloadAfterChange(ref, myFleetResource, myFleetProvider));
      if (!mounted) return;
      showMessage(context, tr('Handover sent. The coordinator must accept it.'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final loading = _trucks == null || _recipients == null;
    return Scaffold(
      appBar: AppBar(title: Text(tr('New handover'))),
      body: loading && _error == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
              AlertStrip(message: tr('Handovers need a connection: the server checks capacity and overlapping dates.'), icon: Iconsax.info_circle),
              SectionHeader(tr('Trucks'), count: _selected.isEmpty ? null : _selected.length),
              if ((_trucks ?? const []).isEmpty) EmptyView(title: tr('No trucks available to hand over'), icon: Iconsax.truck),
              for (final t in _trucks ?? const <Json>[])
                CheckboxListTile(
                  value: _selected.contains(t.str('id')),
                  onChanged: (v) => setState(() => v == true ? _selected.add(t.str('id')!) : _selected.remove(t.str('id'))),
                  title: Text(t.str('registrationNumber') ?? '', style: const TextStyle(fontWeight: FontWeight.w800)),
                  subtitle: Text([t.str('make'), t.str('model'), tr.code(t.str('status'))].whereType<String>().join(' · ')),
                  secondary: Icon(Iconsax.truck, color: scheme.primary),
                  contentPadding: EdgeInsets.zero,
                ),
              SectionHeader(tr('Hand over to')),
              DropdownButtonFormField<String>(
                initialValue: _recipientId,
                isExpanded: true,
                decoration: InputDecoration(prefixIcon: const Icon(Iconsax.user), labelText: tr('Coordinator')),
                items: [
                  for (final r in _recipients ?? const <Json>[])
                    DropdownMenuItem(value: r.str('id'), child: Text(r.str('name') ?? [r.str('firstName'), r.str('lastName')].whereType<String>().join(' '))),
                ],
                onChanged: (v) => setState(() => _recipientId = v),
              ),
              SectionHeader(tr('When and why')),
              OutlinedButton.icon(
                onPressed: () async {
                  final now = DateTime.now();
                  final picked = await showDateRangePicker(context: context, firstDate: DateTime(now.year, now.month, now.day), lastDate: now.add(const Duration(days: 180)), initialDateRange: _range);
                  if (picked != null) setState(() => _range = picked);
                },
                icon: const Icon(Iconsax.calendar_1),
                label: Text(_range == null ? tr('Choose dates') : '${fmtDateTime(_range!.start, lang: tr.lang).split(',').first} → ${fmtDateTime(_range!.end, lang: tr.lang).split(',').first}'),
              ),
              const SizedBox(height: 12),
              FilterPills<String>(options: const ['LEAVE', 'EMERGENCY', 'TRAINING', 'MANAGER_COVER', 'OTHER'], value: _reasonType, label: tr.code, onChanged: (v) => setState(() => _reasonType = v)),
              const SizedBox(height: 12),
              TextField(controller: _reason, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr('Reason'))),
              if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: _saving ? null : _submit,
                icon: _saving ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.send_1),
                label: Text(_saving ? tr('Sending…') : tr('Send handover')),
              ),
            ]),
    );
  }
}
