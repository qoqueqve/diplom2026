import { ROUTE_SEGMENT_COLORS, type MapRoadSegment } from './routeSegmentColors';

export function normalizeRouteSegments(
  raw: MapRoadSegment[] | undefined | null
): MapRoadSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s, i) => {
      const path = (s.path || [])
        .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      return {
        ...s,
        segment_index: s.segment_index ?? i + 1,
        color: s.color || ROUTE_SEGMENT_COLORS[i % ROUTE_SEGMENT_COLORS.length],
        path,
      };
    })
    .filter((s) => s.path.length >= 2);
}

export function pathToSingleSegment(
  path: Array<{ lat: number; lng: number }>,
  source?: string
): MapRoadSegment[] {
  const normalized = path
    .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (normalized.length < 2) return [];
  return [
    {
      segment_index: 1,
      from_order: 1,
      to_order: normalized.length,
      color: ROUTE_SEGMENT_COLORS[0],
      path: normalized,
      ...(source ? { source } : {}),
    },
  ];
}
