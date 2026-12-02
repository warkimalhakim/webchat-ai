const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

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
const DATA_DIR = path.join(__dirname, 'data');
const DATABASE_PATH = path.join(DATA_DIR, 'chat.sqlite');

fs.mkdirSync(DATA_DIR, { recursive: true });

const database = new DatabaseSync(DATABASE_PATH);
database.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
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
  CREATE INDEX IF NOT EXISTS messages_by_chat
    ON messages(chat_id, created_at);
`);

const statements = {
  endpoints: database.prepare(`
    SELECT id, name, base_url AS baseUrl, models, created_at AS createdAt, updated_at AS updatedAt
    FROM endpoints
    ORDER BY created_at ASC, rowid ASC
  `),
  endpoint: database.prepare(`
    SELECT id, name, base_url AS baseUrl, api_key AS apiKey, models,
      created_at AS createdAt, updated_at AS updatedAt
    FROM endpoints
    WHERE id = ?
  `),
  endpointCount: database.prepare('SELECT COUNT(*) AS count FROM endpoints'),
  insertEndpoint: database.prepare(`
    INSERT INTO endpoints (id, name, base_url, api_key, models, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),
  updateEndpoint: database.prepare(`
    UPDATE endpoints
    SET name = ?, base_url = ?, api_key = CASE WHEN ? = '' THEN api_key ELSE ? END,
        models = ?, updated_at = ?
    WHERE id = ?
  `),
  deleteEndpoint: database.prepare('DELETE FROM endpoints WHERE id = ?'),
  chats: database.prepare(`
    SELECT id, title, created_at AS createdAt, updated_at AS updatedAt
    FROM chats
    ORDER BY updated_at DESC, rowid DESC
  `),
  chat: database.prepare('SELECT id, title FROM chats WHERE id = ?'),
  messages: database.prepare(`
    SELECT id, role, content, created_at AS createdAt
    FROM messages
    WHERE chat_id = ?
    ORDER BY rowid ASC
  `),
  conversation: database.prepare(`
    SELECT role, content
    FROM messages
    WHERE chat_id = ?
    ORDER BY rowid ASC
  `),
  insertChat: database.prepare(`
    INSERT INTO chats (id, title, created_at, updated_at)
    VALUES (?, ?, ?, ?)
  `),
  insertMessage: database.prepare(`
    INSERT INTO messages (id, chat_id, role, content, created_at)
    VALUES (?, ?, ?, ?, ?)
  `),
  updateChat: database.prepare(`
    UPDATE chats SET title = ?, updated_at = ? WHERE id = ?
  `),
  clearMessages: database.prepare("DELETE FROM messages WHERE chat_id = ?"),
  deleteChat: database.prepare('DELETE FROM chats WHERE id = ?'),
  firstMessageCount: database.prepare(`
    SELECT COUNT(*) AS count FROM messages WHERE chat_id = ?
  `),
  insertLegacyChat: database.prepare(`
    INSERT INTO chats (id, title, legacy_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(legacy_id) DO NOTHING
  `),
};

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
  statements.insertChat.run(id, 'Chat baru', now, now);
  sendJson(res, 201, { id, title: 'Chat baru', createdAt: now, updatedAt: now });
}

async function handleImportChats(req, res) {
  const body = await readJson(req);
  if (!Array.isArray(body.chats) || body.chats.length > 200) {
    return sendJson(res, 400, { error: 'Daftar chat tidak valid atau terlalu banyak.' });
  }

  let imported = 0;
  database.exec('BEGIN IMMEDIATE');
  try {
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
      const result = statements.insertLegacyChat.run(id, title || 'Chat baru', legacyId, now, now);
      if (Number(result.changes) === 0) continue;

      for (const message of legacyChat.messages) {
        if (
          !message ||
          !['user', 'assistant'].includes(message.role) ||
          typeof message.content !== 'string' ||
          message.content.length > 100_000
        ) {
          throw Object.assign(new Error('Isi pesan riwayat lama tidak valid.'), { statusCode: 400 });
        }
        statements.insertMessage.run(randomUUID(), id, message.role, message.content, now);
      }
      imported += 1;
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }

  sendJson(res, 200, { imported });
}

async function handleCreateEndpoint(req, res) {
  const body = await readJson(req, 128 * 1024);
  const endpoint = validateEndpoint(body);
  const id = randomUUID();
  const now = new Date().toISOString();
  statements.insertEndpoint.run(
    id,
    endpoint.name,
    endpoint.baseUrl,
    endpoint.apiKey,
    JSON.stringify(endpoint.models),
    now,
    now,
  );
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
  const existing = statements.endpoint.get(endpointId);
  if (!existing) return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });

  const body = await readJson(req, 128 * 1024);
  const endpoint = validateEndpoint(body, existing.apiKey);
  const now = new Date().toISOString();
  statements.updateEndpoint.run(
    endpoint.name,
    endpoint.baseUrl,
    endpoint.apiKey,
    endpoint.apiKey,
    JSON.stringify(endpoint.models),
    now,
    endpointId,
  );
  const updated = statements.endpoint.get(endpointId);
  return sendJson(res, 200, publicEndpoint({
    ...updated,
    createdAt: existing.createdAt,
    updatedAt: now,
  }));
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

