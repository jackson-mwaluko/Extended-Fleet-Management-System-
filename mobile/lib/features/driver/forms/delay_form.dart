import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/i18n.dart';
import '../../../core/json.dart';
import '../../../widgets/common.dart';
import '../driver_data.dart';
import '../journey.dart';
import 'form_scaffold.dart';

/// Overstay explanation for the TC (V34 delay workflow).
Future<void> openDelayForm(BuildContext context, WidgetRef ref, Json trip) async {
  final tr = ref.read(trProvider);
  final saved = await showActionSheet<bool>(context, title: tr('Explain the trip delay'), builder: (_) => _DelayForm(trip: trip));
  if (saved == true) ref.invalidate(driverHomeProvider);
}

class _DelayForm extends ConsumerStatefulWidget {
  const _DelayForm({required this.trip});
  final Json trip;

  @override
  ConsumerState<_DelayForm> createState() => _DelayFormState();
}

class _DelayFormState extends ConsumerState<_DelayForm> with SheetSubmit {
  String _reason = 'BORDER_DELAY';
  final _explanation = TextEditingController();

  @override
  void dispose() {
    _explanation.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final overstay = widget.trip.obj('overstay');
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(message: tr('Tell your TC why the trip is taking longer than planned. You cannot change the calculated time — only explain the delay. Your TC will review it.')),
      if (overstay?.str('reviewStatus') == 'RETURNED' && overstay?.str('reviewNote') != null) ...[
        const SizedBox(height: 10),
        AlertStrip(message: '${tr('TC asked for more detail')}: ${overstay!.str('reviewNote')}', tone: AlertTone.warning),
      ],
      const SizedBox(height: 16),
      Text(tr('Delay reason'), style: const TextStyle(fontWeight: FontWeight.w700)),
      const SizedBox(height: 8),
      ChoicePills<String>(options: delayReasons, value: _reason, label: tr.code, onChanged: (v) => setState(() => _reason = v)),
      const SizedBox(height: 16),
      TextField(
        controller: _explanation,
        minLines: 3,
        maxLines: 5,
        decoration: InputDecoration(labelText: tr('Explanation'), hintText: tr('e.g. Held at the border for 2 days waiting for customs clearance.')),
      ),
      const SizedBox(height: 16),
      submitArea(tr('Submit explanation'), () {
        if (_explanation.text.trim().length < 3) return fail(tr('Write a short explanation of the delay'));
        submitWith(
          () => ref.read(driverRepositoryProvider).explainDelay(widget.trip.str('id')!, reason: _reason, explanation: _explanation.text.trim()),
          successMessage: tr('Delay explanation submitted'),
        );
      }),
    ]);
  }
}
