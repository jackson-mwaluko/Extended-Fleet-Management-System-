import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/appearance.dart';
import '../../core/i18n.dart';
import '../../core/session.dart';
import '../../core/theme.dart';
import '../../widgets/common.dart';
import '../../widgets/ui.dart';

String _hex(Color c) => '#${(c.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0').toUpperCase()}';

/// Pick the app's colours: the company's brand colours (default, same as the
/// web app) or your own primary + secondary pair. The app re-colours live.
class ColoursScreen extends ConsumerWidget {
  const ColoursScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final choice = ref.watch(paletteProvider);
    final notifier = ref.read(paletteProvider.notifier);
    final brand = BrandColors.of(context);
    final company = ref.watch(sessionProvider).user?['company'] as Map?;
    final companyPrimary = AppTheme.parseHex(company?['brandPrimary'] as String?);
    final companySecondary = AppTheme.parseHex(company?['brandSecondary'] as String?);
    final primary = choice.primary ?? brand.accent;
    final secondary = choice.secondary ?? brand.secondary;

    void set(Color p, Color s) {
      HapticFeedback.selectionClick();
      notifier.setCustom(p, s);
    }

    return Scaffold(
      appBar: AppBar(title: Text(tr('Colours'))),
      body: ListView(padding: const EdgeInsets.fromLTRB(16, 4, 16, 40), children: [
        const _Preview(),
        const SizedBox(height: 16),
        Material(
          color: Theme.of(context).colorScheme.surface,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
          clipBehavior: Clip.antiAlias,
          child: SwitchListTile(
            value: choice.useCompany,
            onChanged: (v) => v ? notifier.useCompany() : set(brand.accent, brand.secondary),
            title: Text(tr('Use company colours'), style: const TextStyle(fontWeight: FontWeight.w800)),
            subtitle: Text(company?['name'] == null ? tr('Same colours as the web app') : '${company!['name']} · ${tr('same as the web app')}'),
            secondary: _PairDot(primary: AppTheme.readable(companyPrimary ?? AppTheme.fallbackSeed), secondary: AppTheme.readable(companySecondary ?? brand.secondary)),
          ),
        ),
        SectionHeader(tr('Palettes')),
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          mainAxisSpacing: 10,
          crossAxisSpacing: 10,
          childAspectRatio: 2.6,
          children: [
            for (var i = 0; i < palettePresets.length; i++)
              Builder(builder: (context) {
                final p = palettePresets[i];
                final selected = !choice.useCompany && choice.primary == p.primary && choice.secondary == p.secondary;
                return Pressable(
                  onTap: () => set(p.primary, p.secondary),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 220),
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      gradient: LinearGradient(colors: [p.primary, p.secondary]),
                      border: Border.all(color: selected ? Theme.of(context).colorScheme.onSurface : Colors.transparent, width: 3),
                    ),
                    child: Row(children: [
                      Expanded(child: Text(tr(p.name), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800))),
                      AnimatedScale(scale: selected ? 1 : 0, duration: const Duration(milliseconds: 220), child: const Icon(Iconsax.tick_circle, color: Colors.white)),
                    ]),
                  ),
                ).animateIn(i);
              }),
          ],
        ),
        SectionHeader(tr('Custom')),
        _SwatchRow(
          label: tr('Primary colour'),
          hint: tr('Buttons, the selected tab and the big numbers'),
          value: primary,
          onPick: (c) => set(c, secondary),
        ),
        const SizedBox(height: 16),
        _SwatchRow(
          label: tr('Secondary colour'),
          hint: tr('Charts and secondary highlights'),
          value: secondary,
          onPick: (c) => set(primary, c),
        ),
        SectionHeader(tr('Card colour')),
        const _CardColours(),
        const SizedBox(height: 16),
        Text(tr('Colours that are too light are darkened slightly so text on them stays readable.'),
            style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ]),
    );
  }
}

class _PairDot extends StatelessWidget {
  const _PairDot({required this.primary, required this.secondary});
  final Color primary;
  final Color secondary;

  @override
  Widget build(BuildContext context) => Container(
        width: 40,
        height: 40,
        decoration: BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [primary, secondary])),
      );
}

class _SwatchRow extends ConsumerWidget {
  const _SwatchRow({required this.label, required this.hint, required this.value, required this.onPick});
  final String label;
  final String hint;
  final Color value;
  final ValueChanged<Color> onPick;

  Future<void> _enterHex(BuildContext context, WidgetRef ref) async {
    final tr = ref.read(trProvider);
    final text = await askText(context, title: '$label (#RRGGBB)', confirm: tr('Use'), initial: _hex(value));
    final c = AppTheme.parseHex(text);
    if (c != null) {
      onPick(c);
    } else if (text != null && context.mounted) {
      showMessage(context, tr('Enter a colour like #1D4ED8'), error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          AnimatedContainer(
            duration: const Duration(milliseconds: 300),
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: value, borderRadius: BorderRadius.circular(10)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: const TextStyle(fontWeight: FontWeight.w800)),
              Text(hint, style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
            ]),
          ),
          TextButton(onPressed: () => _enterHex(context, ref), child: Text(_hex(value))),
        ]),
        const SizedBox(height: 12),
        Wrap(spacing: 10, runSpacing: 10, children: [
          for (final c in paletteSwatches)
            GestureDetector(
              onTap: () => onPick(c),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 200),
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: c,
                  shape: BoxShape.circle,
                  border: Border.all(color: c.toARGB32() == value.toARGB32() ? scheme.onSurface : Colors.transparent, width: 3),
                ),
                child: c.toARGB32() == value.toARGB32() ? const Icon(Icons.check, size: 16, color: Colors.white) : null,
              ),
            ),
          GestureDetector(
            onTap: () => _enterHex(context, ref),
            child: Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: scheme.outline)),
              child: Icon(Iconsax.edit_2, size: 16, color: scheme.outline),
            ),
          ),
        ]),
        Text(tr('Tap a colour, or the pencil to type an exact code.'), style: TextStyle(fontSize: 11.5, color: scheme.onSurfaceVariant)).animate().fadeIn(),
      ]),
    );
  }
}

