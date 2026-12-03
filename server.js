const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

function loadEnvFile(filePath) {
  let contents;
  try {
    contents = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }

  for (const [index, line] of contents.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const match = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) throw new Error(`Format .env tidak valid pada baris ${index + 1}`);

    const [, key, rawValue] = match;
    if (Object.hasOwn(process.env, key)) continue;

    let value = rawValue.trim();
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const closingQuote = value.lastIndexOf(quote);
      if (closingQuote === 0 || !/^\s*(?:#.*)?$/.test(value.slice(closingQuote + 1))) {
        throw new Error(`Format .env tidak valid pada baris ${index + 1}`);
      }
      value = value.slice(1, closingQuote);
      if (quote === '"') {
        try {
          value = JSON.parse(`"${value}"`);
        } catch {
          throw new Error(`Format .env tidak valid pada baris ${index + 1}`);
        }
      }
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }

    process.env[key] = value;
  }
}

loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DIST_DIR = path.join(__dirname, 'dist');
const DEFAULT_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/webchat';

function parseDatabaseUrl(value) {
  const raw = typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_DATABASE_URL;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('DATABASE_URL tidak valid. Gunakan format postgresql://user:password@host:port/database');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('DATABASE_URL harus menggunakan protokol postgresql:// atau postgres://');
  }
  return raw;
}

const DATABASE_URL = parseDatabaseUrl(process.env.DATABASE_URL);
const DATABASE_SSL = /^(1|true|yes|on)$/i.test(String(process.env.DATABASE_SSL || '').trim());
const DATABASE_NAME = new URL(DATABASE_URL).pathname.replace(/^\//, '') || 'postgres';

const pool = new Pool({
  connectionString: DATABASE_URL,
  ...(DATABASE_SSL ? { ssl: { rejectUnauthorized: false } } : {}),
});

pool.on('error', (error) => {
  console.error('Koneksi PostgreSQL gagal:', error.message);
});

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

const statements = {
  endpoints: `
    SELECT id, name, base_url AS "baseUrl", models, created_at AS "createdAt", updated_at AS "updatedAt"
    FROM endpoints
    ORDER BY created_at ASC, id ASC
  `,
  endpoint: `
    SELECT id, name, base_url AS "baseUrl", api_key AS "apiKey", models,
      created_at AS "createdAt", updated_at AS "updatedAt"
    FROM endpoints
    WHERE id = $1
  `,
  endpointCount: 'SELECT COUNT(*)::int AS count FROM endpoints',
  insertEndpoint: `
    INSERT INTO endpoints (id, name, base_url, api_key, models, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
  `,
  updateEndpoint: `
    UPDATE endpoints
    SET name = $1, base_url = $2, api_key = CASE WHEN $3 = '' THEN api_key ELSE $3 END,
        models = $4, updated_at = $5
    WHERE id = $6
  `,
  deleteEndpoint: 'DELETE FROM endpoints WHERE id = $1',
  chats: `
    SELECT id, title, created_at AS "createdAt", updated_at AS "updatedAt"
    FROM chats
    ORDER BY updated_at DESC, id DESC
  `,
  chat: 'SELECT id, title FROM chats WHERE id = $1',
  messages: `
    SELECT id, role, content, created_at AS "createdAt"
    FROM messages
    WHERE chat_id = $1
    ORDER BY created_at ASC, id ASC
  `,
  conversation: `
    SELECT role, content
    FROM messages
    WHERE chat_id = $1
    ORDER BY created_at ASC, id ASC
  `,
  insertChat: `
    INSERT INTO chats (id, title, created_at, updated_at)
    VALUES ($1, $2, $3, $4)
  `,
  insertMessage: `
    INSERT INTO messages (id, chat_id, role, content, created_at)
    VALUES ($1, $2, $3, $4, $5)
  `,
  updateChat: `
    UPDATE chats SET title = $1, updated_at = $2 WHERE id = $3
  `,
  clearMessages: 'DELETE FROM messages WHERE chat_id = $1',
  deleteChat: 'DELETE FROM chats WHERE id = $1',
  firstMessageCount: `
    SELECT COUNT(*)::int AS count FROM messages WHERE chat_id = $1
  `,
  insertLegacyChat: `
    INSERT INTO chats (id, title, legacy_id, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (legacy_id) DO NOTHING
  `,
  getSettings: 'SELECT key, value FROM settings',
  upsertSetting: `
    INSERT INTO settings (key, value)
    VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
  `,
};

async function query(sql, params = []) {
  const result = await pool.query(sql, params);
  const rows = result.rows;
  Object.defineProperty(rows, 'rowCount', { value: result.rowCount, enumerable: false });
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0];
}

