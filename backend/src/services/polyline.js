/**
 * Google-encoded polyline decode/encode (same as ORS JSON geometry).
 */

function lngLatPairToPoint(c) {
  if (!Array.isArray(c) || c.length < 2) return null;
  const lng = Number(c[0]);
  const lat = Number(c[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function coordinatesArrayToPoints(coords) {
  if (!Array.isArray(coords)) return [];
  const out = [];
  for (const c of coords) {
    const p = lngLatPairToPoint(c);
    if (p) out.push(p);
  }
  return out;
}

/** Тип геометрии ORS для логов. */
function orsGeometryKind(geometry) {
  if (geometry == null) return 'null';
  if (typeof geometry === 'string') return 'encoded_polyline';
  if (Array.isArray(geometry)) return 'coordinate_array';
  if (typeof geometry === 'object') {
    if (geometry.type === 'LineString') return 'geojson_linestring';
    if (Array.isArray(geometry.coordinates)) return 'geojson_coordinates';
  }
  return typeof geometry;
}

/** ORS: encoded string, [[lng,lat],...] или GeoJSON LineString. */
function orsGeometryToPoints(geometry) {
  if (!geometry) return [];
  if (typeof geometry === 'string') {
    return decodePolyline(geometry);
  }
  if (Array.isArray(geometry)) {
    return coordinatesArrayToPoints(geometry);
  }
  if (typeof geometry === 'object') {
    if (geometry.type === 'LineString' && Array.isArray(geometry.coordinates)) {
      return coordinatesArrayToPoints(geometry.coordinates);
    }
    if (Array.isArray(geometry.coordinates)) {
      return coordinatesArrayToPoints(geometry.coordinates);
    }
  }
  return [];
}

/** Нормализовать геометрию ORS в encoded polyline для хранения/склейки. */
function orsGeometryToEncoded(geometry) {
  if (!geometry) return null;
  if (typeof geometry === 'string') return geometry;
  const pts = orsGeometryToPoints(geometry);
  return pts.length >= 2 ? encodePolyline(pts) : null;
}

function decodePolyline(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function encodePolyline(points) {
  if (!Array.isArray(points) || points.length === 0) return '';
  let encoded = '';
  let prevLat = 0;
  let prevLng = 0;
  for (const p of points) {
    const lat = Math.round(Number(p.lat) * 1e5);
    const lng = Math.round(Number(p.lng) * 1e5);
    encoded += encodeSignedNumber(lat - prevLat);
    encoded += encodeSignedNumber(lng - prevLng);
    prevLat = lat;
    prevLng = lng;
  }
  return encoded;
}

function encodeSignedNumber(num) {
  let sgn_num = num << 1;
  if (num < 0) {
    sgn_num = ~sgn_num;
  }
  let encoded = '';
  while (sgn_num >= 0x20) {
    encoded += String.fromCharCode((0x20 | (sgn_num & 0x1f)) + 63);
    sgn_num >>= 5;
  }
  encoded += String.fromCharCode(sgn_num + 63);
  return encoded;
}

/** Равномерно упростить линию для API/карты (fuel-stops, ответ optimize). */
function downsamplePath(points, maxPoints = 800) {
  if (!Array.isArray(points) || points.length <= maxPoints) {
    return Array.isArray(points) ? points : [];
  }
  if (maxPoints < 2) return [points[0], points[points.length - 1]];
  const out = [];
  const lastIdx = points.length - 1;
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = i === maxPoints - 1 ? lastIdx : Math.round((i * lastIdx) / (maxPoints - 1));
    out.push(points[idx]);
  }
  return out;
}

/**
 * Склеить сегменты в одну линию (убрать дубликат стыка).
 */
function mergeEncodedPolylines(encodedParts) {
  const all = [];
  for (const enc of encodedParts) {
    if (!enc) continue;
    const part =
      typeof enc === 'string' ? decodePolyline(enc) : orsGeometryToPoints(enc);
    for (const pt of part) {
      const prev = all[all.length - 1];
      if (prev && prev.lat === pt.lat && prev.lng === pt.lng) continue;
      all.push(pt);
    }
  }
  return encodePolyline(all);
}

module.exports = {
  decodePolyline,
  encodePolyline,
  mergeEncodedPolylines,
  orsGeometryToPoints,
  orsGeometryToEncoded,
  orsGeometryKind,
  downsamplePath,
};
