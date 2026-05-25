const { query } = require('../db');
const { computeCargoAfterEachPoint } = require('./routeSegmentsService');
const {
  normalizeLicenseList,
  driverMeetsLicense,
  requiredLicenseForVehicle,
  LICENSE_LABELS,
} = require('../constants/licenseCategories');
const { scoreDriverForRoute } = require('../constants/driverAssignmentScoring');

function parseCargoDelta(point) {
  const action = String(point.action_type || 'PASS').toUpperCase();
  const load = Math.abs(Number(point.load_kg ?? point.loadKg ?? 0) || 0);
  const unload = Math.abs(Number(point.unload_kg ?? point.unloadKg ?? 0) || 0);
  const raw = Number(point.cargo_delta_kg ?? 0);
  if (action === 'LOAD') return load > 0 ? load : Math.max(0, raw);
  if (action === 'UNLOAD') return unload > 0 ? -unload : -Math.abs(raw);
  if (action === 'MIXED') return load - unload;
  return 0;
}

function peakCargoFromPoints(initialCargoKg, points) {
  if (!Array.isArray(points) || points.length === 0) {
    return Math.max(0, Number(initialCargoKg) || 0);
  }
  const deltas = points.map((p) => ({ cargo_delta_kg: parseCargoDelta(p) }));
  const after = computeCargoAfterEachPoint(initialCargoKg, deltas);
  return Math.max(0, Number(initialCargoKg) || 0, ...after);
}

async function computeRequiredCargoKg(
  companyId,
  { orderIds = [], points = [], initialCargoKg = 0, maxCargoKg = null } = {}
) {
  let fromOrders = 0;
  const ids = (orderIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length > 0) {
    const ord = await query(
      `SELECT COALESCE(SUM(weight), 0)::float AS total
       FROM orders
       WHERE company_id = $1 AND id = ANY($2::int[])`,
      [companyId, ids]
    );
    fromOrders = Number(ord.rows[0]?.total) || 0;
  }
  const fromPoints = peakCargoFromPoints(Number(initialCargoKg) || 0, points);
  const manual =
    maxCargoKg != null && Number.isFinite(Number(maxCargoKg)) && Number(maxCargoKg) > 0
      ? Number(maxCargoKg)
      : 0;
  return Math.max(fromOrders, fromPoints, manual, 0);
}

