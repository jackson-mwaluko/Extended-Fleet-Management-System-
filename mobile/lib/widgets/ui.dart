import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_animate/flutter_animate.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderOrFamily;
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../core/format.dart';
import '../core/i18n.dart';
import '../core/resource.dart';
import '../core/session.dart';
import 'common.dart';
import '../core/theme.dart';

/// Staggered "pop" entrance used by every list and dashboard section: a
/// short rise with a little spring at the end.
extension AnimateIn on Widget {
  Widget animateIn(int index, {double slide = .12}) {
    final delay = (55 * index.clamp(0, 12)).ms;
    return animate()
        .fadeIn(duration: 320.ms, delay: delay, curve: Curves.easeOut)
        .slideY(begin: slide, end: 0, duration: 650.ms, delay: delay, curve: Curves.easeOutBack)
        .scaleXY(begin: .94, end: 1, duration: 650.ms, delay: delay, curve: Curves.easeOutBack);
  }
}

/// Shrinks slightly while pressed, with a light haptic tick on tap.
class Pressable extends StatefulWidget {
  const Pressable({super.key, required this.child, this.onTap, this.borderRadius = 20});
  final Widget child;
  final VoidCallback? onTap;
  final double borderRadius;

  @override
  State<Pressable> createState() => _PressableState();
}

class _PressableState extends State<Pressable> {
  bool _down = false;

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onTap != null;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: enabled ? (_) => setState(() => _down = true) : null,
      onTapCancel: enabled ? () => setState(() => _down = false) : null,
      onTapUp: enabled ? (_) => setState(() => _down = false) : null,
      onTap: enabled
          ? () {
              HapticFeedback.selectionClick();
              widget.onTap!();
            }
          : null,
      child: AnimatedScale(scale: _down ? .965 : 1, duration: _down ? 110.ms : 320.ms, curve: _down ? Curves.easeOut : Curves.easeOutBack, child: widget.child),
    );
  }
}

/// Counts up to [value] when first shown or when the value changes.
class AnimatedCount extends StatelessWidget {
  const AnimatedCount(this.value, {super.key, this.decimals = 0, this.prefix = '', this.suffix = '', this.style, this.compact = false});
  final num value;
  final int decimals;
  final String prefix;
  final String suffix;
  final TextStyle? style;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: value.toDouble()),
      duration: 900.ms,
      curve: Curves.easeOutCubic,
      builder: (_, v, _) => Text('$prefix${compact ? fmtCompact(v) : fmtNum(v, decimals: decimals)}$suffix', style: style),
    );
  }
}

class KpiTile extends StatelessWidget {
  const KpiTile({
    super.key,
    required this.label,
    required this.value,
    required this.icon,
    required this.color,
    this.suffix = '',
    this.prefix = '',
    this.decimals = 0,
    this.caption,
    this.onTap,
    this.compact = false,
    this.captionColor,
    this.highlight = false,
    this.badge,
    this.showValueDetails = true,
  });
  final String label;
  final num? value;
  final IconData icon;
  final Color color;
  final String suffix;
  final String prefix;
  final int decimals;
  final String? caption;
  final VoidCallback? onTap;
  final bool compact;
  final Color? captionColor;

  /// Turns the tile black with the number in the accent: needs action now.
  final bool highlight;

