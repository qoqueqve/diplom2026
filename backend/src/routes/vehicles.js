const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');
const { getVehicleSystemStats } = require('../services/routeStats');

const router = express.Router();

function toNumericOrNull(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const normalized = String(value).trim().replace(/\s+/g, '').replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

async function assertManagerVehicleAccess(req, vehicleId) {
  const userId = req.user.userId ?? req.user.id;
  const vehicleRes = await query('SELECT * FROM vehicles WHERE id = $1', [vehicleId]);
  if (vehicleRes.rows.length === 0) {
    return { error: { status: 404, message: 'Транспорт не знайдено' } };
  }
  const vehicle = vehicleRes.rows[0];
  const userRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
  const companyId = userRes.rows[0]?.company_id;
  if (!companyId || Number(vehicle.company_id) !== Number(companyId)) {
    return { error: { status: 403, message: 'Немає доступу до цього транспорту' } };
  }
  return { vehicle };
}

function deriveRoutingVehicleType(categoryLike) {
  const c = String(categoryLike || '').trim().toUpperCase();
  if (c === 'VAN') return 'delivery';
  if (c === 'RIGID_TRUCK') return 'hgv';
  if (c.startsWith('TRACTOR_')) return 'hgv';
  return 'goods';
}

function parseVehicleBody(body) {
  const {
    plate_number,
    type,
    capacity_weight,
    payload_kg,
    brand_model,
    height,
    height_m,
    width,
    width_m,
    length,
    length_m,
    cargo_type,
    engine_volume,
    empty_weight_kg,
    vehicle_category,
    fuel_type,
    avg_consumption_l_100km,
    fuel_tank_liters,
    status,
  } = body;

  const numericCapacity = toNumericOrNull(payload_kg ?? capacity_weight);
  const numericHeight = toNumericOrNull(height_m ?? height);
  const numericWidth = toNumericOrNull(width_m ?? width);
  const numericLength = toNumericOrNull(length_m ?? length);
  const numericEngineVolume = toNumericOrNull(engine_volume);
  const numericEmptyWeight = toNumericOrNull(empty_weight_kg);
  const numericAvgConsumption = toNumericOrNull(avg_consumption_l_100km);
  const numericFuelTank = toNumericOrNull(fuel_tank_liters);
  const normalizedCategory = String(vehicle_category || type || '').trim().toUpperCase() || null;
  const derivedRoutingType = deriveRoutingVehicleType(normalizedCategory);
  const plate = String(plate_number || '').trim();
  const vehicleType = String(type || '').trim();

  return {
    plate,
    vehicleType,
    numericCapacity,
    numericHeight,
    numericWidth,
    numericLength,
    numericEngineVolume,
    numericEmptyWeight,
    numericAvgConsumption,
    numericFuelTank,
    normalizedCategory,
    derivedRoutingType,
    brand_model: brand_model || null,
    cargo_type: cargo_type || null,
    fuel_type: fuel_type || null,
    status: status || null,
  };
}

// Транспорт текущей компании (менеджер/логист/водитель)
router.get('/company/mine', authMiddleware, requireRole(['MANAGER', 'LOGIST', 'DRIVER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.json([]);
    }

    const vehiclesRes = await query(
      `SELECT id,
              plate_number,
              type,
              capacity_weight,
              payload_kg,
              brand_model,
              height,
              height_m,
              width,
              width_m,
              length,
              length_m,
              cargo_type,
              engine_volume,
              empty_weight_kg,
              vehicle_category,
              routing_vehicle_type,
              fuel_type,
              avg_consumption_l_100km,
              fuel_tank_liters,
              status,
              created_at
       FROM vehicles
       WHERE company_id = $1
       ORDER BY id DESC`,
      [companyId]
    );

    res.json(vehiclesRes.rows);
  } catch (err) {
    console.error('Get company vehicles error:', err);
    res.json([]);
  }
});