function vehiclePayloadKg(v) {
  const p = v.payload_kg ?? v.capacity_weight;
  const n = Number(p);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function daysBetween(a, b) {
  if (!a || !b) return null;
  return (new Date(b).getTime() - new Date(a).getTime()) / (24 * 60 * 60 * 1000);
}

function scoreVehicle(vehicle, ctx) {
  const payload = vehiclePayloadKg(vehicle);
  const required = ctx.required_cargo_kg;
  const reasons = [];

  if (required > 0 && payload < required) return null;
  if (vehicle.busy_route_id) return null;

  let score = 40;
  const status = String(vehicle.status || '').toUpperCase();
  if (status === 'AVAILABLE') {
    score += 8;
    reasons.push('Доступний');
  } else if (status) {
    score -= 12;
    reasons.push(`Статус: ${vehicle.status}`);
  }

  const lastFinished = vehicle.last_route_finished_at
    ? new Date(vehicle.last_route_finished_at)
    : null;
  const lastKm =
    vehicle.last_route_distance_km != null ? Number(vehicle.last_route_distance_km) : null;
  const serviceAt = vehicle.last_service_at ? new Date(vehicle.last_service_at) : null;

  if (serviceAt && lastFinished) {
    if (serviceAt >= lastFinished) {
      score += 28;
      reasons.push('ТО після останнього маршруту');
    } else if (lastKm != null && lastKm >= 1500) {
      score -= 32;
      reasons.push('Великий рейс без ТО після завершення');
    }
  } else if (!lastFinished) {
    score += 12;
    reasons.push('Немає завершених рейсів');
  } else if (serviceAt) {
    score += 10;
    reasons.push('Є відмітка ТО');
  }

  if (lastFinished) {
    const daysSince = daysBetween(lastFinished, new Date());
    if (daysSince != null) {
      if (daysSince >= 2) {
        score += Math.min(15, Math.floor(daysSince));
        reasons.push(`Останній рейс ${Math.round(daysSince)} дн. тому`);
      } else if (lastKm != null && lastKm > 800) {
        score -= 8;
        reasons.push('Недавній тривалий рейс');
      }
    }
    if (lastKm != null) {
      reasons.push(`Останній маршрут: ${Math.round(lastKm)} км`);
    }
  }

  if (required > 0 && payload > 0) {
    const margin = payload - required;
    const ratio = margin / payload;
    if (ratio <= 0.2) {
      score += 22;
      reasons.push('Оптимальна вантажопідйомність');
    } else if (ratio > 0.55) {
      score -= 18;
      reasons.push('Надлишкова вантажопідйомність');
    } else {
      score += 6;
    }
  }

  const plannedKm = ctx.planned_distance_km;
  if (
    plannedKm != null &&
    lastKm != null &&
    lastKm > 2000 &&
    serviceAt &&
    lastFinished &&
    serviceAt < lastFinished
  ) {
    score -= 15;
    reasons.push('Довгий маршрут — бажано ТО');
  }

  return {
    vehicle_id: vehicle.id,
    score: Math.round(score),
    reasons: reasons.slice(0, 5),
    payload_kg: payload,
    last_route_finished_at: vehicle.last_route_finished_at,
    last_route_distance_km: lastKm,
    last_service_at: vehicle.last_service_at,
  };
}

async function loadCompanyVehiclesForScoring(companyId) {
  const res = await query(
    `SELECT v.*,
            lr.finished_at AS last_route_finished_at,
            lr.total_distance AS last_route_distance_km,
            br.id AS busy_route_id
     FROM vehicles v
     LEFT JOIN LATERAL (
       SELECT finished_at, total_distance
       FROM routes
       WHERE vehicle_id = v.id AND status = 'COMPLETED'
       ORDER BY finished_at DESC NULLS LAST
       LIMIT 1
     ) lr ON TRUE
     LEFT JOIN LATERAL (
       SELECT id
       FROM routes
       WHERE vehicle_id = v.id AND status IN ('IN_PROGRESS', 'PLANNED')
       ORDER BY CASE WHEN status = 'IN_PROGRESS' THEN 0 ELSE 1 END, id DESC
       LIMIT 1
     ) br ON TRUE
     WHERE v.company_id = $1
     ORDER BY v.plate_number`,
    [companyId]
  );
  return res.rows;
}

async function suggestVehicles(companyId, ctx) {
  const vehicles = await loadCompanyVehiclesForScoring(companyId);
  const scored = vehicles
    .map((v) => scoreVehicle(v, ctx))
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);

  const topIds = new Set(scored.slice(0, 3).map((s) => s.vehicle_id));
  return scored.map((s, idx) => ({
    ...s,
    rank: idx + 1,
    recommended: topIds.has(s.vehicle_id),
  }));
}

