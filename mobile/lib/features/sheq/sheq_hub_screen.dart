import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../widgets/ui.dart';
import 'env_quality_screens.dart';
import 'fleet_safety_screens.dart';
import 'observations_screen.dart';
import 'permit_screens.dart';
import 'risk_screen.dart';
import 'sheq_actions_tab.dart';
import 'sheq_data.dart';
import 'sheq_lists.dart';
import 'toolbox_screens.dart';
import 'post_trip_reviews_screen.dart';
import 'workshop_releases_screen.dart';
import 'assurance_screens.dart';
import '../compliance/closeout_screens.dart';
import '../compliance/compliance_home_tab.dart';
import 'driver_tests.dart';

/// Every SHEQ area in one place, with the numbers that need attention.
/// Settings, governance, registers and board reports stay on the web.
class SheqHubScreen extends ConsumerWidget {
  const SheqHubScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final m = ref.watch(sheqManagementSummaryProvider).value ?? const <String, dynamic>{};
    final c = ref.watch(sheqControlSummaryProvider).value ?? const <String, dynamic>{};
    final d = (ref.watch(sheqDashboardProvider).value ?? const <String, dynamic>{}).obj('kpis') ?? const <String, dynamic>{};
    void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

    Widget module(String title, String subtitle, IconData icon, Color color, Widget screen, {num? alert}) => Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: TileCard(
            icon: icon,
            iconColor: color,
            title: title,
            subtitle: subtitle,
            trailing: (alert ?? 0) > 0 ? Tag('${alert!.round()}', color: Accents.red) : const Icon(Iconsax.arrow_right_3, size: 18),
            onTap: () => push(screen),
          ),
        );

    var i = 0;
    return Scaffold(
      appBar: AppBar(title: Text(tr('SHEQ'))),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(sheqManagementSummaryProvider);
          ref.invalidate(sheqControlSummaryProvider);
          ref.invalidate(sheqDashboardProvider);
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
          KpiGrid(children: [
            KpiTile(label: tr('Overdue actions'), value: m.number('capaOverdue'), icon: Iconsax.clipboard_close, color: Accents.red, onTap: () => push(const SheqActionsTab(initialFilter: 'OVERDUE'))),
            KpiTile(label: tr('Incidents this month'), value: m.number('incidentsMonth'), icon: Iconsax.danger, color: Accents.amber),
            KpiTile(label: tr('Lost-time cases'), value: m.number('lostTimeMonth'), icon: Iconsax.health, color: Accents.red),
            KpiTile(label: tr('Unsafe observations'), value: c.number('unsafeObservationsOpen'), icon: Iconsax.eye, color: Accents.amber, onTap: () => push(const ObservationsScreen(initialFilter: 'UNSAFE'))),
            KpiTile(label: tr('Active permits'), value: c.number('activePermits'), icon: Iconsax.document_text, color: Accents.violet, onTap: () => push(const PermitsScreen())),
            KpiTile(label: tr('Training expired'), value: m.number('trainingExpired'), icon: Iconsax.teacher, color: Accents.red),
            KpiTile(label: tr('Trucks not in order'), value: d.number('postTripWithDefects'), icon: Iconsax.truck_remove, color: Accents.red, onTap: () => push(const PostTripReviewsScreen())),
            KpiTile(label: tr('Post-trip to review'), value: d.number('postTripAwaitingSheq'), icon: Iconsax.clipboard_tick, color: Accents.amber, onTap: () => push(const PostTripReviewsScreen())),
          ]).animateIn(i++),
          SectionHeader(tr('Fleet compliance')),
          module(tr('Trip closeouts'), tr('Review and sign off trip safety records'), Iconsax.flag, Accents.teal, const CloseoutListScreen()),
          module(tr('Compliance dashboard'), tr('Expiring documents and dispatch holds'), Iconsax.shield_tick, Accents.violet, const ComplianceHomeTab(standalone: true)),
          SectionHeader(tr('Field work')),
          module(tr('Inspections'), tr('Carry out checklists and raise actions'), Iconsax.clipboard_tick, Accents.teal, const SheqInspectionsScreen()),
          module(tr('Assurance'), tr('Create and assign training, issue PPE, inspect emergency equipment'), Iconsax.teacher, Accents.teal, const AssuranceScreen(), alert: m.number('trainingExpired')),
          module(tr('Toolbox talks'), tr('Invite, record attendance and thank attendees'), Iconsax.people, Accents.blue, const ToolboxTalksScreen()),
          module(tr('Permits to work'), tr('Sign, activate and close permits'), Iconsax.document_text, Accents.violet, const PermitsScreen(), alert: c.number('permitsExpiring7Days')),
          module(tr('Safety observations'), tr('Review, escalate and close'), Iconsax.eye, Accents.amber, const ObservationsScreen(), alert: c.number('unsafeObservationsOpen')),
          module(tr('Corrective actions'), tr('Progress, evidence and verification'), Iconsax.task_square, Accents.teal, const SheqActionsTab(), alert: m.number('capaOverdue')),
          SectionHeader(tr('Oversight')),
          module(tr('Hazards & risk'), tr('Heat map, assessments and JSA approval'), Iconsax.chart_square, Accents.red, const RiskScreen(), alert: c.number('highRiskJsa')),
          module(tr('Driver & truck safety'), tr('Scores, violations and open cases'), Iconsax.truck, Accents.blue, const FleetSafetyScreen()),
          module(tr('Post-trip truck reviews'), tr('Clear trucks back to Fleet after a route, or open a job card'), Iconsax.clipboard_tick, Accents.amber, const PostTripReviewsScreen(), alert: d.number('postTripWithDefects')),
          module(tr('Workshop releases'), tr('Test repaired trucks, release or send back'), Iconsax.shield_tick, Accents.green, const WorkshopReleasesScreen()),
          module(tr('Driver tests'), tr('Driving, reversing, parking and manoeuvring — scored'), Iconsax.clipboard_tick, Accents.blue, const DriverTestsScreen()),
          module(tr('Driver coaching'), tr('Coach, verify and escalate'), Iconsax.teacher, Accents.violet, const CoachingScreen(), alert: c.number('coachingOverdue')),
          module(tr('Environment'), tr('Spills, leaks and clean-up'), Iconsax.tree, Accents.green, const EnvironmentScreen(), alert: m.number('envOpen')),
          module(tr('Quality & NCR'), tr('Nonconformities and complaints'), Iconsax.verify, Accents.amber, const QualityScreen(), alert: m.number('qualityOpen')),
          const SizedBox(height: 8),
          Text(
            tr('Settings, governance, registers and board reports are managed on the web.'),
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
          ),
        ]),
      ),
    );
  }
}
