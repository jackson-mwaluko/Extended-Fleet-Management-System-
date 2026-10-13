import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Light / dark / follow the phone, remembered on this device.
class ThemeModeNotifier extends Notifier<ThemeMode> {
  static const _key = 'fleetops.themeMode';

  @override
  ThemeMode build() => ThemeMode.system;

  Future<void> restore() async {
    final saved = (await SharedPreferences.getInstance()).getString(_key);
    state = ThemeMode.values.firstWhere((m) => m.name == saved, orElse: () => ThemeMode.system);
  }

  Future<void> set(ThemeMode mode) async {
    state = mode;
    await (await SharedPreferences.getInstance()).setString(_key, mode.name);
  }
}

final themeModeProvider = NotifierProvider<ThemeModeNotifier, ThemeMode>(ThemeModeNotifier.new);

/// A named primary + secondary pair offered in the colour picker.
class Palette {
  const Palette(this.name, this.primary, this.secondary);
  final String name;
  final Color primary;
  final Color secondary;
}

const palettePresets = <Palette>[
  Palette('Ocean', Color(0xFF2547D0), Color(0xFF0F2A7A)),
  Palette('Teal', Color(0xFF0D9488), Color(0xFF115E59)),
  Palette('Forest', Color(0xFF15803D), Color(0xFF14532D)),
  Palette('Sunset', Color(0xFFEA580C), Color(0xFFB91C1C)),
  Palette('Royal', Color(0xFF7C3AED), Color(0xFF4338CA)),
  Palette('Crimson', Color(0xFFBE123C), Color(0xFF7F1D1D)),
  Palette('Indigo', Color(0xFF4F46E5), Color(0xFF0EA5E9)),
  Palette('Graphite', Color(0xFF334155), Color(0xFF0F172A)),
  Palette('Amber', Color(0xFFB45309), Color(0xFF78350F)),
  Palette('Lagoon', Color(0xFF0369A1), Color(0xFF0D9488)),
];

/// Extra single colours for building a custom pair.
const paletteSwatches = <Color>[
  Color(0xFF1D4ED8), Color(0xFF2563EB), Color(0xFF0284C7), Color(0xFF0891B2), Color(0xFF0D9488), Color(0xFF059669),
  Color(0xFF16A34A), Color(0xFF65A30D), Color(0xFFCA8A04), Color(0xFFD97706), Color(0xFFEA580C), Color(0xFFDC2626),
  Color(0xFFE11D48), Color(0xFFDB2777), Color(0xFFC026D3), Color(0xFF9333EA), Color(0xFF7C3AED), Color(0xFF4F46E5),
  Color(0xFF475569), Color(0xFF1F2937), Color(0xFF0F172A), Color(0xFF7F1D1D), Color(0xFF14532D), Color(0xFF1E3A8A),
];

/// A named card colour offered on the Colours screen: pale ones carry dark
/// text, dark ones white text (the theme decides automatically).
class CardColour {
  const CardColour(this.name, this.color);
  final String name;
  final Color color;
}

const cardColourPresets = <CardColour>[
  CardColour('Lime', Color(0xFFE4F5B8)),
  CardColour('Sky', Color(0xFFD6ECFA)),
  CardColour('Mint', Color(0xFFD3F2E2)),
  CardColour('Peach', Color(0xFFFFE1CC)),
  CardColour('Lavender', Color(0xFFE6E0FA)),
  CardColour('Rose', Color(0xFFFADCE4)),
  CardColour('Sand', Color(0xFFF2E6CC)),
  CardColour('Cloud', Color(0xFFFFFFFF)),
  CardColour('Navy', Color(0xFF1E2B4A)),
  CardColour('Forest', Color(0xFF17362A)),
  CardColour('Ink', Color(0xFF111111)),
];

/// Company colours (default) or the user's own pair, remembered per user on this phone.
class PaletteChoice {
  const PaletteChoice({this.primary, this.secondary, this.card});
  final Color? primary;
  final Color? secondary;

  /// The spotlight / highlighted card colour; null = the default pale lime.
  final Color? card;
  bool get useCompany => primary == null;
}

class PaletteNotifier extends Notifier<PaletteChoice> {
  String? _userId;

  @override
  PaletteChoice build() => const PaletteChoice();

  String get _key => 'fleetops.palette.${_userId ?? '-'}';
  String get _cardKey => 'fleetops.card.${_userId ?? '-'}';

  /// Loads the saved choice for the signed-in user (called on sign-in).
  Future<void> restore(String? userId) async {
    _userId = userId;
    final prefs = await SharedPreferences.getInstance();
    final parts = prefs.getString(_key)?.split('|');
    final card = int.tryParse(prefs.getString(_cardKey) ?? '', radix: 16);
    state = parts == null || parts.length != 2
        ? PaletteChoice(card: card == null ? null : Color(card))
        : PaletteChoice(primary: Color(int.parse(parts[0], radix: 16)), secondary: Color(int.parse(parts[1], radix: 16)), card: card == null ? null : Color(card));
  }

  Future<void> setCustom(Color primary, Color secondary) async {
    state = PaletteChoice(primary: primary, secondary: secondary, card: state.card);
    await (await SharedPreferences.getInstance()).setString(_key, '${primary.toARGB32().toRadixString(16)}|${secondary.toARGB32().toRadixString(16)}');
  }

  Future<void> useCompany() async {
    state = PaletteChoice(card: state.card);
    await (await SharedPreferences.getInstance()).remove(_key);
  }

  /// The card colour on its own; null goes back to the default.
  Future<void> setCard(Color? card) async {
    state = PaletteChoice(primary: state.primary, secondary: state.secondary, card: card);
    final prefs = await SharedPreferences.getInstance();
    if (card == null) {
      await prefs.remove(_cardKey);
    } else {
      await prefs.setString(_cardKey, card.toARGB32().toRadixString(16));
    }
  }
}

final paletteProvider = NotifierProvider<PaletteNotifier, PaletteChoice>(PaletteNotifier.new);