  /// Short label in the corner of a highlighted tile ("Act now").
  final String? badge;
  final bool showValueDetails;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final fg = highlight ? brand.cardNumber : scheme.onSurface;
    final sub = highlight ? brand.onCard.withValues(alpha: .72) : scheme.onSurfaceVariant;
    final amount = value;
    final open = onTap ?? (!showValueDetails || amount == null ? null : () {
      showActionSheet<void>(context, title: label, builder: (context) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('$prefix${fmtNum(amount, decimals: decimals)}$suffix', style: headingStyle(26, color: scheme.onSurface)),
          if (caption != null) ...[
            const SizedBox(height: 6),
            Text(caption!, style: TextStyle(color: scheme.onSurfaceVariant)),
          ],
        ],
      ));
    });
    return Pressable(
      onTap: open,
      child: LayoutBuilder(
        builder: (context, box) {
          // Three-across tiles drop the icon row: number and label only.
          final dense = box.maxWidth < 140;
          return AnimatedContainer(
            duration: 350.ms,
            curve: Curves.easeOutCubic,
            padding: EdgeInsets.all(dense ? 12 : 14),
            decoration: BoxDecoration(color: highlight ? brand.card : scheme.surface, borderRadius: BorderRadius.circular(dense ? 20 : 24)),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                if (!dense)
                  Row(
                    children: [
                      Container(
                        width: 34,
                        height: 34,
                        decoration: BoxDecoration(color: highlight ? brand.onCard.withValues(alpha: .08) : color.withValues(alpha: .13), shape: BoxShape.circle),
                        child: Icon(icon, size: 17, color: highlight ? brand.onCard : deepen(color, .04)),
                      ),
                      const Spacer(),
                      if (highlight && badge != null)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                          decoration: BoxDecoration(color: brand.cardAction, borderRadius: BorderRadius.circular(999)),
                          child: Text(
                            badge!,
                            style: TextStyle(color: brand.cardIsLight ? Colors.white : AppTheme.ink, fontSize: 10.5, fontWeight: FontWeight.w800),
                          ),
                        )
                      else if (open != null)
                        Icon(Iconsax.arrow_right_3, size: 16, color: highlight ? brand.onCard.withValues(alpha: .7) : scheme.onSurfaceVariant),
                    ],
                  ),
                const Spacer(),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: value == null
                      ? Text('—', style: headingStyle(dense ? 24 : 26, color: fg))
                      : AnimatedCount(
                          value!,
                          prefix: prefix,
                          suffix: suffix,
                          decimals: decimals,
                          compact: compact,
                          style: headingStyle(dense ? 24 : 26, color: fg, height: 1.1, letterSpacing: -1),
                        ),
                ),
                const SizedBox(height: 3),
                Row(children: [
                  Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: sub))),
                  if (dense && open != null) ...[
                    const SizedBox(width: 4),
                    Icon(Iconsax.arrow_right_3, size: 12, color: sub),
                  ],
                ]),
                if (caption != null && !dense)
                  Text(
                    caption!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 11.5, color: highlight ? brand.accent : captionColor ?? deepen(color, .06), fontWeight: FontWeight.w800),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }
}

/// KPI grid (two across by default) with a fixed tile height that grows
/// with the system text size, so tiles never clip on small phones.
class KpiGrid extends StatelessWidget {
  const KpiGrid({super.key, required this.children, this.height = 144, this.columns = 2});
  final List<Widget> children;
  final double height;
  final int columns;

  @override
  Widget build(BuildContext context) {
    final scale = MediaQuery.textScalerOf(context).scale(1).clamp(1.0, 1.6);
    return GridView(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      padding: EdgeInsets.zero,
      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: columns, mainAxisSpacing: 10, crossAxisSpacing: 10, mainAxisExtent: height * scale),
      children: [for (var i = 0; i < children.length; i++) children[i].animateIn(i)],
    );
  }
}

/// Greeting card used inside a screen's list: the black spotlight surface
/// with a white title.
class HeroHeader extends ConsumerWidget {
  const HeroHeader({super.key, required this.title, this.subtitle, this.trailing, this.bottom});
  final String title;
  final String? subtitle;
  final Widget? trailing;
  final Widget? bottom;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return AuroraBackground(
      borderRadius: BorderRadius.circular(28),
      padding: const EdgeInsets.all(20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (subtitle != null)
                      Text(
                        subtitle!,
                        style: TextStyle(color: BrandColors.of(context).onCard.withValues(alpha: .7), fontWeight: FontWeight.w700, fontSize: 13),
                      ),
                    const SizedBox(height: 4),
                    Text(title, style: headingStyle(24, color: BrandColors.of(context).onCard, height: 1.15)),
                  ],
                ),
              ),
              ?trailing,
            ],
          ),
          if (bottom != null) ...[const SizedBox(height: 16), bottom!],
        ],
      ),
    ).animateIn(0);
  }
}

/// The spotlight surface: the card colour with a soft glow that drifts
/// slowly in one corner. Still when the phone asks for reduced motion.
class AuroraBackground extends StatefulWidget {
  const AuroraBackground({super.key, required this.child, this.borderRadius = BorderRadius.zero, this.padding = EdgeInsets.zero, this.shadow = true});
  final Widget child;
  final BorderRadius borderRadius;
  final EdgeInsetsGeometry padding;
  final bool shadow;

  @override
  State<AuroraBackground> createState() => _AuroraBackgroundState();
}

class _AuroraBackgroundState extends State<AuroraBackground> with SingleTickerProviderStateMixin {
  late final AnimationController _drift = AnimationController(vsync: this, duration: const Duration(seconds: 9));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _drift.stop();
    } else if (!_drift.isAnimating) {
      _drift.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _drift.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final brand = BrandColors.of(context);
    // A white glow lifts a pale card; the accent glows on a dark one.
    final glow = brand.cardIsLight ? Colors.white.withValues(alpha: .6) : brand.accent.withValues(alpha: .16);
    return RepaintBoundary(
      child: AnimatedBuilder(
        animation: _drift,
        child: widget.child,
        builder: (context, child) {
          final t = Curves.easeInOut.transform(_drift.value);
          return Container(
            padding: widget.padding,
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(color: brand.card, borderRadius: widget.borderRadius),
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Positioned(
                  right: -90 + 30 * t,
                  top: -110 + 20 * t,
                  child: Container(
                    width: 240,
                    height: 240,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      gradient: RadialGradient(colors: [glow, glow.withValues(alpha: 0)]),
                    ),
                  ),
                ),
                child!,
              ],
            ),
          );
        },
      ),
    );
  }
}