async function getDriverWorkload(companyId, days = 7, options = {}) {
  const dayCount = Math.max(1, Math.min(30, Number(days) || 7));
  const res = await query(
    `SELECT u.id AS user_id,
            u.full_name,
            u.email,
            d.id AS driver_id,
            d.license_categories,
            d.experience_years,
            COUNT(r.id)::int AS routes_completed,
            COALESCE(SUM(r.total_distance), 0)::float AS distance_km,
            COALESCE(SUM(r.total_time), 0)::float AS drive_minutes
     FROM users u
     JOIN drivers d ON d.user_id = u.id
     LEFT JOIN routes r ON r.driver_id = d.id
       AND r.status = 'COMPLETED'
       AND r.finished_at >= NOW() - ($2::text || ' days')::interval
     WHERE u.company_id = $1
       AND u.role = 'DRIVER'
       AND COALESCE(u.is_blocked, FALSE) = FALSE
     GROUP BY u.id, u.full_name, u.email, d.id, d.license_categories, d.experience_years
     ORDER BY distance_km ASC, drive_minutes ASC, u.full_name NULLS LAST`,
    [companyId, String(dayCount)]
  );

  const requiredLicense = options.required_license || null;

  const mapped = res.rows.map((row) => {
    const license_categories = normalizeLicenseList(row.license_categories);
    const experience_years =
      row.experience_years != null ? Number(row.experience_years) : null;
    const license_ok = driverMeetsLicense(license_categories, requiredLicense);
    return {
      user_id: row.user_id,
      driver_id: row.driver_id,
      full_name: row.full_name,
      email: row.email,
      routes_completed: row.routes_completed ?? 0,
      distance_km: Number(row.distance_km) || 0,
      drive_minutes: Number(row.drive_minutes) || 0,
      drive_hours: Math.round(((Number(row.drive_minutes) || 0) / 60) * 10) / 10,
      license_categories,
      experience_years,
      license_ok,
      required_license: requiredLicense,
    };
  });

  const planned_distance_km =
    options.planned_distance_km != null && Number.isFinite(Number(options.planned_distance_km))
      ? Number(options.planned_distance_km)
      : null;

  const eligible = requiredLicense
    ? mapped.filter((d) => d.license_ok)
    : mapped;

  const scored = eligible.map((d) => {
    const s = scoreDriverForRoute(d, { planned_distance_km });
    return {
      ...d,
      assignment_score: s.score,
      assignment_reasons: s.reasons,
      overloaded_week: s.overloaded,
    };
  });

  const recommendable = scored.filter((d) => !d.overloaded_week);
  const pool = recommendable.length > 0 ? recommendable : scored;

  pool.sort((a, b) => {
    if (b.assignment_score !== a.assignment_score) return b.assignment_score - a.assignment_score;
    return a.distance_km - b.distance_km;
  });

  const overloadedOnly = scored.filter((d) => d.overloaded_week);
  overloadedOnly.sort((a, b) => b.assignment_score - a.assignment_score);

  const poolIds = new Set(pool.map((d) => d.user_id));
  const sorted = [...pool, ...overloadedOnly.filter((d) => !poolIds.has(d.user_id))];

  const ineligible = requiredLicense ? mapped.filter((d) => !d.license_ok) : [];

  const ranked = sorted.map((row, idx) => ({
    ...row,
    rank: idx + 1,
    recommended: idx < 2 && !row.overloaded_week,
  }));

  return { drivers: ranked, drivers_ineligible: ineligible };
}

async function getAssignmentSuggestions(companyId, options = {}) {
  const required_cargo_kg = await computeRequiredCargoKg(companyId, {
    orderIds: options.orderIds,
    points: options.points,
    initialCargoKg: options.initialCargoKg,
    maxCargoKg: options.max_cargo_kg,
  });
  const plannedKm = options.planned_distance_km;
  const planned_distance_km =
    plannedKm != null && Number.isFinite(Number(plannedKm)) ? Number(plannedKm) : null;
  const cargo_basis = {
    from_orders_and_points: required_cargo_kg,
    max_cargo_kg_manual:
      options.max_cargo_kg != null && Number(options.max_cargo_kg) > 0
        ? Number(options.max_cargo_kg)
        : null,
  };

  const vehicles =
    required_cargo_kg > 0
      ? await suggestVehicles(companyId, {
          required_cargo_kg,
          planned_distance_km,
        })
      : [];

  let required_license = null;
  let required_license_label = null;
  const vehicleId = options.vehicle_id != null ? Number(options.vehicle_id) : null;
  if (Number.isFinite(vehicleId) && vehicleId > 0) {
    const vehRes = await query(
      `SELECT * FROM vehicles WHERE id = $1 AND company_id = $2`,
      [vehicleId, companyId]
    );
    if (vehRes.rows.length > 0) {
      required_license = requiredLicenseForVehicle(vehRes.rows[0]);
      required_license_label = LICENSE_LABELS[required_license] || required_license;
    }
  }

  const workload = await getDriverWorkload(companyId, options.days ?? 7, {
    required_license,
    planned_distance_km,
  });

  const can_suggest_assignment = required_cargo_kg > 0;

  return {
    required_cargo_kg,
    can_suggest_assignment,
    cargo_basis,
    planned_distance_km,
    required_license,
    required_license_label,
    vehicles,
    drivers: workload.drivers,
    drivers_ineligible: workload.drivers_ineligible,
  };
}

module.exports = {
  computeRequiredCargoKg,
  peakCargoFromPoints,
  suggestVehicles,
  getDriverWorkload,
  getAssignmentSuggestions,
};
