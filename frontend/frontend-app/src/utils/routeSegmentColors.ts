/** Цвета сегментов A→B, B→C, … (синхрон с backend). */
export const ROUTE_SEGMENT_COLORS = [
  '#2563eb',
  '#16a34a',
  '#ca8a04',
  '#dc2626',
  '#9333ea',
  '#0891b2',
  '#ea580c',
] as const;

export type MapRoadSegment = {
  segment_index?: number;
  from_order?: number;
  to_order?: number;
  color: string;
  path: Array<{ lat: number; lng: number }>;
};

export function mergeSegmentPaths(segments: MapRoadSegment[]): Array<{ lat: number; lng: number }> {
  const out: Array<{ lat: number; lng: number }> = [];
  for (const seg of segments) {
    for (const p of seg.path) {
      const prev = out[out.length - 1];
      if (prev && prev.lat === p.lat && prev.lng === p.lng) continue;
      out.push(p);
    }
  }
  return out;
}