/// The top of a tab: date or greeting caption, a big Unbounded title with
/// the tab's buttons beside it, an optional widget under it (usually
/// search), then the spotlight card (in the user's card colour) with the one number that matters,
/// an optional progress bar, chips and an accent call to action.
class AuroraHero extends StatelessWidget {
  const AuroraHero({super.key, required this.title, this.caption, this.trailing, this.stat, this.statLabel, this.bottom, this.overlap, this.kicker, this.progress, this.actionLabel, this.onAction});
  final String title;
  final String? caption;
  final Widget? trailing;
  final num? stat;
  final String? statLabel;

  /// Under the spotlight number, e.g. a row of [HeroStat] chips.
  final Widget? bottom;

  /// Directly under the title row, e.g. the search field.
  final Widget? overlap;

  /// Small line above the spotlight number ("Needs a refuel plan").
  final String? kicker;

  /// 0–1: a bar that slides in under the number.
  final double? progress;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final top = MediaQuery.paddingOf(context).top;
    final dark = scheme.brightness == Brightness.dark;
    final spotlight = stat != null || bottom != null;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: dark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, top + 14, 16, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.only(left: 4),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (caption != null)
                          Text(
                            caption!,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(color: scheme.onSurfaceVariant, fontWeight: FontWeight.w700, fontSize: 13),
                          ),
                        const SizedBox(height: 4),
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: headingStyle(28, color: scheme.onSurface, height: 1.1, letterSpacing: -1),
                        ),
                      ],
                    ),
                  ),
                  ?trailing,
                ],
              ),
            ).animateIn(0),
            if (overlap != null) ...[const SizedBox(height: 16), overlap!.animateIn(1)],
            if (spotlight) ...[
              const SizedBox(height: 14),
              AuroraBackground(
                borderRadius: BorderRadius.circular(28),
                padding: const EdgeInsets.all(18),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (kicker != null)
                      Text(
                        kicker!,
                        style: TextStyle(color: brand.onCard.withValues(alpha: .72), fontSize: 13, fontWeight: FontWeight.w700),
                      ),
                    if (stat != null) ...[
                      if (kicker != null) const SizedBox(height: 6),
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: AnimatedCount(stat!, style: headingStyle(60, color: brand.cardNumber, height: 1, letterSpacing: -3)),
                      ),
                      if (statLabel != null) ...[
                        const SizedBox(height: 6),
                        Text(
                          statLabel!,
                          style: TextStyle(color: brand.onCard.withValues(alpha: .86), fontSize: 14, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ],
                    if (progress != null) ...[
                      const SizedBox(height: 14),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(4),
                        child: SizedBox(
                          height: 6,
                          child: Stack(
                            children: [
                              Container(color: brand.onCard.withValues(alpha: .12)),
                              TweenAnimationBuilder<double>(
                                tween: Tween(begin: 0, end: progress!.clamp(0, 1).toDouble()),
                                duration: 1000.ms,
                                curve: Curves.easeOutCubic,
                                builder: (_, v, _) => FractionallySizedBox(
                                  widthFactor: v,
                                  child: Container(color: brand.cardAction),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                    if (bottom != null) ...[const SizedBox(height: 14), bottom!],
                    if (actionLabel != null && onAction != null) ...[const SizedBox(height: 14), GradientButton(label: actionLabel!, onPressed: onAction, colors: [brand.cardAction])],
                  ],
                ),
              ).animateIn(2),
            ],
          ],
        ),
      ),
    );
  }
}

/// Round button for a tab header's top-right corner (bell, shortcuts).
ButtonStyle heroIconButtonStyle(BuildContext context) => IconButton.styleFrom(
  foregroundColor: onInkSurface(context),
  backgroundColor: inkSurface(context),
  fixedSize: const Size(48, 48),
  shape: CircleBorder(side: Theme.of(context).brightness == Brightness.dark ? BorderSide.none : BorderSide(color: AppTheme.ink.withValues(alpha: .07))),
);

/// A round ink icon button for a tab header's top-right corner.
class HeroAction extends StatelessWidget {
  const HeroAction({super.key, required this.icon, required this.tooltip, required this.onPressed});
  final IconData icon;
  final String tooltip;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(right: 8),
    child: IconButton(style: heroIconButtonStyle(context), tooltip: tooltip, onPressed: onPressed, icon: Icon(icon, size: 20)),
  );
}

