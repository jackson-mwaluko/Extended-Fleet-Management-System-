import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/search_picker.dart';
import '../../widgets/ui.dart';

/// Driver tests — a practical test of a driver on four skills: driving,
/// reversing, parking and manoeuvring, each marked on a fault sheet (driving,
/// serious and dangerous faults, like an international driving test). The
/// server scores it; the TC, Compliance and the driver are told.
///
/// SHEQ, TM and OM run tests. TCs see their drivers' scores, Compliance and
/// managers all of them, a driver their own.

const driverTesterRoles = {'SUPER_ADMIN', 'SHEQ_MANAGER', 'SHEQ_OFFICER', 'TRANSPORT_MANAGER', 'OPERATIONS_MANAGER'};
bool canRunDriverTests(Session s) => driverTesterRoles.contains(s.role);
bool canSeeDriverTests(Session s) =>
    canRunDriverTests(s) || s.canAny(['fleet.driver.view', 'fleet.compliance.view', 'fleet.myfleet.view', 'fleet.driver.trip.update']);

/// SHEQ read their own list; everyone else reads the fleet one (scoped to them).
String _listPath(Session s) => const {'SHEQ_MANAGER', 'SHEQ_OFFICER'}.contains(s.role) ? '/sheq/driver-tests' : '/fleet/driver-tests';

final driverTestsProvider = FutureProvider.autoDispose<Json>((ref) async {
  ref.watch(actingCompanyProvider);
  final s = ref.watch(sessionProvider);
  return asJson(await ref.watch(apiProvider).get(_listPath(s), fresh: true));
});

final driverTestTemplateProvider = FutureProvider.autoDispose<List<Json>>((ref) async =>
    asJson(await ref.watch(apiProvider).get('/sheq/driver-tests/template')).list('modules'));

final testableDriversProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(actingCompanyProvider);
  return asJsonList(await ref.watch(apiProvider).get('/sheq/driver-tests/drivers', fresh: true));
});

/// The four skills, in the order of the test.
const driverTestSkills = [
  ('DRIVING', 'Driving', Iconsax.routing_2, Color(0xFF4F46E5)),
  ('REVERSING', 'Reversing', Iconsax.undo, Color(0xFF0891B2)),
  ('PARKING', 'Parking', Iconsax.location_tick, Color(0xFF0D9488)),
  ('MANOEUVRING', 'Manoeuvring', Iconsax.convert, Color(0xFF7C3AED)),
];

const _resultLook = {
  'PASS': ('Pass', Accents.green),
  'CONDITIONAL': ('Conditional pass', Accents.amber),
  'FAIL': ('Fail', Accents.red),
};

/// Average score and pass rate per skill. Exported for the tests.
List<({String code, String label, IconData icon, Color tone, int tested, int? average, int? passRate})> skillFigures(List<Json> rows) => [
      for (final (code, label, icon, tone) in driverTestSkills)
        () {
          final marks = rows.expand((t) => t.list('modules')).where((m) => m.str('code') == code).toList();
          return (
            code: code,
            label: label,
            icon: icon,
            tone: tone,
            tested: marks.length,
            average: marks.isEmpty ? null : (marks.fold<double>(0, (n, m) => n + (m.number('score') ?? 0)) / marks.length).round(),
            passRate: marks.isEmpty ? null : (marks.where((m) => m['passed'] == true).length * 100 / marks.length).round(),
          );
        }(),
    ];

bool _dueSoon(Json t) {
  final d = t.date('nextTestDue');
  return d != null && d.isBefore(DateTime.now().add(const Duration(days: 30)));
}

