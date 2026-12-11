// GPS helpers shared by the clock-in window (the server checks the same rule).

/** Metres between two GPS points (haversine). */
export function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1); const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** The nearest location (preferring one the point is inside): { location, distance, inside } or null. */
export function nearestLocation(locations, lat, lng) {
  let best = null;
  for (const l of locations || []) {
    if (l.gpsLat == null || l.gpsLng == null) continue;
    const d = distanceMeters(lat, lng, Number(l.gpsLat), Number(l.gpsLng));
    const inside = d <= Number(l.radiusMeters || 0);
    if (!best || (inside && !best.inside) || (inside === best.inside && d < best.distance)) best = { location: l, distance: d, inside };
  }
  return best;
}

export const formatDistance = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

/** The browser's position as a promise: { lat, lng, accuracy }. */
export function currentPosition({ timeout = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser cannot share its location.')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1
        ? 'Location is blocked. Allow location for this site in your browser settings, then try again.'
        : 'Your location could not be found. Turn on location and try again.')),
      { enableHighAccuracy: true, timeout, maximumAge: 0 },
    );
  });
}

/** Good enough to clock in by GPS (the server uses the same limit). */
export const MAX_ACCURACY_M = 150;

/**
 * The most precise position the device gives within `maxWait` ms: phones often
 * start rough and sharpen over a few seconds, so keep watching and keep the best.
 * Resolves early once a reading is within `target` metres.
 */
export function bestPosition({ target = 30, maxWait = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This browser cannot share its location.')); return; }
    let best = null;
    let id = null;
    const finish = () => {
      if (id != null) navigator.geolocation.clearWatch(id);
      clearTimeout(timer);
      if (best) resolve(best); else reject(new Error('Your location could not be found. Turn on location and try again.'));
    };
    let timer = setTimeout(finish, maxWait);
    let rough = false;
    id = navigator.geolocation.watchPosition(
      (p) => {
        const fix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
        if (!best || fix.accuracy < best.accuracy) best = fix;
        if (fix.accuracy <= target) { finish(); return; }
        // Kilometres out means no GPS at all (a computer guessing from its connection): it will not sharpen, so do not keep the person waiting.
        if (fix.accuracy > 2000 && !rough) { rough = true; clearTimeout(timer); timer = setTimeout(finish, 2000); }
      },
      (e) => {
        if (e.code === 1) {
          clearTimeout(timer);
          if (id != null) navigator.geolocation.clearWatch(id);
          reject(new Error('Location is blocked. Allow location for this site in your browser settings, then try again.'));
        }
      },
      { enableHighAccuracy: true, timeout: maxWait, maximumAge: 0 },
    );
  });
}
