const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');
const { normalizeLicenseList, LICENSE_CATEGORY_IDS } = require('../constants/licenseCategories');

const router = express.Router();

async function getManagerCompanyId(req) {
  const userId = req.user.userId ?? req.user.id;
  const company = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
  return company.rows[0]?.company_id ?? null;
}

async function assertCompanyDriver(managerCompanyId, driverUserId) {
  const res = await query(
    `SELECT u.id, u.email, u.full_name, u.role, u.is_blocked, u.block_reason,
            d.id AS driver_id, d.license_categories, d.experience_years, d.phone
     FROM users u
     LEFT JOIN drivers d ON d.user_id = u.id
     WHERE u.id = $1 AND u.company_id = $2 AND u.role = 'DRIVER'`,
    [driverUserId, managerCompanyId]
  );
  if (res.rows.length === 0) {
    return { error: { status: 404, message: 'Водія не знайдено у вашій компанії' } };
  }
  return { row: res.rows[0] };
}

// Логисты и водители текущей компании (менеджер/логист)
router.get('/mine', authMiddleware, requireRole(['MANAGER', 'LOGIST', 'ADMIN']), async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const company = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
    if (company.rows.length === 0) {
      return res.json({ logist: [], driver: [] });
    }

    const companyId = company.rows[0].company_id;
    if (!companyId) {
      return res.json({ logist: [], driver: [] });
    }

    const result = await query(
      `SELECT u.id, u.email, u.full_name, u.role, u.is_blocked, u.block_reason,
              d.id AS driver_id,
              d.license_categories,
              d.experience_years,
              d.phone
       FROM users u
       LEFT JOIN drivers d ON d.user_id = u.id
       WHERE u.company_id = $1 AND u.role IN ('LOGIST', 'DRIVER')
       ORDER BY u.role, u.full_name NULLS LAST, u.email`,
      [companyId]
    );

    const drivers = result.rows.filter((u) => u.role === 'DRIVER');
    for (const du of drivers) {
      await query(
        `INSERT INTO drivers (user_id, name)
         SELECT $1, COALESCE(NULLIF(TRIM($2), ''), $3)
         WHERE NOT EXISTS (SELECT 1 FROM drivers WHERE user_id = $1)`,
        [du.id, du.full_name, du.email]
      );
    }

    const enriched = result.rows.map((row) => ({
      id: row.id,
      email: row.email,
      full_name: row.full_name,
      role: row.role,
      is_blocked: row.is_blocked,
      block_reason: row.block_reason,
      driver_id: row.driver_id,
      license_categories: normalizeLicenseList(row.license_categories),
      experience_years: row.experience_years != null ? Number(row.experience_years) : null,
      phone: row.phone,
    }));

    res.json({
      logist: enriched.filter((u) => u.role === 'LOGIST'),
      driver: enriched.filter((u) => u.role === 'DRIVER'),
    });
  } catch (err) {
    console.error('Get company users error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Менеджер: профиль водителя (права, стаж) */
router.get(
  '/drivers/:userId/profile',
  authMiddleware,
  requireRole(['MANAGER', 'ADMIN']),
  async (req, res) => {
    try {
      const companyId = await getManagerCompanyId(req);
      if (!companyId) {
        return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
      }
      const driverUserId = Number(req.params.userId);
      const access = await assertCompanyDriver(companyId, driverUserId);
      if (access.error) {
        return res.status(access.error.status).json({ message: access.error.message });
      }
      const row = access.row;
      res.json({
        user_id: row.id,
        driver_id: row.driver_id,
        email: row.email,
        full_name: row.full_name,
        is_blocked: row.is_blocked,
        phone: row.phone,
        license_categories: normalizeLicenseList(row.license_categories),
        experience_years: row.experience_years != null ? Number(row.experience_years) : null,
      });
    } catch (err) {
      console.error('Driver profile get error:', err);
      res.status(500).json({ message: 'Internal server error' });
    }
  }
);

router.patch(
  '/drivers/:userId/profile',
  authMiddleware,
  requireRole(['MANAGER', 'ADMIN']),
  async (req, res) => {
    try {
      const companyId = await getManagerCompanyId(req);
      if (!companyId) {
        return res.status(400).json({ message: "Користувача не прив'язано до компанії" });
      }
      const driverUserId = Number(req.params.userId);
      const access = await assertCompanyDriver(companyId, driverUserId);
      if (access.error) {
        return res.status(access.error.status).json({ message: access.error.message });
      }

      const categories = normalizeLicenseList(req.body?.license_categories);
      const invalid = (Array.isArray(req.body?.license_categories) ? req.body.license_categories : [])
        .map((c) => String(c).trim().toUpperCase())
        .filter((c) => c && !LICENSE_CATEGORY_IDS.includes(c));
      if (invalid.length > 0) {
        return res.status(400).json({
          message: `Недопустимі категорії: ${invalid.join(', ')}. Допустимо: ${LICENSE_CATEGORY_IDS.join(', ')}`,
        });
      }

      let experienceYears = access.row.experience_years;
      if (req.body?.experience_years !== undefined) {
        const raw = req.body.experience_years;
        if (raw === null || raw === '') {
          experienceYears = null;
        } else {
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0 || n > 60) {
            return res.status(400).json({ message: 'Стаж: число від 0 до 60 років' });
          }
          experienceYears = Math.floor(n);
        }
      }

      let phone = access.row.phone;
      if (req.body?.phone !== undefined) {
        phone = req.body.phone ? String(req.body.phone).trim() || null : null;
      }

      const existingDriver = await query('SELECT id FROM drivers WHERE user_id = $1', [driverUserId]);
      if (existingDriver.rows.length > 0) {
        await query(
          `UPDATE drivers
           SET license_categories = $1,
               experience_years = $2,
               phone = $3,
               updated_at = NOW()
           WHERE user_id = $4`,
          [categories, experienceYears, phone, driverUserId]
        );
      } else {
        await query(
          `INSERT INTO drivers (user_id, name, license_categories, experience_years, phone)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            driverUserId,
            access.row.full_name || access.row.email,
            categories,
            experienceYears,
            phone,
          ]
        );
      }

      const updated = await assertCompanyDriver(companyId, driverUserId);
      const row = updated.row;
      res.json({
        user_id: row.id,
        driver_id: row.driver_id,
        license_categories: normalizeLicenseList(row.license_categories),
        experience_years: row.experience_years != null ? Number(row.experience_years) : null,
        phone: row.phone,
      });
    } catch (err) {
      console.error('Driver profile patch error:', err);
      res.status(500).json({ message: 'Internal server error' });
    }
  }
);

// Заблокировать пользователя
router.post('/:id/block', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const { reason } = req.body;

    await query(
      'UPDATE users SET is_blocked = TRUE, block_reason = $1 WHERE id = $2',
      [reason || 'Заблоковано менеджером', userId]
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('Block user error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Разблокировать пользователя
router.post('/:id/unblock', authMiddleware, requireRole(['MANAGER', 'ADMIN']), async (req, res) => {
  try {
    const userId = Number(req.params.id);

    await query(
      'UPDATE users SET is_blocked = FALSE, block_reason = NULL WHERE id = $1',
      [userId]
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('Unblock user error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;