/// A score as a ring.
class ScoreRing extends StatelessWidget {
  const ScoreRing({super.key, required this.value, required this.color, this.size = 64, this.stroke = 7, this.label});
  final num? value;
  final Color color;
  final double size;
  final double stroke;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final v = ((value ?? 0).toDouble()).clamp(0, 100).toDouble();
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        painter: _RingPainter(v / 100, color, stroke),
        child: Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Text(value == null ? '—' : '${v.round()}%', style: TextStyle(fontSize: size / 4.4, fontWeight: FontWeight.w900, color: color, height: 1)),
            if (label != null) Text(label!, style: TextStyle(fontSize: math.max(9, size / 11), color: Theme.of(context).colorScheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
          ]),
        ),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.fraction, this.color, this.stroke);
  final double fraction;
  final Color color;
  final double stroke;

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset(stroke / 2, stroke / 2) & Size(size.width - stroke, size.height - stroke);
    final track = Paint()
      ..color = color.withValues(alpha: .14)
      ..style = PaintingStyle.stroke
      ..strokeWidth = stroke;
    final arc = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = stroke;
    canvas.drawArc(rect, 0, math.pi * 2, false, track);
    if (fraction > 0) canvas.drawArc(rect, -math.pi / 2, math.pi * 2 * fraction, false, arc);
  }

  @override
  bool shouldRepaint(covariant _RingPainter old) => old.fraction != fraction || old.color != color;
}

// ── The list ────────────────────────────────────────────────────────────────

class DriverTestsScreen extends ConsumerStatefulWidget {
  const DriverTestsScreen({super.key, this.openTestId});

  /// From a notification: open this result once the list is in.
  final String? openTestId;

  @override
  ConsumerState<DriverTestsScreen> createState() => _DriverTestsScreenState();
}

class _DriverTestsScreenState extends ConsumerState<DriverTestsScreen> {
  String _filter = '';
  String _query = '';
  bool _opened = false;

  void _maybeOpen(List<Json> rows) {
    if (_opened || widget.openTestId == null) return;
    _opened = true;
    final id = widget.openTestId!;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      var test = rows.where((r) => r.str('id') == id).firstOrNull;
      try {
        test ??= asJson(await ref.read(apiProvider).get('/fleet/driver-tests/$id'));
      } catch (_) {}
      if (test != null && mounted) openDriverTest(context, test);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final canTest = canRunDriverTests(session);
    return Scaffold(
      appBar: AppBar(title: Text(canTest ? tr('Driver tests') : tr('Driver test scores'))),
      floatingActionButton: canTest
          ? FloatingActionButton.extended(
              heroTag: 'test-driver',
              onPressed: () async {
                final saved = await Navigator.of(context).push<Json>(MaterialPageRoute(builder: (_) => const DriverTestWizard()));
                ref.invalidate(driverTestsProvider);
                if (saved != null && context.mounted) openDriverTest(context, saved);
              },
              icon: const Icon(Iconsax.add),
              label: Text(tr('Test a driver')),
            )
          : null,
      body: AsyncBody<Json>(
        value: ref.watch(driverTestsProvider),
        skeletonHeader: false,
        onRefresh: () => ref.refresh(driverTestsProvider.future).then((_) {}),
        builder: (data) {
          final all = data.list('rows');
          _maybeOpen(all);
          final f = data.obj('figures') ?? const {};
          final skills = skillFigures(all);
          final q = _query.toLowerCase();
          final rows = all.where((t) {
            if (_filter == 'DUE' && !_dueSoon(t)) return false;
            if (_filter.isNotEmpty && _filter != 'DUE' && t.str('result') != _filter) return false;
            final s = t.obj('driverSnapshot') ?? const {};
            return q.isEmpty ||
                [t.str('number'), s.str('name'), s.str('licenceNumber'), s.str('truck'), s.str('tcName'), s.str('driverCode')]
                    .whereType<String>()
                    .any((v) => v.toLowerCase().contains(q));
          }).toList();
          var i = 0;
          return ListView(padding: const EdgeInsets.fromLTRB(0, 4, 0, 90), children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Wrap(spacing: 6, runSpacing: 6, children: [
                Tag('${fmtNum(f.number('tests') ?? 0, decimals: 0)} ${tr('tests')}', color: Accents.blue, icon: Iconsax.clipboard_tick),
                Tag('${f.number('passRate') == null ? '—' : '${f.number('passRate')!.round()}%'} ${tr('pass rate')}', color: Accents.green, icon: Iconsax.tick_circle),
                Tag('${f.number('average') == null ? '—' : '${f.number('average')!.round()}%'} ${tr('average')}', color: Accents.violet, icon: Iconsax.chart),
                Tag('${fmtNum(f.number('dueRetest') ?? 0, decimals: 0)} ${tr('re-test due')}', color: (f.number('dueRetest') ?? 0) > 0 ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
              ]),
            ),
            const SizedBox(height: 12),
            // The four skills — swipe across.
            SizedBox(
              height: 128,
              child: PageView(
                controller: PageController(viewportFraction: .74),
                padEnds: false,
                children: [
                  for (final (n, s) in skills.indexed)
                    Padding(
                      padding: EdgeInsets.only(left: n == 0 ? 16 : 6, right: 6),
                      child: _SkillCard(skill: s),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Row(children: [
                for (final (k, label) in const [('', 'All'), ('PASS', 'Passed'), ('CONDITIONAL', 'Conditional'), ('FAIL', 'Failed'), ('DUE', 'Re-test due')])
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: ChoiceChip(label: Text(tr(label)), selected: _filter == k, onSelected: (_) => setState(() => _filter = k)),
                  ),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
              child: SearchField(hint: tr('Search driver, licence, truck, TC…'), onChanged: (v) => setState(() => _query = v.trim())),
            ),
            if (rows.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: EmptyView(
                  icon: Iconsax.clipboard_tick,
                  title: all.isEmpty ? tr('No driver tests yet') : tr('No tests match'),
                  subtitle: canTest ? tr('Test a driver on driving, reversing, parking and manoeuvring.') : tr('Tests SHEQ records for your drivers show here.'),
                ),
              ),
            for (final t in rows)
              Padding(padding: const EdgeInsets.fromLTRB(16, 0, 16, 10), child: DriverTestTile(test: t).animateIn(i++)),
          ]);
        },
      ),
    );
  }
}

class _SkillCard extends ConsumerWidget {
  const _SkillCard({required this.skill});
  final ({String code, String label, IconData icon, Color tone, int tested, int? average, int? passRate}) skill;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final s = skill;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        gradient: LinearGradient(colors: [s.tone.withValues(alpha: .16), s.tone.withValues(alpha: .05)], begin: Alignment.topLeft, end: Alignment.bottomRight),
        border: Border.all(color: s.tone.withValues(alpha: .25)),
      ),
      child: Row(children: [
        ScoreRing(value: s.average, color: s.tone, size: 78, stroke: 8),
        const SizedBox(width: 14),
        Expanded(
          child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(s.icon, size: 18, color: s.tone),
              const SizedBox(width: 6),
              Flexible(child: Text(tr(s.label), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900), overflow: TextOverflow.ellipsis)),
            ]),
            const SizedBox(height: 4),
            Text(s.tested == 0 ? tr('Not tested yet') : '${s.passRate}% ${tr('pass')} · ${s.tested} ${tr('tested')}',
                style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant, fontWeight: FontWeight.w600)),
            Text(tr('average score'), style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant)),
          ]),
        ),
      ]),
    );
  }
}

