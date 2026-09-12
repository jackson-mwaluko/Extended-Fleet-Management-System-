// Bilingual (English / Kiswahili) label catalogue for the Fleet module.
// System values are stable internal codes; only the DISPLAYED label is translated.
// Shared with the frontend (imported by the i18n provider) so codes never drift.

export const LANGUAGES = [
  { code: 'en', label: 'English', nativeLabel: 'English' },
  { code: 'sw', label: 'Swahili', nativeLabel: 'Kiswahili' },
];
export const DEFAULT_LANGUAGE = 'en';
export const DRIVER_DEFAULT_LANGUAGE = 'sw'; // drivers default to Kiswahili

// Trip statuses (internal code → { en, sw }).
export const TRIP_STATUS_LABELS = {
  DRAFT: { en: 'Draft', sw: 'Rasimu' },
  AWAITING_APPROVAL: { en: 'Awaiting Approval', sw: 'Inasubiri Idhini' },
  OFFERED_TO_DRIVER: { en: 'Offered to Driver', sw: 'Imetolewa kwa Dereva' },
  ASSIGNED: { en: 'Assigned', sw: 'Imetolewa' },
  ACCEPTED: { en: 'Accepted', sw: 'Imekubaliwa' },
  DECLINED: { en: 'Declined', sw: 'Imekataliwa' },
  PRE_TRIP_INSPECTION: { en: 'Pre-Trip Inspection', sw: 'Ukaguzi wa Awali' },
  READY_FOR_LOADING: { en: 'Ready for Loading', sw: 'Tayari Kupakia' },
  LOADING: { en: 'Loading', sw: 'Inapakia' },
  LOADED: { en: 'Loaded', sw: 'Imepakiwa' },
  DEPARTED: { en: 'Departed', sw: 'Imeondoka' },
  IN_TRANSIT: { en: 'In Transit', sw: 'Safarini' },
  DELAYED: { en: 'Delayed', sw: 'Imechelewa' },
  AT_BORDER: { en: 'At Border', sw: 'Mpakani' },
  ARRIVED: { en: 'Arrived', sw: 'Imefika' },
  OFFLOADING: { en: 'Offloading', sw: 'Inapakuliwa' },
  DELIVERED: { en: 'Delivered', sw: 'Imewasilishwa' },
  RETURN_JOURNEY: { en: 'Return Journey', sw: 'Safari ya Kurudi' },
  COMPLETED: { en: 'Completed', sw: 'Imekamilika' },
  CANCELLED: { en: 'Cancelled', sw: 'Imefutwa' },
  SUSPENDED: { en: 'Suspended', sw: 'Imesitishwa' },
};

