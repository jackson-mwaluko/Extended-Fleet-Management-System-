import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../core/appearance.dart';
import '../core/i18n.dart';
import '../core/theme.dart';
import 'ui.dart';

/// The FleetOps mark: an accent rounded square with the truck. [breathe]
/// adds a slow pulse (splash screen); every mark springs in when shown.
class BrandMark extends StatelessWidget {
  const BrandMark({super.key, this.size = 92, this.breathe = false});
  final double size;
  final bool breathe;

  @override
  Widget build(BuildContext context) {
    final accent = BrandColors.of(context).accent;
    Widget mark = Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: accent,
        borderRadius: BorderRadius.circular(size * .3),
        boxShadow: [BoxShadow(color: accent.withValues(alpha: .5), blurRadius: size * .35, offset: Offset(0, size * .12), spreadRadius: -size * .08)],
      ),
      child: Icon(Iconsax.truck_fast, size: size * .5, color: AppTheme.ink),
    );
    if (breathe && !MediaQuery.disableAnimationsOf(context)) {
      mark = mark.animate(onPlay: (c) => c.repeat(reverse: true)).scaleXY(begin: 1, end: 1.05, duration: 1400.ms, delay: 700.ms, curve: Curves.easeInOut);
    }
    return mark
        .animate()
        .scaleXY(begin: .55, end: 1, duration: 750.ms, curve: Curves.elasticOut)
        .rotate(begin: -.06, end: 0, duration: 650.ms, curve: Curves.easeOutBack)
        .fadeIn(duration: 250.ms);
  }
}

/// A titled block of settings rows on one rounded card, rows split by
/// hairlines (like the phone's own settings).
class SettingsGroup extends StatelessWidget {
  const SettingsGroup({super.key, this.title, required this.children, this.index = 0});
  final String? title;
  final List<Widget> children;

  /// Position in the page, for the staggered entrance.
  final int index;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (title != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 22, 8, 8),
          child: Text(title!.toUpperCase(), style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w800, letterSpacing: 1.1, color: scheme.onSurfaceVariant)),
        ),
      Container(
        decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(24)),
        clipBehavior: Clip.antiAlias,
        child: Column(children: [
          for (var i = 0; i < children.length; i++) ...[
            if (i > 0) Divider(height: 1, indent: 68, endIndent: 16, color: scheme.outlineVariant.withValues(alpha: .6)),
            children[i],
          ],
        ]),
      ),
    ]).animateIn(index);
  }
}

/// One settings row: tinted icon circle, title and hint, and a trailing
/// widget (a chevron when it opens a screen).
class SettingsRow extends StatelessWidget {
  const SettingsRow({super.key, required this.icon, required this.title, this.subtitle, this.color, this.trailing, this.onTap, this.destructive = false});
  final IconData icon;
  final String title;
  final String? subtitle;
  final Color? color;
  final Widget? trailing;
  final VoidCallback? onTap;
  final bool destructive;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final dark = scheme.brightness == Brightness.dark;
    final tint = destructive ? scheme.error : (color ?? scheme.onSurface);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap == null
            ? null
            : () {
                HapticFeedback.selectionClick();
                onTap!();
              },
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(color: tint.withValues(alpha: dark ? .2 : .12), shape: BoxShape.circle),
              child: Icon(icon, size: 19, color: dark ? tint : deepen(tint, .04)),
            ),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: destructive ? scheme.error : scheme.onSurface)),
                if (subtitle != null) ...[
                  const SizedBox(height: 1),
                  Text(subtitle!, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12.5, color: scheme.onSurfaceVariant)),
                ],
              ]),
            ),
            if (trailing != null) ...[const SizedBox(width: 10), trailing!] else if (onTap != null && !destructive) Icon(Iconsax.arrow_right_3, size: 18, color: scheme.onSurfaceVariant),
          ]),
        ),
      ),
    );
  }
}

