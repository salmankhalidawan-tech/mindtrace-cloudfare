# MindTrace — Cloudflare Full-Stack Version

This is a separate Cloudflare-native version of MindTrace. It is intended to live in a **new GitHub repository** and does not modify or replace the existing FastAPI/Flask version.

## Structure

```text
MindTrace-Cloudflare-FullStack/
├── frontend/
│   └── index.html          # MindTrace SPA (HTML + CSS + JavaScript)
├── backend/
│   ├── index.js            # Cloudflare Worker API/backend
│   └── schema.sql           # Cloudflare D1 database schema
├── package.json
├── wrangler.toml
└── README.md
```

## Cloudflare stack

- Frontend: static assets served by the Cloudflare Worker
- Backend: Cloudflare Workers
- Database: Cloudflare D1
- Sentiment analysis: Workers AI

## Deploy

1. Create a new GitHub repository and upload this folder.
2. Install dependencies:

```bash
npm install
```

3. Log in:

```bash
npx wrangler login
```

4. Create a D1 database:

```bash
npx wrangler d1 create mindtrace-db
```

5. Copy the returned database ID into `wrangler.toml`.

6. Initialize the remote D1 database:

```bash
npx wrangler d1 execute mindtrace-db --remote --file=./backend/schema.sql
```

7. Deploy:

```bash
npx wrangler deploy
```

## Important

The existing FastAPI/Flask project is **not included** here. Keep this repository separate so your existing version remains untouched.
