const path = require('node:path');
const { Pool } = require('pg');

try {
  process.loadEnvFile(path.join(__dirname, '..', '.env'));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const DATABASE_URL = process.env.DATABASE_URL?.trim() || 'postgresql://postgres:postgres@127.0.0.1:5432/webchat';
const DATABASE_SSL = /^(1|true|yes|on)$/i.test(String(process.env.DATABASE_SSL || '').trim());

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'Chat baru',
    legacy_id TEXT UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS endpoints (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key TEXT NOT NULL,
    models TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_by_chat ON messages(chat_id, created_at);
  CREATE INDEX IF NOT EXISTS chats_by_updated_at ON chats(updated_at);
  CREATE INDEX IF NOT EXISTS endpoints_by_created_at ON endpoints(created_at);
`;

function poolFor(connectionString) {
  return new Pool({
    connectionString,
    connectionTimeoutMillis: 10000,
    ...(DATABASE_SSL ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

async function main() {
  let parsed;
  try {
    parsed = new URL(DATABASE_URL);
  } catch {
    throw new Error('DATABASE_URL tidak valid. Gunakan format postgresql://user:password@host:port/database');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL harus menggunakan protokol postgresql:// atau postgres://');
  }
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'postgres';
  const hostPort = `${parsed.hostname}:${parsed.port || 5432}`;

  let pool = poolFor(DATABASE_URL);
  try {
    await pool.query('SELECT 1');
    console.log(`Koneksi PostgreSQL OK (${hostPort}, database "${databaseName}").`);
  } catch (error) {
    await pool.end().catch(() => {});
    if (error.code !== '3D000') {
      console.error(`Gagal terhubung ke PostgreSQL di ${hostPort}: ${error.message}`);
      console.error('Pastikan PostgreSQL berjalan dan DATABASE_URL di .env sudah benar.');
      process.exitCode = 1;
      return;
    }
    console.log(`Database "${databaseName}" belum ada — membuat...`);
    const adminUrl = new URL(DATABASE_URL);
    adminUrl.pathname = '/postgres';
    const adminPool = poolFor(adminUrl.toString());
    try {
      await adminPool.query(`CREATE DATABASE "${databaseName.replace(/"/g, '""')}"`);
    } catch (createError) {
      if (createError.code !== '42P04') throw createError;
    } finally {
      await adminPool.end().catch(() => {});
    }
    pool = poolFor(DATABASE_URL);
    await pool.query('SELECT 1');
    console.log(`Database "${databaseName}" berhasil dibuat.`);
  }

  try {
    await pool.query(SCHEMA_SQL);
    const tables = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('chats', 'messages', 'endpoints', 'settings')
       ORDER BY table_name`,
    );
    console.log(`Schema siap: ${tables.rows.map((row) => row.table_name).join(', ')}.`);
    console.log('Setup database selesai.');
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error(`Setup database gagal: ${error.message}`);
  process.exitCode = 1;
});
