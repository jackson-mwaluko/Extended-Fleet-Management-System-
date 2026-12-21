/*
 * Where the browser is while FleetOps is in use, for the activity log.
 *
 * Started on the sign-in page and for a restored session (never on public
 * pages). Read once, then every few minutes while the tab is visible — never
 * in the background — and sent with every API call as
 *   X-Geo: "lat,lng,accuracyMetres,ageSeconds"
 * or, without a fix, X-Geo-Status: pending | denied | unavailable | unsupported.
 * Nothing is ever blocked for want of a location.
 */
const EVERY_MS = 5 * 60 * 1000;

// permission: the browser's own answer for this site (granted | prompt | denied), when it says.
const state = { fix: null, status: 'pending', permission: null, started: false, timer: null, reading: false, version: 0 };
const listeners = new Set();
function changed() { state.version += 1; listeners.forEach((fn) => { try { fn(); } catch { /* a listener never breaks reading */ } }); }

function read() {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;
  if (!geo) { state.status = 'unsupported'; changed(); return; }
  if (state.reading) return;
  state.reading = true;
  geo.getCurrentPosition(
    (p) => {
      state.reading = false;
      state.fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: p.timestamp || Date.now() };
      state.status = 'ok';
      changed();
    },
    (err) => {
      state.reading = false;
      // 1 = PERMISSION_DENIED; keep an earlier fix for other failures.
      if (err?.code === 1) { state.fix = null; state.status = 'denied'; } else if (!state.fix) state.status = 'unavailable';
      changed();
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: EVERY_MS },
  );
}

function schedule() {
  if (typeof document === 'undefined') return;
  clearInterval(state.timer);
  state.timer = document.visibilityState === 'hidden' ? null : setInterval(read, EVERY_MS);
}

/** Starts reading the location (the browser asks the person once). Safe to call repeatedly. */
export function startSessionLocation() {
  if (state.started) return;
  state.started = true;
  read();
  schedule();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') read();
      schedule();
    });
  }
  // A permission granted or withdrawn later in the browser's settings applies at once.
  navigator.permissions?.query?.({ name: 'geolocation' }).then((p) => {
    state.permission = p.state; changed();
    p.onchange = () => {
      state.permission = p.state;
      if (p.state === 'denied') { state.fix = null; state.status = 'denied'; changed(); } else read();
    };
  }).catch(() => {});
}

/** Ask again (from a button): the browser shows its prompt when it still may. */
export function requestSessionLocation() {
  state.started = true;
  state.reading = false;
  if (state.status !== 'ok') state.status = 'pending';
  changed();
  read();
}

/** Subscribe to changes (for React's useSyncExternalStore). Returns the unsubscribe. */
export function subscribeSessionLocation(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The current location state: { status, permission, hasFix, secure, version }. */
export function sessionLocationState() {
  return {
    status: state.status,
    permission: state.permission,
    hasFix: !!state.fix,
    secure: typeof window === 'undefined' ? true : window.isSecureContext !== false,
    version: state.version,
  };
}

/** The location headers for an API call. */
export function geoHeaders(now = Date.now()) {
  const f = state.fix;
  if (!f) return { 'X-Geo-Status': state.status === 'ok' ? 'pending' : state.status };
  const age = Math.max(0, Math.round((now - f.at) / 1000));
  return { 'X-Geo': `${f.lat.toFixed(6)},${f.lng.toFixed(6)},${Math.round(f.accuracy || 0)},${age}` };
}

/** For the tests. */
export function resetSessionLocation() {
  clearInterval(state.timer);
  Object.assign(state, { fix: null, status: 'pending', permission: null, started: false, timer: null, reading: false, version: 0 });
}
