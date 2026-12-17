const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const connectDB = require('./config/db');

// Import des routes (Phase 2 Métier + Phase 3 Authentification + Phase 4 Temps réel)
const authRoutes = require('./routes/auth.routes');
const patientRoutes = require('./routes/patient.routes');
const litRoutes = require('./routes/lit.routes');
const statsRoutes = require('./routes/stats.routes');

const { initSocket, disconnectAllSockets } = require('./socket/socket');

const isProduction = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 5000;

// Garde-fou : vérifie la présence et la robustesse du secret JWT en production
if (
  isProduction &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
) {
  console.error(
    'Erreur fatale : JWT_SECRET est absent ou trop court (minimum 32 caractères) en production.'
  );
  process.exit(1);
}

const normalizeOrigin = (value) =>
  String(value || '')
    .trim()
    .replace(/\/+$/, '');

const getAllowedOrigins = () => {
  const origins = new Set();

  if (!isProduction) {
    [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5174',
      'http://localhost:3000',
      `http://localhost:${PORT}`,
      `http://127.0.0.1:${PORT}`,
    ].forEach((o) => origins.add(o));
  }

  // Accepte une ou plusieurs origines séparées par des virgules dans CLIENT_URL
  if (process.env.CLIENT_URL) {
    process.env.CLIENT_URL.split(',')
      .map(normalizeOrigin)
      .filter(Boolean)
      .forEach((o) => origins.add(o));
  }

  return [...origins];
};

const allowedOrigins = getAllowedOrigins();

if (isProduction && allowedOrigins.length === 0) {
  console.warn(
    'Avertissement : CLIENT_URL non défini en production (toutes les requêtes cross-origin seront refusées).'
  );
}

// Connexion à PostgreSQL
connectDB();

const app = express();

// Indispensable derrière un reverse proxy (Cloudflare Tunnel, Render, Railway, Nginx…)
// Mettre TRUST_PROXY=0 uniquement si le serveur est exposé directement sans proxy
if (process.env.TRUST_PROXY !== '0' && process.env.TRUST_PROXY !== 'false') {
  app.set('trust proxy', 1);
}

// ─── Middlewares de sécurité ────────────────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        // Évite le passage forcé http://localhost -> https://localhost hors production
        'upgrade-insecure-requests': isProduction ? [] : null,
      },
    },
  })
);

app.use(
  cors({
    origin(origin, callback) {
      // Autorise les appels sans en-tête Origin (curl, healthchecks, serveur à serveur)
      if (!origin) return callback(null, true);
      const normalized = normalizeOrigin(origin);
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  })
);

// ─── Limitation de requêtes sur l'authentification ──────────────────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 20, // 20 tentatives par IP et par fenêtre
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => req.method === 'GET' && req.path === '/me',
  message: {
    success: false,
    message: 'Trop de tentatives. Réessayez dans quelques minutes.',
  },
});

// ─── Parsers du corps de requête ────────────────────────────────────────────
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// ─── Montage des Routes API ─────────────────────────────────────────────────
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/patients', patientRoutes);
app.use('/api/lits', litRoutes);
app.use('/api/stats', statsRoutes);

// Route de santé
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    message: "API Dossi'Com opérationnelle",
    timestamp: new Date().toISOString(),
  });
});

// 404 JSON dédié aux routes API inconnues (avant le fallback SPA)
app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.originalUrl} non trouvée.`,
  });
});

// ─── Frontend React compilé (client/dist) sur la même origine ───────────────
const clientDistPath = path.resolve(__dirname, '..', '..', 'client', 'dist');
const clientIndexPath = path.join(clientDistPath, 'index.html');
const hasClientBuild = fs.existsSync(clientIndexPath);

if (hasClientBuild) {
  app.use(
    express.static(clientDistPath, {
      index: false,
      setHeaders(res, filePath) {
        if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  // Fallback SPA (React Router) : uniquement pour GET hors /api et /socket.io
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(clientIndexPath, (err) => {
      if (err) next(err);
    });
  });
}

// Gestionnaire d'erreurs 404 global
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.originalUrl} non trouvée.`,
  });
});

// Gestionnaire d'erreurs global
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      message: 'Corps de requête JSON invalide.',
    });
  }

  const status = err.status || err.statusCode || 500;
  console.error(err.stack || err);

  res.status(status).json({
    success: false,
    message:
      isProduction && status >= 500
        ? 'Erreur interne du serveur.'
        : err.message || 'Erreur interne du serveur.',
  });
});

// ─── Serveur HTTP + Socket.io ───────────────────────────────────────────────
const server = http.createServer(app);
initSocket(server, allowedOrigins);

server.listen(PORT, () => {
  console.log(
    `Serveur Dossi'Com démarré sur le port ${PORT} (${isProduction ? 'production' : 'développement'})`
  );
  console.log(
    `CORS autorisé pour : ${allowedOrigins.join(', ') || '(aucune origine externe)'}`
  );
  console.log(
    hasClientBuild
      ? `Frontend statique servi depuis : ${clientDistPath}`
      : 'Frontend statique absent (client/dist/index.html introuvable — lancez npm run build dans client/).'
  );
});

// Arrêt propre (Socket.io + HTTP + pool PostgreSQL) lors des redéploiements hébergeur
let isShuttingDown = false;
const shutdown = (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`Signal ${signal} reçu, arrêt du serveur...`);
  disconnectAllSockets();

  const forceExitTimer = setTimeout(() => {
    console.error('Arrêt forcé après expiration du délai.');
    process.exit(1);
  }, 5000);
  forceExitTimer.unref();

  server.close(async () => {
    try {
      await connectDB.close();
    } catch (err) {
      console.error(
        'Erreur lors de la fermeture du pool PostgreSQL :',
        err.message
      );
    } finally {
      clearTimeout(forceExitTimer);
      process.exit(0);
    }
  });

  if (typeof server.closeIdleConnections === 'function') {
    server.closeIdleConnections();
  }
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = app;