const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');
const googleMaps = require('../services/googleMapsService');
const { nearestNeighborTail, haversineRouteLengthKm } = require('../services/routeOptimize');
const ors = require('../services/openRouteService');
const routeSegments = require('../services/routeSegmentsService');
const { decodePolyline, mergeEncodedPolylines, downsamplePath } = require('../services/polyline');
const { segmentColorByIndex } = require('../constants/routeSegmentColors');
const { suggestDriverBreaks, estimateFuelLiters } = require('../services/driverBreakPlanner');
const { finalizeRouteFuelOnComplete } = require('../services/routeStats');
const { planRouteFuelStops } = require('../services/planRouteFuelStops');
const { normalizeAllowedBrandIds } = require('../constants/fuelBrands');

const router = express.Router();

function parseFuelStopsJson(raw) {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

async function persistFuelStopsPlan(routeId, fuelStopsPlan) {
  if (fuelStopsPlan == null) return;
  await query('UPDATE routes SET fuel_stops_json = $1::jsonb WHERE id = $2', [
    JSON.stringify(fuelStopsPlan),
    routeId,
  ]);
}

async function resolveFuelStopsForRoute(routeId, routePath, savedJson) {
  const saved = parseFuelStopsJson(savedJson);
  if (saved && Array.isArray(saved.stops) && saved.stops.length > 0) {
    return { plan: saved, source: 'saved' };
  }
  const vehRes = await query(
    `SELECT v.avg_consumption_l_100km, v.fuel_tank_liters, v.type, v.routing_vehicle_type
     FROM routes r
     JOIN vehicles v ON v.id = r.vehicle_id
     WHERE r.id = $1`,
    [routeId]
  );
  const v = vehRes.rows[0];
  const cons = Number(v?.avg_consumption_l_100km);
  if (!Array.isArray(routePath) || routePath.length < 2 || !Number.isFinite(cons) || cons <= 0) {
    return { plan: saved || { stops: [] }, source: saved ? 'saved' : 'none' };
  }
  try {
    const brandIds = normalizeAllowedBrandIds(saved?.allowed_fuel_brands);
    const plan = await planRouteFuelStops(routePath, {
      consumption_l_100km: cons,
      fuel_tank_liters: v.fuel_tank_liters,
      type: v.type,
      routing_vehicle_type: v.routing_vehicle_type,
    }, { allowed_fuel_brands: brandIds });
    return { plan, source: 'computed' };
  } catch (e) {
    console.warn(`[geometry] fuel stops route ${routeId}:`, e.message);
    return { plan: saved || { stops: [] }, source: 'error' };
  }
}

function buildRouteGeometryFields(routePath, overviewPolyline) {
  const polyline =
    overviewPolyline != null && String(overviewPolyline).trim()
      ? String(overviewPolyline).trim()
      : null;

  let fullPath = Array.isArray(routePath) ? routePath : [];
  if (fullPath.length < 2 && polyline) {
    fullPath = decodePolyline(polyline);
  }

  const route_path_point_count = fullPath.length;
  const geometry_ok = route_path_point_count >= 2;
  const maxPts = Number(process.env.ROUTE_PATH_MAX_POINTS || 10000);
  const route_path =
    geometry_ok && maxPts > 0 ? downsamplePath(fullPath, maxPts) : fullPath;
  const route_path_truncated =
    geometry_ok && maxPts > 0 && route_path.length < route_path_point_count;

  return {
    overview_polyline: polyline,
    route_path,
    route_path_point_count,
    geometry_ok,
    route_path_truncated,
  };
}

/** Для legacy order_ids: в cargo_delta подставить вес заказа и пересчитать planned. */
async function normalizeRoutePointsCargoFromOrders(routeId, initialKg) {
  const pts = await query(
    `SELECT rp.id, rp.order_id, rp.cargo_delta_kg, o.weight AS order_weight
     FROM route_points rp
     LEFT JOIN orders o ON o.id = rp.order_id
     WHERE rp.route_id = $1
     ORDER BY rp.sequence_index`,
    [routeId]
  );
  let running = Number(initialKg || 0);
  for (const p of pts.rows) {
    let delta = Number(p.cargo_delta_kg || 0);
    if (p.order_id != null && delta === 0 && p.order_weight != null) {
      delta = Number(p.order_weight);
    }
    running += delta;
    await query(
      `UPDATE route_points SET cargo_delta_kg = $1, cargo_weight_after_kg_planned = $2 WHERE id = $3`,
      [delta, running, p.id]
    );
  }
}

function distanceKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(Number(b.lat) - Number(a.lat));
  const dLng = toRad(Number(b.lng) - Number(a.lng));
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// Маршруты текущей компании (менеджер/логист)
router.get('/company/mine', authMiddleware, requireRole(['MANAGER', 'LOGIST', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.json([]);
    }

    await query(
      `INSERT INTO drivers (user_id, name)
       SELECT u.id, COALESCE(NULLIF(TRIM(u.full_name), ''), u.email)
       FROM users u
       WHERE u.company_id = $1 AND u.role = 'DRIVER'
         AND NOT EXISTS (SELECT 1 FROM drivers d WHERE d.user_id = u.id)`,
      [companyId]
    ).catch((e) => console.warn('sync drivers:', e.message));

    const result = await query(
      `SELECT r.id,
              r.name,
              r.description,
              r.status,
              r.total_distance,
              r.total_time,
              r.created_at,
              v.plate_number,
              COALESCE(
                NULLIF(TRIM(u.full_name), ''),
                NULLIF(TRIM(u.email), ''),
                NULLIF(TRIM(d.name), ''),
                (
                  SELECT COALESCE(NULLIF(TRIM(u2.full_name), ''), NULLIF(TRIM(u2.email), ''))
                  FROM route_logs rl
                  JOIN users u2 ON u2.id = rl.user_id
                  WHERE rl.route_id = r.id
                    AND rl.action IN ('COMPLETED', 'IN_PROGRESS', 'ROUTE_STARTED')
                  ORDER BY rl.created_at DESC
                  LIMIT 1
                )
              ) AS driver_name
       FROM routes r
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
       LEFT JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN users u ON u.id = d.user_id
       WHERE r.company_id = $1
       ORDER BY r.id DESC`,
      [companyId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get company routes error:', err);
    res.json([]);
  }
});

async function insertRoutePointsForRoute(routeId, companyId, points, orderIds, initialCargoKg) {
  let usedOrderIdsPath = false;
  if (Array.isArray(points) && points.length > 0) {
    let runningCargoWeight = Number(initialCargoKg || 0);
    for (let i = 0; i < points.length; i += 1) {
      const p = points[i];
      const delta = Number(p.cargo_delta_kg || 0);
      runningCargoWeight += delta;
      await query(
        `INSERT INTO route_points
         (route_id, order_id, sequence_index, lat, lng, planned_arrival_time, action_type, cargo_delta_kg, cargo_weight_after_kg_planned, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PLANNED')`,
        [
          routeId,
          p.order_id || null,
          i + 1,
          p.lat,
          p.lng,
          p.planned_arrival_time || null,
          p.action_type || 'PASS',
          delta,
          runningCargoWeight,
        ]
      );
      if (p.order_id) {
        await query(
          'UPDATE orders SET status = $1, assigned_route_id = $2 WHERE id = $3 AND company_id = $4',
          ['ASSIGNED', routeId, Number(p.order_id), companyId]
        );
      }
    }
  } else if (Array.isArray(orderIds) && orderIds.length > 0) {
    usedOrderIdsPath = true;
    for (let i = 0; i < orderIds.length; i += 1) {
      const orderId = Number(orderIds[i]);
      await query(
        `INSERT INTO route_points (route_id, order_id, sequence_index, lat, lng, action_type, cargo_delta_kg, status)
         SELECT $1, o.id, $2, o.lat, o.lng, 'PASS', 0, 'PLANNED'
         FROM orders o
         WHERE o.id = $3 AND o.company_id = $4`,
        [routeId, i + 1, orderId, companyId]
      );
      await query('UPDATE orders SET status = $1, assigned_route_id = $2 WHERE id = $3', [
        'ASSIGNED',
        routeId,
        orderId,
      ]);
    }
  }
  if (usedOrderIdsPath) {
    await normalizeRoutePointsCargoFromOrders(routeId, Number(initialCargoKg || 0));
  }
}

// Логист/менеджер: один маршрут компании с точками
router.get('/company/mine/:id', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const routeRes = await query(
      `SELECT r.id, r.name, r.description, r.status, r.vehicle_id, r.planned_start_at,
              r.total_distance, r.total_time, r.created_at,
              d.user_id AS driver_user_id
       FROM routes r
       LEFT JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = $1 AND r.company_id = $2`,
      [routeId, companyId]
    );
    if (routeRes.rows.length === 0) {
      return res.status(404).json({ message: 'Маршрут не знайдено' });
    }

    const points = await query(
      `SELECT rp.order_id, rp.sequence_index, rp.lat, rp.lng, rp.planned_arrival_time,
              rp.action_type, rp.cargo_delta_kg, rp.status AS point_status,
              o.address
       FROM route_points rp
       LEFT JOIN orders o ON o.id = rp.order_id
       WHERE rp.route_id = $1
       ORDER BY rp.sequence_index`,
      [routeId]
    );

    res.json({
      route: routeRes.rows[0],
      points: points.rows,
    });
  } catch (err) {
    console.error('Get company route detail error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист/менеджер: обновить запланированный маршрут
router.put('/company/mine/:id', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const existing = await query(
      'SELECT id, status, vehicle_id FROM routes WHERE id = $1 AND company_id = $2',
      [routeId, companyId]
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ message: 'Маршрут не знайдено' });
    }
    if (String(existing.rows[0].status) !== 'PLANNED') {
      return res.status(400).json({
        message: 'Редагувати можна лише маршрут у статусі PLANNED',
      });
    }

    const {
      vehicle_id,
      driver_user_id,
      order_ids = [],
      points = [],
      planned_start_at,
      name,
      description,
      status,
      fuel_stops_plan,
    } = req.body;

    let driverId = null;
    if (driver_user_id != null) {
      const driverRes = await query(
        `SELECT d.id AS driver_id
         FROM drivers d
         JOIN users u ON u.id = d.user_id
         WHERE d.user_id = $1 AND u.company_id = $2`,
        [driver_user_id, companyId]
      );
      if (driverRes.rows.length === 0) {
        return res.status(400).json({ message: 'Водія не знайдено в компанії' });
      }
      driverId = driverRes.rows[0].driver_id;
    }

    if (vehicle_id != null) {
      const vehCheck = await query(
        'SELECT id FROM vehicles WHERE id = $1 AND company_id = $2',
        [vehicle_id, companyId]
      );
      if (vehCheck.rows.length === 0) {
        return res.status(400).json({ message: 'Транспорт не знайдено в компанії' });
      }
    }

    await query(
      `UPDATE routes SET
         vehicle_id = COALESCE($1, vehicle_id),
         driver_id = COALESCE($2, driver_id),
         planned_start_at = COALESCE($3, planned_start_at),
         name = COALESCE($4, name),
         description = COALESCE($5, description),
         status = COALESCE($6, status)
       WHERE id = $7`,
      [
        vehicle_id ?? null,
        driverId,
        planned_start_at ?? null,
        name != null ? String(name).trim() || null : null,
        description != null ? String(description).trim() || null : null,
        status ?? null,
        routeId,
      ]
    );

    const hasPoints = Array.isArray(points) && points.length > 0;
    const hasOrderIds = Array.isArray(order_ids) && order_ids.length > 0;
    if (hasPoints || hasOrderIds) {
      await query(
        `UPDATE orders SET status = 'NEW', assigned_route_id = NULL
         WHERE assigned_route_id = $1 AND company_id = $2`,
        [routeId, companyId]
      );
      await query('DELETE FROM route_segments WHERE route_id = $1', [routeId]);
      await query('DELETE FROM route_points WHERE route_id = $1', [routeId]);
      await insertRoutePointsForRoute(routeId, companyId, points, order_ids, 0);

      const cntRes = await query('SELECT COUNT(*)::int AS c FROM route_points WHERE route_id = $1', [
        routeId,
      ]);
      if (cntRes.rows[0].c >= 2 && ors.hasApiKey()) {
        try {
          await routeSegments.rebuildSegmentsForRouteFromDb(routeId);
        } catch (e) {
          console.warn('ORS сегменты при обновлении маршрута:', e.message);
        }
      }
    }

    if (fuel_stops_plan != null) {
      await persistFuelStopsPlan(routeId, fuel_stops_plan);
    }

    const updated = await query('SELECT * FROM routes WHERE id = $1', [routeId]);
    res.json(updated.rows[0]);
  } catch (err) {
    console.error('Update company route error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Водитель: только свои маршруты
router.get('/driver/mine', authMiddleware, requireRole('DRIVER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const result = await query(
      `SELECT r.id,
              r.status,
              r.total_distance,
              r.total_time,
              r.created_at,
              r.started_at,
              r.finished_at,
              v.plate_number
       FROM routes r
       JOIN drivers d ON d.id = r.driver_id
       LEFT JOIN vehicles v ON v.id = r.vehicle_id
       WHERE d.user_id = $1
       ORDER BY r.id DESC`,
      [userId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get driver routes error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Водитель: точки выбранного маршрута
router.get('/:id/points', authMiddleware, requireRole('DRIVER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const owner = await query(
      `SELECT r.id
       FROM routes r
       JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = $1 AND d.user_id = $2`,
      [routeId, userId]
    );
    if (owner.rows.length === 0) {
      return res.status(403).json({ message: 'Route does not belong to current driver' });
    }

    const points = await query(
      `SELECT rp.id,
              rp.route_id,
              rp.order_id,
              rp.sequence_index,
              rp.lat,
              rp.lng,
              rp.planned_arrival_time,
              rp.actual_arrival_time,
              rp.action_type,
              rp.cargo_delta_kg,
              rp.cargo_weight_after_kg_planned,
              rp.cargo_weight_after_kg_actual,
              rp.status,
              o.address,
              o.status AS order_status
       FROM route_points rp
       LEFT JOIN orders o ON o.id = rp.order_id
       WHERE rp.route_id = $1
       ORDER BY rp.sequence_index`,
      [routeId]
    );
    res.json(points.rows);
  } catch (err) {
    console.error('Get route points error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

function normalizeLatLngPath(points) {
  if (!Array.isArray(points)) return [];
  return points
    .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

function buildGeometryFromSegmentRows(segRows) {
  const encParts = segRows.map((s) => s.geometry_encoded).filter(Boolean);
  const overview = encParts.length > 0 ? mergeEncodedPolylines(encParts) : null;
  const route_path = normalizeLatLngPath(overview ? decodePolyline(overview) : []);

  const route_segment_paths = segRows
    .map((s, i) => {
      if (!s.geometry_encoded) return null;
      const path = normalizeLatLngPath(decodePolyline(s.geometry_encoded));
      if (path.length < 2) return null;
      return {
        segment_index: s.sequence_index ?? i + 1,
        from_order: i + 1,
        to_order: i + 2,
        color: segmentColorByIndex(i),
        path,
        source: 'ors',
      };
    })
    .filter(Boolean);

  let totalM = 0;
  let totalS = 0;
  for (const s of segRows) {
    totalM += Number(s.distance_m || 0);
    totalS += Number(s.duration_s || 0);
  }

  return { overview, route_path, route_segment_paths, totalM, totalS };
}

async function fetchRouteSegmentRows(routeId) {
  const segs = await query(
    `SELECT sequence_index, distance_m, duration_s, gross_weight_kg, geometry_encoded, provider
     FROM route_segments
     WHERE route_id = $1
     ORDER BY sequence_index`,
    [routeId]
  );
  return segs.rows;
}

async function waypointFallbackPaths(routeId) {
  const pts = await query(
    `SELECT lat, lng FROM route_points WHERE route_id = $1 ORDER BY sequence_index`,
    [routeId]
  );
  const path = normalizeLatLngPath(pts.rows);
  if (path.length < 2) return { route_path: [], route_segment_paths: [] };
  const segment = {
    segment_index: 1,
    from_order: 1,
    to_order: path.length,
    color: segmentColorByIndex(0),
    path,
    source: 'waypoints',
  };
  return { route_path: path, route_segment_paths: [segment] };
}

// Геометрия маршрута (склейка ORS сегментов → polyline для Google)
router.get('/:id/geometry', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const role = req.user.role;

    const routeRow = await query(
      `SELECT r.id, r.company_id, r.fuel_stops_json FROM routes r WHERE r.id = $1`,
      [routeId]
    );
    if (routeRow.rows.length === 0) {
      return res.status(404).json({ message: 'Route not found' });
    }
    const routeCompanyId = routeRow.rows[0].company_id;

    if (role === 'DRIVER') {
      const own = await query(
        `SELECT r.id FROM routes r
         JOIN drivers d ON d.id = r.driver_id
         WHERE r.id = $1 AND d.user_id = $2`,
        [routeId, userId]
      );
      if (own.rows.length === 0) {
        return res.status(403).json({ message: 'Forbidden' });
      }
    } else if (['LOGIST', 'MANAGER', 'ADMIN'].includes(role)) {
      const u = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
      const cid = u.rows[0]?.company_id;
      if (!cid || cid !== routeCompanyId) {
        return res.status(403).json({ message: 'Forbidden' });
      }
    } else {
      return res.status(403).json({ message: 'Forbidden' });
    }

    let segRows = await fetchRouteSegmentRows(routeId);
    const hasOrsGeometry = segRows.some((s) => s.geometry_encoded);

    if (!hasOrsGeometry && ors.hasApiKey()) {
      try {
        const rebuilt = await routeSegments.rebuildSegmentsForRouteFromDb(routeId);
        if (rebuilt) {
          segRows = await fetchRouteSegmentRows(routeId);
          console.log(`[geometry] route ${routeId}: ORS rebuilt, segments=${segRows.length}`);
        } else {
          console.warn(`[geometry] route ${routeId}: ORS rebuild skipped (points/vehicle?)`);
        }
      } catch (e) {
        console.warn(`[geometry] route ${routeId} auto-rebuild ORS:`, e.message);
      }
    } else if (!hasOrsGeometry) {
      console.warn(`[geometry] route ${routeId}: no ORS key in .env`);
    }

    let { overview, route_path, route_segment_paths, totalM, totalS } =
      buildGeometryFromSegmentRows(segRows);

    let geometry_source = route_segment_paths.length > 0 ? 'ors' : null;

    if (route_segment_paths.length === 0) {
      const fallback = await waypointFallbackPaths(routeId);
      if (fallback.route_segment_paths.length > 0) {
        route_path = fallback.route_path;
        route_segment_paths = fallback.route_segment_paths;
        geometry_source = 'waypoints';
        overview = null;
      }
    }

    const ptsRes = await query(
      `SELECT rp.id, rp.route_id, rp.order_id, rp.sequence_index, rp.lat, rp.lng,
              rp.status, rp.action_type, o.address
       FROM route_points rp
       LEFT JOIN orders o ON o.id = rp.order_id
       WHERE rp.route_id = $1
       ORDER BY rp.sequence_index`,
      [routeId]
    );

    const { plan: fuel_stops_plan, source: fuel_stops_source } = await resolveFuelStopsForRoute(
      routeId,
      route_path,
      routeRow.rows[0].fuel_stops_json
    );

    res.json({
      route_id: routeId,
      overview_polyline: overview,
      route_path,
      route_segment_paths,
      geometry_ok: route_segment_paths.length > 0 || route_path.length >= 2,
      geometry_source,
      segments: segRows,
      total_distance_m: totalM,
      total_duration_s: totalS,
      route_points: ptsRes.rows,
      fuel_stops_plan,
      fuel_stops_source,
    });
  } catch (err) {
    console.error('Get route geometry error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Водитель/логист: принудительно пересобрать ORS-сегменты */
router.post('/:id/geometry/rebuild', authMiddleware, requireRole(['DRIVER', 'LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const routeId = Number(req.params.id);
    if (!Number.isFinite(routeId)) {
      return res.status(400).json({ message: 'Invalid route id' });
    }
    if (!ors.hasApiKey()) {
      return res.status(503).json({ message: 'OPENROUTESERVICE_API_KEY не задано на сервері' });
    }
    const computed = await routeSegments.rebuildSegmentsForRouteFromDb(routeId);
    if (!computed) {
      return res.status(400).json({ message: 'Недостатньо точок або транспорту для ORS' });
    }
    const segRows = await fetchRouteSegmentRows(routeId);
    const built = buildGeometryFromSegmentRows(segRows);
    res.json({
      ok: true,
      ...built,
      route_segment_paths: built.route_segment_paths,
      geometry_ok: built.route_segment_paths.length > 0,
      geometry_source: 'ors',
    });
  } catch (err) {
    console.error('Rebuild route geometry error:', err);
    res.status(500).json({ message: err.message || 'Internal server error' });
  }
});

// Логист/менеджер: создать маршрут и назначить транспорт/водителя
router.post('/company/mine', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const {
      vehicle_id,
      driver_user_id,
      order_ids = [],
      points = [],
      planned_start_at = null,
      initial_cargo_weight_kg = 0,
      name = null,
      description = null,
      fuel_stops_plan = null,
    } = req.body;
    if (!vehicle_id || !driver_user_id) {
      return res.status(400).json({ message: 'vehicle_id and driver_user_id required' });
    }

    const driverRes = await query(
      `SELECT d.id AS driver_id
       FROM drivers d
       JOIN users u ON u.id = d.user_id
       WHERE d.user_id = $1 AND u.company_id = $2`,
      [driver_user_id, companyId]
    );
    if (driverRes.rows.length === 0) {
      return res.status(400).json({ message: 'Driver not found in your company' });
    }

    const routeRes = await query(
      `INSERT INTO routes (company_id, vehicle_id, driver_id, status, planned_start_at, name, description)
       VALUES ($1,$2,$3,'PLANNED',$4,$5,$6)
       RETURNING *`,
      [
        companyId,
        vehicle_id,
        driverRes.rows[0].driver_id,
        planned_start_at,
        name ? String(name).trim() || null : null,
        description ? String(description).trim() || null : null,
      ]
    );
    const route = routeRes.rows[0];
    await insertRoutePointsForRoute(
      route.id,
      companyId,
      points,
      order_ids,
      initial_cargo_weight_kg
    );

    const cntRes = await query('SELECT COUNT(*)::int AS c FROM route_points WHERE route_id = $1', [route.id]);
    if (cntRes.rows[0].c >= 2 && ors.hasApiKey()) {
      try {
        const vehCheck = await query(
          'SELECT id FROM vehicles WHERE id = $1 AND company_id = $2',
          [vehicle_id, companyId]
        );
        if (vehCheck.rows.length > 0) {
          await routeSegments.rebuildSegmentsForRouteFromDb(route.id);
        }
      } catch (e) {
        console.warn('ORS сегменты при создании маршрута:', e.message);
      }
    }

    if (fuel_stops_plan != null) {
      await persistFuelStopsPlan(route.id, fuel_stops_plan);
    }

    res.status(201).json(route);
  } catch (err) {
    console.error('Create route error:', err);
    if (err.code === '42703') {
      return res.status(500).json({
        message:
          'У БД немає потрібних колонок (name/description в routes). Перезапустіть backend — міграції застосуються автоматично.',
      });
    }
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист/менеджер: переупорядочить черновик точек (NN + опционально Google Directions)
router.post('/company/mine/optimize', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const {
      points = [],
      start_index: startIndexRaw = 0,
      use_google: useGoogle = true,
      use_traffic: useTraffic = false,
      vehicle_id: vehicleIdOpt = null,
      initial_cargo_weight_kg: initialCargoOpt = 0,
      use_ors: useOrsBody = true,
      driving_regime: drivingRegimeRaw = 'UA',
      reorder: reorderBody = false,
    } = req.body;
    const drivingRegime = String(drivingRegimeRaw || 'UA').toUpperCase() === 'EU' ? 'EU' : 'UA';
    if (!Array.isArray(points) || points.length < 2) {
      return res.status(400).json({ message: 'Потрібно мінімум 2 точки з координатами' });
    }

    const normalized = points.map((p) => ({
      order_id: p.order_id ?? null,
      address: p.address ?? '',
      lat: Number(p.lat),
      lng: Number(p.lng),
      action_type: p.action_type || 'PASS',
      cargo_delta_kg: p.cargo_delta_kg ?? 0,
      planned_arrival_time: p.planned_arrival_time ?? '',
    }));

    if (normalized.some((p) => Number.isNaN(p.lat) || Number.isNaN(p.lng))) {
      return res.status(400).json({ message: 'У всіх точок мають бути валідні lat/lng' });
    }

    let startIndex = Number(startIndexRaw);
    if (Number.isNaN(startIndex) || startIndex < 0) startIndex = 0;
    if (startIndex > normalized.length - 1) startIndex = normalized.length - 1;

    const shouldReorder = reorderBody === true;
    const ordered = shouldReorder
      ? nearestNeighborTail(normalized, startIndex)
      : normalized;
    const distanceKmHaversine = haversineRouteLengthKm(ordered);

    const vehicleIdNum =
      vehicleIdOpt != null && !Number.isNaN(Number(vehicleIdOpt)) ? Number(vehicleIdOpt) : null;
    const useOrs = useOrsBody !== false && ors.hasApiKey() && vehicleIdNum != null;
    let orsError = null;

    if (useOrsBody !== false && !vehicleIdNum) {
      return res.status(400).json({
        message: 'Для ORS оберіть транспорт у маршруті',
        code: 'ORS_VEHICLE_REQUIRED',
        geometry_ok: false,
        route_path_point_count: 0,
        ors_configured: ors.hasApiKey(),
      });
    }

    if (useOrs) {
      try {
        const vehRes = await query(
          `SELECT v.*
           FROM vehicles v
           WHERE v.id = $1 AND v.company_id = $2`,
          [vehicleIdNum, companyId]
        );
        if (vehRes.rows.length === 0) {
          return res.status(400).json({ message: 'Транспорт не знайдено в компанії' });
        }
        const computed = await routeSegments.computeSegmentsWithOrs(
          ordered,
          Number(initialCargoOpt || 0),
          vehRes.rows[0]
        );
        const routePath =
          computed.route_path?.length >= 2
            ? computed.route_path
            : computed.overview_polyline
              ? decodePolyline(computed.overview_polyline)
              : [];
        const veh = vehRes.rows[0];
        const fuelLiters = estimateFuelLiters(computed.total_distance_m, veh.avg_consumption_l_100km);
        const driverBreaks = suggestDriverBreaks(computed.total_duration_s, drivingRegime);
        return res.json({
          optimized_points: ordered,
          distance_km_haversine: distanceKmHaversine,
          distance_m: computed.total_distance_m,
          duration_s: computed.total_duration_s,
          ...buildRouteGeometryFields(routePath, computed.overview_polyline),
          route_segment_paths: computed.route_segment_paths || [],
          geometry_display_mode: 'ors_segments',
          source: computed.source,
          fuel_liters_estimated: fuelLiters,
          driver_breaks: driverBreaks,
          driving_regime: drivingRegime,
          google_configured: googleMaps.hasApiKey(),
          ors_configured: ors.hasApiKey(),
          routing_mode: 'ors',
        });
      } catch (e) {
        orsError = {
          message: e.message,
          status: e.status ?? null,
          code: e.code ?? 'ORS_FAILED',
        };
        console.error('[optimize] ORS failed:', orsError.status, orsError.message);
        if (e.code === 'NO_ORS_KEY') {
          return res.status(503).json({
            message: e.message,
            code: e.code,
            geometry_ok: false,
            route_path_point_count: 0,
            ors_error: orsError,
          });
        }
        // ORS-only: без Google; для «нет маршрута» — понятное 422
        if (useOrsBody !== false && useGoogle === false) {
          const noRoute = e.code === 'ORS_NO_ROUTE' || orsError.status === 404;
          return res.status(noRoute ? 422 : 502).json({
            message: noRoute
              ? 'ORS не знайшов дорогу HGV між частиною точок (обмеження ТЗ/ваги або розрив в OSM). Перевірте координати або габарити ТЗ.'
              : 'ORS недоступний. Google вимкнено для цього запиту (use_google: false).',
            code: noRoute ? 'ORS_NO_ROUTE' : 'ORS_FAILED',
            geometry_ok: false,
            route_path_point_count: 0,
            ors_error: orsError,
            ors_configured: ors.hasApiKey(),
            ors_base_url: ors.getBaseUrl(),
            routing_mode: 'ors_failed',
            google_used: false,
          });
        }
        // иначе — опциональный fallback на Google ниже
      }
    }

    let distanceM = null;
    let durationS = null;
    let overviewPolyline = null;
    let source = 'haversine';

    const tryGoogle = googleMaps.hasApiKey() && ordered.length >= 2 && useGoogle === true;

    if (tryGoogle) {
      const middleCount = ordered.length - 2;
      if (middleCount > 23) {
        return res.status(400).json({
          message: 'Занадто багато проміжних точок для Google Directions (максимум 23 між початком і кінцем)',
        });
      }
      try {
        const origin = { lat: ordered[0].lat, lng: ordered[0].lng };
        const dest = { lat: ordered[ordered.length - 1].lat, lng: ordered[ordered.length - 1].lng };
        const waypoints = ordered.slice(1, -1).map((p) => ({ lat: p.lat, lng: p.lng }));
        const data = await googleMaps.directions(origin, dest, waypoints, useTraffic ? { departureTime: 'now' } : {});
        const r0 = data.routes?.[0];
        if (r0?.legs?.length) {
          source = useTraffic ? 'google_traffic' : 'google';
          overviewPolyline = r0.overview_polyline?.points ?? null;
          let dm = 0;
          let ds = 0;
          for (const leg of r0.legs) {
            dm += leg.distance?.value ?? 0;
            ds += leg.duration_in_traffic?.value ?? leg.duration?.value ?? 0;
          }
          distanceM = dm;
          durationS = ds;
        }
      } catch (e) {
        console.warn('Optimize: Google Directions недоступен, оставляем оценку по гаверсину:', e.message);
      }
    }

    let fuelLiters = null;
    if (vehicleIdOpt != null && distanceM != null) {
      const vehRes = await query(
        `SELECT avg_consumption_l_100km FROM vehicles WHERE id = $1 AND company_id = $2`,
        [Number(vehicleIdOpt), companyId]
      );
      if (vehRes.rows.length > 0) {
        fuelLiters = estimateFuelLiters(distanceM, vehRes.rows[0].avg_consumption_l_100km);
      }
    }
    const driverBreaks = durationS != null ? suggestDriverBreaks(durationS, drivingRegime) : null;
    const fallbackPath = overviewPolyline ? decodePolyline(overviewPolyline) : [];

    res.json({
      optimized_points: ordered,
      distance_km_haversine: distanceKmHaversine,
      distance_m: distanceM,
      duration_s: durationS,
      ...buildRouteGeometryFields(fallbackPath, overviewPolyline),
      source,
      routing_mode: source,
      ors_error: orsError,
      fuel_liters_estimated: fuelLiters,
      driver_breaks: driverBreaks,
      driving_regime: drivingRegime,
      google_configured: googleMaps.hasApiKey(),
      ors_configured: ors.hasApiKey(),
    });
  } catch (err) {
    console.error('Optimize draft route error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Водитель: сменить статус маршрута (выехал/завершил)
router.post('/:id/status', authMiddleware, requireRole('DRIVER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const { status } = req.body;
    if (!status || !['IN_PROGRESS', 'COMPLETED'].includes(status)) {
      return res.status(400).json({ message: 'status must be IN_PROGRESS or COMPLETED' });
    }

    const owned = await query(
      `SELECT r.id
       FROM routes r
       JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = $1 AND d.user_id = $2`,
      [routeId, userId]
    );
    if (owned.rows.length === 0) {
      return res.status(403).json({ message: 'Route does not belong to current driver' });
    }

    const isStart = status === 'IN_PROGRESS';
    const isComplete = status === 'COMPLETED';
    const result = await query(
      `UPDATE routes
       SET status = $1,
           started_at = CASE WHEN $2 AND started_at IS NULL THEN NOW() ELSE started_at END,
           finished_at = CASE WHEN $3 THEN NOW() ELSE finished_at END
       WHERE id = $4
       RETURNING *`,
      [status, isStart, isComplete, routeId]
    );
    const logAction = isComplete ? 'COMPLETED' : isStart ? 'IN_PROGRESS' : status;
    try {
      await query(
        `INSERT INTO route_logs (route_id, user_id, action, description)
         VALUES ($1, $2, $3, $4)`,
        [
          routeId,
          userId,
          logAction,
          isComplete ? 'Маршрут завершено водієм' : isStart ? 'Маршрут розпочато водієм' : `Статус: ${status}`,
        ]
      );
    } catch (e) {
      console.warn('route_logs insert:', e.message);
    }
    if (isComplete) {
      try {
        await finalizeRouteFuelOnComplete(routeId);
      } catch (e) {
        console.warn('finalizeRouteFuelOnComplete:', e.message);
      }
    }
    const fresh = await query('SELECT * FROM routes WHERE id = $1', [routeId]);
    res.json(fresh.rows[0] ?? result.rows[0]);
  } catch (err) {
    console.error('Update route status error:', err);
    res.status(500).json({
      message: err.message || 'Internal server error',
      code: err.code,
    });
  }
});

// Водитель: отметить точку (прибыл/доставлено) + при необходимости обновить фактический вес
router.post('/:id/points/:pointId/status', authMiddleware, requireRole('DRIVER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const pointId = Number(req.params.pointId);
    const { status, cargo_weight_after_kg_actual } = req.body;
    if (!status || !['ARRIVED', 'DONE', 'DELIVERED'].includes(status)) {
      return res.status(400).json({ message: 'status must be ARRIVED, DONE or DELIVERED' });
    }
    const pointStatus = status === 'DELIVERED' ? 'DONE' : status;

    const owned = await query(
      `SELECT r.id
       FROM routes r
       JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = $1 AND d.user_id = $2`,
      [routeId, userId]
    );
    if (owned.rows.length === 0) {
      return res.status(403).json({ message: 'Route does not belong to current driver' });
    }

    const pointRes = await query(
      `UPDATE route_points
       SET actual_arrival_time = CASE WHEN actual_arrival_time IS NULL THEN NOW() ELSE actual_arrival_time END,
           status = $3,
           cargo_weight_after_kg_actual = COALESCE($4, cargo_weight_after_kg_actual)
       WHERE id = $1 AND route_id = $2
       RETURNING *`,
      [pointId, routeId, pointStatus, cargo_weight_after_kg_actual]
    );
    if (pointRes.rows.length === 0) {
      return res.status(404).json({ message: 'Point not found for this route' });
    }

    if (pointRes.rows[0].order_id) {
      const orderStatus = pointStatus === 'ARRIVED' ? 'IN_PROGRESS' : 'DELIVERED';
      await query(
        `UPDATE orders
         SET status = $1,
             delivered_at = CASE WHEN $1 = 'DELIVERED' THEN NOW() ELSE delivered_at END
         WHERE id = $2`,
        [orderStatus, pointRes.rows[0].order_id]
      );
    }

    res.json(pointRes.rows[0]);
  } catch (err) {
    console.error('Update route point status error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Водитель: запрос на пересчёт оставшегося маршрута от текущей точки
router.post('/:id/reoptimize-from-point', authMiddleware, requireRole('DRIVER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const { from_point_id } = req.body;
    if (!from_point_id) {
      return res.status(400).json({ message: 'from_point_id required' });
    }

    const owned = await query(
      `SELECT r.id
       FROM routes r
       JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = $1 AND d.user_id = $2`,
      [routeId, userId]
    );
    if (owned.rows.length === 0) {
      return res.status(403).json({ message: 'Route does not belong to current driver' });
    }

    const currentPointRes = await query(
      `SELECT id, route_id, sequence_index, lat, lng, cargo_weight_after_kg_actual, cargo_weight_after_kg_planned
       FROM route_points
       WHERE id = $1 AND route_id = $2`,
      [Number(from_point_id), routeId]
    );
    if (currentPointRes.rows.length === 0) {
      return res.status(404).json({ message: 'from_point_id not found in this route' });
    }
    const currentPoint = currentPointRes.rows[0];

    const routeBefore = await query(
      `SELECT total_distance, total_time, optimization_revision, vehicle_id FROM routes WHERE id = $1`,
      [routeId]
    );
    const beforeRow = routeBefore.rows[0];

    const tailPointsRes = await query(
      `SELECT id, sequence_index, lat, lng, cargo_delta_kg, status
       FROM route_points
       WHERE route_id = $1 AND sequence_index > $2 AND status = 'PLANNED'
       ORDER BY sequence_index`,
      [routeId, currentPoint.sequence_index]
    );
    const tailPoints = tailPointsRes.rows;
    if (tailPoints.length === 0) {
      const unchangedRoute = await query(
        `UPDATE routes
         SET optimization_revision = optimization_revision + 1
         WHERE id = $1
         RETURNING *`,
        [routeId]
      );
      return res.json({
        route: unchangedRoute.rows[0],
        updated_points: [],
        message: 'Хвіст маршруту порожній, ревізію збільшено',
      });
    }

    // Жадный nearest-neighbor по оставшимся точкам
    const unvisited = [...tailPoints];
    const optimizedOrder = [];
    let pivot = { lat: Number(currentPoint.lat), lng: Number(currentPoint.lng) };
    while (unvisited.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < unvisited.length; i += 1) {
        const d = distanceKm(pivot, unvisited[i]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      const [next] = unvisited.splice(bestIdx, 1);
      optimizedOrder.push(next);
      pivot = { lat: Number(next.lat), lng: Number(next.lng) };
    }

    let runningWeight = Number(
      currentPoint.cargo_weight_after_kg_actual ?? currentPoint.cargo_weight_after_kg_planned ?? 0
    );
    let seq = Number(currentPoint.sequence_index) + 1;
    const updatedPoints = [];
    for (const p of optimizedOrder) {
      runningWeight += Number(p.cargo_delta_kg || 0);
      const upd = await query(
        `UPDATE route_points
         SET sequence_index = $1,
             cargo_weight_after_kg_planned = $2
         WHERE id = $3
         RETURNING id, route_id, sequence_index, cargo_weight_after_kg_planned, cargo_delta_kg`,
        [seq, runningWeight, p.id]
      );
      updatedPoints.push(upd.rows[0]);
      seq += 1;
    }

    const updatedRoute = await query(
      `UPDATE routes
       SET optimization_revision = optimization_revision + 1
       WHERE id = $1
       RETURNING *`,
      [routeId]
    );

    if (beforeRow?.vehicle_id && ors.hasApiKey()) {
      try {
        await routeSegments.rebuildSegmentsForRouteFromDb(routeId);
      } catch (e) {
        console.warn('ORS пересчёт сегментов после reoptimize:', e.message);
      }
    }

    const routeAfter = await query(
      `SELECT total_distance, total_time, optimization_revision FROM routes WHERE id = $1`,
      [routeId]
    );
    const afterRow = routeAfter.rows[0];
    try {
      await query(
        `INSERT INTO route_reoptimizations (route_id, from_point_id, reason, old_metrics, new_metrics, created_by_user_id)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)`,
        [
          routeId,
          Number(from_point_id),
          'tail_nn_reorder',
          JSON.stringify({
            total_distance_km: beforeRow?.total_distance,
            total_time_min: beforeRow?.total_time,
            revision: beforeRow?.optimization_revision,
          }),
          JSON.stringify({
            total_distance_km: afterRow?.total_distance,
            total_time_min: afterRow?.total_time,
            revision: afterRow?.optimization_revision,
          }),
          userId,
        ]
      );
    } catch (e) {
      console.warn('route_reoptimizations insert:', e.message);
    }

    res.json({
      route: updatedRoute.rows[0],
      updated_points: updatedPoints,
      message: 'Хвіст маршруту перераховано',
    });
  } catch (err) {
    console.error('Reoptimize route tail error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Водитель: передать текущую позицию
router.post('/:id/position', authMiddleware, requireRole('DRIVER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const routeId = Number(req.params.id);
    const { lat, lng, vehicle_id } = req.body;
    if (lat == null || lng == null) {
      return res.status(400).json({ message: 'lat and lng required' });
    }

    const owned = await query(
      `SELECT r.id, r.vehicle_id
       FROM routes r
       JOIN drivers d ON d.id = r.driver_id
       WHERE r.id = $1 AND d.user_id = $2`,
      [routeId, userId]
    );
    if (owned.rows.length === 0) {
      return res.status(403).json({ message: 'Route does not belong to current driver' });
    }

    const effectiveVehicleId = vehicle_id || owned.rows[0].vehicle_id;
    await query(
      `INSERT INTO vehicle_positions (route_id, vehicle_id, lat, lng)
       VALUES ($1,$2,$3,$4)`,
      [routeId, effectiveVehicleId, lat, lng]
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('Save vehicle position error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Получить все маршруты
router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await query('SELECT * FROM routes ORDER BY id DESC');
    res.json(result.rows);
  } catch (err) {
    console.error('Get routes error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;


