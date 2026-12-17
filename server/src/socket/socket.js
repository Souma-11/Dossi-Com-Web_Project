const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const db = require('../config/db');

/**
 * Socket.io — Temps réel (Phase 4)
 *
 * Rooms utilisées :
 *  - 'public'        : toutes les connexions (indicateurs publics anonymisés)
 *  - 'authenticated' : connexions présentant un JWT valide (utilisateur vérifié en base)
 *  - 'role:<role>'   : filtrage par rôle métier (accueil, infirmier, medecin, responsable, patient)
 *  - 'user:<id>'     : notifications ciblées pour un utilisateur précis
 *
 * Événements émis par le serveur :
 *  - 'stats:update'    : indicateurs publics (room 'public')
 *  - 'patients:update' : la liste des patients / dossiers a changé
 *  - 'lits:update'     : l'état des box a changé
 *  - 'alerts:update'   : une alerte d'aggravation a été signalée / traitée
 */

let io = null;

const isProduction = () => process.env.NODE_ENV === 'production';
const isTrustProxyEnabled = () =>
  process.env.TRUST_PROXY !== '0' && process.env.TRUST_PROXY !== 'false';

const normalizeOrigin = (value) =>
  String(value || '')
    .trim()
    .replace(/\/+$/, '');

const VALID_ROLES = new Set([
  'accueil',
  'infirmier',
  'medecin',
  'responsable',
  'patient',
]);

const STAFF_ALL_ROLES = [
  'role:accueil',
  'role:infirmier',
  'role:medecin',
  'role:responsable',
];

const CLINICAL_ROLES = ['role:infirmier', 'role:medecin', 'role:responsable'];

/** Origines autorisées pour le handshake Socket.io (même logique que app.js) */
const getAllowedOrigins = () => {
  const origins = new Set();
  const port = Number(process.env.PORT) || 5000;

  if (!isProduction()) {
    [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5174',
      'http://localhost:3000',
      `http://localhost:${port}`,
      `http://127.0.0.1:${port}`,
    ].forEach((o) => origins.add(o));
  }

  if (process.env.CLIENT_URL) {
    process.env.CLIENT_URL.split(',')
      .map(normalizeOrigin)
      .filter(Boolean)
      .forEach((o) => origins.add(o));
  }

  return [...origins];
};

const isSameOriginRequest = (req, origin) => {
  const rawHost = req.headers?.host;
  if (typeof rawHost !== 'string' || !rawHost.trim()) {
    return false;
  }

  let proto = req.socket?.encrypted ? 'https' : 'http';
  if (isTrustProxyEnabled()) {
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto === 'string') {
      const firstProto = forwardedProto.split(',')[0].trim().toLowerCase();
      if (firstProto === 'http' || firstProto === 'https') {
        proto = firstProto;
      }
    }
  }

  try {
    const originUrl = new URL(origin);
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
      return false;
    }
    const expectedUrl = new URL(`${proto}://${rawHost.trim()}`);
    return (
      originUrl.protocol === expectedUrl.protocol &&
      originUrl.host.toLowerCase() === expectedUrl.host.toLowerCase()
    );
  } catch {
    return false;
  }
};

const isAllowedHandshakeOrigin = (req, allowedOrigins) => {
  const origin = req.headers?.origin;
  if (!origin) return true;
  if (typeof origin !== 'string') return false;

  const normalized = normalizeOrigin(origin);
  if (allowedOrigins.includes(normalized)) {
    return true;
  }

  return isSameOriginRequest(req, normalized);
};

const isValidUserId = (id) =>
  (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) ||
  (typeof id === 'string' && id.trim().length > 0 && id.trim().length <= 64);

const extractToken = (socket) => {
  const fromAuth = socket.handshake?.auth?.token;
  if (typeof fromAuth === 'string' && fromAuth.trim()) {
    return fromAuth.trim().replace(/^Bearer\s+/i, '');
  }

  const authHeader = socket.handshake?.headers?.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }

  return null;
};

/**
 * Initialisation de Socket.io sur le serveur HTTP (partage le même port).
 * `customOrigins` (optionnel) réutilise la liste calculée dans app.js.
 */
