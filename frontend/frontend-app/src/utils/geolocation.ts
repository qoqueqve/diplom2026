export type GeolocationAvailability =
  | { ok: true }
  | { ok: false; message: string };

/** Браузер отдаёт Geolocation API только в «безопасном» контексте (HTTPS или localhost). */
export function checkGeolocationAvailability(): GeolocationAvailability {
  if (typeof window === 'undefined') {
    return { ok: false, message: 'Геолокація недоступна в цьому середовищі.' };
  }
  if (!window.isSecureContext) {
    const host = window.location.hostname;
    const isLanIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
    if (isLanIp || host !== 'localhost') {
      return {
        ok: false,
        message:
          'З телефону за адресою http://… геолокацію заблоковано. Відкрийте сайт через HTTPS (у консолі Vite буде https://…:5173) і прийміть попередження про сертифікат, або використовуйте Chrome на Android.',
      };
    }
  }
  if (!navigator.geolocation) {
    return {
      ok: false,
      message: 'Браузер не підтримує геолокацію або доступ до неї заборонено.',
    };
  }
  return { ok: true };
}

export function geolocationErrorMessage(err: GeolocationPositionError): string {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return 'Доступ до геолокації заборонено. У налаштуваннях браузера для цього сайту увімкніть «Місцезнаходження» та оновіть сторінку.';
    case err.POSITION_UNAVAILABLE:
      return 'Не вдалося визначити місцезнаходження. Увімкніть GPS на телефоні та вийдіть на відкрите місце.';
    case err.TIMEOUT:
      return 'Таймаут GPS. Повторіть спробу на вулиці або ближче до вікна.';
    default:
      return err.message || 'Не вдалося отримати геолокацію.';
  }
}
