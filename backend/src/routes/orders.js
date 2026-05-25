const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');

const router = express.Router();

// Получить все заказы
router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await query('SELECT * FROM orders ORDER BY id DESC');
    res.json(result.rows);
  } catch (err) {
    console.error('Get orders error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Создать заказ
router.post('/', authMiddleware, async (req, res) => {
  try {
    const { address, lat, lng, weight } = req.body;

    const result = await query(
      `INSERT INTO orders (address, lat, lng, weight)
       VALUES ($1,$2,$3,$4)
       RETURNING *`,
      [address, lat, lng, weight]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create order error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Заказы текущей компании
router.get('/company/mine', authMiddleware, requireRole(['MANAGER', 'LOGIST', 'DRIVER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.json([]);
    }

    const result = await query(
      `SELECT id, company_id, address, lat, lng, weight, status, assigned_route_id, created_at, delivered_at
       FROM orders
       WHERE company_id = $1
       ORDER BY id DESC`,
      [companyId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get company orders error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист: создать заказ в своей компании
router.post('/company/mine', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const { address, lat, lng, weight, status } = req.body;
    if (!address || lat == null || lng == null || weight == null) {
      return res.status(400).json({ message: 'address, lat, lng, weight required' });
    }

    const result = await query(
      `INSERT INTO orders (company_id, address, lat, lng, weight, status)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6, 'NEW'))
       RETURNING *`,
      [companyId, address, lat, lng, weight, status]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create company order error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист: обновить заказ компании
router.put('/company/mine/:id', authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const orderId = Number(req.params.id);

    const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    const companyId = companyRes.rows[0]?.company_id;
    if (!companyId) {
      return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
    }

    const exists = await query('SELECT id FROM orders WHERE id = $1 AND company_id = $2', [orderId, companyId]);
    if (exists.rows.length === 0) {
      return res.status(404).json({ message: 'Order not found in your company' });
    }

    const { address, lat, lng, weight, status } = req.body;
    const result = await query(
      `UPDATE orders
       SET address = COALESCE($1, address),
           lat = COALESCE($2, lat),
           lng = COALESCE($3, lng),
           weight = COALESCE($4, weight),
           status = COALESCE($5, status)
       WHERE id = $6
       RETURNING *`,
      [address, lat, lng, weight, status, orderId]
    );
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Update company order error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;


