export type DriverBreakItem = {
  type: string;
  after_drive_minutes?: number;
  duration_minutes?: number;
  rule?: string;
  message?: string;
};

export type DraftRoutePreview = {
  distance_m?: number | null;
  duration_s?: number | null;
  fuel_liters_estimated?: number | null;
  source?: string;
  driving_regime?: 'UA' | 'EU';
  driver_breaks?: {
    regime: string;
    total_drive_minutes: number;
    breaks: DriverBreakItem[];
    needs_daily_rest: boolean;
  } | null;
};

export function estimateFuelLiters(
  distanceM: number | null | undefined,
  consumptionL100km: string | number | null | undefined
): number | null {
  const km = Number(distanceM || 0) / 1000;
  const cons = Number(consumptionL100km);
  if (!km || !Number.isFinite(cons) || cons <= 0) return null;
  return Math.round(km * (cons / 100) * 10) / 10;
}

export function formatRoutePreview(p: DraftRoutePreview | null): string | null {
  if (!p?.distance_m && !p?.duration_s) return null;
  const parts: string[] = [];
  if (p.distance_m != null) parts.push(`~${(p.distance_m / 1000).toFixed(1)} км`);
  if (p.duration_s != null) parts.push(`~${formatDuration(p.duration_s)} у дорозі`);
  if (p.fuel_liters_estimated != null) parts.push(`~${p.fuel_liters_estimated} л палива`);
  if (p.source) parts.push(`джерело: ${p.source}`);
  return parts.join(' · ');
}

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h > 0) return `${h} год ${m} хв`;
  return `${m} хв`;
}
