import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_contacts/flutter_contacts.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/i18n.dart';
import '../core/theme.dart';
import 'common.dart';

/// Normal SIM call through the phone's dialer.
Future<void> callNumber(String phone) => launchUrl(Uri(scheme: 'tel', path: phone));

/// Opens the phone's own "New contact" screen pre-filled, so the user can
/// review and save it. Needs no contacts permission on Android or iOS.
Future<void> saveToContacts(BuildContext context, Tr tr, {required String name, required String phone, String? role}) async {
  final parts = name.trim().split(RegExp(r'\s+'));
  final contact = Contact(
    name: Name(first: parts.first, last: parts.length > 1 ? parts.sublist(1).join(' ') : null),
    phones: [Phone(number: phone)],
    organizations: [Organization(name: 'FleetOps', jobTitle: role)],
  );
  try {
    final id = await FlutterContacts.native.showCreator(contact: contact);
    if (id != null && context.mounted) showMessage(context, tr('Saved to contacts'));
  } catch (_) {
    if (context.mounted) showMessage(context, tr('Could not open contacts on this phone'), error: true);
  }
}

/// Call, copy and save-to-contacts for one person, as a bottom sheet.
Future<void> showContactSheet(BuildContext context, WidgetRef ref, {required String name, required String phone, String? role}) {
  final tr = ref.read(trProvider);
  return showActionSheet<void>(
    context,
    title: name,
    builder: (ctx) => Column(mainAxisSize: MainAxisSize.min, children: [
      ListTile(
        leading: const Icon(Iconsax.call),
        title: Text(tr('Call')),
        subtitle: Text(phone),
        onTap: () {
          Navigator.of(ctx).pop();
          callNumber(phone);
        },
      ),
      ListTile(
        leading: const Icon(Iconsax.user_add),
        title: Text(tr('Save to contacts')),
        onTap: () {
          Navigator.of(ctx).pop();
          saveToContacts(context, tr, name: name, phone: phone, role: role);
        },
      ),
      ListTile(
        leading: const Icon(Iconsax.copy),
        title: Text(tr('Copy number')),
        onTap: () {
          Clipboard.setData(ClipboardData(text: phone));
          Navigator.of(ctx).pop();
          showMessage(context, tr('Number copied'));
        },
      ),
    ]),
  );
}

/// Compact Message / Call / Save buttons for a person card.
class ContactButtons extends ConsumerWidget {
  const ContactButtons({super.key, required this.name, this.phone, this.role, this.onMessage});
  final String name;
  final String? phone;
  final String? role;
  final VoidCallback? onMessage;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final phone = this.phone;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      if (onMessage != null) IconButton.filledTonal(tooltip: tr('Message'), onPressed: onMessage, icon: const Icon(Iconsax.message, size: 20)),
      if (phone != null) ...[
        // Fixed green: the theme primary is near-black in light mode and hid the icon.
        IconButton.filled(
          tooltip: tr('Call'),
          onPressed: () => callNumber(phone),
          style: IconButton.styleFrom(backgroundColor: Accents.green, foregroundColor: Colors.white),
          icon: const Icon(Iconsax.call, size: 20),
        ),
        IconButton(tooltip: tr('Save to contacts'), onPressed: () => saveToContacts(context, tr, name: name, phone: phone, role: role), icon: const Icon(Iconsax.user_add, size: 20)),
      ],
    ]);
  }
}
