# Expenses Calculator

Add expenses, see your monthly total and per-category split. Data is stored in Postgres (Neon), so it persists on Vercel.

## Deploy on Vercel
1. Import this repo in Vercel.
2. In the project: **Storage → Create → Neon (Postgres)** and connect it. This sets `DATABASE_URL` automatically.
3. Deploy. The `expenses` table is created on first request.

## Run locally
```
npm i -g vercel
npm install
vercel env pull .env.local
vercel dev
```