/// A role's dashboard header: full-width Aurora with the greeting and the
/// user's first name, the page name, its action buttons and stat chips.
class GreetingHero extends ConsumerWidget {
  const GreetingHero({super.key, required this.page, this.actions = const [], this.scrollActions = false, this.stat, this.statLabel, this.bottom, this.overlap, this.kicker, this.progress, this.actionLabel, this.onAction});

  /// The dashboard's name, shown beside the greeting ("Good morning · Operations").
  final String page;
  final List<Widget> actions;
  final bool scrollActions;
  final num? stat;
  final String? statLabel;
  final Widget? bottom;
  final Widget? overlap;
  final String? kicker;
  final double? progress;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final first = session.user?['firstName'] as String? ?? '';
    return AuroraHero(
      caption: '${greeting(tr)} · $page',
      title: first.isEmpty ? page : first,
      trailing: actions.isEmpty || scrollActions ? null : Row(mainAxisSize: MainAxisSize.min, children: actions),
      stat: stat,
      statLabel: statLabel,
      bottom: bottom,
      overlap: scrollActions && actions.isNotEmpty
          ? Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              SingleChildScrollView(
                key: const Key('header-actions'),
                scrollDirection: Axis.horizontal,
                primary: false,
                child: Row(children: actions),
              ),
              ?overlap,
            ])
          : overlap,
      kicker: kicker,
      progress: progress,
      actionLabel: actionLabel,
      onAction: onAction,
    );
  }
}

/// A dashboard list whose first child (an [AuroraHero]) runs edge to edge;
/// the rest get the usual side margins and room for the floating nav bar.
class AuroraListView extends StatelessWidget {
  const AuroraListView({super.key, required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => ListView(
    padding: const EdgeInsets.only(bottom: 120),
    children: [
      if (children.isNotEmpty) children.first,
      for (final c in children.skip(1)) Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: c),
    ],
  );
}

/// One stretch of a [MixBar].
class MixPart {
  const MixPart(this.label, this.value, this.color, {this.onTap});
  final String label;
  final num value;
  final Color color;
  final VoidCallback? onTap;
}

/// A card with one rounded bar split into coloured parts that grow in,
/// and a tappable legend underneath.
class MixBar extends StatelessWidget {
  const MixBar({super.key, required this.title, required this.parts, this.trailing});
  final String title;
  final List<MixPart> parts;
  final String? trailing;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final total = parts.fold<num>(0, (s, p) => s + p.value);
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: cardDecoration(context),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: headingStyle(14, weight: FontWeight.w700, color: scheme.onSurface),
                ),
              ),
              if (trailing != null)
                Text(
                  trailing!,
                  style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: scheme.onSurfaceVariant),
                ),
            ],
          ),
          const SizedBox(height: 14),
          ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: SizedBox(
              height: 14,
              child: total <= 0
                  ? ColoredBox(color: scheme.surfaceContainerHighest)
                  : TweenAnimationBuilder<double>(
                      tween: Tween(begin: 0, end: 1),
                      duration: 1100.ms,
                      curve: Curves.easeOutCubic,
                      builder: (_, t, _) => Row(
                        children: [
                          for (final p in parts)
                            if (p.value > 0)
                              Flexible(
                                flex: (p.value / total * 1000 * t).round().clamp(1, 1000),
                                child: Container(
                                  margin: const EdgeInsets.only(right: 2),
                                  decoration: BoxDecoration(gradient: LinearGradient(colors: [p.color, deepen(p.color, .08)])),
                                ),
                              ),
                          Flexible(flex: (1000 * (1 - t)).round(), child: const SizedBox.shrink()),
                        ],
                      ),
                    ),
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final p in parts)
                Pressable(
                  onTap: p.onTap,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                    decoration: BoxDecoration(color: p.color.withValues(alpha: .1), borderRadius: BorderRadius.circular(999)),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(color: p.color, shape: BoxShape.circle),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          '${fmtNum(p.value, decimals: 0)} ${p.label}',
                          style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: deepen(p.color, .06)),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Stat pill on the spotlight card.
class HeroStat extends StatelessWidget {
  const HeroStat({super.key, required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 7),
    decoration: BoxDecoration(color: BrandColors.of(context).onCard.withValues(alpha: .08), borderRadius: BorderRadius.circular(999)),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 14, color: BrandColors.of(context).onCard),
        const SizedBox(width: 6),
        Flexible(
          child: Text(
            text,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: BrandColors.of(context).onCard, fontWeight: FontWeight.w700, fontSize: 12.5),
          ),
        ),
      ],
    ),
  );
}

String greeting(Tr tr) {
  final h = DateTime.now().hour;
  if (h < 12) return tr('Good morning');
  if (h < 17) return tr('Good afternoon');
  return tr('Good evening');
}

