import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/i18n.dart';
import '../../core/json.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';
import '../auth/change_password_screen.dart';
import 'driver_data.dart';
import 'forms/form_scaffold.dart';
import '../common/colours_screen.dart';
import '../common/notes_screen.dart';
import '../common/profile_widgets.dart';
import '../common/sync_status.dart';
import '../compliance/my_compliance_screen.dart';
import '../sheq/my_sheq_screen.dart';
import '../../core/theme.dart';

class DriverMeTab extends ConsumerWidget {
  const DriverMeTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final home = ref.watch(driverHomeProvider).value;
    final driver = home?.driver;
    final scheme = Theme.of(context).colorScheme;
    final photo = driver?.str('profilePhotoUrl');
    final licenceExpiry = driver?.date('licenceExpiry');

    return Scaffold(
      appBar: AppBar(title: Text(tr('Driver profile'), style: const TextStyle(fontWeight: FontWeight.w800))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 120), children: [
        SectionCard(
          child: Row(children: [
            EditableAvatar(
              imageUrl: photo,
              initials: (driver?.str('displayName') ?? session.displayName).split(' ').where((w) => w.isNotEmpty).take(2).map((w) => w[0]).join(),
              onPicked: (file) async {
                // Driver photos live on the Fleet driver profile, as on the web.
                final api = ref.read(apiProvider);
                final up = await api.upload(file, path: '/fleet/uploads/driver-photo');
                await api.patch('/fleet/me/driver-operational-profile', {'profilePhotoUrl': up['url'], 'profilePhotoKey': up['key']});
                ref.invalidate(driverHomeProvider);
              },
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(driver?.str('displayName') ?? session.displayName, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w900)),
                Text(driver?.str('phone') ?? tr('Phone not provided'), style: TextStyle(color: scheme.onSurfaceVariant)),
                if (home?.vehicle != null) Text(home!.vehicle!.str('registrationNumber') ?? '', style: TextStyle(color: scheme.primary, fontWeight: FontWeight.w700)),
              ]),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        if (driver != null)
          SectionCard(
            title: tr('Details'),
            icon: Iconsax.personalcard,
            trailing: TextButton(onPressed: () => _editProfile(context, ref, driver), child: Text(tr('Update my details'))),
            child: Column(children: [
              _row(tr('Licence'), '${driver.str('licenceNumber') ?? '—'}${driver.str('licenceClass') != null ? ' · ${driver.str('licenceClass')}' : ''}'),
              _row(
                tr('Licence expiry'),
                licenceExpiry == null ? '—' : fmtDateTime(licenceExpiry, lang: tr.lang).split(',').first,
                warn: licenceExpiry != null && licenceExpiry.isBefore(DateTime.now().add(const Duration(days: 30))),
              ),
              _row(tr('Passport'), driver.str('passportNumber') ?? tr('Not provided')),
              _row(tr('Coordinator'), home?.coordinator == null ? tr('Not assigned') : [home!.coordinator!.str('firstName'), home.coordinator!.str('lastName')].whereType<String>().join(' ')),
            ]),
          ),
        const SizedBox(height: 12),
        TileCard(
          icon: Iconsax.shield_tick,
          iconColor: Accents.violet,
          title: tr('My documents & trip closeouts'),
          subtitle: tr('Truck, trailer and licence expiry dates'),
          trailing: const Icon(Iconsax.arrow_right_3, size: 18),
          onTap: () => openMyCompliance(context),
        ),
        const SizedBox(height: 12),
        TileCard(
          icon: Iconsax.teacher,
          iconColor: Accents.teal,
          title: tr('My training & invitations'),
          subtitle: tr('Training, toolbox talks, meetings and documents to read'),
          trailing: Builder(builder: (_) {
            final n = ref.watch(mySheqAttentionProvider);
            return n > 0 ? Tag('$n', color: Accents.red) : const Icon(Iconsax.arrow_right_3, size: 18);
          }),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const MySheqScreen())),
        ),
        const SizedBox(height: 12),
        TileCard(
          icon: Iconsax.note_2,
          iconColor: Colors.orange.shade700,
          title: tr('Notes & reminders'),
          trailing: const Icon(Iconsax.arrow_right_3, size: 18),
          onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NotesScreen())),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Appearance'),
          icon: Iconsax.sun_1,
          child: const Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [AppearanceSelector(), SizedBox(height: 10), ColoursTile()]),
        ),
        const SizedBox(height: 12),
        SectionCard(
          title: tr('Language'),
          icon: Iconsax.translate,
          child: SegmentedButton<String>(
            segments: const [ButtonSegment(value: 'en', label: Text('English')), ButtonSegment(value: 'sw', label: Text('Kiswahili'))],
            selected: {tr.lang},
            onSelectionChanged: (s) => ref.read(languageProvider.notifier).set(s.first),
          ),
        ),
        const SizedBox(height: 12),
        Card(
          child: Column(children: [
            ListTile(
              leading: const Icon(Iconsax.lock),
              title: Text(tr('Change password')),
              trailing: const Icon(Iconsax.arrow_right_3),
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ChangePasswordScreen())),
            ),
            const Divider(height: 1),
            ListTile(
              leading: Icon(Iconsax.logout, color: scheme.error),
              title: Text(tr('Sign out'), style: TextStyle(color: scheme.error)),
              onTap: () => confirmSignOut(context, ref),
            ),
          ]),
        ),
      ]),
    );
  }

  Widget _row(String label, String value, {bool warn = false}) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(width: 120, child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
          Expanded(child: Text(value, style: TextStyle(fontWeight: FontWeight.w800, color: warn ? Colors.red.shade700 : null))),
        ]),
      );

  Future<void> _editProfile(BuildContext context, WidgetRef ref, Json driver) async {
    final tr = ref.read(trProvider);
    final saved = await showActionSheet<bool>(context, title: tr('Update my Fleet details'), builder: (_) => DriverProfileForm(driver: driver));
    if (saved == true) ref.invalidate(driverHomeProvider);
  }
}

