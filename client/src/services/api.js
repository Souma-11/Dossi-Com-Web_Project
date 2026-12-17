import { INITIAL_DB } from '../data/mockData';

export const USE_MOCK = false;

const ENV_API_URL = (import.meta.env.VITE_API_URL || '').trim();
const RAW_API_URL =
  ENV_API_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:5000/api');
export const API_BASE_URL = RAW_API_URL.replace(/\/+$/, '') || '/api';

if (
  import.meta.env.PROD &&
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(API_BASE_URL)
) {
  console.warn(
    `VITE_API_URL pointe vers une adresse locale (${API_BASE_URL}) dans un build de production. Retirez-la ou définissez '/api' avant npm run build.`
  );
}

const DB_STORAGE_KEY = 'dossicom_db_v1';

function getStoredToken() {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
}

export function getLocalDB() {
  try {
    const raw = localStorage.getItem(DB_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(INITIAL_DB));
      return structuredClone(INITIAL_DB);
    }
    return JSON.parse(raw);
  } catch {
    return structuredClone(INITIAL_DB);
  }
}

export function saveLocalDB(nextDb) {
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(nextDb));
  } catch (err) {
    console.error('Échec sauvegarde stockage local :', err);
  }
  window.dispatchEvent(new Event('dossicom:db-updated'));
}

export function resetLocalDB() {
  try {
    localStorage.setItem(DB_STORAGE_KEY, JSON.stringify(INITIAL_DB));
  } catch (err) {
    console.error('Échec réinitialisation stockage local :', err);
  }
  window.dispatchEvent(new Event('dossicom:db-updated'));
  return structuredClone(INITIAL_DB);
}

export async function apiRequest(endpoint, options = {}) {
  const token = getStoredToken();
  const path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const isFormData = options.body instanceof FormData;

  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  };

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const networkError = new Error(
      'Serveur inaccessible. Vérifiez votre connexion réseau ou la disponibilité de l’API.'
    );
    networkError.cause = err;
    throw networkError;
  }

  if (response.status === 204) {
    return null;
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const data = contentType.includes('json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    const message =
      (data && typeof data === 'object' && (data.message || data.error)) ||
      `Erreur serveur (${response.status})`;

    const error = new Error(message);
    error.status = response.status;
    error.data = data;

    const isAuthEntry =
      path.startsWith('/auth/login') || path.startsWith('/auth/register');
    if (response.status === 401 && token && !isAuthEntry) {
      window.dispatchEvent(new Event('dossicom:unauthorized'));
    }

    throw error;
  }

  return data;
}

export default {
  USE_MOCK,
  API_BASE_URL,
  getLocalDB,
  saveLocalDB,
  resetLocalDB,
  apiRequest,
};