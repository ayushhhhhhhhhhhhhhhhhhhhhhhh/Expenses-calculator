const { neon } = require("@neondatabase/serverless");

const DB_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
let sql;
let ready;

function init() {
  if (!sql) sql = neon(DB_URL);
  if (!ready) {
    ready = sql`
      CREATE TABLE IF NOT EXISTS expenses (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
        category TEXT NOT NULL DEFAULT 'Other',
        spent_on DATE NOT NULL DEFAULT CURRENT_DATE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`;
  }
  return ready;
}

module.exports = async (req, res) => {
  try {
    if (!DB_URL) {
      return res.status(500).json({ error: "DATABASE_URL is not set. Connect a Neon database in Vercel." });
    }
    await init();

    if (req.method === "GET") {
      const month = /^\d{4}-\d{2}$/.test(req.query.month || "")
        ? req.query.month
        : new Date().toISOString().slice(0, 7);
      const start = `${month}-01`;
      const rows = await sql`
        SELECT id, title, amount::float AS amount, category,
               to_char(spent_on, 'YYYY-MM-DD') AS spent_on
        FROM expenses
        WHERE spent_on >= ${start}::date
          AND spent_on < (${start}::date + INTERVAL '1 month')
        ORDER BY spent_on DESC, id DESC`;
      return res.status(200).json(rows);
    }

    if (req.method === "POST") {
      const { title, amount, category, spent_on } = req.body || {};
      const amt = Number(amount);
      if (!title || !String(title).trim() || !Number.isFinite(amt) || amt < 0) {
        return res.status(400).json({ error: "Title and a valid amount are required." });
      }
      const rows = await sql`
        INSERT INTO expenses (title, amount, category, spent_on)
        VALUES (${String(title).trim().slice(0, 120)}, ${amt}, ${category || "Other"},
                ${spent_on || new Date().toISOString().slice(0, 10)}::date)
        RETURNING id`;
      return res.status(201).json(rows[0]);
    }

    if (req.method === "DELETE") {
      const id = parseInt(req.query.id, 10);
      if (!id) return res.status(400).json({ error: "id is required." });
      await sql`DELETE FROM expenses WHERE id = ${id}`;
      return res.status(200).json({ ok: true });
    }

    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    ready = null;
    return res.status(500).json({ error: "Database error: " + e.message });
  }
};
