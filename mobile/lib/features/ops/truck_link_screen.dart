// Opening a truck from a notification (/fleet/vehicles/:id): the full truck
// screen when it is one of mine; otherwise its registration card and documents.
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../compliance/compliance_asset_screen.dart';
import 'fleet_documents.dart';
import 'ops_data.dart';
import 'truck_detail_screen.dart';

class TruckLinkScreen extends ConsumerWidget {
  const TruckLinkScreen({super.key, required this.vehicleId});
  final String vehicleId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final index = ref.watch(fleetIndexProvider);
    final row = index.value?.rowForVehicle(vehicleId);
    if (row != null) return TruckDetailScreen(row: row);
    if (index.isLoading) return Scaffold(appBar: AppBar(), body: const Center(child: CircularProgressIndicator()));
    return Scaffold(
      appBar: AppBar(title: Text(tr('Truck'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        AssetCardSection(trailer: false, id: vehicleId, registration: ''),
        const SizedBox(height: 12),
        OutlinedButton.icon(
          onPressed: () => openComplianceAsset(context, 'VEHICLE', vehicleId),
          icon: const Icon(Iconsax.document_text),
          label: Text(tr('Truck documents')),
        ),
      ]),
    );
  }
}