async function getSetting(key) {
  const row = await queryOne('SELECT value FROM settings WHERE key = $1', [key]);
  return row?.value || '';
}

async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Rollback gagal:', rollbackError.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

async function initDatabase() {
  await withTransaction(async (client) => {
    // Serialize concurrent schema creation attempts between multiple server instances.
    await client.query('SELECT pg_advisory_xact_lock(724119)');
    await client.query(SCHEMA_SQL);
  });
}

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, value) {
  if (res.destroyed) return;
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJson(req, limitBytes = 5 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) {
      const error = new Error('Payload terlalu besar');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('JSON tidak valid');
    error.statusCode = 400;
    throw error;
  }
}

function validateEndpoint(body, existingApiKey = '') {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const rawBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';

  if (!name || name.length > 100) {
    throw Object.assign(new Error('Nama endpoint wajib diisi (maksimal 100 karakter).'), { statusCode: 400 });
  }
  if (!rawBaseUrl || rawBaseUrl.length > 2048) {
    throw Object.assign(new Error('URL endpoint wajib diisi.'), { statusCode: 400 });
  }

  let baseUrl;
  try {
    const parsedUrl = new URL(rawBaseUrl);
    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password ||
      parsedUrl.search ||
      parsedUrl.hash
    ) {
      throw new Error('URL endpoint tidak valid.');
    }
    baseUrl = rawBaseUrl.replace(/\/+$/, '');
  } catch {
    throw Object.assign(
      new Error('URL endpoint harus berupa HTTP/HTTPS yang valid tanpa kredensial atau query.'),
      { statusCode: 400 },
    );
  }

  if (!Array.isArray(body.models) || body.models.length === 0) {
    throw Object.assign(new Error('Tambahkan setidaknya satu ID model.'), { statusCode: 400 });
  }
  const models = [];
  const seenModels = new Set();
  for (const value of body.models) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 256) {
      throw Object.assign(new Error('Setiap ID model harus berisi 1–256 karakter.'), { statusCode: 400 });
    }
    const model = value.trim();
    if (!seenModels.has(model)) {
      models.push(model);
      seenModels.add(model);
    }
  }

  if (apiKey.length > 4096) {
    throw Object.assign(new Error('API key terlalu panjang.'), { statusCode: 400 });
  }
  if (!apiKey && !existingApiKey) {
    throw Object.assign(new Error('API key wajib diisi untuk endpoint baru.'), { statusCode: 400 });
  }

  return { name, baseUrl, apiKey, models };
}

