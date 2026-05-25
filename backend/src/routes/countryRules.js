const express = require('express');
const { query } = require('../db');
const { authMiddleware } = require('../middleware/authMiddleware');

const router = express.Router();

// Справочник правил по странам (для отчётов / будущих ограничений водителя)
router.get('/', authMiddleware, async (req, res) => {
  try {
    const result = await query(
      `SELECT id, country_code, max_drive_hours, break_after_hours, break_duration_minutes
       FROM country_rules
       ORDER BY country_code`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('country_rules list error:', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

module.exports = router;
