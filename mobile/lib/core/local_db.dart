import 'package:isar_community/isar.dart';
import 'package:path_provider/path_provider.dart';

part 'local_db.g.dart';

/// Last good response for a GET, so screens still show data with no signal.
@collection
class CachedResponse {
  Id id = Isar.autoIncrement;

  /// `userId|companyId|path?query` — scoped so users never see each other's data.
  @Index(unique: true, replace: true)
  late String key;

  /// Raw JSON of the envelope's `data`.
  late String body;
  late DateTime savedAt;
}

enum OutboxStatus { pending, failed }

/// A write made while offline (or that failed for lack of signal), replayed
/// in order once the phone reconnects.
@collection
class OutboxEntry {
  Id id = Isar.autoIncrement;

  @Index()
  late String userId;
  late String method;
  late String path;

  /// JSON request body.
  late String body;

  /// What the user did, shown in the sync queue ("Loaded · TRP-0012").
  late String label;

  /// Groups entries for UI overlays, e.g. `journey` updates for a trip.
  @Index()
  String? kind;
  @Index()
  String? refId;
  String? code;

  /// Photo saved on the phone, uploaded first; its storage key is written
  /// into [photoField] of the body before sending.
  String? photoPath;
  String? photoField;
  String? photoUploadPath;

  /// Company in focus when the entry was made (sent as X-Acting-Company).
  String? companyId;

  late DateTime createdAt;
  @enumerated
  OutboxStatus status = OutboxStatus.pending;
  int attempts = 0;
  String? lastError;
}

Future<Isar> openLocalDb() async {
  final dir = await getApplicationDocumentsDirectory();
  return Isar.open([CachedResponseSchema, OutboxEntrySchema], directory: dir.path, name: 'fleetops');
}
