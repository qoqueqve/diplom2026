const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/authMiddleware');
const googleMaps = require('../services/googleMapsService');

const router = express.Router();

function decodePolyline(encoded) {
  if (!encoded) return [];
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

router.use(authMiddleware, requireRole(['LOGIST', 'MANAGER', 'ADMIN']));

// GET /api/maps/geocode?q=...
router.get('/geocode', async (req, res) => {
  try {
    const q = req.query.q || req.query.address;
    if (!q || !String(q).trim()) {
      return res.status(400).json({ message: 'Параметр q (адреса) обов\'язковий' });
    }
    if (!googleMaps.hasApiKey()) {
      return res.status(503).json({
        message: 'На сервері не налаштовано GOOGLE_MAPS_API_KEY',
        code: 'NO_API_KEY',
      });
    }
    const data = await googleMaps.geocodeAddress(String(q));
    res.json({
      status: data.status,
      results: (data.results || []).map((r) => ({
        formatted_address: r.formatted_address,
        lat: r.geometry?.location?.lat,
        lng: r.geometry?.location?.lng,
        place_id: r.place_id,
      })),
    });
  } catch (err) {
    if (err.code === 'NO_API_KEY') {
      return res.status(503).json({ message: err.message, code: err.code });
    }
    console.error('Geocode error:', err);
    res.status(500).json({ message: err.message || 'Geocode failed' });
  }
});

// GET /api/maps/directions?origin_lat=&origin_lng=&dest_lat=&dest_lng=&waypoints=lat1,lng1|lat2,lng2&traffic=1
router.get('/directions', async (req, res) => {
  try {
    const olat = Number(req.query.origin_lat);
    const olng = Number(req.query.origin_lng);
    const dlat = Number(req.query.dest_lat);
    const dlng = Number(req.query.dest_lng);
    if ([olat, olng, dlat, dlng].some((n) => Number.isNaN(n))) {
      return res.status(400).json({ message: 'origin_lat, origin_lng, dest_lat, dest_lng обов\'язкові' });
    }
    if (!googleMaps.hasApiKey()) {
      return res.status(503).json({
        message: 'На сервері не налаштовано GOOGLE_MAPS_API_KEY',
        code: 'NO_API_KEY',
      });
    }
    let waypoints = [];
    if (req.query.waypoints && String(req.query.waypoints).trim()) {
      waypoints = String(req.query.waypoints)
        .split('|')
        .map((pair) => {
          const [lat, lng] = pair.split(',').map(Number);
          return { lat, lng };
        })
        .filter((p) => !Number.isNaN(p.lat) && !Number.isNaN(p.lng));
    }
    const useTraffic = req.query.traffic === '1' || req.query.traffic === 'true';
    const data = await googleMaps.directions(
      { lat: olat, lng: olng },
      { lat: dlat, lng: dlng },
      waypoints,
      useTraffic ? { departureTime: 'now' } : {}
    );
    const r0 = data.routes?.[0];
    if (!r0) {
      return res.json({ status: data.status, route: null, legs: [] });
    }
    let distanceM = 0;
    let durationS = 0;
    const legs = (r0.legs || []).map((leg) => {
      const d = leg.distance?.value ?? 0;
      const t = leg.duration_in_traffic?.value ?? leg.duration?.value ?? 0;
      distanceM += d;
      durationS += t;
      return {
        distance_m: d,
        duration_s: t,
        start_address: leg.start_address,
        end_address: leg.end_address,
      };
    });
    const route_path = [];
    for (const leg of r0.legs || []) {
      for (const step of leg.steps || []) {
        const pts = decodePolyline(step.polyline?.points || '');
        for (const p of pts) {
          const prev = route_path[route_path.length - 1];
          if (!prev || prev.lat !== p.lat || prev.lng !== p.lng) {
            route_path.push(p);
          }
        }
      }
    }
    res.json({
      status: data.status,
      overview_polyline: r0.overview_polyline?.points || null,
      route_path,
      distance_m: distanceM,
      duration_s: durationS,
      legs,
    });
  } catch (err) {
    if (err.code === 'NO_API_KEY') {
      return res.status(503).json({ message: err.message, code: err.code });
    }
    console.error('Directions error:', err);
    res.status(500).json({ message: err.message || 'Directions failed' });
  }
});

// POST /api/maps/distance-matrix  { origins: [{lat,lng}], destinations: [{lat,lng}] }
router.post('/distance-matrix', async (req, res) => {
  try {
    const { origins = [], destinations = [] } = req.body;
    if (!Array.isArray(origins) || !Array.isArray(destinations) || origins.length === 0 || destinations.length === 0) {
      return res.status(400).json({ message: 'origins і destinations — непусті масиви {lat,lng}' });
    }
    if (!googleMaps.hasApiKey()) {
      return res.status(503).json({
        message: 'На сервері не налаштовано GOOGLE_MAPS_API_KEY',
        code: 'NO_API_KEY',
      });
    }
    const data = await googleMaps.distanceMatrix(origins, destinations);
    res.json({
      status: data.status,
      rows: data.rows,
      origin_addresses: data.origin_addresses,
      destination_addresses: data.destination_addresses,
    });
  } catch (err) {
    if (err.code === 'NO_API_KEY') {
      return res.status(503).json({ message: err.message, code: err.code });
    }
    console.error('Distance matrix error:', err);
    res.status(500).json({ message: err.message || 'Distance matrix failed' });
  }
});

const { planRouteFuelStops } = require('../services/planRouteFuelStops');

// POST /api/maps/fuel-stops  { route_path, consumption_l_100km, tank_liters?, vehicle_type? }
router.post('/fuel-stops', async (req, res) => {
  try {
    const {
      route_path: routePathBody = [],
      overview_polyline: overviewPolyline,
      consumption_l_100km: consumption,
      tank_liters: tankLitersBody,
      vehicle_type,
      routing_vehicle_type,
      fuel_tank_liters,
      allowed_fuel_brands,
    } = req.body;

    let routePath = Array.isArray(routePathBody) ? routePathBody : [];
    if (
      routePath.length < 2 &&
      overviewPolyline != null &&
      String(overviewPolyline).trim()
    ) {
      routePath = decodePolyline(String(overviewPolyline).trim());
    }
    if (!Array.isArray(routePath) || routePath.length < 2) {
      return res.status(400).json({
        message: 'Потрібні overview_polyline або route_path (мінімум 2 точки)',
      });
    }
    const cons = Number(consumption);
    if (!Number.isFinite(cons) || cons <= 0) {
      return res.status(400).json({ message: 'consumption_l_100km обов\'язковий' });
    }
    if (!googleMaps.hasApiKey()) {
      return res.status(503).json({
        message: 'Для пошуку АЗС потрібен GOOGLE_MAPS_API_KEY (Places API)',
        code: 'NO_API_KEY',
      });
    }

    const vehicleRow = {
      type: vehicle_type,
      routing_vehicle_type,
      fuel_tank_liters: tankLitersBody ?? fuel_tank_liters,
      consumption_l_100km: cons,
    };
    const plan = await planRouteFuelStops(routePath, vehicleRow, {
      tank_liters: tankLitersBody,
      allowed_fuel_brands,
    });

    res.json({
      total_distance_m: plan.total_distance_m,
      range_km: plan.range_km,
      range_m: plan.range_m,
      tank_liters: plan.tank_liters,
      consumption_l_100km: plan.consumption_l_100km,
      usable_liters: plan.usable_liters,
      reserve_liters: plan.reserve_liters,
      reserve_fraction: plan.reserve_fraction,
      stops: plan.stops,
      tank_source: plan.tank_source,
      google_places_configured: plan.google_places_configured,
      allowed_fuel_brands: plan.allowed_fuel_brands,
      plan_warnings: plan.plan_warnings,
    });
  } catch (err) {
    if (err.code === 'NO_API_KEY') {
      return res.status(503).json({ message: err.message, code: err.code });
    }
    console.error('Fuel stops error:', err);
    res.status(500).json({ message: err.message || 'Fuel stops failed' });
  }
});

module.exports = router;
