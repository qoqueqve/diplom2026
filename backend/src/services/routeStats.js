const { query } = require('../db');
const { estimateFuelLiters } = require('./driverBreakPlanner');

async function getVehicleSystemStats(vehicleId) {
  const agg = await query(
    `SELECT COUNT(*)::int AS completed_routes,
            COALESCE(SUM(total_distance), 0)::float AS distance_km,
            COALESCE(SUM(fuel_liters_estimated), 0)::float AS fuel_liters
     FROM routes
     WHERE vehicle_id = $1 AND status = 'COMPLETED'`,
    [vehicleId]
  );
  const last = await query(
    `SELECT id, finished_at, total_distance, name
     FROM routes
     WHERE vehicle_id = $1 AND status = 'COMPLETED'
     ORDER BY finished_at DESC NULLS LAST
     LIMIT 1`,
    [vehicleId]
  );
  const row = agg.rows[0] || {};
  const lastRow = last.rows[0] || null;
  return {
    completed_routes: row.completed_routes ?? 0,
    distance_km: Number(row.distance_km) || 0,
    fuel_liters: Number(row.fuel_liters) || 0,
    last_route: lastRow
      ? {
          id: lastRow.id,
          finished_at: lastRow.finished_at,
          distance_km: lastRow.total_distance != null ? Number(lastRow.total_distance) : null,
          name: lastRow.name,
        }
      : null,
  };
}

/** При завершении маршрута фиксируем расчётное топливо (ORS км + расход ТС). */
async function finalizeRouteFuelOnComplete(routeId) {
  const routeRes = await query(
    `SELECT r.id, r.total_distance, r.fuel_liters_estimated, r.vehicle_id
     FROM routes r WHERE r.id = $1`,
    [routeId]
  );
  if (routeRes.rows.length === 0) return null;
  const route = routeRes.rows[0];
  if (route.fuel_liters_estimated != null) return route;

  const distanceKm = route.total_distance != null ? Number(route.total_distance) : null;
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm <= 0) {
    return route;
  }

  let consumption = null;
  if (route.vehicle_id) {
    const veh = await query(
      `SELECT avg_consumption_l_100km FROM vehicles WHERE id = $1`,
      [route.vehicle_id]
    );
    consumption = veh.rows[0]?.avg_consumption_l_100km;
  }

  const distanceM = distanceKm * 1000;
  const fuel = estimateFuelLiters(distanceM, consumption);
  if (fuel == null) return route;

  const upd = await query(
    `UPDATE routes SET fuel_liters_estimated = $1 WHERE id = $2 RETURNING *`,
    [fuel, routeId]
  );
  return upd.rows[0];
}

async function backfillRouteFuelEstimates() {
  await query(
    `UPDATE routes r
     SET fuel_liters_estimated = ROUND(
           (r.total_distance * v.avg_consumption_l_100km / 100.0)::numeric,
           2
         )
     FROM vehicles v
     WHERE r.vehicle_id = v.id
       AND r.status = 'COMPLETED'
       AND r.fuel_liters_estimated IS NULL
       AND r.total_distance IS NOT NULL
       AND r.total_distance > 0
       AND v.avg_consumption_l_100km IS NOT NULL
       AND v.avg_consumption_l_100km > 0`
  );
}

module.exports = {
  getVehicleSystemStats,
  finalizeRouteFuelOnComplete,
  backfillRouteFuelEstimates,
};