class DriverTestTile extends ConsumerWidget {
  const DriverTestTile({super.key, required this.test});
  final Json test;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final t = test;
    final s = t.obj('driverSnapshot') ?? const {};
    final look = _resultLook[t.str('result')] ?? _resultLook['FAIL']!;
    final due = _dueSoon(t);
    return TileCard(
      title: s.str('name') ?? tr('Driver'),
      subtitle: [t.str('number'), fmtDate(t.date('testDate'), lang: tr.lang), s.str('truck'), if (s.str('tcName') != null) '${tr('TC')} ${s.str('tcName')}']
          .whereType<String>()
          .join(' · '),
      trailing: ScoreRing(value: t.number('overallScore'), color: look.$2, size: 52, stroke: 5),
      onTap: () => openDriverTest(context, t),
      footer: Wrap(spacing: 6, runSpacing: 6, children: [
        Tag(tr(look.$1), color: look.$2),
        Tag('${tr('Grade')} ${t.str('grade') ?? '—'}', color: Accents.slate),
        for (final (code, label, icon, _) in driverTestSkills)
          if (t.list('modules').where((m) => m.str('code') == code).firstOrNull case final m?)
            Tag('${tr(label)} ${(m.number('score') ?? 0).round()}%', color: m['passed'] == true ? Accents.green : Accents.red, icon: icon),
        Tag('${due ? tr('Re-test') : tr('Next')} ${fmtDate(t.date('nextTestDue'), lang: tr.lang)}', color: due ? Accents.red : Accents.slate, icon: Iconsax.calendar_1),
      ]),
    );
  }
}

