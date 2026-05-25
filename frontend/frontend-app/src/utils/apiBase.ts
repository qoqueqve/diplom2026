/** Базовый URL API. В dev с HTTPS Vite проксирует `/api` на backend — важно для геолокации с телефона. */

export function getApiBaseUrl(): string {

  const fromEnv = import.meta.env.VITE_API_BASE_URL as string | undefined;

  if (fromEnv?.trim()) {

    return fromEnv.trim().replace(/\/$/, '');

  }

  if (typeof window !== 'undefined' && window.location?.origin) {

    if (import.meta.env.DEV) {

      return `${window.location.origin}/api`;

    }

    const host = window.location.hostname;

    if (host === 'localhost' || host === '127.0.0.1') {

      return `http://${host}:4000/api`;

    }

    return `${window.location.origin}/api`;

  }

  return 'http://localhost:4000/api';

}



export function getBackendOrigin(): string {

  if (typeof window !== 'undefined' && import.meta.env.DEV) {

    return window.location.origin;

  }

  const base = getApiBaseUrl();

  return base.replace(/\/api\/?$/, '');

}


