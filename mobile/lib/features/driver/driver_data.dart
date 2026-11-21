import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/api_client.dart';
import '../../core/config.dart';
import '../../core/json.dart';
import '../../core/location.dart';
import '../../core/session.dart';
import '../../core/sync.dart';

/// Everything the driver home screen needs, assembled from the same three
/// calls the web Driver Workspace makes (DriverWorkspace.jsx `load`).
class DriverHome {
  DriverHome({required this.rich, required this.workspace, required this.pendingInspection});

  /// GET /fleet/me/my-truck — truck, trailer, active trip, readiness, history.
  final Json rich;

  /// GET /fleet/me/driver-workspace — coordinator, restrictions, workshop items.
  final Json workspace;

  /// GET /fleet/me/post-trip-inspection — set while the truck awaits a check.
  final Json? pendingInspection;

  Json? get vehicle => rich.obj('vehicle') ?? workspace.obj('vehicle');
  Json? get trailer => rich.obj('trailer');
  Json? get driver => rich.obj('driver') ?? workspace.obj('driver');
  Json? get trip => rich.obj('activeTrip') ?? _openWorkspaceTrip;
  Json? get coordinator => workspace.obj('coordinator');
  Json? get readiness => rich.obj('readiness');
  Json? get activeRestriction => workspace.obj('activeRestriction');
  /// SHEQ case holding the driver's truck from new trips, if any.
  Json? get truckSheqHold {
    for (final h in workspace.list('sheqHolds')) {
      if (h.str('heldVehicleId') != null) return h;
    }
    return null;
  }
  Json? get currentLocation => rich.obj('currentLocation');
  Json get fuel => trip?.obj('fuel') ?? workspace.obj('fuel') ?? const {};
  List<Json> get tripHistory => rich.list('tripHistory');
  List<Json> get odometerHistory => rich.list('odometerHistory');
  List<Json> get workshopRequests => workspace.list('workshopRequests');

  bool get driverBlocked =>
      activeRestriction != null ||
      const {'SUSPENDED', 'MEDICAL_RESTRICTION', 'LICENCE_EXPIRED', 'INACTIVE', 'TERMINATED'}.contains(driver?.str('opStatus'));

  /// The workspace endpoint falls back to the driver's latest trip of any
  /// status; only treat it as current while it is still open.
  Json? get _openWorkspaceTrip {
    final t = workspace.obj('trip');
    if (t == null) return null;
    return const {'COMPLETED', 'CLOSED', 'CANCELLED', 'DECLINED'}.contains(t.str('status')) ? null : t;
  }
}

class DriverRepository {
  DriverRepository(this.api, this.sync);
  final ApiClient api;
  final SyncService sync;

  Future<DriverHome> loadHome() async {
    final results = await Future.wait<dynamic>([
      api.get('/fleet/me/my-truck', timeout: const Duration(seconds: 90)),
      api.get('/fleet/me/driver-workspace').catchError((_) => <String, dynamic>{}),
      api.get('/fleet/me/post-trip-inspection').catchError((_) => null),
    ]);
    return DriverHome(
      rich: _json(results[0]) ?? {},
      workspace: _json(results[1]) ?? {},
      pendingInspection: _json(results[2]),
    );
  }

  Future<Json> tripDetail(String tripId) async => _json(await api.get('/fleet/trips/$tripId')) ?? {};

  Future<List<Json>> tripUpdates(String tripId) async => _list(await api.get('/fleet/trips/$tripId/updates'));

  Future<void> respondOffer(String offerId, {required bool accept, String? reason}) =>
      api.post('/fleet/trips/offers/$offerId/respond', {'accept': accept, 'reason': ?reason});

  /// Records a journey stage or road event. GPS and the time the driver
  /// tapped are attached, so an update queued offline keeps its real time.
  Future<SubmitResult> postJourneyUpdate(String tripId, String status, {Map<String, dynamic> extra = const {}, XFile? proofOfDelivery, XFile? document, String? label}) async {
    final gps = await gpsPayload();
    return sync.submit(
      path: '/fleet/trips/$tripId/updates',
      body: {'status': status, 'source': AppConfig.updateSource, 'recordedAt': DateTime.now().toUtc().toIso8601String(), ...gps, ...extra},
      label: label ?? status,
      kind: 'journey',
      refId: tripId,
      code: status,
      // POD at delivery; otherwise a loading / offloading document.
      photo: proofOfDelivery ?? document,
      photoField: proofOfDelivery != null ? 'proofOfDeliveryKey' : document != null ? 'documentKey' : null,
    );
  }

  Future<SubmitResult> explainDelay(String tripId, {required String reason, required String explanation}) => sync.submit(
        path: '/fleet/trips/$tripId/overstay-explanation',
        body: {'reason': reason, 'explanation': explanation},
        label: 'Delay explanation',
        kind: 'delay',
        refId: tripId,
      );

