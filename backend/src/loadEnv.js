const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

// 1) backend/.env (предпочтительно)
// 2) cwd
// 3) backend/.env от корня репозитория
// 4) frontend/frontend-app/.env — если backend/.env ещё не создавали (удобно для диплома)
const candidates = [
  path.resolve(__dirname, '..', '.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), 'backend', '.env'),
  path.resolve(__dirname, '..', '..', 'frontend', 'frontend-app', '.env'),
];

let loadedPath = null;
for (const envPath of candidates) {
  if (fs.existsSync(envPath)) {
    const result = dotenv.config({ path: envPath });
    if (result.error) {
      console.warn('[env] Ошибка чтения', envPath, result.error.message);
    } else {
      loadedPath = envPath;
    }
    break;
  }
}

const frontendEnvPath = path.resolve(__dirname, '..', '..', 'frontend', 'frontend-app', '.env');

// Если ключи не подхватились (другое имя переменной во фронтовом .env)
if (fs.existsSync(frontendEnvPath)) {
  try {
    const parsed = dotenv.parse(fs.readFileSync(frontendEnvPath));

    if (!String(process.env.GOOGLE_MAPS_API_KEY || '').trim()) {
      const g = parsed.GOOGLE_MAPS_API_KEY || parsed.VITE_GOOGLE_MAPS_API_KEY;
      if (g) {
        process.env.GOOGLE_MAPS_API_KEY = String(g).trim();
        if (loadedPath && !loadedPath.includes('frontend-app')) {
          console.warn(
            '[env] GOOGLE_MAPS_API_KEY дополнен из frontend/frontend-app/.env (в backend/.env ключ пустой).'
          );
        }
      }
    }

    if (!String(process.env.OPENROUTESERVICE_API_KEY || '').trim()) {
      const orsKey =
        parsed.OPENROUTESERVICE_API_KEY ||
        parsed.VITE_OPENROUTESERVICE_API_KEY;
      if (orsKey) {
        process.env.OPENROUTESERVICE_API_KEY = String(orsKey).trim();
        if (loadedPath && !loadedPath.includes('frontend-app')) {
          console.warn(
            '[env] OPENROUTESERVICE_API_KEY дополнен из frontend/frontend-app/.env (в backend/.env ключ пустой).'
          );
        }
      }
    }
  } catch (e) {
    console.warn('[env] Не удалось прочитать frontend .env для ключей API:', e.message);
  }
}

if (!loadedPath) {
  console.warn('[env] Ни один .env не найден. Создайте backend/.env (скопируйте из .env.example). Искали:\n  -', candidates.join('\n  - '));
} else if (loadedPath.includes('frontend-app')) {
  console.warn(
    '[env] Загружен',
    loadedPath,
    '— для продакшена лучше завести отдельный backend/.env (ключи и БД только на сервере).'
  );
}

if (!String(process.env.GOOGLE_MAPS_API_KEY || '').trim()) {
  console.warn(
    '[env] GOOGLE_MAPS_API_KEY пустой — /api/maps/geocode вернёт 503. Задайте GOOGLE_MAPS_API_KEY или VITE_GOOGLE_MAPS_API_KEY во frontend/frontend-app/.env'
  );
}

if (!String(process.env.OPENROUTESERVICE_API_KEY || '').trim()) {
  console.warn(
    '[env] OPENROUTESERVICE_API_KEY пустой — маршруты HGV по сегментам (ORS) отключены. Ключ: https://openrouteservice.org/dev/#/signup'
  );
} else {
  console.log('[env] OPENROUTESERVICE_API_KEY загружен (проверка ORS — при 403 создайте новый Token в кабинете ORS).');
}
