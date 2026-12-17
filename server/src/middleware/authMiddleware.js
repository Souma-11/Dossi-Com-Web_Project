const jwt = require('jsonwebtoken');
const db = require('../config/db');

const BEARER_REGEX = /^Bearer\s+(\S+)$/i;

const isValidUserId = (id) =>
  (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) ||
  (typeof id === 'string' && id.trim().length > 0);

const formatName = (prenom, nom) =>
  [prenom, nom]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ');

const verifyToken = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.trim()) {
    return res.status(401).json({
      success: false,
      message: 'Accès refusé. Token manquant.',
    });
  }

  const match = authHeader.trim().match(BEARER_REGEX);
  if (!match) {
    return res.status(401).json({
      success: false,
      message: 'Token invalide.',
    });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('Erreur critique : JWT_SECRET non défini.');
    return res.status(500).json({
      success: false,
      message: 'Erreur interne du serveur.',
    });
  }

  let decoded;
  try {
    decoded = jwt.verify(match[1], secret, { algorithms: ['HS256'] });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Session expirée. Veuillez vous reconnecter.',
      });
    }
    return res.status(401).json({
      success: false,
      message: 'Token invalide.',
    });
  }

  if (!decoded || !isValidUserId(decoded.id)) {
    return res.status(401).json({
      success: false,
      message: 'Token invalide.',
    });
  }

  let rows;
  try {
    ({ rows } = await db.query(
      'SELECT id, nom, prenom, email, role FROM users WHERE id = $1',
      [decoded.id]
    ));
  } catch (error) {
    // 22P02 : syntaxe d'entrée invalide (ex. id non entier/UUID dans un vieux token)
    if (error.code === '22P02') {
      return res.status(401).json({
        success: false,
        message: 'Token invalide.',
      });
    }

    console.error('Erreur verifyToken (DB):', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur interne du serveur.',
    });
  }

  if (rows.length === 0) {
    return res.status(401).json({
      success: false,
      message: 'Utilisateur introuvable ou désactivé.',
    });
  }

  const u = rows[0];
  req.user = {
    id: u.id,
    _id: String(u.id),
    name: formatName(u.prenom, u.nom),
    nom: u.nom,
    prenom: u.prenom,
    email: u.email,
    role: typeof u.role === 'string' ? u.role.trim().toLowerCase() : '',
    isActive: true,
  };

  return next();
};

module.exports = { verifyToken };