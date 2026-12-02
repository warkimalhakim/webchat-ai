# Web Chat

A responsive chat app built with React, Vite, Tailwind CSS, and a Node.js API. Chat history and custom endpoint configurations are stored in SQLite. API keys stay on the server and are never sent to the browser.

## Requirements

- Node.js 22.13 or newer
- npm

## Configure

There is no default API endpoint or model. Start the app, open **Pengaturan**, and add a name, OpenAI-compatible base URL, API key, and one or more model IDs. The API key is stored server-side in SQLite. It is not returned by the API or stored in browser storage.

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

## Data and migration

SQLite stores chats, messages, and custom endpoints in `data/chat.sqlite`. This local database is ignored by Git. The app imports existing `webchat.chats` browser `localStorage` history once, then stores new chat history in SQLite. Selected endpoint, model, and reasoning-effort preferences remain in browser storage.

The `/api/health` endpoint reports whether any endpoint is configured and confirms the SQLite backend without revealing credentials. Endpoints can also be managed through `/api/endpoints`.
