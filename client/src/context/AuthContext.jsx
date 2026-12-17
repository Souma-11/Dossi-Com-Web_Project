/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { authService } from '../services/authService';

const AuthContext = createContext(null);

function normalizeUser(rawUser) {
  if (!rawUser || typeof rawUser !== 'object') return null;

  const role = rawUser.role ? String(rawUser.role).trim().toLowerCase() : '';
  return {
    ...rawUser,
    role,
  };
}

function getTokenSafe() {
  try {
    return localStorage.getItem('token') || '';
  } catch {
    return '';
  }
}

function getAuthSignature(user) {
  const token = getTokenSafe();
  const id = user?.id ?? user?._id ?? '';
  const role = user?.role ?? '';
  return `${token}|${id}|${role}`;
}

function syncSocketAuth(nextUser, sigRef) {
  const nextSig = getAuthSignature(nextUser);
  if (sigRef.current === nextSig) return;
  sigRef.current = nextSig;
  window.dispatchEvent(new Event('dossicom:auth-changed'));
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() =>
    normalizeUser(authService.getCurrentUser())
  );
  const lastAuthSigRef = useRef(null);

  useEffect(() => {
    if (lastAuthSigRef.current === null) {
      lastAuthSigRef.current = getAuthSignature(
        normalizeUser(authService.getCurrentUser())
      );
    }

    const syncAuth = () => {
      const nextUser = normalizeUser(authService.getCurrentUser());
      setUser(nextUser);
      syncSocketAuth(nextUser, lastAuthSigRef);
    };

    const handleUnauthorized = () => {
      const currentUser = normalizeUser(authService.getCurrentUser());
      if (!getTokenSafe() && !currentUser) return;

      authService.logout();
      setUser(null);
      syncSocketAuth(null, lastAuthSigRef);
    };

    window.addEventListener('dossicom:auth-updated', syncAuth);
    window.addEventListener('storage', syncAuth);
    window.addEventListener('dossicom:unauthorized', handleUnauthorized);

    return () => {
      window.removeEventListener('dossicom:auth-updated', syncAuth);
      window.removeEventListener('storage', syncAuth);
      window.removeEventListener('dossicom:unauthorized', handleUnauthorized);
    };
  }, []);

  const login = async (credentialsOrEmail, maybePassword) => {
    const payload =
      credentialsOrEmail && typeof credentialsOrEmail === 'object'
        ? credentialsOrEmail
        : { identifiant: credentialsOrEmail, password: maybePassword };

    const rawUser = await authService.login(payload);
    const normalizedUser = normalizeUser(rawUser);
    setUser(normalizedUser);
    syncSocketAuth(normalizedUser, lastAuthSigRef);
    return normalizedUser;
  };

  const registerPatient = async (formData) => {
    const rawUser = await authService.registerPatient(formData);
    const normalizedUser = normalizeUser(rawUser);
    setUser(normalizedUser);
    syncSocketAuth(normalizedUser, lastAuthSigRef);
    return normalizedUser;
  };

  const logout = () => {
    authService.logout();
    setUser(null);
    syncSocketAuth(null, lastAuthSigRef);
  };

  return (
    <AuthContext.Provider value={{ user, login, registerPatient, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth doit être utilisé à l’intérieur de AuthProvider');
  }
  return context;
}