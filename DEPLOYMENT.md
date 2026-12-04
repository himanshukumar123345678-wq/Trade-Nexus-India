# Deployment and account storage

The app is a React/Vite single-page client. Account, watchlist, virtual-cash, and trade state is stored in MySQL through serverless API handlers. Market charts and symbol search use Yahoo Finance. Paper-trade execution uses a validated Marketstack EOD quote when available and falls back to a validated, exchange-matched Yahoo Finance quote when Marketstack does not cover a listing. No price is synthesized; orders are rejected when neither provider supplies a current, valid quote.

## Database setup

1. Create a MySQL database and user.
2. Apply [`database/schema.sql`](./database/schema.sql) to a new database. For an existing installation, back it up and apply migration 001 followed by [`database/migrations/002_add_accounts_and_watchlists.sql`](./database/migrations/002_add_accounts_and_watchlists.sql). These migrations add account tables and an index; they do not delete user or trade rows.
3. Configure `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, and `MYSQL_DATABASE` as server-side environment variables in the hosting provider. `MYSQL_PORT` is optional and defaults to `3306`. Never use a `VITE_` prefix or place production credentials in client-side variables.
4. Create a Marketstack account and configure its API key as the server-side `MARKETSTACK_API_KEY`. The integration requests Marketstack v1 EOD data using exchange-specific ticker mappings. Since Marketstack may not cover every NSE/BSE listing, Yahoo Finance is used as a fallback only after validating the exact provider symbol, exchange, currency, quote timestamp, and price. Orders are blocked if neither provider returns a current valid quote. Marketstack currently documents v1 as a legacy API, so confirm your account still supports it and review the plan's exchange coverage, usage limits, and redistribution terms before launch.
5. For local development, copy `.env.example` to `.env.local`, fill in the MySQL connection values and, if available, `MARKETSTACK_API_KEY`, then restart `npm run dev`. The account API reads `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, and `MYSQL_DATABASE`; `DATABASE_URL` by itself does not configure it. Keep all of these values server-side; they are not exposed to the browser. Yahoo Finance can supply a quote when Marketstack is unconfigured or does not support a symbol, but account, watchlist, deposit, and trading APIs still require a reachable MySQL database and the account schema.

Each account starts with ₹30,000 in simulated cash. Registration requires a valid email address or mobile number and a password of at least 10 characters. Passwords are stored as salted scrypt hashes; opaque sessions are stored hashed and sent only in HttpOnly, SameSite cookies. Paper trades and simulated deposits are committed with account balance updates in MySQL transactions. Trade API responses identify the quote source and exchange-specific instrument; provider outages or stale/mismatched quotes prevent an order.

## Vercel

Import the repository into Vercel, use the included `vercel.json`, then open **Project Settings → Environment Variables** and add:

- `MYSQL_HOST` — hostname of the MySQL server reachable from Vercel
- `MYSQL_PORT` — MySQL port (usually `3306`; optional here)
- `MYSQL_USER` — database user with permissions for the app schema
- `MYSQL_PASSWORD` — that database user's password
- `MYSQL_DATABASE` — database/schema name
- `MARKETSTACK_API_KEY` — optional server-side Marketstack key used to retrieve Indian stock EOD quotes; Yahoo Finance is the validated fallback when Marketstack lacks coverage

Select the Vercel environments where the app should work (Production, Preview, and/or Development), save, and redeploy so the serverless functions receive the values. The database provider must permit connections from the deployed app. Apply the schema/migrations before testing account creation. Deep links are rewritten to the SPA entry point; `/api/*` bypasses that fallback and is handled only by serverless functions.

## Netlify

The included `netlify.toml` and `public/_redirects` route account API paths to Netlify Functions and deep links to the SPA. Add the same MySQL environment variables and `MARKETSTACK_API_KEY` to the Netlify site before deploying.

## Local checks

Run `npm test` for auth, exchange identity, quote fallback, trade validation, wallet accounting, and Vercel adapter tests; run `npm run build` for the production bundle. Successful registration, password verification, and persisted-session tests require a reachable configured MySQL database and the account schema. The account APIs deliberately return an error when MySQL is not configured; they do not silently fall back to browser-local user or trade storage.
