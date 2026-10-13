/// Null-safe readers over the backend's loosely typed JSON. The API returns
/// Prisma rows directly (Decimals arrive as strings, dates as ISO strings), so
/// screens read through these helpers instead of casting by hand.
typedef Json = Map<String, dynamic>;

extension JsonRead on Json {
  Json? obj(String key) {
    final v = this[key];
    return v is Map ? v.cast<String, dynamic>() : null;
  }

  List<Json> list(String key) {
    final v = this[key];
    if (v is! List) return const [];
    return v.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList();
  }

  String? str(String key) {
    final v = this[key];
    if (v == null) return null;
    final s = v.toString();
    return s.isEmpty ? null : s;
  }

  double? number(String key) {
    final v = this[key];
    if (v is num) return v.toDouble();
    if (v is String) return double.tryParse(v);
    return null;
  }

  bool flag(String key) => this[key] == true;

  DateTime? date(String key) {
    final v = this[key];
    return v is String ? DateTime.tryParse(v)?.toLocal() : null;
  }
}

Json asJson(dynamic value) => value is Map ? value.cast<String, dynamic>() : <String, dynamic>{};

List<Json> asJsonList(dynamic value) =>
    value is List ? value.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : <Json>[];