/// Standard greeting header with the signed-in user's name.
class GreetingHeader extends ConsumerWidget {
  const GreetingHeader({super.key, this.bottom, this.trailing});
  final Widget? bottom;
  final Widget? trailing;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final session = ref.watch(sessionProvider);
    final first = session.user?['firstName'] as String? ?? '';
    final company = (session.user?['company'] as Map?)?['shortName'] as String? ?? (session.user?['company'] as Map?)?['name'] as String?;
    return HeroHeader(
      subtitle: '${greeting(tr)} · ${tr.code(session.role)}',
      title: first.isEmpty ? 'FleetOps' : first,
      trailing: company == null
          ? null
          : Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(color: BrandColors.of(context).onCard.withValues(alpha: .08), borderRadius: BorderRadius.circular(999)),
              child: Text(
                company,
                style: TextStyle(color: BrandColors.of(context).onCard, fontWeight: FontWeight.w700, fontSize: 12),
              ),
            ),
      bottom: bottom,
    );
  }
}

class SectionHeader extends StatelessWidget {
  const SectionHeader(this.title, {super.key, this.action, this.onAction, this.count});
  final String title;
  final String? action;
  final VoidCallback? onAction;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 22, 4, 10),
      child: Row(
        children: [
          Flexible(
            fit: action == null ? FlexFit.loose : FlexFit.tight,
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: headingStyle(15.5, weight: FontWeight.w700, color: scheme.onSurface),
            ),
          ),
          if (count != null) ...[
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
              decoration: BoxDecoration(color: BrandColors.of(context).card, borderRadius: BorderRadius.circular(999)),
              child: Text(
                '$count',
                style: TextStyle(color: BrandColors.of(context).onCard, fontWeight: FontWeight.w800, fontSize: 11.5),
              ),
            ),
          ],
          if (action != null)
            TextButton(
              onPressed: onAction,
              child: Text(
                action!,
                style: const TextStyle(decoration: TextDecoration.underline, fontWeight: FontWeight.w800),
              ),
            ),
        ],
      ),
    );
  }
}

/// Shimmering placeholders shown while a screen loads.
class SkeletonList extends StatelessWidget {
  const SkeletonList({super.key, this.count = 6, this.header = true});
  final int count;
  final bool header;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    Widget box(double h, {double? w, double r = 18}) => Container(
      height: h,
      width: w,
      decoration: BoxDecoration(color: scheme.surfaceContainerHighest.withValues(alpha: .7), borderRadius: BorderRadius.circular(r)),
    );
    return ListView(
      physics: const NeverScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      children: [
        if (header) ...[box(150, r: 26), const SizedBox(height: 16)],
        Row(
          children: [
            Expanded(child: box(110)),
            const SizedBox(width: 10),
            Expanded(child: box(110)),
          ],
        ),
        const SizedBox(height: 10),
        for (var i = 0; i < count; i++) ...[box(76), const SizedBox(height: 10)],
      ],
    ).animate(onPlay: (c) => c.repeat()).shimmer(duration: 1200.ms, color: scheme.surface.withValues(alpha: .6));
  }
}

/// Loading / error / data switch with pull-to-refresh, used by every tab.
///
/// With a [resource], data comes from the phone's saved copy first and pull
/// to refresh updates in the background; a status line shows how current the
/// data is and whether the last update failed.
class AsyncBody<T> extends ConsumerWidget {
  const AsyncBody({super.key, required this.value, required this.onRefresh, required this.builder, this.skeletonHeader = true, this.resource, this.provider, this.immersive = false});
  final AsyncValue<T> value;
  final Future<void> Function() onRefresh;
  final Widget Function(T data) builder;
  final bool skeletonHeader;
  final Resource? resource;
  final ProviderOrFamily? provider;

  /// The content draws its own full-bleed header (an [AuroraHero]): the
  /// status line floats over it below the system bar instead of above it.
  final bool immersive;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    Future<void> refresh() {
      if (resource != null && provider != null) return refreshResource(ref, resource!, provider!);
      // A pull asks the server to skip its dashboard cache (`?fresh=1`).
      ref.read(apiProvider).forceFresh();
      return onRefresh();
    }

    final body = value.when(
      skipLoadingOnRefresh: true,
      loading: () => immersive ? SafeArea(bottom: false, child: SkeletonList(header: skeletonHeader)) : SkeletonList(header: skeletonHeader),
      error: (e, _) => RefreshIndicator(
        onRefresh: refresh,
        child: ListView(
          children: [
            SizedBox(
              height: 420,
              child: ErrorView(message: e.toString(), onRetry: refresh),
            ),
          ],
        ),
      ),
      data: (data) => RefreshIndicator(onRefresh: refresh, child: builder(data)),
    );
    if (resource == null) return body;
    if (immersive) {
      return Stack(
        children: [
          Positioned.fill(child: body),
          Positioned(
            left: 0,
            right: 0,
            top: 0,
            child: SafeArea(
              bottom: false,
              child: ResourceStatusLine(resource: resource!, onRetry: refresh),
            ),
          ),
        ],
      );
    }
    return Column(
      children: [
        ResourceStatusLine(resource: resource!, onRetry: refresh),
        Expanded(child: body),
      ],
    );
  }
}

