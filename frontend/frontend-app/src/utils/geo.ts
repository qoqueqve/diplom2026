export type LatLng = { lat: number; lng: number };

const R = 6371000;

export function haversineM(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Индекс ближайшей точки на polyline к позиции водителя. */
export function closestPathIndex(path: LatLng[], pos: LatLng): number {
  if (!path.length) return 0;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < path.length; i += 1) {
    const d = haversineM(pos, path[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export function trimPathFromPosition(path: LatLng[], pos: LatLng): LatLng[] {
  if (path.length < 2) return path;
  const idx = closestPathIndex(path, pos);
  const trimmed = path.slice(idx);
  return trimmed.length >= 2 ? trimmed : path;
}

/** Ближайшая точка на отрезке a–b к p (локальная аппроксимация, для коротких сегментов). */
function closestPointOnSegment(a: LatLng, b: LatLng, p: LatLng): LatLng {
  const latMid = (a.lat + b.lat) / 2;
  const cosLat = Math.cos((latMid * Math.PI) / 180);
  const ax = a.lng * cosLat;
  const ay = a.lat;
  const bx = b.lng * cosLat;
  const by = b.lat;
  const px = p.lng * cosLat;
  const py = p.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return {
    lat: ay + t * dy,
    lng: (ax + t * dx) / cosLat,
  };
}

export type SnapToRouteResult = {
  position: LatLng;
  snapped: boolean;
  distanceToRouteM: number;
};

/**
 * Подтянуть GPS к линии маршрута ORS, если рядом (в пределах maxSnapM).
 * Улучшает отображение, когда GPS «прыгает» в сторону от дороги.
 */
export function snapToPolyline(
  path: LatLng[],
  raw: LatLng,
  maxSnapM: number
): SnapToRouteResult {
  if (path.length < 2 || maxSnapM <= 0) {
    return { position: raw, snapped: false, distanceToRouteM: Infinity };
  }
  let best: LatLng = raw;
  let bestD = Infinity;
  for (let i = 0; i < path.length - 1; i += 1) {
    const c = closestPointOnSegment(path[i], path[i + 1], raw);
    const d = haversineM(raw, c);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  if (bestD <= maxSnapM) {
    return { position: best, snapped: true, distanceToRouteM: bestD };
  }
  return { position: raw, snapped: false, distanceToRouteM: bestD };
}

/** Сколько участков 1→2, 2→3… уже «пройдено» по статусам точек. */
export function completedSegmentCountFromPoints(
  points: Array<{ sequence_index: number; status?: string }>
): number {
  const sorted = [...points].sort((a, b) => a.sequence_index - b.sequence_index);
  let completed = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    const st = String(sorted[i].status || '').toUpperCase();
    if (st === 'DONE' || st === 'ARRIVED') {
      completed = i;
    } else {
      break;
    }
  }
  return completed;
}