class DriverProfileForm extends ConsumerStatefulWidget {
  const DriverProfileForm({required this.driver});
  final Json driver;

  @override
  ConsumerState<DriverProfileForm> createState() => _DriverProfileFormState();
}

class _DriverProfileFormState extends ConsumerState<DriverProfileForm> with SheetSubmit {
  late final _name = TextEditingController(text: widget.driver.str('displayName') ?? widget.driver.str('operationalName'));
  late final _phone = TextEditingController(text: widget.driver.str('phone') ?? widget.driver.str('operationalPhone'));
  late final _licence = TextEditingController(text: widget.driver.str('licenceNumber'));
  late final _licenceClass = TextEditingController(text: widget.driver.str('licenceClass'));
  late final _passport = TextEditingController(text: widget.driver.str('passportNumber'));
  late DateTime? _licenceExpiry = widget.driver.date('licenceExpiry');
  late DateTime? _passportExpiry = widget.driver.date('passportExpiry');

  @override
  void dispose() {
    for (final c in [_name, _phone, _licence, _licenceClass, _passport]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<DateTime?> _pickDate(DateTime? initial) => showDatePicker(
        context: context,
        initialDate: initial ?? DateTime.now(),
        firstDate: DateTime(2000),
        lastDate: DateTime(2100),
      );

  String _iso(DateTime? d) => d == null ? '' : '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    Widget dateField(String label, DateTime? value, ValueChanged<DateTime> onPicked) => OutlinedButton.icon(
          onPressed: () async {
            final d = await _pickDate(value);
            if (d != null) setState(() => onPicked(d));
          },
          icon: const Icon(Iconsax.calendar_1),
          label: Text('$label: ${value == null ? '—' : _iso(value)}'),
        );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AlertStrip(message: tr("Your Fleet display name and contact are operational details. HR's legal employee name stays unchanged. When Fleet assigns a different driver to this truck, that driver's profile becomes visible automatically.")),
      const SizedBox(height: 14),
      TextField(controller: _name, decoration: InputDecoration(labelText: tr('Name shown in Fleet'))),
      const SizedBox(height: 10),
      TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Phone number'))),
      const SizedBox(height: 10),
      TextField(controller: _licence, decoration: InputDecoration(labelText: tr('Licence number'))),
      const SizedBox(height: 10),
      TextField(controller: _licenceClass, decoration: InputDecoration(labelText: tr('Licence class'))),
      const SizedBox(height: 10),
      dateField(tr('Licence expiry'), _licenceExpiry, (d) => _licenceExpiry = d),
      const SizedBox(height: 10),
      TextField(controller: _passport, decoration: InputDecoration(labelText: tr('Passport number'))),
      const SizedBox(height: 10),
      dateField(tr('Passport expiry'), _passportExpiry, (d) => _passportExpiry = d),
      const SizedBox(height: 16),
      submitArea(tr('Save my details'), () {
        submitWith(
          () => ref.read(driverRepositoryProvider).updateProfile({
            'operationalName': _name.text.trim(),
            'operationalPhone': _phone.text.trim(),
            'licenceNumber': _licence.text.trim(),
            'licenceClass': _licenceClass.text.trim(),
            'licenceExpiry': _iso(_licenceExpiry),
            'passportNumber': _passport.text.trim(),
            'passportExpiry': _iso(_passportExpiry),
          }),
          successMessage: tr('Your Fleet profile was updated'),
        );
      }),
    ]);
  }
}
