const { pool } = require('./db');
const { backfillRouteFuelEstimates } = require('./services/routeStats');

/** Идемпотентные миграции при старте сервера */
const MIGRATION_STATEMENTS = [
  `ALTER TABLE routes ADD COLUMN IF NOT EXISTS name VARCHAR(255)`,
  `ALTER TABLE routes ADD COLUMN IF NOT EXISTS description TEXT`,
  `ALTER TABLE routes ADD COLUMN IF NOT EXISTS fuel_stops_json JSONB`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS payload_kg NUMERIC(12,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS brand_model VARCHAR(255)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS height_m NUMERIC(8,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS width_m NUMERIC(8,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS length_m NUMERIC(8,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS vehicle_category VARCHAR(50)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS fuel_type VARCHAR(30)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS avg_consumption_l_100km NUMERIC(8,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS fuel_tank_liters NUMERIC(8,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS empty_weight_kg NUMERIC(12,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS routing_vehicle_type VARCHAR(20) DEFAULT 'goods'`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS manual_odometer_km NUMERIC(14,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS manual_fuel_liters NUMERIC(14,2)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS last_service_note VARCHAR(255)`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS last_service_at DATE`,
  `ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS admin_notes TEXT`,
  `ALTER TABLE routes ADD COLUMN IF NOT EXISTS fuel_liters_estimated NUMERIC(12,2)`,
  `CREATE TABLE IF NOT EXISTS route_segments (
    id SERIAL PRIMARY KEY,
    route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    sequence_index INTEGER NOT NULL,
    from_point_id INTEGER REFERENCES route_points(id) ON DELETE SET NULL,
    to_point_id INTEGER REFERENCES route_points(id) ON DELETE SET NULL,
    gross_weight_kg NUMERIC(14,3) NOT NULL DEFAULT 0,
    distance_m NUMERIC(14,3),
    duration_s NUMERIC(12,3),
    geometry_encoded TEXT,
    provider VARCHAR(30) NOT NULL DEFAULT 'ors',
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE(route_id, sequence_index)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_route_segments_route ON route_segments(route_id)`,
  `ALTER TABLE drivers ADD COLUMN IF NOT EXISTS license_categories TEXT[] DEFAULT '{}'`,
  `ALTER TABLE drivers ADD COLUMN IF NOT EXISTS experience_years INTEGER`,
];

async function runMigrations() {
  for (const sql of MIGRATION_STATEMENTS) {
    await pool.query(sql);
  }
  await backfillRouteFuelEstimates();
  console.log('[migrate] Схема проверена (routes.name/description и др.)');
}

module.exports = { runMigrations };
