const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query } = require('../db');
const { authMiddleware, JWT_SECRET } = require('../middleware/authMiddleware');
const { normalizeLicenseList, LICENSE_CATEGORY_IDS } = require('../constants/licenseCategories');

const router = express.Router();

// Регистрация пользователя (админ создаёт других пользователей)
router.post('/register', async (req, res) => {
  try {
    const { email, password, role, full_name, license_categories, experience_years } = req.body;

    if (!email || !password || !role) {
      return res.status(400).json({ message: 'Email, password and role are required' });
    }

    const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ message: 'User with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const roleNorm = String(role || '').trim().toUpperCase();
    const result = await query(
      `INSERT INTO users (email, password_hash, role, full_name)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, role, full_name`,
      [email, passwordHash, roleNorm, full_name || null]
    );

    const row = result.rows[0];
    const roleNormUpper = String(row.role || '').trim().toUpperCase();

    if (roleNormUpper === 'DRIVER') {
      const categories = normalizeLicenseList(license_categories);
      const invalid = (Array.isArray(license_categories) ? license_categories : [])
        .map((c) => String(c).trim().toUpperCase())
        .filter((c) => c && !LICENSE_CATEGORY_IDS.includes(c));
      if (invalid.length > 0) {
        return res.status(400).json({
          message: `Недопустимі категорії: ${invalid.join(', ')}`,
        });
      }
      let expYears = null;
      if (experience_years != null && experience_years !== '') {
        const n = Number(experience_years);
        if (!Number.isFinite(n) || n < 0 || n > 60) {
          return res.status(400).json({ message: 'Стаж: від 0 до 60 років' });
        }
        expYears = Math.floor(n);
      }
      await query(
        `INSERT INTO drivers (user_id, name, license_categories, experience_years)
         VALUES ($1, $2, $3, $4)`,
        [row.id, full_name || email, categories, expYears]
      );
    }

    res.status(201).json({ ...row, role: roleNormUpper });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// Логин
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const result = await query('SELECT id, email, password_hash, role FROM users WHERE email = $1', [email]);
    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const user = result.rows[0];
    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const role = String(user.role || '').trim().toUpperCase();
    const token = jwt.sign(
      { userId: user.id, email: user.email, role },
      JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.json({ token, user: { id: user.id, email: user.email, role } });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

/** Текущий пользователь по токену (роль из БД; при расхождении с JWT — новый token). */
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const userId = req.user.userId ?? req.user.id;
    const result = await query(
      'SELECT id, email, role, full_name, company_id FROM users WHERE id = $1',
      [userId]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ message: 'User not found' });
    }
    const row = result.rows[0];
    const role = String(row.role || '').trim().toUpperCase();
    const user = {
      id: row.id,
      email: row.email,
      role,
      full_name: row.full_name,
      company_id: row.company_id,
    };
    let token = null;
    if (role !== req.user.role) {
      token = jwt.sign({ userId: row.id, email: row.email, role }, JWT_SECRET, { expiresIn: '8h' });
    }
    res.json({ user, token });
  } catch (err) {
    console.error('Auth me error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;


