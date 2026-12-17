const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BCRYPT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72;
const MAX_LOGIN_PASSWORD_LENGTH = 128;

let dummyHashPromise = null;

// Hash factice généré une seule fois pour éviter un écart de temps si l'email n'existe pas
const getDummyHash = () => {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt
      .genSalt(BCRYPT_ROUNDS)
      .then((salt) => bcrypt.hash('__dossicom_dummy_password__', salt))
      .catch((err) => {
        dummyHashPromise = null;
        throw err;
      });
  }
  return dummyHashPromise;
};

const formatUser = (row) => {
  const fullName = [row.prenom, row.nom]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ');

  return {
    id: row.id,
    _id: String(row.id),
    name: fullName,
    email: row.email,
    role: row.role,
  };
};

const signToken = (user) => {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET non défini.');
  }

  return jwt.sign(
    { id: user.id, role: user.role, email: user.email },
    process.env.JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: process.env.JWT_EXPIRES_IN || '8h',
    }
  );
};

const register = async (req, res) => {
  try {
    const { name, email, password } = req.body || {};

    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Nom, email et mot de passe valides sont requis.',
      });
    }

    const cleanName = name.trim().replace(/\s+/g, ' ');
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName || !cleanEmail || !password) {
      return res.status(400).json({
        success: false,
        message: 'Nom, email et mot de passe sont requis.',
      });
    }

    if (cleanName.length < 2 || cleanName.length > 120) {
      return res.status(400).json({
        success: false,
        message: 'Le nom doit contenir entre 2 et 120 caractères.',
      });
    }

    if (cleanEmail.length > 254 || !EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Adresse email invalide.',
      });
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Le mot de passe doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères.`,
      });
    }

    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
      return res.status(400).json({
        success: false,
        message: 'Le mot de passe est trop long (72 octets UTF-8 maximum).',
      });
    }

    // Auto-inscription publique : req.body.role est volontairement ignoré
    const userRole = 'patient';

    const existing = await db.query(
      'SELECT id FROM users WHERE LOWER(email) = $1',
      [cleanEmail]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'Un compte avec cet email existe déjà.',
      });
    }

    const parts = cleanName.split(' ');
    const prenom = parts[0];
    const nom = parts.length > 1 ? parts.slice(1).join(' ') : '';

    const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
    const passwordHash = await bcrypt.hash(password, salt);

    const { rows } = await db.query(
      `INSERT INTO users (nom, prenom, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, nom, prenom, email, role`,
      [nom, prenom, cleanEmail, passwordHash, userRole]
    );

    const newUser = rows[0];
    const token = signToken(newUser);

    return res.status(201).json({
      success: true,
      message: 'Compte créé avec succès.',
      token,
      user: formatUser(newUser),
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({
        success: false,
        message: 'Un compte avec cet email existe déjà.',
      });
    }

    console.error('Erreur register:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur lors de la création du compte.',
    });
  }
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Email et mot de passe valides sont requis.',
      });
    }

    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email et mot de passe sont requis.',
      });
    }

    if (cleanEmail.length > 254 || password.length > MAX_LOGIN_PASSWORD_LENGTH) {
      return res.status(401).json({
        success: false,
        message: 'Identifiants incorrects.',
      });
    }

    const { rows } = await db.query(
      'SELECT id, nom, prenom, email, password_hash, role FROM users WHERE LOWER(email) = $1',
      [cleanEmail]
    );

    const user = rows[0] || null;
    const hashToCompare = user?.password_hash
      ? user.password_hash
      : await getDummyHash();
    const isMatch = await bcrypt.compare(password, hashToCompare);

    if (!user || !user.password_hash || !isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Identifiants incorrects.',
      });
    }

    const token = signToken(user);

    return res.json({
      success: true,
      token,
      user: formatUser(user),
    });
  } catch (error) {
    console.error('Erreur login:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur serveur.',
    });
  }
};

const getMe = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({
        success: false,
        message: 'Session invalide ou expirée.',
      });
    }

    const { rows } = await db.query(
      'SELECT id, nom, prenom, email, role FROM users WHERE id = $1',
      [req.user.id]
    );

    if (rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Compte introuvable ou session expirée.',
      });
    }

    return res.json({
      success: true,
      user: formatUser(rows[0]),
    });
  } catch (error) {
    console.error('Erreur getMe:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Erreur serveur.',
    });
  }
};

module.exports = { register, login, getMe };