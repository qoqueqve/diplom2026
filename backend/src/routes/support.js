const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');

const router = express.Router();

// Менеджер / админ в режиме просмотра: создать тикет
router.post('/tickets', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const { subject, message } = req.body;
    if (!subject || !message) {
      return res.status(400).json({ message: 'Тема та повідомлення обов\'язкові' });
    }

    const userId = req.user.userId ?? req.user.id;
    const role = req.user.role;
    let companyId = null;
    if (role === 'ADMIN') {
      const row = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
      companyId = row.rows[0]?.company_id;
      if (!companyId) {
        return res.status(400).json({ message: 'Спочатку увійдіть у компанію (режим перегляду)' });
      }
    } else {
      const companyRes = await query(
        'SELECT id FROM companies WHERE owner_user_id = $1',
        [userId]
      );
      if (companyRes.rows.length === 0) {
        return res.status(400).json({ message: 'У менеджера немає компанії' });
      }
      companyId = companyRes.rows[0].id;
    }

    const result = await query(
      `INSERT INTO support_tickets (company_id, from_user_id, subject, message)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [companyId, userId, subject, message]
    );

    res.status(201).json(result.rows[0]);
  } catch (err) {
    console.error('Create ticket error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Менеджер / админ в режиме просмотра: тикеты по текущей компании
router.get('/tickets/mine', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const role = req.user.role;
    let result;
    if (role === 'ADMIN') {
      result = await query(
        `SELECT st.* FROM support_tickets st
         WHERE st.company_id = (SELECT company_id FROM users WHERE id = $1)
         ORDER BY st.created_at DESC`,
        [userId]
      );
    } else {
      result = await query(
        `SELECT * FROM support_tickets
         WHERE from_user_id = $1
         ORDER BY created_at DESC`,
        [userId]
      );
    }
    res.json(result.rows);
  } catch (err) {
    console.error('Get my tickets error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Админ: все тикеты
router.get('/tickets', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const result = await query(
      `SELECT st.*, c.name AS company_name, u.full_name AS manager_name, u.email AS manager_email
       FROM support_tickets st
       LEFT JOIN companies c ON c.id = st.company_id
       LEFT JOIN users u ON u.id = st.from_user_id
       ORDER BY st.status, st.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get all tickets error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Админ: ответить на тикет
router.post('/tickets/:id/reply', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const ticketId = Number(req.params.id);
    const { reply } = req.body;
    if (!ticketId || !reply) {
      return res.status(400).json({ message: 'Некоректний id або порожня відповідь' });
    }

    const result = await query(
      `UPDATE support_tickets
       SET admin_reply = $1,
           status = 'IN_PROGRESS',
           updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [reply, ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Тікет не знайдено' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Reply ticket error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Админ: закрыть тикет
router.post('/tickets/:id/close', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const ticketId = Number(req.params.id);
    if (!ticketId) {
      return res.status(400).json({ message: 'Некоректний id тікета' });
    }

    const result = await query(
      `UPDATE support_tickets
       SET status = 'CLOSED',
           closed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Тікет не знайдено' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('Close ticket error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;


