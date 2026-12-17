const { Pool } = require('pg');
require('dotenv').config();

const isProduction = process.env.NODE_ENV === 'production';

// Active SSL uniquement si DB_SSL=true (évite d'écraser ?sslmode=... présent dans DATABASE_URL)
const getSslConfig = () => {
  if (process.env.DB_SSL !== 'true') {
    return null;
  }

  const ssl = {
    rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
  };

  if (process.env.DB_SSL_CA) {
    ssl.ca = process.env.DB_SSL_CA.replace(/\\n/g, '\n');
  }

  return ssl;
};

const poolConfig = {
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: Number(process.env.DB_IDLE_TIMEOUT_MS) || 30000,
  connectionTimeoutMillis: Number(process.env.DB_CONN_TIMEOUT_MS) || 5000,
};

const sslConfig = getSslConfig();
if (sslConfig) {
  poolConfig.ssl = sslConfig;
}

if (process.env.DATABASE_URL) {
  poolConfig.connectionString = process.env.DATABASE_URL;
} else {
  poolConfig.user = process.env.DB_USER || 'postgres';
  poolConfig.host = process.env.DB_HOST || 'localhost';
  poolConfig.database = process.env.DB_NAME || "Dossi'Com";
  poolConfig.password = process.env.DB_PASSWORD;
  poolConfig.port = Number(process.env.DB_PORT) || 5432;
}

const pool = new Pool(poolConfig);

// Évite un crash Node.js si un client inactif subit une erreur réseau ou serveur
pool.on('error', (error) => {
  console.error('❌ Erreur inattendue sur un client PostgreSQL inactif :', error.message);
});

const connectDB = async () => {
  let client;
  try {
    client = await pool.connect();
    console.log(
      `✅ Connecté à PostgreSQL (${isProduction ? 'production' : poolConfig.database || 'via DATABASE_URL'})`
    );
  } catch (error) {
    console.error('❌ Erreur de connexion PostgreSQL :', error.message);
    process.exit(1);
  } finally {
    if (client) client.release();
  }
};

connectDB.pool = pool;
connectDB.query = (text, params) => pool.query(text, params);
connectDB.close = () => pool.end();

module.exports = connectDB;