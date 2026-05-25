const { query } = require('../db');
const ors = require('./openRouteService');
const { mergeEncodedPolylines, decodePolyline } = require('./polyline');
const { segmentColorByIndex } = require('../constants/routeSegmentColors');

function buildRouteSegmentPaths(segments) {
  if (!Array.isArray(segments)) return [];
  return segments
    .map((s, i) => {
      const enc = s.geometry_encoded;
      if (!enc) return null;
      const path = decodePolyline(enc);
      if (path.length < 2) return null;
      return {
        segment_index: s.sequence_index ?? i + 1,
        from_order: i + 1,
        to_order: i + 2,
        color: segmentColorByIndex(i),
        path,
      };
    })
    .filter(Boolean);
}

/**
 * Снаряжённая масса (кг): явное поле или оценка max_weight − capacity_weight, иначе env/default.
 */
function resolveEmptyWeightKg(vehicleRow) {
  if (vehicleRow.empty_weight_kg != null && !Number.isNaN(Number(vehicleRow.empty_weight_kg))) {
    return Number(vehicleRow.empty_weight_kg);
  }
  const maxW = vehicleRow.max_weight != null ? Number(vehicleRow.max_weight) : null;
  const cap = vehicleRow.capacity_weight != null ? Number(vehicleRow.capacity_weight) : null;
  if (maxW != null && !Number.isNaN(maxW) && cap != null && !Number.isNaN(cap)) {
    const est = maxW - cap;
    if (est > 500) return est;
  }
  const def = Number(process.env.ROUTING_DEFAULT_EMPTY_WEIGHT_KG || 8000);
  return def;
}

/**
 * После каждой точки: накопленный груз (кг) на ТС после операций в точке (как в INSERT route_points).
 */
function computeCargoAfterEachPoint(initialCargoKg, pointsWithDelta) {
  let running = Number(initialCargoKg || 0);
  const afterEach = [];
  for (const p of pointsWithDelta) {
    running += Number(p.cargo_delta_kg || 0);
    afterEach.push(running);
  }
  return afterEach;
}

/**
 * Полная масса (тонны) для ORS на сегменте от точки с индексом fromIdx к fromIdx+1.
 * На сегменте после завершения операций в fromIdx везём cargoAfter[fromIdx].
 */
function grossWeightTonsForSegment(emptyKg, cargoAfterAtFromPointKg) {
  const grossKg = Number(emptyKg || 0) + Number(cargoAfterAtFromPointKg || 0);
  return grossKg / 1000;
}

function deriveVehicleTypeForSegment(vehicleRow, grossWeightTons) {
  const category = String(vehicleRow.vehicle_category || vehicleRow.type || '').trim().toUpperCase();
  if (category.startsWith('TRACTOR_') || category === 'RIGID_TRUCK') {
    return 'hgv';
  }
  if (category === 'VAN') {
    return Number(grossWeightTons) > 3.5 ? 'hgv' : 'delivery';
  }
  return String(vehicleRow.routing_vehicle_type || 'goods').toLowerCase();
}

function buildOrsVehicleOpts(vehicleRow, grossWeightTons) {
  const vehicleType = deriveVehicleTypeForSegment(vehicleRow, grossWeightTons);
  const opts = {
    grossWeightTons,
    vehicleType,
    hazmat: false,
  };
  const height = vehicleRow.height_m ?? vehicleRow.height;
  const width = vehicleRow.width_m ?? vehicleRow.width;
  const length = vehicleRow.length_m ?? vehicleRow.length;
  if (height != null) opts.heightM = Number(height);
  if (width != null) opts.widthM = Number(width);
  if (length != null) opts.lengthM = Number(length);
  // axleload: если нет в БД — грубо как полная масса в тоннах (ORS ожидает тонны)
  opts.axleloadTons = grossWeightTons;
  return opts;
}

/**
 * @param {object[]} orderedPoints { id?, lat, lng, cargo_delta_kg? } в порядке посещения
 * @param {number} initialCargoKg
 * @param {object} vehicleRow строка vehicles
 * @returns {Promise<{ segments: object[], overview_polyline: string|null, total_distance_m: number, total_duration_s: number, source: string }>}
 */