function getChatMessages(chatId) {
  return statements.conversation.all(chatId).map(({ role, content }) => {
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
  const endpoint = statements.endpoint.get(endpointId);
  if (!endpoint) {
    return sendJson(res, 400, { error: 'Endpoint yang dipilih tidak ditemukan. Periksa Pengaturan.' });
  }
  if (!JSON.parse(endpoint.models).includes(model)) {
    return sendJson(res, 400, { error: 'Model tidak terdaftar pada endpoint yang dipilih.' });
  }
  const chat = statements.chat.get(chatId);
  if (!chat) return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });

  let upstream;
  try {
    upstream = await fetch(`${endpoint.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${endpoint.apiKey}`,
      },
      body: JSON.stringify({ model, prompt: message, n: 1 }),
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
  const hasMessages = statements.firstMessageCount.get(chatId).count > 0;
  statements.insertMessage.run(randomUUID(), chatId, 'user', message, now);
  statements.insertMessage.run(
    randomUUID(),
    chatId,
    'assistant',
    JSON.stringify({ type: 'generated-image', src, prompt: message }),
    new Date().toISOString(),
  );
  statements.updateChat.run(
    !hasMessages && chat.title === 'Chat baru' ? titleFromMessage(message) : chat.title,
    new Date().toISOString(),
    chatId,
  );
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
  const endpoint = statements.endpoint.get(endpointId);
  if (!endpoint) {
    return sendJson(res, 400, { error: 'Endpoint yang dipilih tidak ditemukan. Periksa Pengaturan.' });
  }
  if (!JSON.parse(endpoint.models).includes(model)) {
    return sendJson(res, 400, { error: 'Model tidak terdaftar pada endpoint yang dipilih.' });
  }
  if (!statements.chat.get(chatId)) {
    return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
  }

  const now = new Date().toISOString();
  const chat = statements.chat.get(chatId);
  const hasMessages = statements.firstMessageCount.get(chatId).count > 0;
  statements.insertMessage.run(randomUUID(), chatId, 'user', message, now);
  statements.updateChat.run(
    !hasMessages && chat.title === 'Chat baru' ? titleFromMessage(message) : chat.title,
    now,
    chatId,
  );

  const payload = {
    model,
    messages: getChatMessages(chatId),
    stream: true,
    temperature: 0.7,
  };
  if (effort === 'low' || effort === 'medium' || effort === 'high') {
    payload.reasoning_effort = effort;
  } else {
    payload.reasoning_effort = 'high';
    payload.max_tokens = 8192;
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
    const savedChat = statements.chat.get(chatId);
    if (assistantContent && !streamError && savedChat) {
      statements.insertMessage.run(
        randomUUID(),
        chatId,
        'assistant',
        assistantContent,
        new Date().toISOString(),
      );
      statements.updateChat.run(
        savedChat.title,
        new Date().toISOString(),
        chatId,
      );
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
      const endpointCount = Number(statements.endpointCount.get().count);
      return sendJson(res, 200, { configured: endpointCount > 0, endpointCount, database: 'sqlite' });
    }
    if (req.method === 'GET' && url.pathname === '/api/endpoints') {
      return sendJson(res, 200, { endpoints: statements.endpoints.all().map(publicEndpoint) });
    }
    if (req.method === 'POST' && url.pathname === '/api/endpoints') {
      return await handleCreateEndpoint(req, res);
    }
    const endpointId = getEndpointIdFromPath(url.pathname);
    if (req.method === 'PUT' && endpointId) {
      return await handleUpdateEndpoint(req, res, endpointId);
    }
    if (req.method === 'DELETE' && endpointId) {
      const result = statements.deleteEndpoint.run(endpointId);
      if (Number(result.changes) === 0) {
        return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
      }
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/chats') {
      return sendJson(res, 200, { chats: statements.chats.all().map(normalizeChat) });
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
      if (!statements.chat.get(messagesChatId)) {
        return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
      }
      const messages = statements.messages.all(messagesChatId).map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt,
      }));
      return sendJson(res, 200, { messages });
    }
    if (req.method === 'DELETE' && messagesChatId) {
      const chat = statements.chat.get(messagesChatId);
      if (!chat) return sendJson(res, 404, { error: 'Percakapan tidak ditemukan.' });
      statements.clearMessages.run(messagesChatId);
      statements.updateChat.run('Chat baru', new Date().toISOString(), messagesChatId);
      return sendJson(res, 200, { ok: true });
    }

    const chatId = getChatIdFromPath(url.pathname, '');
    if (req.method === 'DELETE' && chatId) {
      const result = statements.deleteChat.run(chatId);
      if (Number(result.changes) === 0) {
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

server.listen(PORT, HOST, () => {
  console.log(`Server chat berjalan di http://${HOST}:${PORT}`);
});

function closeDatabase() {
  database.close();
}

process.on('SIGINT', () => {
  server.close(closeDatabase);
});
process.on('SIGTERM', () => {
  server.close(closeDatabase);
});