/// Thin progress bar while updating, "Updated 3 min ago", or why the last
/// update failed (with the saved data still shown underneath).
class ResourceStatusLine extends ConsumerWidget {
  const ResourceStatusLine({super.key, required this.resource, required this.onRetry, this.onHero = false});
  final Resource resource;
  final Future<void> Function() onRetry;

  /// Drawn over an Aurora header: white progress and text.
  final bool onHero;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tr = ref.watch(trProvider);
    final status = resourceStatus(resource);
    return ListenableBuilder(
      listenable: status,
      builder: (context, _) {
        final scheme = Theme.of(context).colorScheme;
        return AnimatedSize(
          duration: 220.ms,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SizedBox(
                height: 3,
                child: status.refreshing
                    ? LinearProgressIndicator(minHeight: 3, color: onHero ? Colors.white : null, backgroundColor: (onHero ? Colors.white : scheme.primary).withValues(alpha: .15))
                    : null,
              ),
              if (status.error != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
                  child: AlertStrip(
                    tone: AlertTone.warning,
                    icon: Iconsax.cloud_cross,
                    message: '${tr("Couldn't update")}${status.updatedAt == null ? '' : ' · ${tr('showing data from')} ${fmtAgo(status.updatedAt)}'}',
                    action: TextButton(onPressed: onRetry, child: Text(tr('Retry'))),
                  ),
                )
              else if (status.updatedAt != null && !status.refreshing && DateTime.now().difference(status.updatedAt!) > const Duration(minutes: 2))
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    '${tr('Updated')} ${fmtAgo(status.updatedAt)} · ${tr('pull down to refresh')}',
                    style: TextStyle(fontSize: 11.5, color: onHero ? Colors.white.withValues(alpha: .8) : scheme.onSurfaceVariant),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }
}

class SearchField extends StatefulWidget {
  const SearchField({super.key, required this.hint, required this.onChanged, this.controller});
  final String hint;
  final ValueChanged<String> onChanged;
  final TextEditingController? controller;

  @override
  State<SearchField> createState() => _SearchFieldState();
}

class _SearchFieldState extends State<SearchField> {
  late final TextEditingController _controller = widget.controller ?? TextEditingController();
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _focus.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    if (widget.controller == null) _controller.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final focused = _focus.hasFocus;
    final dark = scheme.brightness == Brightness.dark;
    return AnimatedContainer(
      duration: 220.ms,
      curve: Curves.easeOut,
      decoration: BoxDecoration(
        color: dark ? scheme.surfaceContainerHigh : scheme.surface,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: focused ? scheme.onSurface : Colors.transparent, width: 1.5),
      ),
      child: TextField(
        controller: _controller,
        focusNode: _focus,
        onChanged: (v) {
          setState(() {});
          widget.onChanged(v);
        },
        textInputAction: TextInputAction.search,
        decoration: InputDecoration(
          hintText: widget.hint,
          filled: false,
          border: InputBorder.none,
          enabledBorder: InputBorder.none,
          focusedBorder: InputBorder.none,
          prefixIcon: Padding(
            padding: const EdgeInsets.only(left: 6),
            child: Icon(Iconsax.search_normal_1, size: 20, color: scheme.onSurface),
          ),
          suffixIcon: _controller.text.isEmpty
              ? null
              : IconButton(
                  icon: const Icon(Iconsax.close_circle, size: 20),
                  color: scheme.outline,
                  onPressed: () {
                    _controller.clear();
                    setState(() {});
                    widget.onChanged('');
                  },
                ).animate().scaleXY(begin: .6, end: 1, duration: 200.ms, curve: Curves.easeOutBack),
          isDense: true,
          contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 17),
        ),
      ),
    );
  }
}

