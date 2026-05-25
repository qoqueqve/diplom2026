import type { DraftRoutePoint } from '../components/LogistRouteConstructor';
import { computeCargoDeltaKg } from './routePointWeights';

export type VehicleSuggestion = {
  vehicle_id: number;
  score: number;
  reasons: string[];
  recommended: boolean;
  rank: number;
  payload_kg: number;
};

export type DriverWorkload = {
  user_id: number;
  distance_km: number;
  drive_minutes: number;
  drive_hours: number;
  routes_completed: number;
  recommended: boolean;
  rank: number;
  license_categories?: string[];
  experience_years?: number | null;
  license_ok?: boolean;
  required_license?: string | null;
  assignment_score?: number;
  assignment_reasons?: string[];
  overloaded_week?: boolean;
};

export type AssignmentSuggestionsResponse = {
  required_cargo_kg: number;
  can_suggest_assignment?: boolean;
  planned_distance_km: number | null;
  required_license?: string | null;
  required_license_label?: string | null;
  vehicles: VehicleSuggestion[];
  drivers: DriverWorkload[];
  drivers_ineligible?: DriverWorkload[];
};

export function peakCargoFromDraftPoints(points: DraftRoutePoint[]): number {
  let running = 0;
  let peak = 0;
  for (const p of points) {
    running += computeCargoDeltaKg(p);
    if (running > peak) peak = running;
  }
  return Math.max(0, peak);
}

export function buildPointsJsonForSuggestions(points: DraftRoutePoint[]) {
  return points.map((p) => ({
    action_type: p.action_type,
    load_kg: p.load_kg,
    unload_kg: p.unload_kg,
    cargo_delta_kg: p.cargo_delta_kg,
  }));
}

export function formatDriverWorkloadLabel(d: DriverWorkload): string {
  const h =
    d.drive_hours > 0
      ? `${d.drive_hours} год`
      : d.drive_minutes > 0
        ? `${Math.round(d.drive_minutes)} хв`
        : '0 год';
  return `за 7 дн.: ${Math.round(d.distance_km)} км · ${h}`;
}