  Future<SubmitResult> recordOdometer(String vehicleId, {required double odometer, String? note, String? tripId}) => sync.submit(
        path: '/fleet/vehicles/$vehicleId/odometer',
        body: {'odometer': odometer, 'note': ?note, 'tripId': ?tripId},
        label: 'Mileage ${odometer.round()} km',
        kind: 'odometer',
        refId: vehicleId,
      );

  Future<List<Json>> fuelRequests() async => _list(await api.get('/fleet/fuel/requests'));

  Future<SubmitResult> requestFuel(Map<String, dynamic> body) async {
    final gps = await gpsPayload();
    return sync.submit(path: '/fleet/fuel/requests', body: {...gps, ...body}, label: 'Fuel request ${body['requestedLitres'] ?? ''} L', kind: 'fuel');
  }

  /// Ongoing / return / additional mileage claim for the active trip; goes
  /// straight to the approval queue (`submit: true`).
  Future<SubmitResult> requestMileage(Map<String, dynamic> body) =>
      sync.submit(path: '/fleet/earnings', body: {...body, 'submit': true}, label: 'Mileage · ${body['kind'] ?? ''}', kind: 'mileage', refId: body['tripId'] as String?);

  /// Trip expense (parking, weighbridge, toll, border fee…) with the receipt.
  Future<SubmitResult> submitExpense(Map<String, dynamic> body, {XFile? receipt}) => sync.submit(
        path: '/fleet/expenses',
        body: {...body, 'submit': true},
        label: 'Expense · ${body['category'] ?? ''}',
        kind: 'expense',
        refId: body['tripId'] as String?,
        photo: receipt,
        photoField: 'receiptKey',
      );

  /// A fine the driver received on the road, with a photo of the ticket.
  Future<SubmitResult> recordFine(Map<String, dynamic> body, {XFile? ticket}) => sync.submit(
        path: '/fleet/fines',
        body: body,
        label: 'Fine · ${body['category'] ?? ''}',
        kind: 'fine',
        refId: body['tripId'] as String?,
        photo: ticket,
        photoField: 'attachments[]',
        photoUploadPath: '/fleet/uploads/fine-evidence',
      );

  Future<SubmitResult> requestRoadAssistance(Map<String, dynamic> body) =>
      sync.submit(path: '/fleet/roadpatrol/assistance', body: body, label: 'Road assistance · ${body['assistanceType']}', kind: 'assistance');

  Future<List<Json>> workshopCatalog() async => _list(await api.get('/fleet/workshop/catalog', query: {'available': 1}));

  Future<SubmitResult> requestWorkshopItem(Map<String, dynamic> body) =>
      sync.submit(path: '/fleet/workshop/stock-requests', body: body, label: 'Workshop item request', kind: 'workshop-item');

  /// Online result (with any auto-created job card) or null when queued.
  Future<Json?> submitPostTripInspection(String inspectionId, List<Map<String, dynamic>> items, String notes) async {
    final body = {'inspectionId': inspectionId, 'notes': notes, 'items': items};
    if (sync.pending.isEmpty) {
      try {
        return _json(await api.post('/fleet/me/post-trip-inspection', body)) ?? {};
      } on ApiException catch (e) {
        if (!e.isNetwork) rethrow;
      }
    }
    await sync.submit(path: '/fleet/me/post-trip-inspection', body: body, label: 'Post-trip truck check', kind: 'inspection', refId: inspectionId);
    return null;
  }

  Future<SubmitResult> updateProfile(Map<String, dynamic> body) =>
      sync.submit(method: 'PATCH', path: '/fleet/me/driver-operational-profile', body: body, label: 'Profile update', kind: 'profile');

  static Json? _json(dynamic value) => value is Map ? value.cast<String, dynamic>() : null;
  static List<Json> _list(dynamic value) =>
      value is List ? value.whereType<Map>().map((e) => e.cast<String, dynamic>()).toList() : const [];
}

final driverRepositoryProvider = Provider<DriverRepository>((ref) => DriverRepository(ref.watch(apiProvider), ref.watch(syncProvider)));

final driverHomeProvider = FutureProvider.autoDispose<DriverHome>((ref) => ref.watch(driverRepositoryProvider).loadHome());

/// Trip detail is fetched only while an offer is waiting, to find its id.
final tripDetailProvider = FutureProvider.autoDispose.family<Json, String>(
  (ref, tripId) => ref.watch(driverRepositoryProvider).tripDetail(tripId),
);

final tripUpdatesProvider = FutureProvider.autoDispose.family<List<Json>, String>(
  (ref, tripId) => ref.watch(driverRepositoryProvider).tripUpdates(tripId),
);
