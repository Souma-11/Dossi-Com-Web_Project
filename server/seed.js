const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const bcrypt = require('bcryptjs');
const db = require('./src/config/db');

const BCRYPT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72;

const SEED_USERS = [
  {
    nom: 'Ben Ali',
    prenom: 'Sarra',
    email: 'accueil@dossicom.tn',
    role: 'accueil',
    envKey: 'SEED_PASSWORD_ACCUEIL',
  },
  {
    nom: 'Trabelsi',
    prenom: 'Karim',
    email: 'infirmier@dossicom.tn',
    role: 'infirmier',
    envKey: 'SEED_PASSWORD_INFIRMIER',
  },
  {
    nom: 'Mansouri',
    prenom: 'Dr. Amel',
    email: 'medecin@dossicom.tn',
    role: 'medecin',
    envKey: 'SEED_PASSWORD_MEDECIN',
  },
  {
    nom: 'Gharbi',
    prenom: 'Youssef',
    email: 'responsable@dossicom.tn',
    role: 'responsable',
    envKey: 'SEED_PASSWORD_RESPONSABLE',
  },
  {
    nom: 'Khelifi',
    prenom: 'Sami',
    email: 'patient@dossicom.tn',
    role: 'patient',
    envKey: 'SEED_PASSWORD_PATIENT',
  },
];

const resolvePassword = (user, isProd) => {
  const specific = process.env[user.envKey];
  const common = process.env.SEED_PASSWORD;
  const password = specific || common || (!isProd ? 'Dossicom2026!' : '');

  if (!password) {
    throw new Error(
      `Mot de passe manquant pour ${user.email}. Définissez ${user.envKey} ou SEED_PASSWORD.`
    );
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Mot de passe trop court pour ${user.email} (${MIN_PASSWORD_LENGTH} caractères minimum).`
    );
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    throw new Error(
      `Mot de passe trop long pour ${user.email} (${MAX_PASSWORD_BYTES} octets UTF-8 maximum).`
    );
  }

  return password;
};

const closeDb = async () => {
  if (typeof db.close === 'function') {
    await db.close();
  } else if (db.pool && typeof db.pool.end === 'function') {
    await db.pool.end();
  }
};

const seedDatabase = async () => {
  const isProd = process.env.NODE_ENV === 'production';
  const allowProdSeed = process.env.ALLOW_PROD_SEED === 'true';
  const resetPasswords = process.env.SEED_RESET_PASSWORDS === 'true';

  if (isProd && !allowProdSeed) {
    console.error(
      '❌ Seed bloqué en production. Définissez ALLOW_PROD_SEED=true uniquement pour une initialisation volontaire.'
    );
    process.exitCode = 1;
    return;
  }

  let client;

  try {
    console.log("🌱 Initialisation des données de test dans PostgreSQL (Dossi'Com)...");

    if (!isProd && !process.env.SEED_PASSWORD) {
      console.warn(
        '⚠️  SEED_PASSWORD non défini : mot de passe local de démonstration utilisé pour les comptes sans variable dédiée.'
      );
    }

    // Hachage individuel (sel distinct par compte) avant l'ouverture de la transaction
    const preparedUsers = [];
    for (const u of SEED_USERS) {
      const password = resolvePassword(u, isProd);
      const salt = await bcrypt.genSalt(BCRYPT_ROUNDS);
      const passwordHash = await bcrypt.hash(password, salt);
      preparedUsers.push({
        nom: u.nom,
        prenom: u.prenom,
        email: u.email.toLowerCase(),
        role: u.role,
        passwordHash,
      });
    }

    client = await db.pool.connect();
    await client.query('BEGIN');

    let patientUserId = null;

    for (const u of preparedUsers) {
      let userRow;

      if (resetPasswords) {
        const res = await client.query(
          `INSERT INTO users (nom, prenom, email, password_hash, role)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
           RETURNING id, role`,
          [u.nom, u.prenom, u.email, u.passwordHash, u.role]
        );
        userRow = res.rows[0];
      } else {
        const insertRes = await client.query(
          `INSERT INTO users (nom, prenom, email, password_hash, role)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (email) DO NOTHING
           RETURNING id, role`,
          [u.nom, u.prenom, u.email, u.passwordHash, u.role]
        );

        if (insertRes.rows.length > 0) {
          userRow = insertRes.rows[0];
        } else {
          const selectRes = await client.query(
            'SELECT id, role FROM users WHERE LOWER(email) = $1 LIMIT 1',
            [u.email]
          );
          userRow = selectRes.rows[0];
        }
      }

      if (!userRow) {
        throw new Error(`Impossible de récupérer le compte ${u.email}.`);
      }

      if (u.role === 'patient') {
        patientUserId = userRow.id;
      }
    }

    if (!patientUserId) {
      throw new Error('Identifiant du compte patient de démonstration introuvable.');
    }

    // 2. Patient de démonstration lié explicitement via user_id (jamais par téléphone)
    const patRes = await client.query(
      `INSERT INTO patients (numero_dossier, nom, prenom, date_naissance, sexe, telephone, user_id)
       VALUES ('DOS-100001', 'Khelifi', 'Sami', '1992-05-14', 'M', '22123456', $1)
       ON CONFLICT (numero_dossier) DO UPDATE SET user_id = EXCLUDED.user_id
       RETURNING id`,
      [patientUserId]
    );
    const patientId = patRes.rows[0].id;

    // Verrou pour éviter un doublon de dossier en cas d'exécution simultanée
    await client.query('SELECT id FROM patients WHERE id = $1 FOR UPDATE', [patientId]);

    const existingDossier = await client.query(
      "SELECT id FROM dossiers_urgence WHERE patient_id = $1 AND statut != 'sorti' LIMIT 1",
      [patientId]
    );

    if (existingDossier.rows.length === 0) {
      await client.query(
        `INSERT INTO dossiers_urgence (patient_id, motif_admission, priorite, statut, constantes, date_triage)
         VALUES ($1, 'Douleur thoracique modérée', 'P2', 'en_attente_consultation', '{"tension":"13/8","temperature":37.6,"douleur":5}'::jsonb, NOW())`,
        [patientId]
      );
    }

    await client.query('COMMIT');

    console.log('✅ Données de démonstration vérifiées / insérées avec succès !');
    console.log(
      resetPasswords
        ? '🔑 Mots de passe mis à jour depuis les variables d’environnement.'
        : 'ℹ️  Mots de passe des comptes existants conservés (ajoutez SEED_RESET_PASSWORDS=true pour forcer).'
    );
    for (const u of preparedUsers) {
      console.log(`   - ${u.role.padEnd(11)} : ${u.email}`);
    }
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Erreur ROLLBACK seed :', rollbackErr.message);
      }
    }
    console.error('❌ Erreur seed :', error.message);
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    try {
      await closeDb();
    } catch (closeErr) {
      console.error('Erreur fermeture DB :', closeErr.message);
    }
  }
};

seedDatabase();