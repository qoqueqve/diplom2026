/**
 * OpenRouteService Directions API (driving-hgv) — сегмент A→B с учётом массы/габаритов ТС.
 * Док: https://giscience.github.io/openrouteservice/api-reference/endpoints/directions/routing-options
 * Базовый URL (с 2026): https://api.heigit.org/openrouteservice/v2/...
 * Старый api.openrouteservice.org для новых ключей HeiGIT → 403.
 */

const ORS_BASE_HEIGIT = 'https://api.heigit.org/openrouteservice';

function getOrsBaseUrl() {
  const raw = String(process.env.OPENROUTESERVICE_BASE_URL || ORS_BASE_HEIGIT).trim().replace(/\/$/, '');
  if (!raw) return ORS_BASE_HEIGIT;
  if (raw.includes('api.openrouteservice.org')) {
    console.warn(
      '[ORS] OPENROUTESERVICE_BASE_URL указывает на устаревший api.openrouteservice.org — используем api.heigit.org/openrouteservice'
    );
    return ORS_BASE_HEIGIT;
  }
  if (raw === 'https://api.heigit.org') {
    return ORS_BASE_HEIGIT;
  }
  return raw;
}
const { orsGeometryToEncoded, orsGeometryToPoints, orsGeometryKind } = require('./polyline');

/**
 * HeiGIT-ключ — base64(JSON). На сайте часто с «=» в конце; при копировании в .env «=» теряется → 403.
 */
function normalizeOrsApiKey(raw) {
  let k = String(raw || '').trim();
  if (!k) return null;
  // Одно base64-поле (не JWT из трёх частей) — дополняем padding до длины кратной 4
  if (!k.includes('.') && /^eyJ/i.test(k)) {
    const pad = (4 - (k.length % 4)) % 4;
    if (pad > 0) k += '='.repeat(pad);
  }
  return k;
}

function getApiKey() {
  return normalizeOrsApiKey(process.env.OPENROUTESERVICE_API_KEY);
}

function hasApiKey() {
  return Boolean(getApiKey());
}

/** Безопасная подсказка для /api/health/ors — совпал ли ключ после пересоздания. */
function describeApiKey() {
  const k = getApiKey();
  if (!k) return { present: false };
  if (!k.includes('.')) {
    return { present: true, format: 'opaque', prefix: `${k.slice(0, 10)}…` };
  }
  try {
    const part = k.split('.')[0];
    const padded = part + '='.repeat((4 - (part.length % 4)) % 4);
    const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
    return {
      present: true,
      format: 'jwt',
      key_id: payload.id ?? null,
      org_id: payload.org ?? null,
    };
  } catch {
    return { present: true, format: 'jwt', parse_error: true };
  }
}

/**
 * @param {{ lng: number, lat: number }} origin
 * @param {{ lng: number, lat: number }} dest
 * @param {{
 *   grossWeightTons: number,
 *   lengthM?: number|null,
 *   widthM?: number|null,
 *   heightM?: number|null,
 *   axleloadTons?: number|null,
 *   hazmat?: boolean,
 *   vehicleType?: string,
 * }} vehicleOpts ORS restrictions.weight в тоннах — полная масса ТС с грузом
 */
function logOrsGeometry(label, geometry) {
  const kind = orsGeometryKind(geometry);
  const pts = orsGeometryToPoints(geometry);
  console.log(`[ORS] ${label}: geometry=${kind}, points=${pts.length}`);
}

function buildHgvOptions(vehicleOpts, { relaxed = false } = {}) {
  if (relaxed) {
    return { vehicle_type: vehicleOpts.vehicleType || 'goods' };
  }
  const restrictions = {};
  const w = Number(vehicleOpts.grossWeightTons);
  if (!Number.isNaN(w) && w > 0) restrictions.weight = Math.round(w * 100) / 100;
  if (vehicleOpts.heightM != null && !Number.isNaN(Number(vehicleOpts.heightM))) {
    restrictions.height = Math.round(Number(vehicleOpts.heightM) * 100) / 100;
  }
  if (vehicleOpts.widthM != null && !Number.isNaN(Number(vehicleOpts.widthM))) {
    restrictions.width = Math.round(Number(vehicleOpts.widthM) * 100) / 100;
  }
  if (vehicleOpts.lengthM != null && !Number.isNaN(Number(vehicleOpts.lengthM))) {
    restrictions.length = Math.round(Number(vehicleOpts.lengthM) * 100) / 100;
  }
  if (vehicleOpts.axleloadTons != null && !Number.isNaN(Number(vehicleOpts.axleloadTons))) {
    restrictions.axleload = Math.round(Number(vehicleOpts.axleloadTons) * 100) / 100;
  }
  if (vehicleOpts.hazmat === true) restrictions.hazmat = true;

  const options = { vehicle_type: vehicleOpts.vehicleType || 'goods' };
  if (Object.keys(restrictions).length > 0) {
    options.profile_params = { restrictions };
  }
  return options;
}

