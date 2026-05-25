const express = require('express');
const bcrypt = require('bcryptjs');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');
const adminAccessStore = require('../services/adminAccessStore');

const router = express.Router();

function notifyAdminAccessDecision(adminId, companyId, approved) {
  try {
    const { emitAccessResponseToAdmin } = require('../ws');
    emitAccessResponseToAdmin(adminId, companyId, approved);
  } catch (e) {
    console.warn('notifyAdminAccessDecision:', e.message);
  }
}

// Создание компании менеджером
router.post('/', authMiddleware, requireRole('MANAGER'), async (req, res) => {
  try {
    const { name, password } = req.body;
    if (!name || !password) {
      return res.status(400).json({ message: 'Назва та пароль обов\'язкові' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const userId = req.user.userId ?? req.user.id;
    const result = await query(
      `INSERT INTO companies (name, password_hash, owner_user_id)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [name, passwordHash, userId]
    );

    const company = result.rows[0];

    await query('UPDATE users SET company_id = $1 WHERE id = $2', [company.id, userId]);

    res.status(201).json(company);
  } catch (err) {
    console.error('Create company error:', err);
    if (err.code === '23505') {
      return res.status(400).json({ message: 'Компанія з такою назвою вже існує' });
    }
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Менеджер: все свои компании (список)
router.get('/mine', authMiddleware, requireRole('MANAGER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    if (!userId) {
      return res.status(401).json({ message: 'User id not found in token' });
    }

    // Все компании, где менеджер владелец (owner_user_id)
    let result = await query(
      `SELECT c.*
       FROM companies c
       WHERE c.owner_user_id = $1
       ORDER BY c.created_at DESC`,
      [userId]
    );

    // Если пусто — компании, где пользователь привязан через company_id
    if (result.rows.length === 0) {
      result = await query(
        `SELECT c.*
         FROM companies c
         JOIN users u ON u.company_id = c.id
         WHERE u.id = $1
         ORDER BY c.created_at DESC`,
        [userId]
      );
    }

    res.json(result.rows);
  } catch (err) {
    console.error('Get my companies error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Менеджер: выбрать текущую компанию (для загрузки транспорта/маршрутов по ней)
router.post('/select', authMiddleware, requireRole('MANAGER'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const { companyId } = req.body;
    if (!companyId) {
      return res.status(400).json({ message: 'companyId required' });
    }
    await query('UPDATE users SET company_id = $1 WHERE id = $2', [companyId, userId]);
    res.json({ ok: true });
  } catch (err) {
    console.error('Select company error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Админ: запросить вход (HTTP + дублирует socket; админ опрашивает status). */
router.post('/admin-access/request', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyId = Number(req.body?.companyId);
    if (!Number.isFinite(companyId) || companyId <= 0) {
      return res.status(400).json({ message: 'companyId required' });
    }
    const c = await query(
      `SELECT c.id, c.owner_user_id FROM companies c WHERE c.id = $1`,
      [companyId]
    );
    if (c.rows.length === 0) {
      return res.status(404).json({ message: 'Компанія не знайдена' });
    }
    if (!c.rows[0].owner_user_id) {
      return res.status(400).json({ message: 'У компанії немає менеджера' });
    }
    adminAccessStore.setPending(userId, companyId);
    res.json({
      ok: true,
      companyId,
      managerUserId: Number(c.rows[0].owner_user_id),
    });
  } catch (err) {
    console.error('Admin access request error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Админ: статус ожидания (polling после «Войти»). */
router.get('/admin-access/status', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const status = adminAccessStore.getStatus(userId);
    if (!status) {
      return res.json({ pending: false, approved: false, denied: false, companyId: null });
    }
    res.json({
      pending: !status.approved && !status.denied,
      approved: Boolean(status.approved),
      denied: Boolean(status.denied),
      companyId: status.companyId,
    });
  } catch (err) {
    console.error('Admin access status error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Менеджер: разрешить/отклонить вход админа (HTTP, если socket до админа не дошёл). */
router.post('/admin-access/decision', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const managerUserId = req.user.userId ?? req.user.id;
    const adminId = Number(req.body?.adminId);
    const companyId = Number(req.body?.companyId);
    const approved = Boolean(req.body?.approved);

    if (!Number.isFinite(adminId) || !Number.isFinite(companyId)) {
      return res.status(400).json({ message: 'adminId і companyId обов\'язкові' });
    }

    const own = await query(
      `SELECT id FROM companies WHERE id = $1 AND owner_user_id = $2`,
      [companyId, managerUserId]
    );
    if (own.rows.length === 0 && req.user.role === 'MANAGER') {
      return res.status(403).json({ message: 'Немає прав на цю компанію' });
    }

    if (approved) {
      adminAccessStore.setApproved(adminId, companyId);
    } else {
      adminAccessStore.setDenied(adminId);
    }

    notifyAdminAccessDecision(adminId, companyId, approved);

    res.json({ ok: true, approved });
  } catch (err) {
    console.error('Admin access decision error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Админ: войти в компанию (временно company_id у пользователя ADMIN — для API «как у менеджера»). */
router.post('/admin/enter', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const companyId = Number(req.body?.companyId);
    if (!Number.isFinite(companyId) || companyId <= 0) {
      return res.status(400).json({ message: 'companyId required' });
    }
    const c = await query('SELECT id FROM companies WHERE id = $1', [companyId]);
    if (c.rows.length === 0) {
      return res.status(404).json({ message: 'Компанія не знайдена' });
    }
    await query('UPDATE users SET company_id = $1 WHERE id = $2 AND role = $3', [companyId, userId, 'ADMIN']);
    res.json({ ok: true, company_id: companyId });
  } catch (err) {
    console.error('Admin enter company error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Админ: выйти из режима просмотра компании */
router.post('/admin/leave', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    await query('UPDATE users SET company_id = NULL WHERE id = $1 AND role = $2', [userId, 'ADMIN']);
    adminAccessStore.clear(userId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Admin leave company error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Текущая компания пользователя
router.get('/my-company', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const result = await query(
      `SELECT c.id, c.name, c.created_at, c.owner_user_id
       FROM users u
       LEFT JOIN companies c ON c.id = u.company_id
       WHERE u.id = $1`,
      [userId]
    );
    const row = result.rows[0];
    if (!row || !row.id) {
      return res.json(null);
    }
    res.json(row);
  } catch (err) {
    console.error('Get my company error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист/водитель: отправить заявку на вступление в компанию
router.post('/join-request', authMiddleware, requireRole(['LOGIST', 'DRIVER']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const { companyName, password } = req.body;
    if (!companyName || !password) {
      return res.status(400).json({ message: 'companyName and password required' });
    }

    const userRes = await query('SELECT role, company_id FROM users WHERE id = $1', [userId]);
    const user = userRes.rows[0];
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (user.company_id) {
      return res.status(400).json({ message: 'Ви вже перебуваєте в компанії' });
    }

    const companyRes = await query('SELECT id, name, password_hash FROM companies WHERE name = $1', [companyName]);
    if (companyRes.rows.length === 0) {
      return res.status(404).json({ message: 'Компанія не знайдена' });
    }
    const company = companyRes.rows[0];

    const ok = await bcrypt.compare(password, company.password_hash);
    if (!ok) {
      return res.status(401).json({ message: 'Невірний пароль компанії' });
    }

    const existingPending = await query(
      `SELECT id
       FROM company_join_requests
       WHERE company_id = $1 AND user_id = $2 AND status = 'PENDING'`,
      [company.id, userId]
    );
    if (existingPending.rows.length > 0) {
      return res.status(400).json({ message: 'Заявку вже надіслано і очікується рішення менеджера' });
    }

    const requestRes = await query(
      `INSERT INTO company_join_requests (company_id, user_id, requested_role)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [company.id, userId, user.role]
    );
    res.status(201).json(requestRes.rows[0]);
  } catch (err) {
    console.error('Create join request error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логист/водитель: мои заявки
router.get('/join-requests/mine', authMiddleware, requireRole(['LOGIST', 'DRIVER']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const result = await query(
      `SELECT r.id, r.company_id, c.name AS company_name, r.requested_role, r.status, r.manager_comment, r.created_at, r.decided_at
       FROM company_join_requests r
       JOIN companies c ON c.id = r.company_id
       WHERE r.user_id = $1
       ORDER BY r.id DESC`,
      [userId]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get my join requests error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Менеджер / админ в режиме просмотра: входящие заявки
router.get('/join-requests/manager', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const role = req.user.role;
    let result;
    if (role === 'ADMIN') {
      result = await query(
        `SELECT r.id,
                r.company_id,
                c.name AS company_name,
                r.user_id,
                u.email AS user_email,
                u.full_name AS user_full_name,
                r.requested_role,
                r.status,
                r.manager_comment,
                r.created_at
         FROM company_join_requests r
         JOIN companies c ON c.id = r.company_id
         JOIN users u ON u.id = r.user_id
         WHERE r.company_id = (SELECT company_id FROM users WHERE id = $1)
           AND r.status = 'PENDING'
         ORDER BY r.id DESC`,
        [userId]
      );
    } else {
      result = await query(
        `SELECT r.id,
                r.company_id,
                c.name AS company_name,
                r.user_id,
                u.email AS user_email,
                u.full_name AS user_full_name,
                r.requested_role,
                r.status,
                r.manager_comment,
                r.created_at
         FROM company_join_requests r
         JOIN companies c ON c.id = r.company_id
         JOIN users u ON u.id = r.user_id
         WHERE c.owner_user_id = $1 AND r.status = 'PENDING'
         ORDER BY r.id DESC`,
        [userId]
      );
    }
    res.json(result.rows);
  } catch (err) {
    console.error('Get manager join requests error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Менеджер / админ в режиме просмотра: одобрить/отклонить заявку
router.post('/join-requests/:id/decision', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const managerUserId = req.user.userId ?? req.user.id;
    const role = req.user.role;
    const requestId = Number(req.params.id);
    const { approve, comment } = req.body;

    const reqRes = await query(
      `SELECT r.*, c.owner_user_id, c.name AS company_name, u.email, u.full_name
       FROM company_join_requests r
       JOIN companies c ON c.id = r.company_id
       JOIN users u ON u.id = r.user_id
       WHERE r.id = $1`,
      [requestId]
    );
    if (reqRes.rows.length === 0) {
      return res.status(404).json({ message: 'Request not found' });
    }
    const joinRequest = reqRes.rows[0];
    if (role === 'ADMIN') {
      const urow = await query('SELECT company_id FROM users WHERE id = $1', [managerUserId]);
      const adminCompanyId = urow.rows[0]?.company_id;
      if (!adminCompanyId || adminCompanyId !== joinRequest.company_id) {
        return res.status(403).json({ message: 'Request does not belong to your viewed company' });
      }
    } else if (joinRequest.owner_user_id !== managerUserId) {
      return res.status(403).json({ message: 'Request does not belong to your companies' });
    }
    if (joinRequest.status !== 'PENDING') {
      return res.status(400).json({ message: 'Request already decided' });
    }

    const newStatus = approve ? 'APPROVED' : 'REJECTED';
    await query(
      `UPDATE company_join_requests
       SET status = $1, manager_comment = $2, decided_at = NOW()
       WHERE id = $3`,
      [newStatus, comment || null, requestId]
    );

    if (approve) {
      await query('UPDATE users SET company_id = $1 WHERE id = $2', [joinRequest.company_id, joinRequest.user_id]);
      if (joinRequest.requested_role === 'DRIVER') {
        const existingDriver = await query('SELECT id FROM drivers WHERE user_id = $1', [joinRequest.user_id]);
        if (existingDriver.rows.length === 0) {
          await query(
            `INSERT INTO drivers (user_id, name)
             VALUES ($1, $2)`,
            [joinRequest.user_id, joinRequest.full_name || joinRequest.email]
          );
        }
      }
    }

    res.json({ ok: true, status: newStatus });
  } catch (err) {
    console.error('Decision join request error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Админ: список всех компаний с инфой о менеджере
router.get('/', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  try {
    const result = await query(
      `SELECT c.id,
              c.name,
              c.owner_user_id,
              c.created_at,
              u.full_name AS manager_name,
              u.email AS manager_email
       FROM companies c
       LEFT JOIN users u ON u.id = c.owner_user_id
       ORDER BY c.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get companies error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Админ: пока просто заглушка-запрос (WebSocket уже обрабатывает сами события)
router.post('/:id/enter-request', authMiddleware, requireRole('ADMIN'), async (req, res) => {
  const companyId = Number(req.params.id);
  console.log(`Admin user ${req.user.userId} запросил доступ в компанию ${companyId}`);
  res.json({ ok: true });
});

module.exports = router;


