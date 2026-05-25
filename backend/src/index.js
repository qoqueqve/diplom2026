require('./loadEnv');

const express = require('express');
const cors = require('cors');
const { query } = require('./db');
const authRoutes = require('./routes/auth');
const vehicleRoutes = require('./routes/vehicles');
const orderRoutes = require('./routes/orders');
const routeRoutes = require('./routes/routes');
const companiesRoutes = require('./routes/companies');
const supportRoutes = require('./routes/support');
const companyUsersRoutes = require('./routes/companyUsers');
const mapsRoutes = require('./routes/maps');
const analyticsRoutes = require('./routes/analytics');
const countryRulesRoutes = require('./routes/countryRules');
const assignmentRoutes = require('./routes/assignment');
const ors = require('./services/openRouteService');
const { initWebSocket, getHttpServer } = require('./ws');
const { runMigrations } = require('./migrate');

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: '2mb' }));

app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      message:
        'Тіло запиту занадто велике. Для довгого маршруту передавайте overview_polyline, а не повний route_path.',
      code: 'PAYLOAD_TOO_LARGE',
    });
  }
  return next(err);
});

// Основные маршруты API
app.use('/api/auth', authRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/companies', companiesRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/company-users', companyUsersRoutes);
app.use('/api/maps', mapsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/country-rules', countryRulesRoutes);
app.use('/api/assignment', assignmentRoutes);

// Проверка ORS (HeiGIT URL + ключ)
app.get('/api/health/ors', async (req, res) => {
  const keyInfo = ors.describeApiKey();
  if (!ors.hasApiKey()) {
    return res.status(503).json({
      ok: false,
      message: 'OPENROUTESERVICE_API_KEY не налаштовано',
      base_url: ors.getBaseUrl(),
      key: keyInfo,
    });
  }
  try {
    const r = await ors.directionsHgvSegment(
      { lng: 30.5234, lat: 50.4501 },
      { lng: 30.63, lat: 50.48 },
      { grossWeightTons: 10, vehicleType: 'goods' }
    );
    return res.json({
      ok: true,
      base_url: ors.getBaseUrl(),
      key: keyInfo,
      distance_m: r.distance_m,
      polyline_chars: r.geometry_encoded?.length ?? 0,
    });
  } catch (e) {
    return res.status(e.status === 403 ? 403 : 502).json({
      ok: false,
      base_url: ors.getBaseUrl(),
      key: keyInfo,
      status: e.status ?? null,
      message: e.message,
      hint:
        e.status === 403
          ? 'Шлюз HeiGIT (Tyk) відхиляє цей ключ. На https://account.heigit.org/manage/key видаліть старий ключ, створіть новий, вставте в backend/.env і перезапустіть сервер. key_id у відповіді має змінитися. Перевірка в браузері: openrouteservice.org/dev → API docs → сервер api.heigit.org.'
          : 'Перевірте квоту на account.heigit.org/manage/key',
    });
  }
});

// Simple health check + проверка соединения с БД
app.get('/api/health', async (req, res) => {
  try {
    const result = await query('SELECT NOW() as now');
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      dbTime: result.rows[0].now,
    });
  } catch (err) {
    console.error('Health check DB error:', err);
    res.status(500).json({ status: 'error', message: 'DB connection failed' });
  }
});

// Инициализация WebSocket-сервера поверх Express
initWebSocket(app);

const PORT = process.env.PORT || 4000;
const server = getHttpServer();

async function probeOrsOnStartup() {
  if (!ors.hasApiKey()) return;
  try {
    await ors.directionsHgvSegment(
      { lng: 30.5234, lat: 50.4501 },
      { lng: 30.63, lat: 50.48 },
      { grossWeightTons: 10, vehicleType: 'goods' }
    );
    console.log(`[ORS] OK — ${ors.getBaseUrl()}`);
  } catch (e) {
    console.error(
      `[ORS] Проверка не прошла (${e.status || '?'}): ${e.message}`,
      `\n  URL: ${ors.getBaseUrl()}/v2/directions/driving-hgv/json`,
      `\n  Ключ (key_id): ${ors.describeApiKey().key_id || '—'}`,
      '\n  Tyk отклоняет ключ на ВСЕХ эндпоинтах — это не путь и не Google. Проверка: account.heigit.org/manage/key'
    );
  }
}

runMigrations()
  .then(async () => {
    await probeOrsOnStartup();
    server.listen(PORT, () => {
      console.log(`Backend HTTP+WebSocket server is running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[migrate] Не удалось применить миграции:', err.message);
    process.exit(1);
  });


