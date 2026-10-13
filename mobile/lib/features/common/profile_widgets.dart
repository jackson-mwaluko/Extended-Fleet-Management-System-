import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/appearance.dart';
import '../../core/i18n.dart';
import '../../core/session.dart';
import '../../widgets/common.dart';

/// System / Light / Dark switch, saved on this phone.
class AppearanceSelector extends ConsumerWidget {
  const AppearanceSelector({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final mode = ref.watch(themeModeProvider);
    return SegmentedButton<ThemeMode>(
      segments: [
        ButtonSegment(value: ThemeMode.system, label: Text(tr('Auto')), icon: const Icon(Iconsax.mobile, size: 18)),
        ButtonSegment(value: ThemeMode.light, label: Text(tr('Light')), icon: const Icon(Iconsax.sun_1, size: 18)),
        ButtonSegment(value: ThemeMode.dark, label: Text(tr('Dark')), icon: const Icon(Iconsax.moon, size: 18)),
      ],
      selected: {mode},
      showSelectedIcon: false,
      onSelectionChanged: (s) => ref.read(themeModeProvider.notifier).set(s.first),
    );
  }
}

/// Round photo with a camera badge; tapping offers camera or gallery and
/// hands the picked image to [onPicked] (which uploads it).
class EditableAvatar extends ConsumerStatefulWidget {
  const EditableAvatar({super.key, required this.imageUrl, required this.initials, required this.onPicked, this.radius = 34, this.onDark = false});
  final String? imageUrl;
  final String initials;
  final Future<void> Function(XFile file) onPicked;
  final double radius;

  /// Drawn on the coloured header: use light colours.
  final bool onDark;

  @override
  ConsumerState<EditableAvatar> createState() => _EditableAvatarState();
}

class _EditableAvatarState extends ConsumerState<EditableAvatar> {
  bool _busy = false;

  Future<void> _change() async {
    final tr = ref.read(trProvider);
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Iconsax.camera), title: Text(tr('Take photo')), onTap: () => Navigator.pop(ctx, ImageSource.camera)),
          ListTile(leading: const Icon(Iconsax.gallery), title: Text(tr('Choose from gallery')), onTap: () => Navigator.pop(ctx, ImageSource.gallery)),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (source == null) return;
    final file = await ImagePicker().pickImage(source: source, imageQuality: 80, maxWidth: 900, preferredCameraDevice: CameraDevice.front);
    if (file == null) return;
    setState(() => _busy = true);
    try {
      await widget.onPicked(file);
      if (mounted) showMessage(context, tr('Profile photo updated'));
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final url = ref.watch(apiProvider).absoluteUrl(widget.imageUrl);
    return GestureDetector(
      onTap: _busy ? null : _change,
      child: Stack(clipBehavior: Clip.none, children: [
        CircleAvatar(
          radius: widget.radius,
          backgroundColor: widget.onDark ? Colors.white.withValues(alpha: .2) : scheme.primaryContainer,
          backgroundImage: url != null ? NetworkImage(url) : null,
          child: _busy
              ? const CircularProgressIndicator(strokeWidth: 2.5)
              : url == null
                  ? Text(widget.initials, style: TextStyle(color: widget.onDark ? Colors.white : scheme.onPrimaryContainer, fontWeight: FontWeight.w800, fontSize: widget.radius * .55))
                  : null,
        ),
        Positioned(
          right: -2,
          bottom: -2,
          child: Container(
            padding: const EdgeInsets.all(6),
            decoration: BoxDecoration(color: scheme.primary, shape: BoxShape.circle, border: Border.all(color: scheme.surface, width: 2)),
            child: Icon(Iconsax.camera, size: 14, color: scheme.onPrimary),
          ),
        ),
      ]),
    );
  }
}

/// Uploads a staff profile photo (POST /profile/avatar, field `avatar`).
Future<void> uploadStaffAvatar(WidgetRef ref, XFile file) async {
  final session = ref.read(sessionProvider);
  final user = await session.api.upload(file, path: '/profile/avatar', field: 'avatar');
  await session.updateUser({'avatarUrl': user['avatarUrl']});
}
