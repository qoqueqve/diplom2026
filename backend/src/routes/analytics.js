const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/company/mine', authMiddleware, requireRole(['MANAGER', 'LOGIST', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.json({
        company_id: null,
        routes_by_status: {},
        orders_by_status: {},
        vehicles_total: 0,
        drivers_total: 0,
      });
    }

    const routesAgg = await query(
      `SELECT status, COUNT(*)::int AS cnt FROM routes WHERE company_id = $1 GROUP BY status`,
      [companyId]
    );
    const ordersAgg = await query(
      `SELECT status, COUNT(*)::int AS cnt FROM orders WHERE company_id = $1 GROUP BY status`,
      [companyId]
    );
    const vehiclesCount = await query(
      `SELECT COUNT(*)::int AS cnt FROM vehicles WHERE company_id = $1`,
      [companyId]
    );
    const driversCount = await query(
      `SELECT COUNT(*)::int AS cnt
       FROM drivers d
       JOIN users u ON u.id = d.user_id
       WHERE u.company_id = $1`,
      [companyId]
    );

    const routes_by_status = {};
    for (const row of routesAgg.rows) {
      routes_by_status[row.status] = row.cnt;
    }
    const orders_by_status = {};
    for (const row of ordersAgg.rows) {
      orders_by_status[row.status] = row.cnt;
    }

    res.json({
      company_id: companyId,
      routes_by_status,
      orders_by_status,
      vehicles_total: vehiclesCount.rows[0]?.cnt ?? 0,
      drivers_total: driversCount.rows[0]?.cnt ?? 0,
    });
  } catch (err) {
    console.error('Analytics error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;
