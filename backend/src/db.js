const { Pool } = require('pg');

function buildPoolConfig() {
  const conn = String(process.env.DATABASE_URL || '').trim();
  if (conn) {
    return { connectionString: conn };
  }
  return {
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || 'password',
    database: process.env.PGDATABASE || 'logistics_db',
  };
}

const poolConfig = buildPoolConfig();
if (process.env.NODE_ENV !== 'production') {
  const src = poolConfig.connectionString ? 'DATABASE_URL' : 'PGHOST/PGPORT/PGUSER/PGDATABASE';
  console.log('[db] Пул PostgreSQL:', src);
}

const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client', err);
});

async function query(text, params) {
  const start = Date.now();
  const res = await pool.query(text, params);
  const duration = Date.now() - start;
  console.log('executed query', { text, duration, rows: res.rowCount });
  return res;
}

module.exports = {
  pool,
  query,
};