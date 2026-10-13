import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// FleetOps mobile theme ("Bento Bold"): a warm off-white ground, near-black
/// ink surfaces and one bright accent, Unbounded for headings and big
/// numbers, Manrope for reading. Large type and touch targets: drivers use
/// the app in a cab, often one-handed and in bright sunlight; managers glance
/// at it between meetings.
class AppTheme {
  /// The default accent (lime) when neither the user nor the company set one.
  static const fallbackSeed = Color(0xFFC6F432);
  static const ink = Color(0xFF111111);
  static const ground = Color(0xFFEFEEE9);
  static const darkGround = Color(0xFF0E0E0C);
  static const darkInk = Color(0xFF2C2C29);

  /// The default card colour (C3 · Soft): a pale lime that pairs with the
  /// lime accent. Users can pick their own on the Colours screen.
  static const defaultCard = Color(0xFFE4F5B8);

  static Color? parseHex(String? hex) {
    if (hex == null) return null;
    final clean = hex.replaceAll('#', '').trim();
    if (clean.length != 6) return null;
    final value = int.tryParse(clean, radix: 16);
    return value == null ? null : Color(0xFF000000 | value);
  }

  /// The gradient partner for a brand colour with no second colour set.
  static Color companion(Color primary) {
    final hsl = HSLColor.fromColor(primary);
    return hsl.withHue((hsl.hue + 38) % 360).withSaturation((hsl.saturation + .1).clamp(0, 1)).toColor();
  }

  /// White text must stay legible on coloured swatches: darken colours that
  /// are too light (contrast ratio with white < 3).
  static Color readable(Color c) {
    var hsl = HSLColor.fromColor(c);
    double contrast(Color x) => 1.05 / (x.computeLuminance() + 0.05);
    var guard = 0;
    while (contrast(hsl.toColor()) < 3 && hsl.lightness > 0.05 && guard++ < 40) {
      hsl = hsl.withLightness((hsl.lightness - 0.03).clamp(0, 1));
    }
    return hsl.toColor();
  }

  /// The accent carries ink-black text, so lift it until that reads well
  /// (contrast ratio with #111 ≥ 7). Lime stays lime; a navy brand turns sky.
  static Color bright(Color c) {
    var hsl = HSLColor.fromColor(c);
    double contrast(Color x) => (x.computeLuminance() + 0.05) / (ink.computeLuminance() + 0.05);
    var guard = 0;
    while (contrast(hsl.toColor()) < 7 && hsl.lightness < .95 && guard++ < 40) {
      hsl = hsl.withLightness((hsl.lightness + 0.03).clamp(0, 1));
    }
    return hsl.toColor();
  }

  /// [primary] becomes the accent; [secondary] is kept for the brand pair;
  /// [card] fills the spotlight and highlighted cards.
  static ThemeData light(Color primary, Color secondary, {Color? card}) {
    final accent = bright(primary);
    final scheme = ColorScheme.fromSeed(seedColor: accent, surface: Colors.white).copyWith(
      primary: ink,
      onPrimary: Colors.white,
      secondary: accent,
      onSecondary: ink,
      surface: Colors.white,
      onSurface: ink,
      onSurfaceVariant: const Color(0xFF55534D),
      surfaceContainer: Colors.white,
      surfaceContainerHigh: const Color(0xFFF7F6F2),
      surfaceContainerHighest: const Color(0xFFE4E2DB),
      outline: const Color(0xFF8A877E),
      outlineVariant: const Color(0xFFD6D3CA),
    );
    return _build(scheme, ground, brand(primary, secondary, card: card));
  }

