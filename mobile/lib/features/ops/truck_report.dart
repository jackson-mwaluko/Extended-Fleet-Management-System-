import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:printing/printing.dart';

import '../../core/i18n.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';

/// Truck report (details, crew, trips, compliance, maintenance, fuel, cost &
/// revenue) for Transport Coordinators and everyone above them. TCs only get
/// trucks they are responsible for — the server enforces that.
bool canPrintTruckReport(Session session) =>
    session.role != 'DRIVER' && session.canAny(['fleet.report.export', 'fleet.report.view', 'fleet.myfleet.view', 'fleet.vehicle.view']);

/// App-bar button: downloads the PDF and opens the phone's print / save / share sheet.
class TruckReportButton extends ConsumerStatefulWidget {
  const TruckReportButton({super.key, required this.vehicleId, required this.registration});
  final String vehicleId;
  final String registration;

  @override
  ConsumerState<TruckReportButton> createState() => _TruckReportButtonState();
}

class _TruckReportButtonState extends ConsumerState<TruckReportButton> {
  bool _busy = false;

  Future<void> _open() async {
    final tr = ref.read(trProvider);
    setState(() => _busy = true);
    try {
      final bytes = await ref.read(apiProvider).getBytes('/fleet/vehicles/${widget.vehicleId}/truck-report', query: {'format': 'pdf'});
      final name = 'truck-report-${widget.registration}.pdf';
      // Print preview with Save as PDF / Share on both Android and iOS.
      await Printing.layoutPdf(name: name, onLayout: (_) async => bytes);
    } catch (e) {
      if (mounted) showMessage(context, '${tr('Could not get the truck report')}: $e', error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    return IconButton(
      tooltip: tr('Truck report'),
      onPressed: _busy ? null : _open,
      icon: _busy ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Iconsax.printer),
    );
  }
}
