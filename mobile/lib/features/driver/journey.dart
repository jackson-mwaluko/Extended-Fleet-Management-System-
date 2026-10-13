import 'package:flutter/material.dart';
import 'package:iconsax_flutter/iconsax_flutter.dart';

import '../../core/json.dart';

/// One tap-able step of the driver's journey. Codes are TripDailyUpdate
/// statuses; the backend (dailyUpdateController.js) moves the trip forward
/// from each one and rejects any step that goes backward.
class JourneyStage {
  const JourneyStage(this.code, this.label, this.icon, {this.hint});
  final String code;
  final String label;
  final IconData icon;
  final String? hint;
}

const journeyStages = <JourneyStage>[
  JourneyStage('LOADING', 'Loading', Iconsax.box, hint: 'Confirm loading progress and truck condition.'),
  JourneyStage('LOADED', 'Loaded', Iconsax.weight, hint: 'Enter the loaded tonnes before marking the truck loaded'),
  JourneyStage('STARTED_JOURNEY', 'Start Journey', Iconsax.truck_fast, hint: 'Start the journey and keep location/mileage updates current.'),
  JourneyStage('BORDER_ARRIVAL', 'At Border', Iconsax.flag, hint: 'Record border progress and any delay immediately.'),
  JourneyStage('BORDER_EXIT', 'Exit Border', Iconsax.flag_2, hint: 'Continue the journey and submit a daily update at key stops.'),
  JourneyStage('ARRIVED_OFFLOADING_SITE', 'At Offloading', Iconsax.location, hint: 'Confirm arrival/offloading and prepare POD.'),
  JourneyStage('OFFLOADING', 'Offloading', Iconsax.box_remove, hint: 'Enter the actual offloaded tonnes'),
  JourneyStage('DELIVERY_COMPLETED', 'Delivered', Iconsax.tick_square, hint: 'Upload POD and complete the delivery update.'),
  JourneyStage('TRIP_COMPLETED', 'Close trip', Iconsax.verify),
];

int stageIndexOf(String code) => journeyStages.indexWhere((s) => s.code == code);

/// Index of the last completed stage, or -1 before loading has started.
///
/// Trip.status cannot tell "just departed" from "past the border" (both are
/// IN_TRANSIT), so the border-exit timestamp decides, exactly as the web
/// workspace does.
int currentStageIndex(Json? trip) {
  if (trip == null) return -1;
  final status = trip.str('status') ?? '';
  final milestones = trip.obj('milestones') ?? const {};
  final pastBorder = milestones['borderExitAt'] != null || trip['borderExitAt'] != null;
  switch (status) {
    case 'LOADING':
      return 0;
    case 'LOADED':
      return 1;
    case 'AT_BORDER':
      return 3;
    case 'IN_TRANSIT':
    case 'DEPARTED':
    case 'DELAYED':
      return pastBorder ? 4 : 2;
    case 'ARRIVED':
      return 5;
    case 'OFFLOADING':
      return 6;
    case 'DELIVERED':
      return 7;
    case 'RETURN_JOURNEY':
      return milestones['offloadingEndAt'] != null ? 7 : (pastBorder ? 4 : 2);
    case 'COMPLETED':
    case 'CLOSED':
      return journeyStages.length - 1;
    default:
      return -1;
  }
}

/// Side events a driver can report at any point; they never move the stage.
class RoadEvent {
  const RoadEvent(this.code, this.label, this.icon, {this.danger = false});
  final String code;
  final String label;
  final IconData icon;
  final bool danger;
}

const roadEvents = <RoadEvent>[
  RoadEvent('AT_CHECKPOINT', 'At checkpoint', Iconsax.security_user),
  RoadEvent('AT_REFUELLING', 'At refuelling', Iconsax.gas_station),
  RoadEvent('WAITING_CLIENT', 'Waiting for client', Iconsax.timer),
  RoadEvent('DELAYED', 'Delayed', Iconsax.clock, danger: true),
  RoadEvent('BREAKDOWN', 'Breakdown', Iconsax.danger, danger: true),
];

/// Statuses where the driver can no longer post journey updates.
const closedTripStatuses = {'COMPLETED', 'CLOSED', 'CANCELLED', 'DECLINED'};

/// Statuses before loading, where the journey has not started yet.
const preLoadingStatuses = {'OFFERED_TO_DRIVER', 'ACCEPTED', 'PRE_TRIP_INSPECTION', 'READY_FOR_LOADING', 'ASSIGNED', 'DRAFT', 'AWAITING_APPROVAL'};

const delayReasons = [
  'BORDER_DELAY', 'TRAFFIC', 'MECHANICAL_BREAKDOWN', 'TYRE_FAILURE', 'ACCIDENT',
  'POLICE_AUTHORITY', 'FUEL_ISSUE', 'DRIVER_ILLNESS', 'WEATHER', 'ROAD_CLOSURE',
  'CARGO_ISSUE', 'CLIENT_DELAY', 'OFFLOADING_DELAY', 'DOCUMENTATION_DELAY',
  'CUSTOMS_DELAY', 'SECURITY_ISSUE', 'OTHER',
];