// ── One result ──────────────────────────────────────────────────────────────

Future<void> openDriverTest(BuildContext context, Json test) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => DriverTestResultScreen(test: test)));

class DriverTestResultScreen extends ConsumerWidget {
  const DriverTestResultScreen({super.key, required this.test});
  final Json test;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final t = test;
    final s = t.obj('driverSnapshot') ?? const {};
    final look = _resultLook[t.str('result')] ?? _resultLook['FAIL']!;
    final recs = (t['recommendations'] as List?)?.map((e) => e.toString()).toList() ?? const <String>[];
    var i = 0;
    return Scaffold(
      appBar: AppBar(title: Text('${tr('Driver test')} ${t.str('number') ?? ''}')),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        SectionCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              CircleAvatar(
                radius: 26,
                backgroundImage: s.str('photoUrl') == null ? null : NetworkImage(s.str('photoUrl')!),
                child: s.str('photoUrl') == null ? Text((s.str('name') ?? 'D').substring(0, 1)) : null,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.str('name') ?? tr('Driver'), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w900)),
                  Text([s.str('driverCode'), if (s.str('licenceNumber') != null) '${tr('Licence')} ${s.str('licenceNumber')}'].whereType<String>().join(' · '),
                      style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant)),
                  Text([if (s.str('truck') != null) '${tr('Truck')} ${s.str('truck')}', if (s.str('tcName') != null) '${tr('TC')} ${s.str('tcName')}'].join(' · '),
                      style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant)),
                ]),
              ),
            ]),
            const SizedBox(height: 16),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              ScoreRing(value: t.number('overallScore'), color: look.$2, size: 116, stroke: 11, label: tr('overall')),
              const SizedBox(width: 22),
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Tag(tr(look.$1), color: look.$2),
                const SizedBox(height: 8),
                Text(tr('Grade'), style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant)),
                Text(t.str('grade') ?? '—', style: TextStyle(fontSize: 38, fontWeight: FontWeight.w900, color: look.$2, height: 1)),
              ]),
            ]),
            const SizedBox(height: 12),
            Text(
              [
                '${tr('Tested')} ${fmtDate(t.date('testDate'), lang: tr.lang)}',
                t.str('location'),
                if (t.str('vehicleReg') != null) '${tr('on')} ${t.str('vehicleReg')}',
                if (t.str('examinerName') != null) '${tr('examiner')} ${t.str('examinerName')}',
              ].whereType<String>().join(' · '),
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant),
            ),
          ]),
        ).animateIn(i++),
        SectionHeader(tr('Skills')),
        for (final m in t.list('modules')) Padding(padding: const EdgeInsets.only(bottom: 8), child: _ModuleResult(m: m).animateIn(i++)),
        if (recs.isNotEmpty) ...[
          SectionHeader(tr('Recommendations')),
          SectionCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final r in recs) Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('• $r', style: const TextStyle(fontSize: 13.5))),
            ]),
          ),
        ],
        if (t.str('remarks') != null) ...[
          const SizedBox(height: 10),
          AlertStrip(tone: AlertTone.info, message: '${tr("Examiner's remarks")}: ${t.str('remarks')}'),
        ],
        const SizedBox(height: 12),
        AlertStrip(
          tone: _dueSoon(t) ? AlertTone.warning : AlertTone.success,
          icon: Iconsax.calendar_1,
          message: '${tr('Next test by')} ${fmtDate(t.date('nextTestDue'), lang: tr.lang)}',
        ),
      ]),
    );
  }
}