  static ThemeData dark(Color primary, Color secondary, {Color? card}) {
    final accent = bright(primary);
    final scheme = ColorScheme.fromSeed(seedColor: accent, brightness: Brightness.dark).copyWith(
      primary: accent,
      onPrimary: ink,
      secondary: accent,
      onSecondary: ink,
      surface: const Color(0xFF1A1A18),
      onSurface: const Color(0xFFF2F1EC),
      onSurfaceVariant: const Color(0xFFB9B7AE),
      surfaceContainer: const Color(0xFF1A1A18),
      surfaceContainerHigh: const Color(0xFF232320),
      surfaceContainerHighest: darkInk,
      outline: const Color(0xFF7E7C74),
      outlineVariant: const Color(0xFF3A3A36),
    );
    return _build(scheme, darkGround, brand(primary, secondary, dark: true, card: card));
  }

  /// Ink in light mode (text and icons); the accent in dark mode, where
  /// black would vanish. In dark mode a pale card colour becomes a tinted
  /// charcoal so it does not glare; a dark one is used as it is.
  static BrandColors brand(Color primary, Color secondary, {bool dark = false, Color? card}) {
    final accent = bright(primary);
    final chosen = card ?? defaultCard;
    final surface = !dark || chosen.computeLuminance() < .2 ? chosen : Color.alphaBlend(chosen.withValues(alpha: .16), const Color(0xFF232320));
    return BrandColors(primary: dark ? accent : ink, secondary: dark ? deepen(accent, .18) : const Color(0xFF2A2A28), accent: accent, card: surface);
  }

  static ThemeData _build(ColorScheme scheme, Color background, BrandColors brand) {
    final dark = scheme.brightness == Brightness.dark;
    const pill = StadiumBorder();
    final base = ThemeData(useMaterial3: true, colorScheme: scheme, brightness: scheme.brightness);
    // Manrope for reading, Unbounded for headings and big numbers.
    final body = GoogleFonts.manropeTextTheme(base.textTheme).apply(bodyColor: scheme.onSurface, displayColor: scheme.onSurface);
    TextStyle? display(TextStyle? s) => s == null ? null : GoogleFonts.unbounded(textStyle: s, fontWeight: FontWeight.w700, letterSpacing: -.5);
    final text = body.copyWith(
      displayLarge: display(body.displayLarge),
      displayMedium: display(body.displayMedium),
      displaySmall: display(body.displaySmall),
      headlineLarge: display(body.headlineLarge),
      headlineMedium: display(body.headlineMedium),
      headlineSmall: display(body.headlineSmall),
      titleLarge: display(body.titleLarge),
    );
    return base.copyWith(
      extensions: [brand],
      textTheme: text,
      scaffoldBackgroundColor: background,
      appBarTheme: AppBarTheme(
        backgroundColor: background,
        surfaceTintColor: Colors.transparent,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: GoogleFonts.unbounded(fontSize: 20, fontWeight: FontWeight.w800, letterSpacing: -.6, color: scheme.onSurface),
      ),
      cardTheme: CardThemeData(
        elevation: 0,
        margin: EdgeInsets.zero,
        color: scheme.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      ),
      filledButtonTheme: FilledButtonThemeData(
        // Accent pills with ink text: no black buttons.
        style: FilledButton.styleFrom(
          minimumSize: const Size(64, 54),
          shape: pill,
          backgroundColor: brand.accent,
          foregroundColor: ink,
          textStyle: text.titleSmall?.copyWith(fontSize: 15.5, fontWeight: FontWeight.w800),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: const Size(64, 50),
          shape: pill,
          foregroundColor: scheme.onSurface,
          side: BorderSide(color: scheme.onSurface.withValues(alpha: .18)),
          textStyle: text.titleSmall?.copyWith(fontWeight: FontWeight.w700),
        ),
      ),
      textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: scheme.onSurface, textStyle: text.labelLarge?.copyWith(fontWeight: FontWeight.w800))),
      floatingActionButtonTheme: FloatingActionButtonThemeData(backgroundColor: brand.accent, foregroundColor: ink, shape: const StadiumBorder(), elevation: 0),
      progressIndicatorTheme: ProgressIndicatorThemeData(color: dark ? brand.accent : ink, linearTrackColor: scheme.surfaceContainerHighest),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: dark ? scheme.surfaceContainerHigh : Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(18), borderSide: BorderSide.none),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(18), borderSide: BorderSide.none),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(18), borderSide: BorderSide(color: scheme.onSurface, width: 1.6)),
        contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          minimumSize: const WidgetStatePropertyAll(Size(0, 48)),
          shape: const WidgetStatePropertyAll(pill),
          side: WidgetStatePropertyAll(BorderSide(color: scheme.outlineVariant)),
          backgroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? brand.accent : scheme.surface),
          foregroundColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? ink : scheme.onSurfaceVariant),
          iconColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? ink : scheme.onSurfaceVariant),
          textStyle: WidgetStatePropertyAll(text.labelLarge?.copyWith(fontWeight: FontWeight.w800)),
        ),
      ),
      switchTheme: SwitchThemeData(
        trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? brand.accent : null),
        thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? ink : null),
      ),
      chipTheme: ChipThemeData(shape: const StadiumBorder(), side: BorderSide.none),
      bottomSheetTheme: BottomSheetThemeData(backgroundColor: scheme.surface, showDragHandle: true, shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(30)))),
      dialogTheme: DialogThemeData(backgroundColor: scheme.surface, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28))),
      snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, backgroundColor: ink, contentTextStyle: text.bodyMedium?.copyWith(color: Colors.white, fontWeight: FontWeight.w600), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18))),
      dividerTheme: DividerThemeData(color: scheme.outlineVariant.withValues(alpha: .7)),
    );
  }
}