/// Horizontally scrolling filter pills with an animated selection.
class FilterPills<T> extends StatelessWidget {
  const FilterPills({super.key, required this.options, required this.value, required this.label, required this.onChanged, this.counts});
  final List<T> options;
  final T value;
  final String Function(T) label;
  final ValueChanged<T> onChanged;
  final Map<T, int>? counts;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final brand = BrandColors.of(context);
    final dark = scheme.brightness == Brightness.dark;
    final idle = dark ? scheme.surfaceContainer : scheme.surface;
    // Selected: ink with white text (accent with ink text in dark mode).
    final on = brand.accent;
    const onText = AppTheme.ink;
    return SizedBox(
      height: 46,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        clipBehavior: Clip.none,
        padding: const EdgeInsets.only(bottom: 4),
        itemCount: options.length,
        separatorBuilder: (_, _) => const SizedBox(width: 8),
        itemBuilder: (_, i) {
          final o = options[i];
          final selected = o == value;
          final count = counts?[o];
          return Pressable(
            onTap: () => onChanged(o),
            child: AnimatedContainer(
              duration: 300.ms,
              curve: Curves.easeOutCubic,
              padding: EdgeInsets.only(left: 14, right: count == null ? 14 : 6),
              alignment: Alignment.center,
              decoration: BoxDecoration(color: selected ? on : idle, borderRadius: BorderRadius.circular(999)),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    label(o),
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: selected ? onText : scheme.onSurfaceVariant),
                  ),
                  if (count != null)
                    AnimatedContainer(
                      duration: 300.ms,
                      margin: const EdgeInsets.only(left: 8),
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      constraints: const BoxConstraints(minWidth: 26),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(color: selected ? onText.withValues(alpha: .16) : scheme.onSurface.withValues(alpha: .07), borderRadius: BorderRadius.circular(999)),
                      child: Text(
                        '$count',
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: selected ? onText : scheme.onSurface),
                      ),
                    ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

/// List row card: leading icon circle, title/subtitle, trailing widget.
/// A card that only navigates (trailing arrow, no footer) is tinted with a
/// pastel of its colour and carries a black icon circle, like a bento tile.
class TileCard extends StatelessWidget {
  const TileCard({super.key, required this.title, this.subtitle, this.icon, this.iconColor, this.trailing, this.onTap, this.footer});
  final String title;
  final String? subtitle;
  final IconData? icon;
  final Color? iconColor;
  final Widget? trailing;
  final VoidCallback? onTap;
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final dark = scheme.brightness == Brightness.dark;
    final color = iconColor ?? scheme.onSurface;
    final pastel = icon != null && trailing != null && footer == null;
    final background = pastel ? (dark ? Color.alphaBlend(color.withValues(alpha: .18), scheme.surface) : Color.lerp(color, Colors.white, .8)!) : scheme.surface;
    return Pressable(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(24)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                if (icon != null) ...[
                  Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: pastel ? inkSurface(context) : color.withValues(alpha: dark ? .2 : .13),
                    ),
                    child: Icon(icon, color: pastel ? onInkSurface(context) : (dark ? color : deepen(color, .04)), size: 20),
                  ),
                  const SizedBox(width: 12),
                ],
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15, color: scheme.onSurface),
                      ),
                      if (subtitle != null) ...[
                        const SizedBox(height: 2),
                        Text(
                          subtitle!,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(color: pastel && !dark ? const Color(0xFF2E2D2A) : scheme.onSurfaceVariant, fontSize: 13, fontWeight: FontWeight.w500),
                        ),
                      ],
                    ],
                  ),
                ),
                if (trailing != null) ...[
                  const SizedBox(width: 8),
                  IconTheme.merge(
                    data: IconThemeData(color: scheme.onSurface),
                    child: trailing!,
                  ),
                ],
              ],
            ),
            if (footer != null) ...[const SizedBox(height: 12), footer!],
          ],
        ),
      ),
    );
  }
}

/// Approve / reject pair with its own busy state, used by every inbox.
class DecisionButtons extends ConsumerStatefulWidget {
  const DecisionButtons({super.key, required this.onApprove, this.onReject, this.approveLabel, this.rejectLabel, this.askReason = true});
  final Future<void> Function() onApprove;
  final Future<void> Function(String reason)? onReject;
  final String? approveLabel;
  final String? rejectLabel;
  final bool askReason;

  @override
  ConsumerState<DecisionButtons> createState() => _DecisionButtonsState();
}

class _DecisionButtonsState extends ConsumerState<DecisionButtons> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
      HapticFeedback.mediumImpact();
    } catch (e) {
      if (mounted) showMessage(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reject() async {
    final tr = ref.read(trProvider);
    var reason = '';
    if (widget.askReason) {
      final r = await askText(context, title: tr('Reason'), confirm: widget.rejectLabel ?? tr('Reject'));
      if (r == null || r.trim().isEmpty) return;
      reason = r.trim();
    }
    await _run(() => widget.onReject!(reason));
  }

  @override
  Widget build(BuildContext context) {
    final tr = ref.watch(trProvider);
    final scheme = Theme.of(context).colorScheme;
    if (_busy) {
      return const SizedBox(
        height: 48,
        child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.5))),
      );
    }
    return Row(
      children: [
        if (widget.onReject != null) ...[
          Expanded(
            child: OutlinedButton.icon(
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 46),
                foregroundColor: scheme.error,
                side: BorderSide(color: scheme.error.withValues(alpha: .4)),
              ),
              onPressed: _reject,
              icon: const Icon(Iconsax.close_circle, size: 18),
              label: Text(widget.rejectLabel ?? tr('Reject')),
            ),
          ),
          const SizedBox(width: 10),
        ],
        Expanded(
          child: FilledButton.icon(
            style: FilledButton.styleFrom(minimumSize: const Size(0, 46), backgroundColor: const Color(0xFF16A34A)),
            onPressed: () => _run(widget.onApprove),
            icon: const Icon(Iconsax.tick_circle, size: 18),
            label: Text(widget.approveLabel ?? tr('Approve')),
          ),
        ),
      ],
    );
  }
}

