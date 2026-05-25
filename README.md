# diplom2026

Веб-система підтримки логістичних маршрутів перевезень (TMS для МСП): React + Node.js + PostgreSQL, OpenRouteService, Google Maps.

## Структура

- `backend/` — API (Express), міграції БД, інтеграції ORS/Google
- `frontend/frontend-app/` — клієнт (React, Vite)

## Запуск (локально)

1. PostgreSQL: створити БД, виконати `backend/sql/schema.sql`
2. `backend/`: скопіювати `.env.example` → `.env`, заповнити ключі; `npm install`; `npm run dev`
3. `frontend/frontend-app/`: `.env` з ключем Google Maps; `npm install`; `npm run dev`

Секрети (`.env`) у репозиторій не входять.
