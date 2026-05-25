require('../src/loadEnv');
const { query } = require('../src/db');

(async () => {
  try {
    const cols = await query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'routes' ORDER BY 1`
    );
    console.log('columns:', cols.rows.map((x) => x.column_name).join(', '));

    const route = await query('SELECT id, status, driver_id, started_at FROM routes WHERE id = 1');
    console.log('route 1:', route.rows[0]);

    const status = 'IN_PROGRESS';
    const u = await query(
      `UPDATE routes
       SET status = $1,
           started_at = CASE WHEN $2 AND started_at IS NULL THEN NOW() ELSE started_at END,
           finished_at = CASE WHEN $3 THEN NOW() ELSE finished_at END
       WHERE id = $4
       RETURNING id, status, started_at`,
      [status, status === 'IN_PROGRESS', status === 'COMPLETED', 1]
    );
    console.log('update ok:', u.rows[0]);
  } catch (e) {
    console.error('ERR', e.code, e.message);
  }
  process.exit(0);
})();