Future<String?> askText(BuildContext context, {required String title, required String confirm, String? initial, bool number = false}) {
  final controller = TextEditingController(text: initial);
  return showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: controller,
        autofocus: true,
        minLines: number ? 1 : 2,
        maxLines: number ? 1 : 4,
        keyboardType: number ? const TextInputType.numberWithOptions(decimal: true) : TextInputType.multiline,
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('✕')),
        FilledButton(onPressed: () => Navigator.pop(ctx, controller.text), child: Text(confirm)),
      ],
    ),
  );
}

/// Small coloured label, e.g. a severity or an overdue marker.
class Tag extends StatelessWidget {
  const Tag(this.text, {super.key, required this.color, this.icon});
  final String text;
  final Color color;
  final IconData? icon;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
    decoration: BoxDecoration(
      color: color.withValues(alpha: .11),
      borderRadius: BorderRadius.circular(20),
      border: Border.all(color: color.withValues(alpha: .18)),
    ),
    child: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (icon != null) ...[Icon(icon, size: 13, color: color), const SizedBox(width: 4)],
        // A long location or date shortens instead of overflowing its row.
        Flexible(
          child: Text(
            text,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 12),
          ),
        ),
      ],
    ),
  );
}

/// The call to action: an accent pill with an ink label and an arrow that
/// nudges forward now and then.
class GradientButton extends StatelessWidget {
  const GradientButton({super.key, required this.label, required this.onPressed, this.icon = Iconsax.arrow_right_1, this.colors, this.height = 50});
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;

  /// First colour replaces the accent, e.g. green for "Approve".
  final List<Color>? colors;
  final double height;

  @override
  Widget build(BuildContext context) {
    final fill = colors?.first ?? BrandColors.of(context).accent;
    final ink = fill.computeLuminance() > .4 ? AppTheme.ink : Colors.white;
    return Semantics(
      button: true,
      enabled: onPressed != null,
      child: Pressable(
        onTap: onPressed,
        child: AnimatedOpacity(
          duration: 200.ms,
          opacity: onPressed == null ? .5 : 1,
          child: Container(
            height: height,
            padding: const EdgeInsets.symmetric(horizontal: 20),
            decoration: BoxDecoration(color: fill, borderRadius: BorderRadius.circular(999)),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: ink, fontSize: 15, fontWeight: FontWeight.w800),
                  ),
                ),
                if (icon != null) ...[
                  const SizedBox(width: 8),
                  Icon(icon, color: ink, size: 18).animate(onPlay: (c) => c.repeat(reverse: true)).moveX(begin: 0, end: 4, duration: 800.ms, delay: 1200.ms, curve: Curves.easeInOut),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// A truck registration as a plate block (yellow plate in light mode): prefix over letters
/// ("T101" / "EPN"). One typed without spaces is split before its letter
/// suffix; one already spaced is split at its last space.
class PlateChip extends StatelessWidget {
  const PlateChip(this.registration, {super.key});
  final String registration;

  static String format(String raw) {
    final upper = raw.trim().toUpperCase();
    final m = RegExp(r'^([A-Z]+\d+)([A-Z]+)$').firstMatch(upper);
    return m == null ? upper : '${m.group(1)} ${m.group(2)}';
  }

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    final text = format(registration);
    final cut = text.lastIndexOf(' ');
    final lines = cut <= 0 ? [text] : [text.substring(0, cut), text.substring(cut + 1)];
    // Screen readers hear the whole registration, not two fragments.
    return Semantics(
      label: text,
      excludeSemantics: true,
      child: Container(
        constraints: const BoxConstraints(minWidth: 52, minHeight: 48),
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 7),
        decoration: BoxDecoration(
          color: dark ? AppTheme.darkInk : const Color(0xFFFFE680),
          borderRadius: BorderRadius.circular(14),
          border: dark ? null : Border.all(color: const Color(0xFFE8C94A), width: 1.2),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [for (final l in lines) Text(l, maxLines: 1, style: headingStyle(11.5, color: dark ? Colors.white : AppTheme.ink, height: 1.15, letterSpacing: .2))],
        ),
      ),
    );
  }
}