/// Card colour: presets from pale to dark, or any #RRGGBB code. Text on
/// the card turns dark or white by itself.
class _CardColours extends ConsumerWidget {
  const _CardColours();

  Future<void> _custom(BuildContext context, WidgetRef ref, Color current) async {
    final tr = ref.read(trProvider);
    final text = await askText(context, title: '${tr('Card colour')} (#RRGGBB)', confirm: tr('Use'), initial: _hex(current));
    final c = AppTheme.parseHex(text);
    if (c != null) {
      ref.read(paletteProvider.notifier).setCard(c);
    } else if (text != null && context.mounted) {
      showMessage(context, tr('Enter a colour like #1D4ED8'), error: true);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    final chosen = ref.watch(paletteProvider).card ?? AppTheme.defaultCard;
    final notifier = ref.read(paletteProvider.notifier);
    final isPreset = cardColourPresets.any((p) => p.color.toARGB32() == chosen.toARGB32());
    Widget tile({required Color color, required String label, required bool selected, required VoidCallback onTap, IconData? icon}) {
      final ink = color.computeLuminance() > .4 ? AppTheme.ink : Colors.white;
      return Pressable(
        onTap: () {
          HapticFeedback.selectionClick();
          onTap();
        },
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 220),
          height: 56,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: selected ? scheme.onSurface : scheme.outlineVariant.withValues(alpha: .6), width: selected ? 2.5 : 1),
          ),
          child: Row(children: [
            if (icon != null) ...[Icon(icon, size: 16, color: ink), const SizedBox(width: 6)],
            Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: ink, fontWeight: FontWeight.w800, fontSize: 13))),
            AnimatedScale(scale: selected ? 1 : 0, duration: const Duration(milliseconds: 220), child: Icon(Iconsax.tick_circle, size: 18, color: ink)),
          ]),
        ),
      );
    }

    return SectionCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Text(tr('Fills the spotlight card and highlighted tiles'), style: TextStyle(fontSize: 12, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 12),
        GridView.count(
          crossAxisCount: 3,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          padding: EdgeInsets.zero,
          mainAxisSpacing: 8,
          crossAxisSpacing: 8,
          childAspectRatio: 2.1,
          children: [
            for (final p in cardColourPresets)
              tile(color: p.color, label: tr(p.name), selected: p.color.toARGB32() == chosen.toARGB32(), onTap: () => notifier.setCard(p.color == AppTheme.defaultCard ? null : p.color)),
            tile(
              color: isPreset ? scheme.surface : chosen,
              label: isPreset ? tr('Custom') : _hex(chosen),
              icon: Iconsax.edit_2,
              selected: !isPreset,
              onTap: () => _custom(context, ref, chosen),
            ),
          ],
        ),
      ]),
    );
  }
}

/// Miniature of the real UI in the current colours.
class _Preview extends ConsumerWidget {
  const _Preview();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      HeroHeader(
        subtitle: tr('Preview'),
        title: 'FleetOps',
        bottom: Wrap(spacing: 8, runSpacing: 8, children: [
          HeroStat(icon: Iconsax.truck, text: '42 ${tr('trucks')}'),
          HeroStat(icon: Iconsax.routing, text: '18 ${tr('on trip')}'),
        ]),
      ),
      const SizedBox(height: 10),
      KpiGrid(columns: 2, height: 120, children: [
        KpiTile(label: tr('No refuel plan'), value: 22, icon: Iconsax.gas_station, color: Accents.amber, highlight: true, badge: tr('Act now'), showValueDetails: false),
        KpiTile(label: tr('Approvals'), value: 3, icon: Iconsax.task_square, color: Accents.violet, showValueDetails: false),
      ]),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: FilledButton.icon(onPressed: () {}, icon: const Icon(Iconsax.tick_circle), label: Text(tr('Approve')))),
        const SizedBox(width: 10),
        Expanded(child: OutlinedButton(onPressed: () {}, child: Text(tr('Cancel')))),
      ]),
      const SizedBox(height: 10),
      Row(children: [
        Chip(label: Text(tr('On trip')), backgroundColor: scheme.primaryContainer),
        const SizedBox(width: 8),
        Chip(label: Text(tr('Delayed')), backgroundColor: scheme.secondary.withValues(alpha: .15)),
        const Spacer(),
        Icon(Iconsax.notification, color: scheme.primary),
      ]),
    ]);
  }
}

/// Entry row on the profile screens, showing the colours in use.
class ColoursTile extends ConsumerWidget {
  const ColoursTile({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final brand = BrandColors.of(context);
    final custom = !ref.watch(paletteProvider).useCompany;
    return TileCard(
      title: tr('Colours'),
      subtitle: custom ? tr('Your own colours') : tr('Company colours'),
      trailing: _PairDot(primary: brand.accent, secondary: brand.secondary),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ColoursScreen())),
    );
  }
}