async function postDirections(profile, coordinates, options = null) {
  const key = getApiKey();
  if (!key) {
    const err = new Error('OPENROUTESERVICE_API_KEY не налаштовано');
    err.code = 'NO_ORS_KEY';
    throw err;
  }

  const body = {
    coordinates,
    preference: 'recommended',
    units: 'm',
    instructions: false,
    geometry: true,
  };
  if (options && Object.keys(options).length > 0) {
    body.options = options;
  }

  const url = `${getOrsBaseUrl()}/v2/directions/${profile}/json`;
  if (process.env.ORS_DEBUG === '1') {
    console.log('[ORS] POST', url, 'coords', coordinates.length);
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      data.error?.message ||
      (typeof data.error === 'string' ? data.error : null) ||
      data.message ||
      res.statusText ||
      'ORS request failed';
    const orsCode = data.error?.code;
    console.error('[ORS] HTTP', res.status, 'POST', url, msg, JSON.stringify(data).slice(0, 400));
    const err = new Error(msg);
    err.status = res.status;
    err.details = data;
    err.ors_code = orsCode;
    if (res.status === 403) err.code = 'ORS_FORBIDDEN';
    else if (res.status === 404 || orsCode === 2009) err.code = 'ORS_NO_ROUTE';
    else err.code = 'ORS_HTTP_ERROR';
    throw err;
  }

  const route0 = data.routes?.[0];
  if (!route0) {
    const err = new Error('ORS: пустой ответ routes');
    err.details = data;
    err.code = 'ORS_HTTP_ERROR';
    throw err;
  }

  return route0;
}

function routeResultFromOrs(route0, profileUsed) {
  return {
    distance_m: route0.summary?.distance ?? null,
    duration_s: route0.summary?.duration ?? null,
    geometry_encoded: orsGeometryToEncoded(route0.geometry) || null,
    bbox: route0.bbox,
    profile_used: profileUsed,
  };
}

/**
 * Сегмент с fallback: HGV с ограничениями → HGV без веса/габаритов → driving-car (линия на карте).
 */
async function directionsHgvSegment(origin, dest, vehicleOpts) {
  const coordinates = [
    [Number(origin.lng), Number(origin.lat)],
    [Number(dest.lng), Number(dest.lat)],
  ];

  const attempts = [
    { profile: 'driving-hgv', options: buildHgvOptions(vehicleOpts), label: 'driving-hgv' },
    { profile: 'driving-hgv', options: buildHgvOptions(vehicleOpts, { relaxed: true }), label: 'driving-hgv_relaxed' },
    { profile: 'driving-car', options: null, label: 'driving-car' },
  ];

  let lastErr;
  for (const { profile, options, label } of attempts) {
    try {
      const route0 = await postDirections(profile, coordinates, options);
      logOrsGeometry(`segment/${label}`, route0.geometry);
      if (label !== 'driving-hgv') {
        console.warn(`[ORS] сегмент построен профилем ${label} (HGV между точками недоступен)`);
      }
      return routeResultFromOrs(route0, label);
    } catch (e) {
      lastErr = e;
      if (e.code !== 'ORS_NO_ROUTE') throw e;
      console.warn(`[ORS] ${label}: маршрут не найден, пробуем следующий профиль…`);
    }
  }
  throw lastErr;
}

/**
 * Один маршрут по всем waypoints — для линии на карте.
 */
async function directionsHgvRoute(points, vehicleOpts) {
  if (!Array.isArray(points) || points.length < 2) {
    const err = new Error('Нужно минимум 2 точки');
    err.code = 'BAD_INPUT';
    throw err;
  }
  const coordinates = points.map((p) => [Number(p.lng), Number(p.lat)]);

  const attempts = [
    { profile: 'driving-hgv', options: buildHgvOptions(vehicleOpts), label: 'driving-hgv' },
    { profile: 'driving-hgv', options: buildHgvOptions(vehicleOpts, { relaxed: true }), label: 'driving-hgv_relaxed' },
    { profile: 'driving-car', options: null, label: 'driving-car' },
  ];

  let lastErr;
  for (const { profile, options, label } of attempts) {
    try {
      const route0 = await postDirections(profile, coordinates, options);
      logOrsGeometry(`route/${label}`, route0.geometry);
      if (label !== 'driving-hgv') {
        console.warn(`[ORS] обзорный маршрут: ${label}`);
      }
      return routeResultFromOrs(route0, label);
    } catch (e) {
      lastErr = e;
      if (e.code !== 'ORS_NO_ROUTE') throw e;
    }
  }
  throw lastErr;
}

/**
 * Привязать точки к ближайшей дороге (клик мимо проезжей части → snap на трассу).
 * @param {Array<[lng, lat]>} locations
 * @param {string} [profile] driving-hgv | driving-car
 */
async function snapLocations(locations, profile = 'driving-hgv') {
  const key = getApiKey();
  if (!key || !Array.isArray(locations) || locations.length === 0) {
    return locations;
  }
  const radius = Number(process.env.ORS_SNAP_RADIUS_M || 350);
  const url = `${getOrsBaseUrl()}/v2/snap/${profile}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ locations, radius }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.warn('[ORS] snap failed:', data.error?.message || res.status);
    return locations;
  }
  const out = (data.locations || []).map((item, i) => {
    const loc = item?.location;
    if (Array.isArray(loc) && loc.length >= 2) return [Number(loc[0]), Number(loc[1])];
    return locations[i];
  });
  return out.length === locations.length ? out : locations;
}

module.exports = {
  getApiKey,
  getBaseUrl: getOrsBaseUrl,
  hasApiKey,
  describeApiKey,
  snapLocations,
  directionsHgvSegment,
  directionsHgvRoute,
};