// Получить все транспортные средства
router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await query('SELECT * FROM vehicles ORDER BY id');
    res.json(result.rows);
  } catch (err) {
    console.error('Get vehicles error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Создать транспорт (только админ)
router.post('/', authMiddleware, requireRole(['ADMIN']), async (req, res) => {
  try {
    const {
      plate_number,
      type,
      capacity_weight,
      height,
      width,
      length,
      cargo_type,
      status,
    } = req.body;

    const result = await query(
      `INSERT INTO vehicles
       (plate_number, type, capacity_weight, height, width, length, cargo_type, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8, 'AVAILABLE'))
       RETURNING *`,
      [plate_number, type, capacity_weight, height, width, length, cargo_type, status]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create vehicle error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист: добавить транспорт в свою компанию
router.post('/company/mine', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const v = parseVehicleBody(req.body);
    if (!v.plate) {
      return res.status(400).json({ message: 'Вкажіть держномер' });
    }
    if (!v.vehicleType) {
      return res.status(400).json({ message: 'Вкажіть тип транспорту' });
    }
    if (v.numericCapacity == null || v.numericCapacity <= 0) {
      return res.status(400).json({
        message: 'Вкажіть вантажопідйомність числом у кг (наприклад 20000 або 3,5)',
      });
    }
    const result = await query(
      `INSERT INTO vehicles
       (
         company_id, plate_number, type, capacity_weight, payload_kg, brand_model,
         height, height_m, width, width_m, length, length_m,
         cargo_type, engine_volume, empty_weight_kg, vehicle_category,
         routing_vehicle_type, fuel_type, avg_consumption_l_100km, fuel_tank_liters, status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,COALESCE($17,'goods'),$18,$19,$20,COALESCE($21,'AVAILABLE'))
       RETURNING *`,
      [
        companyId,
        v.plate,
        v.vehicleType,
        v.numericCapacity,
        v.numericCapacity,
        v.brand_model,
        v.numericHeight,
        v.numericHeight,
        v.numericWidth,
        v.numericWidth,
        v.numericLength,
        v.numericLength,
        v.cargo_type,
        v.numericEngineVolume,
        v.numericEmptyWeight,
        v.normalizedCategory,
        v.derivedRoutingType,
        v.fuel_type,
        v.numericAvgConsumption,
        v.numericFuelTank,
        v.status,
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create company vehicle error:', err);
    if (err.code === '23505') {
      return res.status(409).json({ message: 'Транспорт із таким держномером уже є в системі' });
    }
    if (err.code === '42703') {
      return res.status(500).json({
        message:
          'У таблиці vehicles бракує колонок. Виконайте backend/sql/migration_vehicles_extended.sql',
      });
    }
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист/менеджер: обновить транспорт компании
router.put('/company/mine/:id', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const vehicleId = Number(req.params.id);
    if (Number.isNaN(vehicleId)) {
      return res.status(400).json({ message: 'Некоректний id транспорту' });
    }

    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const owned = await query('SELECT id FROM vehicles WHERE id = $1 AND company_id = $2', [
      vehicleId,
      companyId,
    ]);
    if (owned.rows.length === 0) {
      return res.status(404).json({ message: 'Транспорт не знайдено у вашій компанії' });
    }

    const v = parseVehicleBody(req.body);
    if (!v.plate) {
      return res.status(400).json({ message: 'Вкажіть держномер' });
    }
    if (!v.vehicleType) {
      return res.status(400).json({ message: 'Вкажіть тип транспорту' });
    }
    if (v.numericCapacity == null || v.numericCapacity <= 0) {
      return res.status(400).json({
        message: 'Вкажіть вантажопідйомність числом у кг',
      });
    }

    const result = await query(
      `UPDATE vehicles SET
         plate_number = $1,
         type = $2,
         capacity_weight = $3,
         payload_kg = $4,
         brand_model = $5,
         height = $6,
         height_m = $7,
         width = $8,
         width_m = $9,
         length = $10,
         length_m = $11,
         cargo_type = $12,
         engine_volume = $13,
         empty_weight_kg = $14,
         vehicle_category = $15,
         routing_vehicle_type = COALESCE($16, routing_vehicle_type),
         fuel_type = $17,
         avg_consumption_l_100km = $18,
         fuel_tank_liters = $19,
         status = COALESCE($20, status)
       WHERE id = $21 AND company_id = $22
       RETURNING *`,
      [
        v.plate,
        v.vehicleType,
        v.numericCapacity,
        v.numericCapacity,
        v.brand_model,
        v.numericHeight,
        v.numericHeight,
        v.numericWidth,
        v.numericWidth,
        v.numericLength,
        v.numericLength,
        v.cargo_type,
        v.numericEngineVolume,
        v.numericEmptyWeight,
        v.normalizedCategory,
        v.derivedRoutingType,
        v.fuel_type,
        v.numericAvgConsumption,
        v.numericFuelTank,
        v.status,
        vehicleId,
        companyId,
      ]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update company vehicle error:', err);
    if (err.code === '23505') {
      return res.status(409).json({ message: 'Транспорт із таким держномером уже є' });
    }
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Менеджер: карточка транспорта компании */
router.get('/:id/details', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const vehicleId = Number(req.params.id);
    if (!Number.isFinite(vehicleId) || vehicleId <= 0) {
      return res.status(400).json({ message: 'Некоректний id транспорту' });
    }

    const access = await assertManagerVehicleAccess(req, vehicleId);
    if (access.error) {
      return res.status(access.error.status).json({ message: access.error.message });
    }

    const system_stats = await getVehicleSystemStats(vehicleId);
    res.json({ vehicle: access.vehicle, system_stats });
  } catch (err) {
    console.error('Vehicle details error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Менеджер: учёт пробега, топлива, ТО и заметки */
router.patch('/:id/registry', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const vehicleId = Number(req.params.id);
    if (!Number.isFinite(vehicleId) || vehicleId <= 0) {
      return res.status(400).json({ message: 'Некоректний id транспорту' });
    }

    const access = await assertManagerVehicleAccess(req, vehicleId);
    if (access.error) {
      return res.status(access.error.status).json({ message: access.error.message });
    }

    const manualOdometer = toNumericOrNull(req.body?.manual_odometer_km);
    const manualFuel = toNumericOrNull(req.body?.manual_fuel_liters);
    const lastServiceNote =
      req.body?.last_service_note != null
        ? String(req.body.last_service_note).trim() || null
        : undefined;
    const adminNotes =
      req.body?.admin_notes != null ? String(req.body.admin_notes).trim() || null : undefined;

    let lastServiceAt = undefined;
    if (req.body?.last_service_at !== undefined) {
      const raw = String(req.body.last_service_at || '').trim();
      if (!raw) {
        lastServiceAt = null;
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        lastServiceAt = raw;
      } else {
        return res.status(400).json({ message: 'Дата ТО: формат РРРР-ММ-ДД' });
      }
    }

    const sets = ['manual_odometer_km = $1', 'manual_fuel_liters = $2', 'updated_at = NOW()'];
    const params = [manualOdometer, manualFuel];
    let idx = 3;

    if (lastServiceNote !== undefined) {
      sets.push(`last_service_note = $${idx}`);
      params.push(lastServiceNote);
      idx += 1;
    }
    if (lastServiceAt !== undefined) {
      sets.push(`last_service_at = $${idx}`);
      params.push(lastServiceAt);
      idx += 1;
    }
    if (adminNotes !== undefined) {
      sets.push(`admin_notes = $${idx}`);
      params.push(adminNotes);
      idx += 1;
    }
    params.push(vehicleId);

    const result = await query(
      `UPDATE vehicles SET ${sets.join(', ')} WHERE id = $${idx} RETURNING *`,
      params
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Транспорт не знайдено' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Vehicle registry update error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;