function publicEndpoint(row) {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    models: JSON.parse(row.models),
    hasApiKey: true,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function getEndpointIdFromPath(pathname) {
  const match = pathname.match(/^\/api\/endpoints\/([^/]+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function normalizeChat(row) {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt || row.created_at,
    updatedAt: row.updatedAt || row.updated_at,
  };
}

function titleFromMessage(message) {
  const title = message.replace(/\s+/g, ' ').trim();
  return title.length > 42 ? `${title.slice(0, 42)}…` : title || 'Chat baru';
}

async function handleCreateChat(req, res) {
  await readJson(req, 16 * 1024);
  const id = randomUUID();
  const now = new Date().toISOString();
  await query(statements.insertChat, [id, 'Chat baru', now, now]);
  sendJson(res, 201, { id, title: 'Chat baru', createdAt: now, updatedAt: now });
}

async function handleImportChats(req, res) {
  const body = await readJson(req);
  if (!Array.isArray(body.chats) || body.chats.length > 200) {
    return sendJson(res, 400, { error: 'Daftar chat tidak valid atau terlalu banyak.' });
  }

  const imported = await withTransaction(async (client) => {
    let count = 0;
    for (const [chatIndex, legacyChat] of body.chats.entries()) {
      if (!legacyChat || typeof legacyChat.id !== 'string' || !Array.isArray(legacyChat.messages)) {
        throw Object.assign(new Error('Format riwayat lama tidak valid.'), { statusCode: 400 });
      }
      if (legacyChat.messages.length > 500) {
        throw Object.assign(new Error('Satu chat memiliki terlalu banyak pesan.'), { statusCode: 400 });
      }

      const legacyId = legacyChat.id.slice(0, 128);
      const id = randomUUID();
      const now = new Date(Date.now() - chatIndex).toISOString();
      const title = typeof legacyChat.title === 'string'
        ? legacyChat.title.slice(0, 120)
        : 'Chat baru';
      const result = await client.query(statements.insertLegacyChat, [
        id,
        title || 'Chat baru',
        legacyId,
        now,
        now,
      ]);
      if (result.rowCount === 0) continue;

      for (const message of legacyChat.messages) {
        if (
          !message ||
          !['user', 'assistant'].includes(message.role) ||
          typeof message.content !== 'string' ||
          message.content.length > 100_000
        ) {
          throw Object.assign(new Error('Isi pesan riwayat lama tidak valid.'), { statusCode: 400 });
        }
        await client.query(statements.insertMessage, [
          randomUUID(),
          id,
          message.role,
          message.content,
          now,
        ]);
      }
      count += 1;
    }
    return count;
  });

  sendJson(res, 200, { imported });
}

async function handleCreateEndpoint(req, res) {
  const body = await readJson(req, 128 * 1024);
  const endpoint = validateEndpoint(body);
  const id = randomUUID();
  const now = new Date().toISOString();
  await query(statements.insertEndpoint, [
    id,
    endpoint.name,
    endpoint.baseUrl,
    endpoint.apiKey,
    JSON.stringify(endpoint.models),
    now,
    now,
  ]);
  return sendJson(res, 201, publicEndpoint({
    id,
    name: endpoint.name,
    baseUrl: endpoint.baseUrl,
    models: JSON.stringify(endpoint.models),
    createdAt: now,
    updatedAt: now,
  }));
}

async function handleUpdateEndpoint(req, res, endpointId) {
  const existing = await queryOne(statements.endpoint, [endpointId]);
  if (!existing) return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });

  const body = await readJson(req, 128 * 1024);
  const endpoint = validateEndpoint(body, existing.apiKey);
  const now = new Date().toISOString();
  await query(statements.updateEndpoint, [
    endpoint.name,
    endpoint.baseUrl,
    endpoint.apiKey,
    JSON.stringify(endpoint.models),
    now,
    endpointId,
  ]);
  const updated = await queryOne(statements.endpoint, [endpointId]);
  return sendJson(res, 200, publicEndpoint({
    ...updated,
    createdAt: existing.createdAt,
    updatedAt: now,
  }));
}

const SETTING_FIELDS = {
  chatInstruction: 'chat_instruction',
  imageInstruction: 'image_instruction',
};
const INSTRUCTION_MAX_LENGTH = 20_000;

async function readSettings() {
  const settings = { chatInstruction: '', imageInstruction: '' };
  for (const row of await query(statements.getSettings)) {
    if (row.key === 'chat_instruction') settings.chatInstruction = row.value;
    else if (row.key === 'image_instruction') settings.imageInstruction = row.value;
  }
  return settings;
}

async function handleGetSettings(req, res) {
  return sendJson(res, 200, await readSettings());
}

async function handleUpdateSettings(req, res) {
  const body = await readJson(req, 128 * 1024);
  const updates = [];
  for (const [field, key] of Object.entries(SETTING_FIELDS)) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== 'string' || body[field].length > INSTRUCTION_MAX_LENGTH) {
      throw Object.assign(
        new Error(`Instruksi harus berupa teks maksimal ${INSTRUCTION_MAX_LENGTH} karakter.`),
        { statusCode: 400 },
      );
    }
    updates.push([key, body[field].trim()]);
  }
  if (!updates.length) {
    throw Object.assign(new Error('Tidak ada instruksi yang dikirim.'), { statusCode: 400 });
  }
  await withTransaction(async (client) => {
    for (const [key, value] of updates) {
      await client.query(statements.upsertSetting, [key, value]);
    }
  });
  return sendJson(res, 200, await readSettings());
}

