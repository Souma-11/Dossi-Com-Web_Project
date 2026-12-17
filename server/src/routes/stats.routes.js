const express = require('express');
const rateLimit = require('express-rate-limit');
const { getStatsPublic } = require('../controllers/stats.controller');

const router = express.Router();

// Limite volontairement souple pour tolérer plusieurs postes derrière une même IP (Wi-Fi/NAT)
const publicStatsLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: 120,
  standardHeaders: 'draft-6',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Trop de requêtes sur les indicateurs publics. Veuillez patienter un instant.',
  },
});

/**
 * @route   GET /api/stats/public
 * @desc    Indicateurs agrégés publics (saturation, attente, box)
 * @access  Public — aucune donnée nominative exposée
 */
router.get('/public', publicStatsLimiter, getStatsPublic);

module.exports = router;