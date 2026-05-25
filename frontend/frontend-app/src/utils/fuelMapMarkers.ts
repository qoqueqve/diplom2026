import type { MapFuelStop } from '../components/LogisticsRouteMap';
import type { FuelStopsPlan } from './fuelStops';

/** Точки заправки на линии маршрута (как у логиста). */
export function fuelPlanRouteMarkers(plan: FuelStopsPlan | null | undefined): MapFuelStop[] {
  if (!plan?.stops?.length) return [];
  return plan.stops.map((s) => {
    const lat = Number(s.route_lat ?? s.lat);
    const lng = Number(s.route_lng ?? s.lng);
    const station = s.primary_station;
    const distKm =
      s.distance_to_station_m != null ? (s.distance_to_station_m / 1000).toFixed(1) : null;
    const stationPart = station?.name
      ? distKm
        ? ` · ${station.name} (~${distKm} км)`
        : ` · ${station.name}`
      : '';
    return {
      lat,
      lng,
      label: `⛽${s.stop_index}`,
      title: `~${s.km_from_start} км${stationPart}`,
      kind: 'route' as const,
    };
  });
}

/** АЗС из Google Places (как на карте логиста). */
export function fuelPlanPoiMarkers(plan: FuelStopsPlan | null | undefined): MapFuelStop[] {
  if (!plan?.stops?.length) return [];
  const out: MapFuelStop[] = [];
  for (const s of plan.stops) {
    const st = s.primary_station;
    if (!st) continue;
    const stLat = Number(st.lat);
    const stLng = Number(st.lng);
    if (Number.isNaN(stLat) || Number.isNaN(stLng)) continue;
    const distM = s.distance_to_station_m ?? 0;
    if (distM < 80) continue;
    out.push({
      lat: stLat,
      lng: stLng,
      label: 'АЗС',
      title: `${st.name || 'АЗС'}${st.vicinity ? ` · ${st.vicinity}` : ''}`,
      kind: 'places_poi' as const,
    });
  }
  return out;
}

export function fuelPlanAllMapMarkers(plan: FuelStopsPlan | null | undefined): MapFuelStop[] {
  return [...fuelPlanRouteMarkers(plan), ...fuelPlanPoiMarkers(plan)];
}
