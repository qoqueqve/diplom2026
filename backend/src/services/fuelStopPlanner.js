/**
 * Планирование точек заправки вдоль polyline по расходу и объёму бака.
 */

function haversineM(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function pathLengthM(path) {
  if (!Array.isArray(path) || path.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < path.length; i += 1) {
    sum += haversineM(path[i - 1], path[i]);
  }
  return sum;
}

/** Точка на пути на расстоянии distanceM от старта (линейная интерполяция по сегментам). */
function pointAtDistanceM(path, distanceM) {
  if (!path?.length) return null;
  if (distanceM <= 0) return { ...path[0], distance_from_start_m: 0 };
  let acc = 0;
  for (let i = 1; i < path.length; i += 1) {
    const seg = haversineM(path[i - 1], path[i]);
    if (acc + seg >= distanceM) {
      const t = seg > 0 ? (distanceM - acc) / seg : 0;
      return {
        lat: path[i - 1].lat + t * (path[i].lat - path[i - 1].lat),
        lng: path[i - 1].lng + t * (path[i].lng - path[i - 1].lng),
        distance_from_start_m: Math.round(distanceM),
      };
    }
    acc += seg;
  }
  const last = path[path.length - 1];
  return { lat: last.lat, lng: last.lng, distance_from_start_m: Math.round(acc) };
}

function defaultTankLiters(vehicleRow) {
  if (vehicleRow?.fuel_tank_liters != null && Number(vehicleRow.fuel_tank_liters) > 0) {
    return Number(vehicleRow.fuel_tank_liters);
  }
  const t = String(vehicleRow?.routing_vehicle_type || vehicleRow?.type || '').toLowerCase();
  if (t.includes('hgv') || t.includes('truck') || t.includes('тяж')) return 400;
  if (t.includes('bus')) return 200;
  return 100;
}

/**
 * Метаданные для планирования заправок (без привязки к Google Places).
 * Критерий «пора заправляться»: израсходован не менее usable_liters с момента полного бака
 * (оставляем reserve_liters «запасом», не дожидаясь нуля).
 *
 * @param {number} reserveFraction доля бака в резерве (0.15 ≈ не ездить дальше, пока в баке > ~15%)
 */
function computeFuelPlanMeta(path, consumptionL100km, tankLiters, reserveFraction = 0.15) {
  const cons = Number(consumptionL100km);
  const tank = Number(tankLiters);
  const totalM = pathLengthM(path);
  if (!Array.isArray(path) || path.length < 2 || !Number.isFinite(cons) || cons <= 0 || !Number.isFinite(tank) || tank <= 0) {
    return {
      total_distance_m: Math.round(totalM),
      range_km: null,
      range_m: null,
      tank_liters: tank,
      consumption_l_100km: cons,
      usable_liters: null,
      reserve_liters: null,
      reserve_fraction: reserveFraction,
      needs_stops: false,
    };
  }

  const r = Math.min(0.4, Math.max(0, reserveFraction));
  const usableLiters = tank * (1 - r);
  const reserveLiters = tank - usableLiters;
  const rangeKm = usableLiters / (cons / 100);
  const rangeM = rangeKm * 1000;
  const needsStops = rangeM >= 5000 && totalM > rangeM;

  return {
    total_distance_m: Math.round(totalM),
    range_km: Math.round(rangeKm * 10) / 10,
    range_m: Math.round(rangeM),
    tank_liters: tank,
    consumption_l_100km: cons,
    usable_liters: Math.round(usableLiters * 10) / 10,
    reserve_liters: Math.round(reserveLiters * 10) / 10,
    reserve_fraction: r,
    needs_stops: needsStops,
  };
}

/**
 * @param {Array<{lat:number,lng:number}>} path
 * @param {number} consumptionL100km
 * @param {number} tankLiters
 * @param {number} reserveFraction доля бака, которую не «дотягиваем» (0.15 = запас 15%)
 * @deprecated Используйте computeFuelPlanMeta + разрешение АЗС в routes/maps с откатом по трассе.
 * Оставлено для совместимости: возвращает пустой stops (точки считаются в maps.js).
 */
function planFuelStopsAlongPath(path, consumptionL100km, tankLiters, reserveFraction = 0.15) {
  const meta = computeFuelPlanMeta(path, consumptionL100km, tankLiters, reserveFraction);
  if (!meta.needs_stops) {
    return {
      total_distance_m: meta.total_distance_m,
      range_km: meta.range_km,
      tank_liters: meta.tank_liters,
      consumption_l_100km: meta.consumption_l_100km,
      usable_liters: meta.usable_liters,
      reserve_liters: meta.reserve_liters,
      reserve_fraction: meta.reserve_fraction,
      stops: [],
    };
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
    stops: [],
  };
}

/**
 * Текст «зачем здесь заправка» — без путаницы «литры с начала» vs «объём бака».
 * @param {object} p
 */
function buildFuelStopReason(p) {
  const {
    stopIndex,
    tank,
    kmSinceLast,
    fuelSinceLastL,
    estLitersLeft,
    reserveLiters,
    retreatedM,
  } = p;
  let tail = '';
  if (retreatedM > 0) {
    tail = ` Точку сдвинули на ~${Math.round(retreatedM / 1000)} км раньше по маршруту, чтобы найти АЗС в Google Places.`;
  }
  return (
    `Заправка №${stopIndex}: с прошлой заправки ~${Math.round(kmSinceLast * 10) / 10} км ` +
    `(~${Math.round(fuelSinceLastL * 10) / 10} л по расходу). ` +
    `Ориентировочно в баке остаётся ~${Math.max(0, Math.round(estLitersLeft))} л из ${Math.round(tank)} л ` +
    `(нижний запас в расчёте ~${Math.round(reserveLiters)} л).${tail}`
  );
}

/**
 * Из ответа Places выбрать АЗС ближе всего к точке на маршруте (не первый в списке Google).
 * @returns {{ station: object|null, distance_m: number|null }}
 */
function pickNearestGasStation(routePoint, stations, maxDetourM = 4000) {
  if (!routePoint || !Array.isArray(stations) || stations.length === 0) {
    return { station: null, distance_m: null };
  }
  let best = null;
  let bestD = Infinity;
  for (const s of stations) {
    const lat = Number(s.lat);
    const lng = Number(s.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
    const d = haversineM(routePoint, { lat, lng });
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  if (!best || bestD > maxDetourM) {
    return { station: null, distance_m: bestD < Infinity ? Math.round(bestD) : null };
  }
  return { station: best, distance_m: Math.round(bestD) };
}

module.exports = {
  pathLengthM,
  pointAtDistanceM,
  defaultTankLiters,
  computeFuelPlanMeta,
  planFuelStopsAlongPath,
  buildFuelStopReason,
  pickNearestGasStation,
  haversineM,
};
