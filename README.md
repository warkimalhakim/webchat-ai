# Web Chat

A responsive chat app built with React, Vite, Tailwind CSS, and a Node.js API. Chat history and custom endpoint configurations are stored in PostgreSQL. API keys stay on the server and are never sent to the browser.

## Requirements

- Node.js 22.13 or newer
- npm
- PostgreSQL 14 or newer (local or hosted)

## Database

The connection is configured through `DATABASE_URL` in `.env` (copy `.env.example` as a starting point). It defaults to `postgresql://postgres:postgres@127.0.0.1:5432/webchat`. For hosted providers that require TLS, set `DATABASE_SSL=true`.

There is no separate migration step to maintain: the tables (`chats`, `messages`, `endpoints`) and their indexes are created idempotently on server startup and by `npm run db:setup`.

## Setup

One command prepares everything after cloning the repository — dependency install, database check (creates the database and schema if missing), and the production frontend build:

```powershell
npm run setup
```

To run only the database part (check connection, create database if needed, apply schema):

```powershell
npm run db:setup
```

## Configure

There is no default API endpoint or model. Start the app, open **Pengaturan**, and add a name, OpenAI-compatible base URL, API key, and one or more model IDs. The API key is stored server-side in PostgreSQL. It is not returned by the API or stored in browser storage.

**Pengaturan** also holds custom instructions for chat and image generation (like a system prompt or CLAUDE.md). They act as base-instruction reminders sent with every request — for chat as a `system` message, for images as a prompt prefix — and are stored server-side in PostgreSQL.

## Development

```powershell
npm install
npm run dev
```

This runs the API on `http://127.0.0.1:3000` and Vite on its development port. Open the Vite URL printed in the terminal.

## Production

```powershell
npm run build
npm start
```

The Node server serves the production build at <http://127.0.0.1:3000>.

## Data

PostgreSQL stores chats, messages, and custom endpoints. The app imports existing `webchat.chats` browser `localStorage` history once, then stores new chat history in the database. Selected endpoint, model, and reasoning-effort preferences remain in browser storage.

The `/api/health` endpoint reports whether any endpoint is configured and confirms the PostgreSQL backend (including the database name) without revealing credentials. Endpoints can also be managed through `/api/endpoints`.