/// Auto / Light / Dark as three little phone previews; the chosen one
/// lifts and gets a tick.
class ThemeModePicker extends ConsumerWidget {
  const ThemeModePicker({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final mode = ref.watch(themeModeProvider);
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    Widget mini(bool dark) {
      final bg = dark ? AppTheme.darkGround : AppTheme.ground;
      final card = dark ? const Color(0xFF1A1A18) : Colors.white;
      return Container(
        color: bg,
        padding: const EdgeInsets.all(6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(height: 5, width: 26, decoration: BoxDecoration(color: dark ? Colors.white70 : AppTheme.ink, borderRadius: BorderRadius.circular(3))),
          const SizedBox(height: 5),
          Container(height: 18, decoration: BoxDecoration(color: brand.card, borderRadius: BorderRadius.circular(6))),
          const SizedBox(height: 4),
          Row(children: [
            Expanded(child: Container(height: 12, decoration: BoxDecoration(color: card, borderRadius: BorderRadius.circular(4)))),
            const SizedBox(width: 4),
            Expanded(child: Container(height: 12, decoration: BoxDecoration(color: card, borderRadius: BorderRadius.circular(4)))),
          ]),
          const Spacer(),
          Center(child: Container(height: 7, width: 34, decoration: BoxDecoration(color: brand.accent, borderRadius: BorderRadius.circular(4)))),
        ]),
      );
    }

    Widget option(ThemeMode m, String label, IconData icon, Widget preview) {
      final selected = mode == m;
      return Expanded(
        child: Pressable(
          onTap: () {
            HapticFeedback.selectionClick();
            ref.read(themeModeProvider.notifier).set(m);
          },
          child: Column(children: [
            AnimatedContainer(
              duration: 260.ms,
              curve: Curves.easeOutBack,
              height: 96,
              transform: Matrix4.translationValues(0, selected ? -3 : 0, 0),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: selected ? brand.accent : scheme.outlineVariant, width: selected ? 3 : 1.2),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(15),
                child: Stack(children: [
                  Positioned.fill(child: preview),
                  Positioned(
                    right: 5,
                    top: 5,
                    child: AnimatedScale(
                      scale: selected ? 1 : 0,
                      duration: 260.ms,
                      curve: Curves.easeOutBack,
                      child: Container(
                        padding: const EdgeInsets.all(2),
                        decoration: BoxDecoration(color: brand.accent, shape: BoxShape.circle),
                        child: const Icon(Icons.check_rounded, size: 13, color: AppTheme.ink),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
            const SizedBox(height: 8),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(icon, size: 14, color: selected ? scheme.onSurface : scheme.onSurfaceVariant),
              const SizedBox(width: 4),
              Text(label, style: TextStyle(fontSize: 13, fontWeight: selected ? FontWeight.w800 : FontWeight.w600, color: selected ? scheme.onSurface : scheme.onSurfaceVariant)),
            ]),
          ]),
        ),
      );
    }

    return Padding(
      padding: const EdgeInsets.fromLTRB(14, 16, 14, 14),
      child: Row(children: [
        option(ThemeMode.system, tr('Auto'), Iconsax.mobile, Row(children: [Expanded(child: mini(false)), Expanded(child: mini(true))])),
        const SizedBox(width: 10),
        option(ThemeMode.light, tr('Light'), Iconsax.sun_1, mini(false)),
        const SizedBox(width: 10),
        option(ThemeMode.dark, tr('Dark'), Iconsax.moon, mini(true)),
      ]),
    );
  }
}

/// A two-option pill switch whose highlight slides between the options.
class SlidingToggle<T> extends StatelessWidget {
  const SlidingToggle({super.key, required this.options, required this.value, required this.label, required this.onChanged});
  final List<T> options;
  final T value;
  final String Function(T) label;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final index = options.indexOf(value).clamp(0, options.length - 1);
    return Container(
      height: 48,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: .06), borderRadius: BorderRadius.circular(999)),
      child: Stack(children: [
        AnimatedAlign(
          duration: 320.ms,
          curve: Curves.easeOutBack,
          alignment: Alignment(options.length == 1 ? 0 : -1 + 2 * index / (options.length - 1), 0),
          child: FractionallySizedBox(
            widthFactor: 1 / options.length,
            heightFactor: 1,
            child: Container(decoration: BoxDecoration(color: brand.accent, borderRadius: BorderRadius.circular(999))),
          ),
        ),
        Row(children: [
          for (final o in options)
            Expanded(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () {
                  HapticFeedback.selectionClick();
                  onChanged(o);
                },
                child: Center(
                  child: AnimatedDefaultTextStyle(
                    duration: 200.ms,
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: o == value ? AppTheme.ink : scheme.onSurfaceVariant),
                    child: Text(label(o)),
                  ),
                ),
              ),
            ),
        ]),
      ]),
    );
  }
}