class _ModuleResult extends ConsumerWidget {
  const _ModuleResult({required this.m});
  final Json m;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final passed = m['passed'] == true;
    final color = passed ? Accents.green : Accents.red;
    final d = m.obj('detail') ?? const {};
    final score = (m.number('score') ?? 0).toDouble();
    final faulted = (d['faulted'] as List?)?.map((e) => e.toString()).toList() ?? const <String>[];
    final skill = driverTestSkills.where((s) => s.$1 == m.str('code')).firstOrNull;
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Icon(skill?.$3 ?? Iconsax.clipboard_tick, color: skill?.$4 ?? color, size: 20),
          const SizedBox(width: 8),
          Expanded(child: Text(tr(m.str('label') ?? ''), style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 15))),
          Icon(passed ? Iconsax.tick_circle : Iconsax.close_circle, color: color, size: 18),
          const SizedBox(width: 6),
          Text('${score.round()}%', style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: color)),
        ]),
        const SizedBox(height: 8),
        ClipRRect(
          borderRadius: BorderRadius.circular(99),
          child: LinearProgressIndicator(value: score / 100, minHeight: 7, color: color, backgroundColor: color.withValues(alpha: .14)),
        ),
        const SizedBox(height: 8),
        Text(
          '${d.number('minor') ?? 0} ${tr('driving faults')} (${tr('max')} ${d.number('maxMinor') ?? '—'}) · ${d.number('serious') ?? 0} ${tr('serious')} · ${d.number('dangerous') ?? 0} ${tr('dangerous')}',
          style: const TextStyle(fontSize: 12.5),
        ),
        if (faulted.isNotEmpty) Text('${tr('Faults on')}: ${faulted.join(', ')}', style: TextStyle(fontSize: 12.5, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        if (m.str('notes') != null) Text(m.str('notes')!, style: const TextStyle(fontSize: 12.5, fontStyle: FontStyle.italic)),
      ]),
    );
  }
}

// ── Running a test ──────────────────────────────────────────────────────────

/// The same marking the server uses, for the live preview. Exported for the tests.
({int score, bool passed, int minor, int serious, int dangerous}) previewModule(Map<String, Map<String, int>> faults, int maxMinor) {
  var minor = 0, serious = 0, dangerous = 0;
  for (final f in faults.values) {
    minor += f['minor'] ?? 0;
    serious += f['serious'] ?? 0;
    dangerous += f['dangerous'] ?? 0;
  }
  final score = math.max(0, 100 - minor * 2 - serious * 15 - dangerous * 40);
  return (score: score, passed: minor <= maxMinor && serious == 0 && dangerous == 0, minor: minor, serious: serious, dangerous: dangerous);
}

class DriverTestWizard extends ConsumerStatefulWidget {
  const DriverTestWizard({super.key, this.driverId});

  /// Start with this driver picked (from the driver's page).
  final String? driverId;

  @override
  ConsumerState<DriverTestWizard> createState() => _DriverTestWizardState();
}