/// The app's colours beyond the Material scheme: [primary]/[secondary] for
/// ink surfaces and icons (accent in dark mode), and the bright [accent]
/// that carries ink text: active nav pill, call-to-action buttons, the
/// spotlight number.
class BrandColors extends ThemeExtension<BrandColors> {
  const BrandColors({required this.primary, required this.secondary, this.accent = AppTheme.fallbackSeed, this.card = AppTheme.defaultCard});
  final Color primary;
  final Color secondary;
  final Color accent;

  /// Fills the spotlight, greeting and highlighted cards (user's choice).
  final Color card;

  bool get cardIsLight => card.computeLuminance() > .4;

  /// Text and icons on [card]: ink on a pale card, white on a dark one.
  Color get onCard => cardIsLight ? AppTheme.ink : Colors.white;

  /// The big number on [card]: ink on a pale card, the accent on a dark one.
  Color get cardNumber => cardIsLight ? AppTheme.ink : accent;

  /// The one strong button on [card]: an ink pill on a pale card, an accent
  /// pill on a dark one.
  Color get cardAction => cardIsLight ? AppTheme.ink : accent;

  static BrandColors of(BuildContext context) {
    final ext = Theme.of(context).extension<BrandColors>();
    if (ext != null) return ext;
    final scheme = Theme.of(context).colorScheme;
    return BrandColors(primary: scheme.primary, secondary: scheme.primary, accent: scheme.secondary);
  }

  Color get tertiary => secondary;

  LinearGradient get gradient => LinearGradient(colors: [primary, secondary], begin: Alignment.topLeft, end: Alignment.bottomRight);
  LinearGradient get buttonGradient => gradient;

  @override
  BrandColors copyWith({Color? primary, Color? secondary, Color? accent, Color? card}) =>
      BrandColors(primary: primary ?? this.primary, secondary: secondary ?? this.secondary, accent: accent ?? this.accent, card: card ?? this.card);

  @override
  BrandColors lerp(BrandColors? other, double t) => other == null
      ? this
      : BrandColors(
          primary: Color.lerp(primary, other.primary, t)!,
          secondary: Color.lerp(secondary, other.secondary, t)!,
          accent: Color.lerp(accent, other.accent, t)!,
          card: Color.lerp(card, other.card, t)!,
        );
}

