const express = require('express');
const { query } = require('../db');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');
const { getAssignmentSuggestions } = require('../services/assignmentSuggestions');

const router = express.Router();

router.get(
  '/suggestions',
  authMiddleware,
  requireRole(['LOGIST', 'MANAGER', 'ADMIN']),
  async (req, res) => {
    try {
      const userId = req.user.userId ?? req.user.id;
      const companyRes = await query('SELECT company_id FROM users WHERE id = $1', [userId]);
      const companyId = companyRes.rows[0]?.company_id;
      if (!companyId) {
        return res.json({
          required_cargo_kg: 0,
          planned_distance_km: null,
          vehicles: [],
          drivers: [],
        });
      }

      const orderIdsRaw = req.query.order_ids;
      const orderIds =
        typeof orderIdsRaw === 'string' && orderIdsRaw.trim()
          ? orderIdsRaw
              .split(',')
              .map((x) => Number(x.trim()))
              .filter((n) => Number.isFinite(n) && n > 0)
          : [];

      let points = [];
      if (req.query.points_json) {
        try {
          points = JSON.parse(String(req.query.points_json));
        } catch {
          points = [];
        }
      }

      const plannedKm = req.query.planned_distance_km;
      const days = req.query.days;

      const vehicleIdRaw = req.query.vehicle_id;
      const vehicle_id =
        vehicleIdRaw != null && vehicleIdRaw !== '' ? Number(vehicleIdRaw) : null;

      const maxCargoRaw = req.query.max_cargo_kg;
      const max_cargo_kg =
        maxCargoRaw != null && maxCargoRaw !== '' ? Number(maxCargoRaw) : null;

      const result = await getAssignmentSuggestions(companyId, {
        orderIds,
        points,
        initialCargoKg: Number(req.query.initial_cargo_kg) || 0,
        max_cargo_kg: Number.isFinite(max_cargo_kg) && max_cargo_kg > 0 ? max_cargo_kg : null,
        planned_distance_km: plannedKm != null && plannedKm !== '' ? Number(plannedKm) : null,
        days: days != null ? Number(days) : 7,
        vehicle_id: Number.isFinite(vehicle_id) ? vehicle_id : null,
      });

      res.json(result);
    } catch (err) {
      console.error('Assignment suggestions error:', err);
      res.status(500).json({ message: 'Internal server error' });
    }
  }
);

module.exports = router;