class _DriverTestWizardState extends ConsumerState<DriverTestWizard> {
  int _step = 0;
  late String? _driverId = widget.driverId;
  DateTime _date = DateTime.now();
  final _location = TextEditingController();
  final _vehicle = TextEditingController();
  final _remarks = TextEditingController();
  final Set<String> _modules = {for (final s in driverTestSkills) s.$1};
  // module → item → {minor, serious, dangerous}
  final Map<String, Map<String, Map<String, int>>> _faults = {};
  final Map<String, TextEditingController> _notes = {};
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _location.dispose();
    _vehicle.dispose();
    _remarks.dispose();
    for (final c in _notes.values) {
      c.dispose();
    }
    super.dispose();
  }

  TextEditingController _noteFor(String code) => _notes.putIfAbsent(code, TextEditingController.new);

  Future<void> _submit() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final saved = asJson(await ref.read(apiProvider).post('/sheq/driver-tests', {
        'driverId': _driverId,
        'testDate': DateTime(_date.year, _date.month, _date.day, DateTime.now().hour, DateTime.now().minute).toUtc().toIso8601String(),
        if (_location.text.trim().isNotEmpty) 'location': _location.text.trim(),
        if (_vehicle.text.trim().isNotEmpty) 'vehicleReg': _vehicle.text.trim().toUpperCase(),
        if (_remarks.text.trim().isNotEmpty) 'remarks': _remarks.text.trim(),
        'modules': {
          for (final code in _modules)
            code: {
              'faults': _faults[code] ?? const {},
              if ((_notes[code]?.text.trim() ?? '').isNotEmpty) 'notes': _notes[code]!.text.trim(),
            },
        },
      }));
      if (!mounted) return;
      final tr = ref.read(trProvider);
      showMessage(context, '${tr('Test saved')} · ${tr('TC, Compliance and the driver told')}');
      Navigator.of(context).pop(saved);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final template = ref.watch(driverTestTemplateProvider);
    final drivers = ref.watch(testableDriversProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Test a driver'))),
      body: AsyncBody<List<Json>>(
        value: template,
        skeletonHeader: false,
        onRefresh: () => ref.refresh(driverTestTemplateProvider.future).then((_) {}),
        builder: (modules) {
          final picked = modules.where((m) => _modules.contains(m.str('code'))).toList();
          // Steps: 0 the driver, 1..n one fault sheet per skill, last the review.
          final last = picked.length + 1;
          final step = _step.clamp(0, last);
          final driverList = drivers.asData?.value ?? const <Json>[];
          final driver = driverList.where((d) => d.str('id') == _driverId).firstOrNull;
          Widget content;
          if (step == 0) {
            content = _setup(tr, modules, driverList, driver);
          } else if (step == last) {
            content = _review(tr, picked, driver);
          } else {
            content = _sheet(tr, picked[step - 1]);
          }
          final title = step == 0 ? tr('Driver and test') : step == last ? tr('Review and save') : tr(picked[step - 1].str('label') ?? '');
          return Column(children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
              child: Row(children: [
                for (var k = 0; k <= last; k++)
                  Expanded(
                    child: Container(
                      height: 5,
                      margin: const EdgeInsets.symmetric(horizontal: 2),
                      decoration: BoxDecoration(
                        color: k <= step ? Theme.of(context).colorScheme.primary : Theme.of(context).dividerColor,
                        borderRadius: BorderRadius.circular(99),
                      ),
                    ),
                  ),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
              child: Row(children: [
                Text('${tr('Step')} ${step + 1}/${last + 1}', style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
                const SizedBox(width: 8),
                Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 16), overflow: TextOverflow.ellipsis)),
              ]),
            ),
            Expanded(child: content),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Row(children: [
                  if (step > 0) Expanded(child: OutlinedButton(onPressed: _saving ? null : () => setState(() => _step = step - 1), child: Text(tr('Back')))),
                  if (step > 0) const SizedBox(width: 10),
                  Expanded(
                    flex: 2,
                    child: FilledButton(
                      onPressed: _saving
                          ? null
                          : () {
                              if (step == 0) {
                                if (_driverId == null) return setState(() => _error = tr('Pick the driver'));
                                if (_modules.isEmpty) return setState(() => _error = tr('Pick at least one skill'));
                              }
                              if (step == last) {
                                _submit();
                                return;
                              }
                              setState(() {
                                _error = null;
                                _step = step + 1;
                              });
                            },
                      child: Text(_saving ? tr('Saving…') : step == last ? tr('Score and save') : tr('Next')),
                    ),
                  ),
                ]),
              ),
            ),
          ]);
        },
      ),
    );
  }

  Widget _setup(Tr tr, List<Json> modules, List<Json> driverList, Json? driver) {
    final last = driver?.obj('lastTest');
    return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 20), children: [
      SearchPickerField<String>(
        label: '${tr('Driver')} *',
        icon: Iconsax.user,
        searchHint: tr('Search name, licence or truck'),
        value: _driverId,
        options: [
          for (final d in driverList)
            PickerOption(
              d.str('id')!,
              d.str('name') ?? '',
              subtitle: [d.str('driverCode'), d.str('licenceNumber'), d.str('truck')].whereType<String>().join(' · '),
              keywords: [d.str('licenceNumber'), d.str('truck'), d.str('driverCode')].whereType<String>().join(' '),
            ),
        ],
        onChanged: (v) => setState(() {
          _driverId = v;
          final d = driverList.where((x) => x.str('id') == v).firstOrNull;
          if (_vehicle.text.isEmpty && d?.str('truck') != null) _vehicle.text = d!.str('truck')!;
        }),
      ),
      if (driver != null) ...[
        const SizedBox(height: 8),
        Wrap(spacing: 6, runSpacing: 6, children: [
          if (driver.str('licenceNumber') != null) Tag('${tr('Licence')} ${driver.str('licenceNumber')}${driver.str('licenceClass') != null ? ' (${driver.str('licenceClass')})' : ''}', color: Accents.slate, icon: Iconsax.card),
          if (driver.str('phone') != null) Tag(driver.str('phone')!, color: Accents.slate, icon: Iconsax.call),
          if (last != null)
            Tag('${tr('Last test')} ${(last.number('overallScore') ?? 0).round()}% · ${fmtDate(last.date('testDate'), lang: tr.lang)}',
                color: last.str('result') == 'FAIL' ? Accents.red : Accents.green, icon: Iconsax.clipboard_tick),
        ]),
      ],
      const SizedBox(height: 14),
      OutlinedButton.icon(
        onPressed: () async {
          final now = DateTime.now();
          final d = await showDatePicker(context: context, initialDate: _date, firstDate: now.subtract(const Duration(days: 30)), lastDate: now);
          if (d != null) setState(() => _date = d);
        },
        icon: const Icon(Iconsax.calendar_1, size: 18),
        label: Text('${tr('Test date')}: ${fmtDate(_date, lang: tr.lang)}'),
      ),
      const SizedBox(height: 12),
      TextField(controller: _location, decoration: InputDecoration(labelText: tr('Where (yard, route…)'), prefixIcon: const Icon(Iconsax.location))),
      const SizedBox(height: 12),
      TextField(controller: _vehicle, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: tr('Truck used'), prefixIcon: const Icon(Iconsax.truck))),
      SectionHeader(tr('Skills to test')),
      for (final (code, label, icon, tone) in driverTestSkills)
        if (modules.any((m) => m.str('code') == code))
          CheckboxListTile(
            contentPadding: EdgeInsets.zero,
            value: _modules.contains(code),
            onChanged: (on) => setState(() => on == true ? _modules.add(code) : _modules.remove(code)),
            secondary: Icon(icon, color: tone),
            title: Text(tr(label), style: const TextStyle(fontWeight: FontWeight.w800)),
            subtitle: Text(modules.firstWhere((m) => m.str('code') == code).str('short') ?? '', style: const TextStyle(fontSize: 12)),
          ),
      if (_error != null) ...[const SizedBox(height: 8), AlertStrip(message: _error!, tone: AlertTone.error)],
    ]);
  }

  /// One skill's fault sheet: per item, driving / serious / dangerous faults.
  Widget _sheet(Tr tr, Json module) {
    final code = module.str('code')!;
    final maxMinor = (module.number('maxMinor') ?? 0).toInt();
    final sheet = _faults.putIfAbsent(code, () => {});
    final p = previewModule(sheet, maxMinor);
    final color = p.passed ? Accents.green : Accents.red;
    final skill = driverTestSkills.where((s) => s.$1 == code).firstOrNull;
    return ListView(padding: const EdgeInsets.fromLTRB(16, 10, 16, 20), children: [
      Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: (skill?.$4 ?? color).withValues(alpha: .08), borderRadius: BorderRadius.circular(18)),
        child: Row(children: [
          ScoreRing(value: p.score, color: color, size: 64, stroke: 7),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(module.str('short') ?? '', style: const TextStyle(fontSize: 12.5)),
              const SizedBox(height: 4),
              Text('${p.minor}/$maxMinor ${tr('driving')} · ${p.serious} ${tr('serious')} · ${p.dangerous} ${tr('dangerous')}',
                  style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: color)),
              Text(tr('Pass: up to the driving faults allowed, no serious or dangerous fault'), style: TextStyle(fontSize: 11, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ),
        ]),
      ),
      const SizedBox(height: 10),
      for (final it in module.list('items'))
        _FaultRow(
          label: it.str('label') ?? '',
          value: sheet[it.str('code')] ?? const {},
          onChanged: (kind, n) => setState(() {
            final row = Map<String, int>.from(sheet[it.str('code')!] ?? const {});
            row[kind] = n;
            sheet[it.str('code')!] = row;
          }),
        ),
      const SizedBox(height: 8),
      TextField(controller: _noteFor(code), minLines: 1, maxLines: 3, decoration: InputDecoration(labelText: tr('Notes on this skill (optional)'))),
    ]);
  }

  Widget _review(Tr tr, List<Json> picked, Json? driver) {
    final total = picked.fold<int>(0, (n, m) => n + (m.number('weight') ?? 0).toInt());
    var weighted = 0.0;
    for (final m in picked) {
      final p = previewModule(_faults[m.str('code')] ?? const {}, (m.number('maxMinor') ?? 0).toInt());
      weighted += p.score * (m.number('weight') ?? 0);
    }
    final overall = total == 0 ? 0 : (weighted / total).round();
    return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 20), children: [
      SectionCard(
        child: Row(children: [
          ScoreRing(value: overall, color: Theme.of(context).colorScheme.primary, size: 84, stroke: 9, label: tr('about')),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(driver?.str('name') ?? '', style: const TextStyle(fontWeight: FontWeight.w900, fontSize: 17)),
              Text('${fmtDate(_date, lang: tr.lang)}${_location.text.trim().isEmpty ? '' : ' · ${_location.text.trim()}'}', style: const TextStyle(fontSize: 12.5)),
              const SizedBox(height: 4),
              Text(tr('The server scores the test and sets the result, grade and next test date.'), style: TextStyle(fontSize: 11.5, color: Theme.of(context).colorScheme.onSurfaceVariant)),
            ]),
          ),
        ]),
      ),
      const SizedBox(height: 10),
      for (final m in picked)
        Builder(builder: (context) {
          final p = previewModule(_faults[m.str('code')] ?? const {}, (m.number('maxMinor') ?? 0).toInt());
          return ListTile(
            contentPadding: EdgeInsets.zero,
            leading: Icon(p.passed ? Iconsax.tick_circle : Iconsax.close_circle, color: p.passed ? Accents.green : Accents.red),
            title: Text(tr(m.str('label') ?? ''), style: const TextStyle(fontWeight: FontWeight.w800)),
            subtitle: Text('${p.minor} ${tr('driving')} · ${p.serious} ${tr('serious')} · ${p.dangerous} ${tr('dangerous')}'),
            trailing: Text('${p.score}%', style: TextStyle(fontWeight: FontWeight.w900, color: p.passed ? Accents.green : Accents.red)),
          );
        }),
      const SizedBox(height: 8),
      TextField(controller: _remarks, minLines: 2, maxLines: 4, decoration: InputDecoration(labelText: tr("Examiner's remarks (optional)"))),
      if (_error != null) ...[const SizedBox(height: 12), AlertStrip(message: _error!, tone: AlertTone.error)],
    ]);
  }
}

