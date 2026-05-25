const googleMaps = require('./googleMapsService');
const {
  defaultTankLiters,
  computeFuelPlanMeta,
  pickNearestGasStation,
  pointAtDistanceM,
  buildFuelStopReason,
  haversineM,
} = require('./fuelStopPlanner');
const {
  normalizeAllowedBrandIds,
  filterStationsByBrands,
  FUEL_BRANDS,
} = require('../constants/fuelBrands');
const { downsamplePath } = require('./polyline');

const SEARCH_RADIUS_M = 3500;
const SEARCH_RADIUS_EXPAND_M = 5500;
const MAX_DETOUR_M = 2500;
const RETREAT_STEP_M = 2000;

/**
 * @param {Array<{lat:number,lng:number}>} routePath
 * @param {{ consumption_l_100km: number, type?: string, routing_vehicle_type?: string, fuel_tank_liters?: number }} vehicleRow
 * @param {{ tank_liters?: number, allowed_fuel_brands?: string[] }} options
 */
async function planRouteFuelStops(routePath, vehicleRow, options = {}) {
  const cons = Number(vehicleRow?.consumption_l_100km ?? options.consumption_l_100km);
  if (!Array.isArray(routePath) || routePath.length < 2) {
    return { stops: [], needs_stops: false, google_places_configured: googleMaps.hasApiKey() };
  }
  if (!Number.isFinite(cons) || cons <= 0) {
    return { stops: [], needs_stops: false, error: 'no_consumption' };
  }
  if (!googleMaps.hasApiKey()) {
    return { stops: [], needs_stops: false, code: 'NO_API_KEY' };
  }

  const allowedBrandIds = normalizeAllowedBrandIds(options.allowed_fuel_brands);

  const tankLitersBody = options.tank_liters;
  const tankFromVehicle =
    vehicleRow?.fuel_tank_liters != null && Number(vehicleRow.fuel_tank_liters) > 0;
  const tank =
    tankLitersBody != null && Number(tankLitersBody) > 0
      ? Number(tankLitersBody)
      : defaultTankLiters(vehicleRow || {});

  const path = downsamplePath(
    routePath
      .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
      .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng)),
    500
  );

  const meta = computeFuelPlanMeta(path, cons, tank);

  const fetchGasStationsForBrands = async (routePoint, radiusM) => {
    try {
      const raw = await googleMaps.nearbyGasStations(routePoint, radiusM);
      const filtered = filterStationsByBrands(Array.isArray(raw) ? raw : [], allowedBrandIds);
      return filtered.sort((a, b) => {
        const da = haversineM(routePoint, { lat: Number(a.lat), lng: Number(a.lng) });
        const db = haversineM(routePoint, { lat: Number(b.lat), lng: Number(b.lng) });
        return da - db;
      });
    } catch (e) {
      console.warn('Gas stations nearby failed:', e.message);
      return [];
    }
  };

  const tryPickAtRoutePoint = async (routePoint) => {
    let list = await fetchGasStationsForBrands(routePoint, SEARCH_RADIUS_M);
    if (!list.length) {
      list = await fetchGasStationsForBrands(routePoint, SEARCH_RADIUS_EXPAND_M);
    }
    return pickNearestGasStation(routePoint, list, MAX_DETOUR_M);
  };

  const stops = [];
  const plan_warnings = [];

  if (meta.needs_stops && meta.range_m != null) {
    const rangeM = meta.range_m;
    const totalM = meta.total_distance_m;
    const tankL = meta.tank_liters;
    const reserveLiters = meta.reserve_liters ?? 0;
    const maxRetreatM = Math.min(Math.floor(rangeM * 0.45), 120000);
    const maxStops = 8;
    let cursorM = 0;
    let stopIndex = 1;

    while (cursorM + rangeM < totalM - 5000 && stopIndex <= maxStops) {
      const idealM = cursorM + rangeM;
      const minStopM = cursorM + 3000;

      let chosen = null;
      for (let back = 0; back <= maxRetreatM; back += RETREAT_STEP_M) {
        const distM = idealM - back;
        if (distM < minStopM) break;
        const pt = pointAtDistanceM(path, distM);
        if (!pt) continue;
        const routePoint = { lat: pt.lat, lng: pt.lng };
        const { station: primary_station, distance_m: distance_to_station_m } =
          await tryPickAtRoutePoint(routePoint);
        if (primary_station) {
          chosen = {
            pt,
            distM,
            primary_station,
            distance_to_station_m,
            retreated_m: back,
          };
          break;
        }
      }

      if (!chosen) {
        const idealKm = Math.round((idealM / 1000) * 10) / 10;
        const brandLabels = allowedBrandIds
          .map((id) => FUEL_BRANDS.find((b) => b.id === id)?.label || id)
          .slice(0, 6)
          .join(', ');
        const more =
          allowedBrandIds.length > 6 ? ` (+${allowedBrandIds.length - 6})` : '';
        plan_warnings.push({
          ideal_km_from_start: idealKm,
          message: `На ~${idealKm} км от старта не найдена АЗС выбранных сетей у трассы (${brandLabels}${more}).`,
        });
        cursorM = idealM;
        continue;
      }

      const { pt, distM, primary_station, distance_to_station_m, retreated_m } = chosen;
      const kmSinceLast = (distM - cursorM) / 1000;
      const fuelSinceLastL = kmSinceLast * (cons / 100);
      const estLitersLeft = tankL - fuelSinceLastL;
      const cumulativeFuelL = Math.round((distM / 1000) * (cons / 100) * 10) / 10;

      stops.push({
        stop_index: stopIndex,
        lat: pt.lat,
        lng: pt.lng,
        km_from_start: Math.round((distM / 1000) * 10) / 10,
        distance_from_start_m: pt.distance_from_start_m,
        fuel_used_since_start_l: cumulativeFuelL,
        reason: buildFuelStopReason({
          stopIndex,
          tank: tankL,
          kmSinceLast,
          fuelSinceLastL,
          estLitersLeft,
          reserveLiters,
          retreatedM: retreated_m,
        }),
        retreated_m,
        km_since_last_stop: Math.round(kmSinceLast * 10) / 10,
        ideal_km_from_start: Math.round((idealM / 1000) * 10) / 10,
        route_lat: pt.lat,
        route_lng: pt.lng,
        recommended_stations: [primary_station],
        primary_station,
        distance_to_station_m,
        has_places_poi: Boolean(primary_station?.place_id),
      });

      cursorM = distM;
      stopIndex += 1;
    }
  }

  return {
    total_distance_m: meta.total_distance_m,
    range_km: meta.range_km,
    range_m: meta.range_m,
    tank_liters: meta.tank_liters,
    consumption_l_100km: meta.consumption_l_100km,
    usable_liters: meta.usable_liters,
    reserve_liters: meta.reserve_liters,
    reserve_fraction: meta.reserve_fraction,
    stops,
    needs_stops: meta.needs_stops,
    tank_source: tankFromVehicle ? 'vehicle' : 'estimated',
    google_places_configured: googleMaps.hasApiKey(),
    allowed_fuel_brands: allowedBrandIds,
    plan_warnings,
  };
}

module.exports = { planRouteFuelStops };
