-- Схема БД для логистической системы
-- База данных: logistics_db (создать заранее: CREATE DATABASE logistics_db;)

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL, -- ADMIN, LOGIST, DRIVER, MANAGER
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS block_reason TEXT;

CREATE TABLE IF NOT EXISTS vehicles (
    id SERIAL PRIMARY KEY,
    plate_number VARCHAR(50) NOT NULL UNIQUE,
    type VARCHAR(100) NOT NULL,
    capacity_weight NUMERIC(12,2) NOT NULL,
    height NUMERIC(8,2),
    width NUMERIC(8,2),
    length NUMERIC(8,2),
    cargo_type VARCHAR(100),
    status VARCHAR(50) NOT NULL DEFAULT 'AVAILABLE', -- AVAILABLE, ON_ROUTE, MAINTENANCE
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS engine_volume NUMERIC(8,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS max_weight NUMERIC(12,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS current_load NUMERIC(12,2);

CREATE TABLE IF NOT EXISTS drivers (
    id SERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    name VARCHAR(255) NOT NULL,
    phone VARCHAR(50),
    assigned_vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    address TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    weight NUMERIC(12,2) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'NEW', -- NEW, ASSIGNED, IN_PROGRESS, DELIVERED, CANCELLED
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    delivered_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS routes (
    id SERIAL PRIMARY KEY,
    vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE SET NULL,
    driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL,
    total_distance NUMERIC(14,3),
    total_time INTEGER, -- в минутах
    status VARCHAR(50) NOT NULL DEFAULT 'PLANNED', -- PLANNED, IN_PROGRESS, COMPLETED
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    started_at TIMESTAMP,
    finished_at TIMESTAMP,
    planned_start_at TIMESTAMP,
    optimization_revision INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS companies (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS company_join_requests (
    id SERIAL PRIMARY KEY,
    company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requested_role VARCHAR(50) NOT NULL, -- LOGIST, DRIVER
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING', -- PENDING, APPROVED, REJECTED
    manager_comment TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMP
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE routes ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE routes ADD COLUMN IF NOT EXISTS name VARCHAR(255);
ALTER TABLE routes ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS assigned_route_id INTEGER REFERENCES routes(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS route_logs (
    id SERIAL PRIMARY KEY,
    route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    description TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS route_points (
    id SERIAL PRIMARY KEY,
    route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
    sequence_index INTEGER NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    planned_arrival_time TIMESTAMP,
    actual_arrival_time TIMESTAMP,
    action_type VARCHAR(20) DEFAULT 'PASS', -- LOAD, UNLOAD, MIXED, PASS
    cargo_delta_kg NUMERIC(12,2) DEFAULT 0,
    cargo_weight_after_kg_planned NUMERIC(12,2),
    cargo_weight_after_kg_actual NUMERIC(12,2),
    status VARCHAR(20) NOT NULL DEFAULT 'PLANNED' -- PLANNED, ARRIVED, DONE, SKIPPED
);

CREATE TABLE IF NOT EXISTS vehicle_positions (
    id SERIAL PRIMARY KEY,
    route_id INTEGER REFERENCES routes(id) ON DELETE CASCADE,
    vehicle_id INTEGER REFERENCES vehicles(id) ON DELETE CASCADE,
    position_time TIMESTAMP NOT NULL DEFAULT NOW(),
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL
);

-- Правила вождения по странам (справочник для отчётов и будущих проверок)
CREATE TABLE IF NOT EXISTS country_rules (
    id SERIAL PRIMARY KEY,
    country_code VARCHAR(2) NOT NULL UNIQUE,
    max_drive_hours NUMERIC(5,2) NOT NULL DEFAULT 9,
    break_after_hours NUMERIC(5,2) NOT NULL DEFAULT 4.5,
    break_duration_minutes INTEGER NOT NULL DEFAULT 45
);

INSERT INTO country_rules (country_code, max_drive_hours, break_after_hours, break_duration_minutes)
VALUES
    ('UA', 9, 4.5, 45),
    ('PL', 9, 4.5, 45),
    ('DE', 9, 4.5, 45),
    ('FR', 9, 4.5, 45)
ON CONFLICT (country_code) DO NOTHING;

ALTER TABLE drivers ADD COLUMN IF NOT EXISTS drive_hours_today NUMERIC(5,2) DEFAULT 0;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS last_break_at TIMESTAMP;
ALTER TABLE drivers ADD COLUMN IF NOT EXISTS current_country_code VARCHAR(2);

-- --- Расширения: ORS / сегменты маршрута (см. migration_routing_ors_segments.sql) ---
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS empty_weight_kg NUMERIC(12,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS routing_vehicle_type VARCHAR(20) NOT NULL DEFAULT 'goods';
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS payload_kg NUMERIC(12,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS brand_model VARCHAR(255);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS height_m NUMERIC(8,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS width_m NUMERIC(8,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS length_m NUMERIC(8,2);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS vehicle_category VARCHAR(50);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS fuel_type VARCHAR(30);
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS avg_consumption_l_100km NUMERIC(8,2);

CREATE TABLE IF NOT EXISTS route_segments (
    id SERIAL PRIMARY KEY,
    route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    sequence_index INTEGER NOT NULL,
    from_point_id INTEGER REFERENCES route_points(id) ON DELETE SET NULL,
    to_point_id INTEGER REFERENCES route_points(id) ON DELETE SET NULL,
    gross_weight_kg NUMERIC(14,3) NOT NULL,
    distance_m NUMERIC(14,3),
    duration_s NUMERIC(12,3),
    geometry_encoded TEXT,
    provider VARCHAR(30) NOT NULL DEFAULT 'ors',
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE(route_id, sequence_index)
);
CREATE INDEX IF NOT EXISTS idx_route_segments_route ON route_segments(route_id);

CREATE TABLE IF NOT EXISTS route_reoptimizations (
    id SERIAL PRIMARY KEY,
    route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
    from_point_id INTEGER REFERENCES route_points(id) ON DELETE SET NULL,
    reason TEXT,
    old_metrics JSONB,
    new_metrics JSONB,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_route_reopt_route ON route_reoptimizations(route_id);

CREATE TABLE IF NOT EXISTS support_tickets (
    id SERIAL PRIMARY KEY,
    company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
    from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject VARCHAR(500) NOT NULL,
    message TEXT NOT NULL,
    admin_reply TEXT,
    status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_company ON support_tickets(company_id);
CREATE INDEX IF NOT EXISTS idx_support_tickets_user ON support_tickets(from_user_id);

