import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../core/format.dart';
import '../core/json.dart';
import '../core/theme.dart';

/// Start / end point of a trip, whichever way it was created: normal trips use
/// origin/destination, cargo shipments loading/offloading points.
String? tripFrom(Json trip) => trip.str('origin') ?? trip.str('loadingPoint') ?? trip.obj('route')?.str('origin');
String? tripTo(Json trip) => trip.str('destination') ?? trip.str('offloadingPoint') ?? trip.obj('route')?.str('destination');

/// Planned route distance in km, if known.
num? tripDistanceKm(Json trip) {
  for (final v in [trip.number('routeDistanceKm'), trip.number('standardDistanceKm'), trip.obj('route')?.number('distanceKm')]) {
    if (v != null && v > 0) return v;
  }
  return null;
}

String? tripClient(Json trip) => trip.obj('client')?.str('name') ?? trip.str('clientName');

/// "From ● ─ ─ ─ ● To" with client and distance chips underneath.
class TripRoute extends StatelessWidget {
  const TripRoute({super.key, required this.trip, this.showClient = true});
  final Json trip;
  final bool showClient;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final from = tripFrom(trip);
    final to = tripTo(trip);
    final km = tripDistanceKm(trip);
    final client = showClient ? tripClient(trip) : null;
    Widget point(String label, String? place, Color color, {bool end = false}) => Expanded(
          child: Column(crossAxisAlignment: end ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
            Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w800, letterSpacing: .8, color: scheme.onSurfaceVariant)),
            const SizedBox(height: 2),
            Text(place ?? '—', maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: end ? TextAlign.end : TextAlign.start, style: headingStyle(15, color: scheme.onSurface, height: 1.15)),
          ]),
        );
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        point('FROM', from, Accents.green),
        Padding(
          padding: const EdgeInsets.only(top: 14, left: 8, right: 8),
          child: Row(children: [
            Container(width: 10, height: 10, decoration: BoxDecoration(color: Accents.green, shape: BoxShape.circle)),
            SizedBox(width: 36, child: Divider(thickness: 2, color: scheme.onSurface.withValues(alpha: .25))),
            Icon(Iconsax.truck_fast, size: 18, color: scheme.onSurface),
            SizedBox(width: 36, child: Divider(thickness: 2, color: scheme.onSurface.withValues(alpha: .25))),
            Container(width: 10, height: 10, decoration: BoxDecoration(color: Accents.red, shape: BoxShape.circle)),
          ]),
        ),
        point('TO', to, Accents.red, end: true),
      ]),
      if (client != null || km != null) ...[
        const SizedBox(height: 10),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (client != null) _Chip(icon: Iconsax.briefcase, text: client),
          if (km != null) _Chip(icon: Iconsax.routing_2, text: '${fmtNum(km, decimals: 0)} km'),
        ]),
      ],
    ]);
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: .06), borderRadius: BorderRadius.circular(999)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 15, color: scheme.onSurfaceVariant),
        const SizedBox(width: 6),
        Flexible(child: Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5))),
      ]),
    );
  }
}