// UI strings used across the driver/fleet screens.
export const UI = {
  'fleet.nav.dashboard': { en: 'Dashboard', sw: 'Dashibodi' },
  'fleet.nav.trips': { en: 'Trips', sw: 'Safari' },
  'fleet.nav.fuel': { en: 'Fuel', sw: 'Mafuta' },
  'fleet.action.viewTrip': { en: 'View Trip', sw: 'Angalia Safari' },
  'fleet.action.startJourney': { en: 'Start Journey', sw: 'Anza Safari' },
  'fleet.action.dailyUpdate': { en: 'Daily Update', sw: 'Taarifa ya Siku' },
  'fleet.action.recordFuel': { en: 'Record Fuel', sw: 'Rekodi Mafuta' },
  'fleet.action.reportIncident': { en: 'Report Incident', sw: 'Ripoti Tukio' },
  'fleet.action.reportFine': { en: 'Report Fine', sw: 'Ripoti Faini' },
  'fleet.action.recordArrival': { en: 'Record Arrival', sw: 'Rekodi Kuwasili' },
  'fleet.action.submitPod': { en: 'Submit Proof of Delivery', sw: 'Wasilisha Uthibitisho wa Utoaji' },
  'fleet.action.accept': { en: 'Accept', sw: 'Kubali' },
  'fleet.action.decline': { en: 'Decline', sw: 'Kataa' },
  'fleet.action.save': { en: 'Save', sw: 'Hifadhi' },
  'fleet.action.cancel': { en: 'Cancel', sw: 'Ghairi' },
  'fleet.label.truck': { en: 'Truck', sw: 'Lori' },
  'fleet.label.trailer': { en: 'Trailer', sw: 'Trela' },
  'fleet.label.coordinator': { en: 'Transport Coordinator', sw: 'Mratibu wa Usafiri' },
  'fleet.label.client': { en: 'Client', sw: 'Mteja' },
  'fleet.label.cargo': { en: 'Cargo', sw: 'Mzigo' },
  'fleet.label.origin': { en: 'Origin', sw: 'Chanzo' },
  'fleet.label.destination': { en: 'Destination', sw: 'Marudio' },
  'fleet.label.plannedFuel': { en: 'Planned Fuel', sw: 'Mafuta Yaliyopangwa' },
  'fleet.label.fuelReceived': { en: 'Fuel Received', sw: 'Mafuta Yaliyopokelewa' },
  'fleet.label.fuelRemaining': { en: 'Fuel Remaining', sw: 'Mafuta Yaliyobaki' },
  'fleet.label.nextRefuel': { en: 'Next Refuelling Point', sw: 'Kituo Kijacho cha Mafuta' },
  'fleet.label.odometer': { en: 'Odometer', sw: 'Kipima-mwendo' },
  'fleet.label.location': { en: 'Current Location', sw: 'Mahali Ulipo' },
  'fleet.msg.saved': { en: 'Saved successfully', sw: 'Imehifadhiwa kikamilifu' },
  'fleet.msg.offlineSaved': { en: 'Saved offline — will sync when back online', sw: 'Imehifadhiwa nje ya mtandao — itasawazishwa mtandao ukirudi' },
  'fleet.msg.required': { en: 'This field is required', sw: 'Sehemu hii inahitajika' },
  'fleet.msg.confirmSubmit': { en: 'Are you sure you want to submit?', sw: 'Una uhakika unataka kuwasilisha?' },
  'fleet.msg.declineReason': { en: 'Please provide a reason for declining', sw: 'Tafadhali toa sababu ya kukataa' },
  'fleet.msg.error': { en: 'Something went wrong. Please try again.', sw: 'Hitilafu imetokea. Tafadhali jaribu tena.' },
};

// Daily update statuses (spec §3) — internal code → { en, sw }.
export const DAILY_UPDATE_STATUS_LABELS = {
  PREPARING_DEPARTURE: { en: 'Preparing for departure', sw: 'Kujiandaa kuondoka' },
  LOADING: { en: 'Loading', sw: 'Inapakia' },
  STARTED_JOURNEY: { en: 'Started journey', sw: 'Safari imeanza' },
  AT_CHECKPOINT: { en: 'At checkpoint', sw: 'Kituo cha ukaguzi' },
  AT_REFUELLING: { en: 'At refuelling point', sw: 'Kituo cha mafuta' },
  DELAYED: { en: 'Delayed', sw: 'Imechelewa' },
  BREAKDOWN: { en: 'Breakdown', sw: 'Hitilafu ya gari' },
  WAITING_CLIENT: { en: 'Waiting for client', sw: 'Inamsubiri mteja' },
  ARRIVED: { en: 'Arrived at destination', sw: 'Imefika marudio' },
  OFFLOADING: { en: 'Offloading', sw: 'Inapakuliwa' },
  DELIVERY_COMPLETED: { en: 'Delivery completed', sw: 'Utoaji umekamilika' },
  RETURNING: { en: 'Returning', sw: 'Inarudi' },
  TRIP_COMPLETED: { en: 'Trip completed', sw: 'Safari imekamilika' },
};

export function translate(dict, key, lang = DEFAULT_LANGUAGE) {
  const entry = dict[key];
  if (!entry) return key;
  return entry[lang] || entry[DEFAULT_LANGUAGE] || key;
}

// Resolve a user's effective language: explicit valid preference → driver
// default (Kiswahili) → system default. Pure so it is unit-testable.
export function effectiveLanguage(user) {
  if (user?.preferredLanguage && LANGUAGES.some((l) => l.code === user.preferredLanguage)) return user.preferredLanguage;
  const isDriver = user?.role === 'DRIVER' || (user?.accountType === 'EMPLOYEE' && user?.staffType === 'DRIVER');
  return isDriver ? DRIVER_DEFAULT_LANGUAGE : DEFAULT_LANGUAGE;
}

export function tripStatusLabel(code, lang = DEFAULT_LANGUAGE) {
  return translate(TRIP_STATUS_LABELS, code, lang);
}

export default { LANGUAGES, DEFAULT_LANGUAGE, DRIVER_DEFAULT_LANGUAGE, TRIP_STATUS_LABELS, DAILY_UPDATE_STATUS_LABELS, UI, translate, effectiveLanguage, tripStatusLabel };