/// One item on the fault sheet with three counters.
class _FaultRow extends ConsumerWidget {
  const _FaultRow({required this.label, required this.value, required this.onChanged});
  final String label;
  final Map<String, int> value;
  final void Function(String kind, int n) onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final any = value.values.any((n) => n > 0);
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 8),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: any ? Accents.amber.withValues(alpha: .5) : Theme.of(context).dividerColor),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13.5)),
        const SizedBox(height: 6),
        Row(children: [
          _Counter(label: tr('Driving'), color: Accents.amber, value: value['minor'] ?? 0, onChanged: (n) => onChanged('minor', n)),
          _Counter(label: tr('Serious'), color: Accents.red, value: value['serious'] ?? 0, onChanged: (n) => onChanged('serious', n)),
          _Counter(label: tr('Dangerous'), color: const Color(0xFF7F1D1D), value: value['dangerous'] ?? 0, onChanged: (n) => onChanged('dangerous', n)),
        ]),
      ]),
    );
  }
}

class _Counter extends StatelessWidget {
  const _Counter({required this.label, required this.color, required this.value, required this.onChanged});
  final String label;
  final Color color;
  final int value;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(children: [
        Text(label, style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w700, color: color)),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          InkWell(
            customBorder: const CircleBorder(),
            onTap: value > 0 ? () => onChanged(value - 1) : null,
            child: Padding(padding: const EdgeInsets.all(6), child: Icon(Iconsax.minus, size: 16, color: value > 0 ? color : Theme.of(context).disabledColor)),
          ),
          SizedBox(width: 22, child: Text('$value', textAlign: TextAlign.center, style: TextStyle(fontWeight: FontWeight.w900, fontSize: 16, color: value > 0 ? color : null))),
          InkWell(
            customBorder: const CircleBorder(),
            onTap: value < 20 ? () => onChanged(value + 1) : null,
            child: Padding(padding: const EdgeInsets.all(6), child: Icon(Iconsax.add, size: 16, color: color)),
          ),
        ]),
      ]),
    );
  }
}
