const GOOGLE_BASE = 'https://maps.googleapis.com/maps/api';

function getKey() {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key || !String(key).trim()) {
    return null;
  }
  return String(key).trim();
}

async function fetchJson(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error_message || res.statusText || 'Google API error');
    err.status = res.status;
    err.details = data;
    throw err;
  }
  const st = data.status;
  if (st && st !== 'OK' && st !== 'ZERO_RESULTS') {
    const err = new Error(data.error_message || st || 'Google API status error');
    err.details = data;
    throw err;
  }
  return data;
}

/**
 * @param {string} address
 * @returns {Promise<{ results: object[], status: string }>}
 */
async function geocodeAddress(address) {
  const key = getKey();
  if (!key) {
    const err = new Error('GOOGLE_MAPS_API_KEY не налаштовано на сервері');
    err.code = 'NO_API_KEY';
    throw err;
  }
  const q = encodeURIComponent(String(address).trim());
  const url = `${GOOGLE_BASE}/geocode/json?address=${q}&key=${key}`;
  return fetchJson(url);
}

/**
 * @param {{ lat: number, lng: number }} origin
 * @param {{ lat: number, lng: number }} destination
 * @param {{ lat: number, lng: number }[]} [waypoints]
 * @param {{ departureTime?: 'now' | number, traffic?: boolean }} [opts]
 */
async function directions(origin, destination, waypoints = [], opts = {}) {
  const key = getKey();
  if (!key) {
    const err = new Error('GOOGLE_MAPS_API_KEY не налаштовано на сервері');
    err.code = 'NO_API_KEY';
    throw err;
  }
  const o = `${origin.lat},${origin.lng}`;
  const d = `${destination.lat},${destination.lng}`;
  let wp = '';
  if (waypoints.length > 0) {
    const parts = waypoints.map((p) => `${p.lat},${p.lng}`).join('|');
    wp = `&waypoints=${encodeURIComponent(parts)}`;
  }
  let dep = '';
  if (opts.departureTime === 'now' || typeof opts.departureTime === 'number') {
    dep = `&departure_time=${opts.departureTime === 'now' ? 'now' : opts.departureTime}&traffic_model=best_guess`;
  }
  const url = `${GOOGLE_BASE}/directions/json?origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}${wp}${dep}&key=${key}`;
  return fetchJson(url);
}

/**
 * @param {{ lat: number, lng: number }[]} origins
 * @param {{ lat: number, lng: number }[]} destinations
 */
async function distanceMatrix(origins, destinations) {
  const key = getKey();
  if (!key) {
    const err = new Error('GOOGLE_MAPS_API_KEY не налаштовано на сервері');
    err.code = 'NO_API_KEY';
    throw err;
  }
  const o = origins.map((p) => `${p.lat},${p.lng}`).join('|');
  const d = destinations.map((p) => `${p.lat},${p.lng}`).join('|');
  const url = `${GOOGLE_BASE}/distancematrix/json?origins=${encodeURIComponent(o)}&destinations=${encodeURIComponent(d)}&key=${key}`;
  return fetchJson(url);
}

/**
 * Ближайшие АЗС (Places Nearby Search).
 * @param {{ lat: number, lng: number }} location
 * @param {number} [radiusM]
 * @returns {Promise<Array<{ name: string, lat: number, lng: number, vicinity?: string, place_id?: string }>>}
 */
async function nearbyGasStations(location, radiusM = 8000) {
  const key = getKey();
  if (!key) {
    const err = new Error('GOOGLE_MAPS_API_KEY не налаштовано на сервері');
    err.code = 'NO_API_KEY';
    throw err;
  }
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  const radius = Math.min(50000, Math.max(500, Number(radiusM) || 8000));
  const url =
    `${GOOGLE_BASE}/place/nearbysearch/json?` +
    `location=${encodeURIComponent(`${lat},${lng}`)}` +
    `&radius=${radius}` +
    `&type=gas_station` +
    `&key=${key}`;
  const data = await fetchJson(url);
  return (data.results || []).slice(0, 20).map((r) => ({
    name: r.name || 'АЗС',
    lat: r.geometry?.location?.lat,
    lng: r.geometry?.location?.lng,
    vicinity: r.vicinity || r.formatted_address || '',
    place_id: r.place_id,
    rating: r.rating ?? null,
  }));
}

function hasApiKey() {
  return Boolean(getKey());
}

module.exports = {
  geocodeAddress,
  directions,
  distanceMatrix,
  nearbyGasStations,
  hasApiKey,
};
