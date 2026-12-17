const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const { Client } = require('pg');

const DB_NAME_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const isProd = process.env.NODE_ENV === 'production';

function getSslConfig() {
  if (process.env.DB_SSL !== 'true') {
    return undefined;
  }
  return {
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
  };
}

function getConnectionParams(dbName) {
  const configuredPassword =
    process.env.DB_PASSWORD || process.env.DB_PASS || process.env.PGPASSWORD;

  if (isProd && !configuredPassword) {
    throw new Error(
      'Mot de passe PostgreSQL manquant en production (définissez DATABASE_URL ou DB_PASSWORD).'
    );
  }

  return {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: configuredPassword || 'postgres',
    database: dbName,
    ssl: getSslConfig(),
  };
}

function getTargetClientConfig() {
  if (process.env.DATABASE_URL) {
    return {
      connectionString: process.env.DATABASE_URL,
      ssl: getSslConfig(),
    };
  }

  const targetDb = process.env.DB_NAME || 'dossicom';
  return getConnectionParams(targetDb);
}

async function ensureDatabaseExists() {
  const targetDb = process.env.DB_NAME || 'dossicom';

  if (!DB_NAME_REGEX.test(targetDb)) {
    throw new Error(
      `Nom de base de données invalide : "${targetDb}". Utilisez uniquement lettres, chiffres et underscores (63 caractères max).`
    );
  }

  const adminClient = new Client(getConnectionParams('postgres'));
  try {
    await adminClient.connect();

    const exists = await adminClient.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [targetDb]
    );

    if (exists.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${targetDb}"`);
      console.log(`✅ Base de données "${targetDb}" créée.`);
    } else {
      console.log(`ℹ️ La base de données "${targetDb}" existe déjà.`);
    }
  } finally {
    await adminClient.end().catch(() => {});
  }
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    nom VARCHAR(120) NOT NULL,
    prenom VARCHAR(120) NOT NULL,
    email VARCHAR(254) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('accueil', 'infirmier', 'medecin', 'responsable', 'patient')),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS patients (
    id SERIAL PRIMARY KEY,
    numero_dossier VARCHAR(30) UNIQUE NOT NULL,
    nom VARCHAR(100) NOT NULL,
    prenom VARCHAR(100) NOT NULL,
    date_naissance DATE NOT NULL,
    sexe VARCHAR(10) CHECK (sexe IN ('M', 'F', 'Autre')),
    telephone VARCHAR(30),
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS lits (
    id SERIAL PRIMARY KEY,
    code_box VARCHAR(30) UNIQUE NOT NULL,
    zone VARCHAR(50) NOT NULL,
    statut VARCHAR(20) NOT NULL DEFAULT 'libre' CHECK (statut IN ('libre', 'occupe', 'nettoyage', 'maintenance')),
    patient_affecte INT REFERENCES patients(id) ON DELETE SET NULL,
    derniere_modification_par INT REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS dossiers_urgence (
    id SERIAL PRIMARY KEY,
    patient_id INT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    lit_id INT REFERENCES lits(id) ON DELETE SET NULL,
    medecin_id INT REFERENCES users(id) ON DELETE SET NULL,
    motif_admission TEXT NOT NULL,
    constantes JSONB DEFAULT '{}',
    priorite VARCHAR(5) CHECK (priorite IN ('P1', 'P2', 'P3', 'P4')),
    statut VARCHAR(30) NOT NULL DEFAULT 'en_attente_triage'
      CHECK (statut IN ('en_attente_triage', 'en_attente_consultation', 'en_consultation', 'sorti')),
    diagnostic TEXT,
    prescriptions TEXT,
    observations_triage TEXT DEFAULT '',
    alerte_aggravation JSONB DEFAULT '{"active": false}'::jsonb,
    triage_effectue_par INT REFERENCES users(id) ON DELETE SET NULL,
    compte_rendu TEXT DEFAULT '',
    orientation_sortie VARCHAR(60) DEFAULT 'en_cours',
    date_admission TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    date_triage TIMESTAMPTZ,
    date_consultation TIMESTAMPTZ,
    date_sortie TIMESTAMPTZ
  );

  -- Migrations rétrocompatibles des colonnes et longueurs
  ALTER TABLE users
    ALTER COLUMN nom TYPE VARCHAR(120),
    ALTER COLUMN prenom TYPE VARCHAR(120),
    ALTER COLUMN email TYPE VARCHAR(254);

  ALTER TABLE patients
    ALTER COLUMN telephone TYPE VARCHAR(30);

  ALTER TABLE dossiers_urgence
    ADD COLUMN IF NOT EXISTS observations_triage TEXT DEFAULT '',
    ADD COLUMN IF NOT EXISTS alerte_aggravation JSONB DEFAULT '{"active": false}'::jsonb,
    ADD COLUMN IF NOT EXISTS triage_effectue_par INT REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS compte_rendu TEXT DEFAULT '',
    ADD COLUMN IF NOT EXISTS orientation_sortie VARCHAR(60) DEFAULT 'en_cours',
    ADD COLUMN IF NOT EXISTS date_consultation TIMESTAMPTZ,
    ALTER COLUMN orientation_sortie TYPE VARCHAR(60);

  -- Contraintes d'unicité métier au niveau base
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower
    ON users (LOWER(email));

  CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_lit_actif
    ON dossiers_urgence (lit_id)
    WHERE lit_id IS NOT NULL AND statut != 'sorti';

  CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_patient_actif
    ON dossiers_urgence (patient_id)
    WHERE statut != 'sorti';

  CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_lits_patient_affecte
    ON lits (patient_affecte)
    WHERE patient_affecte IS NOT NULL;

  -- Index de performance (jointures LATERAL, file de triage, indicateurs publics)
  CREATE INDEX IF NOT EXISTS idx_dossiers_patient_admission
    ON dossiers_urgence (patient_id, date_admission DESC);

  CREATE INDEX IF NOT EXISTS idx_dossiers_statut_priorite
    ON dossiers_urgence (statut, priorite, date_triage);

  -- Initialisation idempotente des box d'urgence
  INSERT INTO lits (code_box, zone, statut) VALUES
    ('Déchoquage 1', 'Urgences Vitales', 'libre'),
    ('Box 1', 'Soins Standards', 'libre'),
    ('Box 2', 'Soins Standards', 'libre'),
    ('Box 3', 'Circuit Court', 'libre'),
    ('Box 4', 'Circuit Court', 'libre')
  ON CONFLICT (code_box) DO NOTHING;
`;

async function setup() {
  // 1. Création de la base uniquement en mode local (hors DATABASE_URL managée)
  if (!process.env.DATABASE_URL) {
    await ensureDatabaseExists();
  } else {
    console.log('ℹ️ DATABASE_URL détectée : connexion directe à la base cible.');
  }

  // 2. Création et mise à niveau transactionnelle des tables, index et box
  const dbClient = new Client(getTargetClientConfig());
  let txStarted = false;

  try {
    await dbClient.connect();
    await dbClient.query('BEGIN');
    txStarted = true;

    await dbClient.query(SCHEMA_SQL);

    await dbClient.query('COMMIT');
    txStarted = false;
    console.log('✅ Tables, colonnes, index et lits mis à jour avec succès.');
  } catch (err) {
    if (txStarted) {
      await dbClient.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    await dbClient.end().catch(() => {});
  }
}

setup().catch((err) => {
  console.error('❌ Erreur setupDb :', err.message);
  process.exitCode = 1;
});