function getChatIdFromPath(pathname, suffix) {
  const match = suffix
    ? pathname.match(new RegExp(`^/api/chats/([^/]+)/${suffix}$`))
    : pathname.match(/^\/api\/chats\/([^/]+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

function getGeneratedImage(content) {
  try {
    const parsed = JSON.parse(content);
    if (parsed?.type === 'generated-image' && typeof parsed.prompt === 'string') {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

async function getChatMessages(chatId) {
  const rows = await query(statements.conversation, [chatId]);
  return rows.map(({ role, content }) => {
    const image = getGeneratedImage(content);
    return {
      role,
      content: image ? `[Gambar sebelumnya dibuat dengan prompt: ${image.prompt}]` : content,
    };
  });
}

async function handleImageGeneration(body, res) {
  const chatId = typeof body.chatId === 'string' ? body.chatId : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const endpointId = typeof body.endpointId === 'string' ? body.endpointId : '';
  const model = typeof body.model === 'string' ? body.model.trim() : '';

  if (!chatId || chatId.length > 128) {
    return sendJson(res, 400, { error: 'Percakapan tidak valid.' });
  }
  if (!message) return sendJson(res, 400, { error: 'Prompt gambar tidak boleh kosong.' });
  if (message.length > 100_000) {
    return sendJson(res, 413, { error: 'Prompt gambar terlalu panjang.' });
  }
  if (!endpointId || endpointId.length > 128) {
    return sendJson(res, 400, { error: 'Pilih endpoint sebelum membuat gambar.' });
  }
  if (!model || model.length > 256) {
    return sendJson(res, 400, { error: 'Model tidak valid.' });
  }
  const endpoint = await queryOne(statements.endpoint, [endpointId]);
  if (!endpoint) {
    return sendJson(res, 400, { error: 'Endpoint yang dipilih tidak ditemukan. Periksa Pengaturan.' });
  }
  if (!JSON.parse(endpoint.models).includes(model)) {
    return sendJson(res, 400, { error: 'Model tidak terdaftar pada endpoint yang dipilih.' });
  }
  const chat = await queryOne(statements.chat, [chatId]);
  if (!chat) return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });

  const imageInstruction = await getSetting('image_instruction');
  const upstreamPrompt = imageInstruction ? `${imageInstruction}\n\n${message}` : message;

  let upstream;
  try {
    upstream = await fetch(`${endpoint.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${endpoint.apiKey}`,
      },
      body: JSON.stringify({ model, prompt: upstreamPrompt, n: 1 }),
    });
  } catch (error) {
    return sendJson(res, 502, { error: `Gagal terhubung ke endpoint: ${error.message}` });
  }

  if (!upstream.ok) {
    const text = await upstream.text();
    return sendJson(res, upstream.status, { error: `Endpoint error: ${text.slice(0, 1000)}` });
  }

  let result;
  try {
    result = await upstream.json();
  } catch {
    return sendJson(res, 502, { error: 'Endpoint gambar mengirim respons JSON yang tidak valid.' });
  }
  const image = result?.data?.[0];
  let src = '';
  if (typeof image?.url === 'string' && /^https?:\/\//i.test(image.url)) {
    src = image.url;
  } else if (typeof image?.b64_json === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(image.b64_json)) {
    const mimeType = typeof image.mime_type === 'string' && /^image\/[a-z0-9.+-]+$/i.test(image.mime_type)
      ? image.mime_type
      : 'image/png';
    src = `data:${mimeType};base64,${image.b64_json}`;
  }
  if (!src) {
    return sendJson(res, 502, { error: 'Endpoint tidak mengembalikan gambar dengan format URL atau b64_json.' });
  }

  const now = new Date().toISOString();
  const hasMessages = (await queryOne(statements.firstMessageCount, [chatId])).count > 0;
  await query(statements.insertMessage, [randomUUID(), chatId, 'user', message, now]);
  await query(statements.insertMessage, [
    randomUUID(),
    chatId,
    'assistant',
    JSON.stringify({ type: 'generated-image', src, prompt: message }),
    new Date().toISOString(),
  ]);
  await query(statements.updateChat, [
    !hasMessages && chat.title === 'Chat baru' ? titleFromMessage(message) : chat.title,
    new Date().toISOString(),
    chatId,
  ]);
  return sendJson(res, 200, { ok: true });
}

async function handleChat(req, res) {
  const body = await readJson(req, 128 * 1024);
  if (body.mode === 'image') return handleImageGeneration(body, res);
  const chatId = typeof body.chatId === 'string' ? body.chatId : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const endpointId = typeof body.endpointId === 'string' ? body.endpointId : '';
  const model = typeof body.model === 'string' ? body.model.trim() : '';
  const effort = ['low', 'medium', 'high', 'max'].includes(body.effort) ? body.effort : 'medium';

  if (!chatId || chatId.length > 128) {
    return sendJson(res, 400, { error: 'Percakapan tidak valid.' });
  }
  if (!message) return sendJson(res, 400, { error: 'Pesan tidak boleh kosong.' });
  if (message.length > 100_000) {
    return sendJson(res, 413, { error: 'Pesan terlalu panjang.' });
  }
  if (!endpointId || endpointId.length > 128) {
    return sendJson(res, 400, { error: 'Pilih endpoint di Pengaturan sebelum mengirim pesan.' });
  }
  if (!model || model.length > 256) {
    return sendJson(res, 400, { error: 'Model tidak valid.' });
  }
  const endpoint = await queryOne(statements.endpoint, [endpointId]);
  if (!endpoint) {
    return sendJson(res, 400, { error: 'Endpoint yang dipilih tidak ditemukan. Periksa Pengaturan.' });
  }
  if (!JSON.parse(endpoint.models).includes(model)) {
    return sendJson(res, 400, { error: 'Model tidak terdaftar pada endpoint yang dipilih.' });
  }
  const chat = await queryOne(statements.chat, [chatId]);
  if (!chat) {
    return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
  }

  const now = new Date().toISOString();
  const hasMessages = (await queryOne(statements.firstMessageCount, [chatId])).count > 0;
  await query(statements.insertMessage, [randomUUID(), chatId, 'user', message, now]);
  await query(statements.updateChat, [
    !hasMessages && chat.title === 'Chat baru' ? titleFromMessage(message) : chat.title,
    now,
    chatId,
  ]);

  const payload = {
    model,
    messages: await getChatMessages(chatId),
    stream: true,
    temperature: 0.7,
  };
  if (effort === 'low' || effort === 'medium' || effort === 'high') {
    payload.reasoning_effort = effort;
  } else {
    payload.reasoning_effort = 'high';
    payload.max_tokens = 8192;
  }

  const chatInstruction = await getSetting('chat_instruction');
  if (chatInstruction) {
    payload.messages = [{ role: 'system', content: chatInstruction }, ...payload.messages];
  }

  let upstream;
  try {
    upstream = await fetch(`${endpoint.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${endpoint.apiKey}`,
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return sendJson(res, 502, { error: `Gagal terhubung ke endpoint: ${error.message}` });
  }

  if (!upstream.ok) {
    const text = await upstream.text();
    return sendJson(res, upstream.status, {
      error: `Endpoint error: ${text.slice(0, 1000)}`,
    });
  }

  if (!upstream.body) {
    return sendJson(res, 502, { error: 'Endpoint tidak mengirimkan respons streaming.' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let assistantContent = '';
  let streamError = false;

  const forwardEvent = (chunk) => {
    const dataLines = chunk
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim());
    if (!dataLines.length) return;
    const data = dataLines.join('\n');
    if (data === '[DONE]') {
      if (!res.destroyed) res.write('data: [DONE]\n\n');
      return;
    }

    try {
      const event = JSON.parse(data);
      if (event.error) {
        streamError = true;
      } else {
        const content =
          event.choices?.[0]?.delta?.content ??
          event.choices?.[0]?.message?.content;
        if (typeof content === 'string') assistantContent += content;
      }
    } catch {
      // Forward non-JSON SSE data unchanged; the client decides whether it can use it.
    }
    if (!res.destroyed) res.write(`data: ${data}\n\n`);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        forwardEvent(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
      }
    }
    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim()) forwardEvent(buffer);
    const savedChat = await queryOne(statements.chat, [chatId]);
    if (assistantContent && !streamError && savedChat) {
      await query(statements.insertMessage, [
        randomUUID(),
        chatId,
        'assistant',
        assistantContent,
        new Date().toISOString(),
      ]);
      await query(statements.updateChat, [
        savedChat.title,
        new Date().toISOString(),
        chatId,
      ]);
    }
  } catch (error) {
    if (!res.destroyed) {
      res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
    }
  } finally {
    reader.releaseLock();
    if (!res.destroyed) res.end();
  }
}

async function serveStatic(res, urlPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    return sendJson(res, 400, { error: 'Path tidak valid.' });
  }

  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^[/\\]+/, '');
  const filePath = path.resolve(DIST_DIR, relativePath);
  if (filePath !== DIST_DIR && !filePath.startsWith(`${DIST_DIR}${path.sep}`)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  let data;
  let actualPath = filePath;
  try {
    data = await fs.promises.readFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT' || path.extname(relativePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    actualPath = path.join(DIST_DIR, 'index.html');
    try {
      data = await fs.promises.readFile(actualPath);
    } catch {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Frontend belum dibuat. Jalankan npm run build.');
    }
  }

  const isAsset = actualPath !== path.join(DIST_DIR, 'index.html');
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(actualPath)] || 'application/octet-stream',
    'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      const endpointCount = (await queryOne(statements.endpointCount)).count;
      return sendJson(res, 200, {
        configured: endpointCount > 0,
        endpointCount,
        database: 'postgresql',
        databaseName: DATABASE_NAME,
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/settings') {
      return await handleGetSettings(req, res);
    }
    if (req.method === 'PUT' && url.pathname === '/api/settings') {
      return await handleUpdateSettings(req, res);
    }
    if (req.method === 'GET' && url.pathname === '/api/endpoints') {
      return sendJson(res, 200, { endpoints: (await query(statements.endpoints)).map(publicEndpoint) });
    }
    if (req.method === 'POST' && url.pathname === '/api/endpoints') {
      return await handleCreateEndpoint(req, res);
    }
    const endpointId = getEndpointIdFromPath(url.pathname);
    if (req.method === 'PUT' && endpointId) {
      return await handleUpdateEndpoint(req, res, endpointId);
    }
    if (req.method === 'DELETE' && endpointId) {
      const deleted = await query(statements.deleteEndpoint, [endpointId]);
      if (deleted.rowCount === 0) {
        return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
      }
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/chats') {
      return sendJson(res, 200, { chats: (await query(statements.chats)).map(normalizeChat) });
    }
    if (req.method === 'POST' && url.pathname === '/api/chats') {
      return await handleCreateChat(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/chats/import') {
      return await handleImportChats(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') {
      return await handleChat(req, res);
    }

    const messagesChatId = getChatIdFromPath(url.pathname, 'messages');
    if (req.method === 'GET' && messagesChatId) {
      if (!(await queryOne(statements.chat, [messagesChatId]))) {
        return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
      }
      const messages = (await query(statements.messages, [messagesChatId])).map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt,
      }));
      return sendJson(res, 200, { messages });
    }
    if (req.method === 'DELETE' && messagesChatId) {
      const chat = await queryOne(statements.chat, [messagesChatId]);
      if (!chat) return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
      await query(statements.clearMessages, [messagesChatId]);
      await query(statements.updateChat, ['Chat baru', new Date().toISOString(), messagesChatId]);
      return sendJson(res, 200, { ok: true });
    }

    const chatId = getChatIdFromPath(url.pathname, '');
    if (req.method === 'DELETE' && chatId) {
      const deleted = await query(statements.deleteChat, [chatId]);
      if (deleted.rowCount === 0) {
        return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
      }
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
    }
    if (req.method === 'GET') return await serveStatic(res, url.pathname);
    return sendJson(res, 405, { error: 'Method tidak didukung.' });
  } catch (error) {
    if (error.statusCode) {
      return sendJson(res, error.statusCode, { error: error.message });
    }
    console.error('Request gagal:', error.message);
    return sendJson(res, 500, { error: 'Terjadi kesalahan pada server.' });
  }
});

async function main() {
  await initDatabase();
  server.listen(PORT, HOST, () => {
    console.log(`Server chat berjalan di http://${HOST}:${PORT}`);
    console.log(`Database: PostgreSQL (${DATABASE_NAME})`);
  });
}

let shuttingDown = false;
function closeDatabase() {
  if (shuttingDown) return;
  shuttingDown = true;
  pool.end().catch((error) => console.error('Gagal menutup pool PostgreSQL:', error.message));
}

process.on('SIGINT', () => {
  server.close(closeDatabase);
  closeDatabase();
});
process.on('SIGTERM', () => {
  server.close(closeDatabase);
  closeDatabase();
});

main().catch((error) => {
  console.error('Startup gagal:', error.message);
  closeDatabase();
  process.exitCode = 1;
});