const initSocket = (httpServer, customOrigins = null) => {
  const allowedOrigins = Array.isArray(customOrigins)
    ? customOrigins.map(normalizeOrigin).filter(Boolean)
    : getAllowedOrigins();

  io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        return callback(null, allowedOrigins.includes(normalizeOrigin(origin)));
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
    allowRequest(req, callback) {
      return callback(null, isAllowedHandshakeOrigin(req, allowedOrigins));
    },
  });

  // Authentification JWT non bloquante :
  // - sans jeton (ou jeton expiré/invalide ou compte supprimé) -> room 'public' uniquement
  // - jeton valide -> rooms 'authenticated', 'role:<role>' et 'user:<id>'
  io.use(async (socket, next) => {
    socket.data.user = null;

    const token = extractToken(socket);
    const secret = process.env.JWT_SECRET;

    if (!token || !secret) {
      return next();
    }

    let decoded;
    try {
      decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
      return next();
    }

    const rawId = decoded?.id ?? decoded?.userId ?? decoded?.sub ?? null;
    if (!isValidUserId(rawId)) {
      return next();
    }

    if (typeof db.query !== 'function') {
      console.error(
        "Erreur auth Socket.io : server/src/config/db.js n'expose pas de méthode query()."
      );
      return next();
    }

    try {
      const normalizedId = typeof rawId === 'string' ? rawId.trim() : rawId;
      const { rows } = await db.query(
        'SELECT id, role FROM users WHERE id = $1',
        [normalizedId]
      );

      if (rows.length > 0) {
        const userRole =
          typeof rows[0].role === 'string'
            ? rows[0].role.trim().toLowerCase()
            : '';

        if (VALID_ROLES.has(userRole)) {
          socket.data.user = { id: rows[0].id, role: userRole };
        }
      }
    } catch (err) {
      if (err.code !== '22P02') {
        console.error('Erreur auth Socket.io (DB):', err.message);
      }
      socket.data.user = null;
    }

    return next();
  });

  io.on('connection', (socket) => {
    socket.join('public');

    if (socket.data.user) {
      socket.join('authenticated');
      if (socket.data.user.role) {
        socket.join(`role:${socket.data.user.role}`);
      }
      if (socket.data.user.id !== null && socket.data.user.id !== undefined) {
        socket.join(`user:${socket.data.user.id}`);
      }
    }

    if (!isProduction()) {
      const label = socket.data.user?.role || 'public';
      console.log(`🔌 Poste connecté (${label}) : ${socket.id}`);
    }

    socket.on('disconnect', () => {
      if (!isProduction()) {
        console.log(`🔌 Poste déconnecté : ${socket.id}`);
      }
    });
  });

  return io;
};

/** Retourne l'instance Socket.io (ou null si non initialisée) */
const getIO = () => io;

/**
 * Émet un événement temps réel avec cloisonnement par rôle par défaut.
 * Utilisez `options.rooms` pour cibler explicitement une ou plusieurs rooms (ex. `user:<id>`).
 */
const emitEvent = (event, payload = {}, options = {}) => {
  if (!io) return;

  const data = { ...payload, at: new Date().toISOString() };
  const signalOnly = { at: data.at };

  if (options.rooms) {
    io.to(options.rooms).emit(event, data);
    return;
  }

  if (event === 'stats:update') {
    io.to('public').emit(event, data);
    return;
  }

  if (event === 'alerts:update') {
    // Ajouter 'role:medecin' si l'espace médecin affiche aussi les alertes d'aggravation
    io.to(['role:infirmier', 'role:responsable']).emit(event, data);
    return;
  }

  if (event === 'lits:update') {
    io.to(STAFF_ALL_ROLES).emit(event, data);
    io.to('role:patient').emit(event, signalOnly);
    return;
  }

  if (event === 'patients:update') {
    io.to(CLINICAL_ROLES).emit(event, data);
    // Signal sans données cliniques ni nominatives pour accueil (secret médical) et patient
    io.to(['role:accueil', 'role:patient']).emit(event, signalOnly);
    return;
  }

  // Tout autre événement non référencé : restreint au personnel par défaut
  io.to(STAFF_ALL_ROLES).emit(event, data);
};

/** Déconnecte proprement tous les clients actifs (ferme aussi le transport sous-jacent) */
const disconnectAllSockets = () => {
  if (io) {
    io.disconnectSockets(true);
  }
};

module.exports = { initSocket, getIO, emitEvent, disconnectAllSockets };