/// A raised surface for small round buttons and icon circles: white in
/// light mode (C3 · Soft has no black blocks), charcoal in dark mode.
Color inkSurface(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? AppTheme.darkInk : Colors.white;

/// Text and icons on [inkSurface].
Color onInkSurface(BuildContext context) => Theme.of(context).brightness == Brightness.dark ? Colors.white : AppTheme.ink;

/// Unbounded, the Bento display face, for titles and big numbers. It runs
/// wide, so sizes here are a notch smaller than a regular sans would use.
TextStyle headingStyle(double size, {FontWeight weight = FontWeight.w800, Color? color, double? height, double letterSpacing = -.5}) =>
    GoogleFonts.unbounded(fontSize: size, fontWeight: weight, color: color, height: height, letterSpacing: letterSpacing);

/// A deeper shade of [c], for the dark end of icon gradients.
Color deepen(Color c, [double amount = .12]) {
  final hsl = HSLColor.fromColor(c);
  return hsl.withLightness((hsl.lightness - amount).clamp(0, 1)).toColor();
}

/// Bento is flat: cards sit on the ground without shadows.
List<BoxShadow> softShadow(BuildContext context, {Color? tint, double strength = 1}) => const [];

/// The standard card: a white (charcoal in dark mode) rounded block, no
/// border unless one is asked for.
BoxDecoration cardDecoration(BuildContext context, {Color? tint, Color? borderColor, double radius = 24}) {
  final scheme = Theme.of(context).colorScheme;
  return BoxDecoration(
    color: scheme.surface,
    borderRadius: BorderRadius.circular(radius),
    border: borderColor == null ? null : Border.all(color: borderColor, width: 1.4),
  );
}

/// Lets every list be pulled to refresh even when its content is shorter
/// than the screen (the reason dashboards could not be refreshed before).
class AppScrollBehavior extends MaterialScrollBehavior {
  const AppScrollBehavior();

  @override
  ScrollPhysics getScrollPhysics(BuildContext context) => AlwaysScrollableScrollPhysics(parent: super.getScrollPhysics(context));
}

/// Status â†’ colour, matching the web app's status colour groups.
Color statusColor(BuildContext context, String? status) {
  final s = Theme.of(context).colorScheme;
  switch (status) {
    case 'DELIVERED':
    case 'COMPLETED':
    case 'CLOSED':
    case 'APPROVED':
    case 'ISSUED':
    case 'FULFILLED':
    case 'READY':
    case 'AVAILABLE':
    case 'PAID':
    case 'RELEASED':
    case 'VERIFIED':
    case 'RESOLVED':
    case 'ACCEPTED':
    case 'ON_TRACK':
      return const Color(0xFF16A34A);
    case 'DELAYED':
    case 'AT_BORDER':
    case 'WARNING':
    case 'PENDING':
    case 'REQUESTED':
    case 'SUBMITTED':
    case 'OFFERED_TO_DRIVER':
    case 'AWAITING_APPROVAL':
    case 'INSPECTION_PENDING':
    case 'UNDER_MAINTENANCE':
    case 'PENDING_REVIEW':
    case 'OPEN':
    case 'IN_PROGRESS':
    case 'REPORTED':
      return const Color(0xFFD97706);
    case 'CANCELLED':
    case 'DECLINED':
    case 'REJECTED':
    case 'BREAKDOWN':
    case 'ACCIDENT':
    case 'SUSPENDED':
    case 'OUT_OF_SERVICE':
    case 'OVERSTAY':
    case 'CRITICAL_OVERSTAY':
    case 'CRITICAL':
    case 'OVERDUE':
      return s.error;
    default:
      return s.primary;
  }
}

/// Fixed accent palette for KPI tiles and charts (stable across brands).
class Accents {
  static const blue = Color(0xFF2563EB);
  static const green = Color(0xFF16A34A);
  static const amber = Color(0xFFD97706);
  static const red = Color(0xFFDC2626);
  static const violet = Color(0xFF7C3AED);
  static const teal = Color(0xFF0D9488);
  static const slate = Color(0xFF475569);
  static const all = [blue, teal, violet, amber, green, red, slate];
}
