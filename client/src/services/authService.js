import { apiRequest } from './api';

const USER_STORAGE_KEY = 'user';
const TOKEN_STORAGE_KEY = 'token';

function readStoredToken() {
  try {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token || token === 'undefined' || token === 'null') return null;
    return token;
  } catch {
    return null;
  }
}

function saveSession(token, user) {
  if (!token || typeof token !== 'string' || !user || typeof user !== 'object') {
    throw new Error('Réponse d’authentification invalide du serveur.');
  }

  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  } catch (err) {
    console.error('Échec sauvegarde session locale :', err);
    throw new Error('Impossible d’enregistrer la session dans ce navigateur.', {
      cause: err,
    });
  }
}

export const authService = {
  getCurrentUser() {
    const token = readStoredToken();
    if (!token) return null;

    try {
      const raw = localStorage.getItem(USER_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;
    } catch {
      return null;
    }
  },

  async login({ identifiant, email, password } = {}) {
    const loginEmail = String(email || identifiant || '').trim();
    const pwd = String(password || '');

    if (!loginEmail || !pwd) {
      throw new Error('Veuillez renseigner votre identifiant et votre mot de passe.');
    }

    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: loginEmail, password: pwd }),
    });

    saveSession(data?.token, data?.user);
    window.dispatchEvent(new Event('dossicom:auth-updated'));
    window.dispatchEvent(new Event('dossicom:db-updated'));
    return data.user;
  },

  async registerPatient(formData = {}) {
    const fullName =
      formData.name?.trim() ||
      `${formData.prenom || ''} ${formData.nom || ''}`.trim();
    const email = String(formData.email || '').trim();
    const password = String(formData.password || '');

    if (!fullName || !email || !password) {
      throw new Error('Veuillez remplir tous les champs obligatoires.');
    }

    const data = await apiRequest('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: fullName,
        email,
        password,
        role: 'patient',
      }),
    });

    saveSession(data?.token, data?.user);
    window.dispatchEvent(new Event('dossicom:auth-updated'));
    window.dispatchEvent(new Event('dossicom:db-updated'));
    return data.user;
  },

  // Prêt pour revalider la session au F5 via GET /api/auth/me (à confirmer avec auth.controller.js)
  async verifySession() {
    const token = readStoredToken();
    if (!token) return null;

    const data = await apiRequest('/auth/me');
    const serverUser = data?.user || data?.data?.user || (data?.role ? data : null);

    if (!serverUser || typeof serverUser !== 'object') {
      return null;
    }

    try {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(serverUser));
    } catch {
      // Ignore si l'écriture locale est bloquée
    }

    window.dispatchEvent(new Event('dossicom:auth-updated'));
    return serverUser;
  },

  logout() {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(USER_STORAGE_KEY);
    } catch (err) {
      console.error('Échec nettoyage session locale :', err);
    }
    window.dispatchEvent(new Event('dossicom:auth-updated'));
  },
};