async function computeSegmentsWithOrs(orderedPoints, initialCargoKg, vehicleRow) {
  if (!ors.hasApiKey()) {
    const err = new Error('Нет OPENROUTESERVICE_API_KEY');
    err.code = 'NO_ORS_KEY';
    throw err;
  }
  if (!Array.isArray(orderedPoints) || orderedPoints.length < 2) {
    const err = new Error('Нужно минимум 2 точки для сегментов');
    err.code = 'BAD_INPUT';
    throw err;
  }

  let pointsForRouting = orderedPoints;
  if (process.env.ORS_SNAP_WAYPOINTS !== '0' && process.env.ORS_SNAP_WAYPOINTS !== 'false') {
    try {
      const locs = orderedPoints.map((p) => [Number(p.lng), Number(p.lat)]);
      let snapped = await ors.snapLocations(locs, 'driving-hgv');
      if (!snapped?.length) snapped = await ors.snapLocations(locs, 'driving-car');
      if (snapped?.length === orderedPoints.length) {
        pointsForRouting = orderedPoints.map((p, i) => ({
          ...p,
          lng: snapped[i][0],
          lat: snapped[i][1],
        }));
        console.log('[ORS] waypoints snapped to road');
      }
    } catch (e) {
      console.warn('[ORS] snap waypoints skipped:', e.message);
    }
  }

  const emptyKg = resolveEmptyWeightKg(vehicleRow);
  const deltas = pointsForRouting.map((p) => ({ cargo_delta_kg: p.cargo_delta_kg }));
  const cargoAfterEach = computeCargoAfterEachPoint(initialCargoKg, deltas);

  const segments = [];
  const polylines = [];
  let totalDistanceM = 0;
  let totalDurationS = 0;
  let maxGrossTons = 0;

  for (let i = 0; i < pointsForRouting.length - 1; i += 1) {
    const from = pointsForRouting[i];
    const to = pointsForRouting[i + 1];
    const grossTons = grossWeightTonsForSegment(emptyKg, cargoAfterEach[i]);
    if (grossTons > maxGrossTons) maxGrossTons = grossTons;
    const vOpts = buildOrsVehicleOpts(vehicleRow, grossTons);

    const r = await ors.directionsHgvSegment(
      { lng: Number(from.lng), lat: Number(from.lat) },
      { lng: Number(to.lng), lat: Number(to.lat) },
      vOpts
    );

    totalDistanceM += Number(r.distance_m || 0);
    totalDurationS += Number(r.duration_s || 0);
    if (r.geometry_encoded) polylines.push(r.geometry_encoded);

    segments.push({
      sequence_index: i + 1,
      from_point_id: from.id ?? null,
      to_point_id: to.id ?? null,
      gross_weight_kg: Math.round((emptyKg + Number(cargoAfterEach[i] || 0)) * 1000) / 1000,
      distance_m: r.distance_m,
      duration_s: r.duration_s,
      geometry_encoded: r.geometry_encoded,
      provider: r.profile_used ? `ors:${r.profile_used}` : 'ors',
    });
  }

  let overview = null;
  let route_path = [];

  try {
    const displayOpts = buildOrsVehicleOpts(vehicleRow, maxGrossTons);
    const displayRoute = await ors.directionsHgvRoute(
      pointsForRouting.map((p) => ({ lng: Number(p.lng), lat: Number(p.lat) })),
      displayOpts
    );
    overview = displayRoute.geometry_encoded;
    route_path = overview ? decodePolyline(overview) : [];
    console.log(
      `[ORS] display route: ${pointsForRouting.length} waypoints → ${route_path.length} path points`
    );
  } catch (e) {
    console.warn('[ORS] display route failed, merge segments:', e.message);
    overview = polylines.length > 0 ? mergeEncodedPolylines(polylines) : null;
    route_path = overview ? decodePolyline(overview) : [];
  }

  const route_segment_paths = buildRouteSegmentPaths(segments);

  return {
    segments,
    overview_polyline: overview,
    route_path,
    route_segment_paths,
    total_distance_m: totalDistanceM,
    total_duration_s: totalDurationS,
    source: 'ors_hgv_segments',
  };
}

/**
 * Сохранить сегменты в БД и обновить totals у маршрута.
 */
async function persistRouteSegments(routeId, computed) {
  await query('DELETE FROM route_segments WHERE route_id = $1', [routeId]);
  for (const s of computed.segments) {
    await query(
      `INSERT INTO route_segments
       (route_id, sequence_index, from_point_id, to_point_id, gross_weight_kg, distance_m, duration_s, geometry_encoded, provider)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        routeId,
        s.sequence_index,
        s.from_point_id,
        s.to_point_id,
        s.gross_weight_kg,
        s.distance_m,
        s.duration_s,
        s.geometry_encoded,
        s.provider || 'ors',
      ]
    );
  }
  const km = computed.total_distance_m != null ? computed.total_distance_m / 1000 : null;
  const min = computed.total_duration_s != null ? Math.round(computed.total_duration_s / 60) : null;
  await query(
    `UPDATE routes SET total_distance = $1, total_time = $2 WHERE id = $3`,
    [km, min, routeId]
  );
}

/**
 * Пересчитать сегменты из уже сохранённых route_points (после reorder).
 * initialCargoKg выводим из первой точки: после[0] − delta[0] = стартовый груз до первой операции.
 */
async function rebuildSegmentsForRouteFromDb(routeId) {
  const routeRes = await query(
    `SELECT r.id, r.vehicle_id FROM routes r WHERE r.id = $1`,
    [routeId]
  );
  if (routeRes.rows.length === 0) return null;
  const vId = routeRes.rows[0].vehicle_id;
  if (!vId) return null;

  const veh = await query(`SELECT * FROM vehicles WHERE id = $1`, [vId]);
  if (veh.rows.length === 0) return null;

  const pts = await query(
    `SELECT id, lat, lng, cargo_delta_kg, cargo_weight_after_kg_planned, sequence_index
     FROM route_points WHERE route_id = $1 ORDER BY sequence_index`,
    [routeId]
  );
  if (pts.rows.length < 2) {
    await query('DELETE FROM route_segments WHERE route_id = $1', [routeId]);
    return null;
  }

  const first = pts.rows[0];
  const initialCargoKg =
    Number(first.cargo_weight_after_kg_planned ?? 0) - Number(first.cargo_delta_kg ?? 0);

  const computed = await computeSegmentsWithOrs(pts.rows, initialCargoKg, veh.rows[0]);
  await persistRouteSegments(routeId, computed);
  return computed;
}

module.exports = {
  resolveEmptyWeightKg,
  computeCargoAfterEachPoint,
  grossWeightTonsForSegment,
  computeSegmentsWithOrs,
  persistRouteSegments,
  rebuildSegmentsForRouteFromDb,
};
