const { neon } = require("@neondatabase/serverless");

const DB_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_PRISMA_URL;
let sql, ready;

function init() {
  if (!sql) sql = neon(DB_URL);
  if (!ready) {
    ready = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS expenses (
        id SERIAL PRIMARY KEY, title TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
        category TEXT NOT NULL DEFAULT 'Other',
        spent_on DATE NOT NULL DEFAULT CURRENT_DATE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
      await sql`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'expense'`;
      await sql`CREATE TABLE IF NOT EXISTS accounts (id SERIAL PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Bank', opening NUMERIC(12,2) NOT NULL DEFAULT 0)`;
      await sql`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS account_id INT`;
      await sql`CREATE TABLE IF NOT EXISTS goals (id SERIAL PRIMARY KEY, name TEXT NOT NULL, target NUMERIC(12,2) NOT NULL, saved NUMERIC(12,2) NOT NULL DEFAULT 0)`;
      await sql`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;
    })();
  }
  return ready;
}

module.exports = async (req, res) => {
  try {
    if (!DB_URL) return res.status(500).json({ error: "DATABASE_URL is not set. Connect a Neon database in Vercel." });
    await init();
    const q = req.query;

    if (q.accounts) {
      const id = parseInt(q.id, 10);
      const b = req.body || {};
      if (req.method === "POST") {
        if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: "Account name is required." });
        const o = Number(b.opening || 0);
        await sql`INSERT INTO accounts (name, kind, opening) VALUES (${String(b.name).trim().slice(0, 60)}, ${b.kind || "Bank"}, ${Number.isFinite(o) ? o : 0})`;
        return res.status(201).json({ ok: true });
      }
      if (req.method === "DELETE" && id) {
        await sql`UPDATE expenses SET account_id = NULL WHERE account_id = ${id}`;
        await sql`DELETE FROM accounts WHERE id = ${id}`;
        return res.status(200).json({ ok: true });
      }
      const rows = await sql`
        SELECT a.id, a.name, a.kind, a.opening::float AS opening,
          (a.opening + COALESCE(SUM(CASE WHEN e.type = 'income' THEN e.amount ELSE -e.amount END), 0))::float AS balance
        FROM accounts a LEFT JOIN expenses e ON e.account_id = a.id
        GROUP BY a.id ORDER BY a.id`;
      return res.status(200).json(rows);
    }

    if (q.goals) {
      const id = parseInt(q.id, 10);
      const b = req.body || {};
      if (req.method === "POST" && id) {
        const add = Number(b.add);
        if (!Number.isFinite(add)) return res.status(400).json({ error: "Enter a valid amount." });
        await sql`UPDATE goals SET saved = GREATEST(saved + ${add}, 0) WHERE id = ${id}`;
        return res.status(200).json({ ok: true });
      }
      if (req.method === "POST") {
        const t = Number(b.target);
        if (!b.name || !String(b.name).trim() || !(t > 0)) return res.status(400).json({ error: "Name and a target above 0 are required." });
        await sql`INSERT INTO goals (name, target) VALUES (${String(b.name).trim().slice(0, 80)}, ${t})`;
        return res.status(201).json({ ok: true });
      }
      if (req.method === "DELETE" && id) {
        await sql`DELETE FROM goals WHERE id = ${id}`;
        return res.status(200).json({ ok: true });
      }
      const rows = await sql`SELECT id, name, target::float AS target, saved::float AS saved FROM goals ORDER BY id`;
      return res.status(200).json(rows);
    }

    if (req.method === "PUT") {
      const id = parseInt(q.id, 10);
      const { title, amount, category, spent_on, type, account_id } = req.body || {};
      const acc = parseInt(account_id, 10) || null;
      const amt = Number(amount);
      if (!id || !title || !Number.isFinite(amt) || amt < 0) return res.status(400).json({ error: "Title and a valid amount are required." });
      await sql`UPDATE expenses SET title = ${String(title).trim().slice(0, 120)}, amount = ${amt},
                category = ${category || "Other"}, spent_on = ${spent_on}::date,
                type = ${type === "income" ? "income" : "expense"}, account_id = ${acc} WHERE id = ${id}`;
      return res.status(200).json({ ok: true });
    }

    if (q.budget) {
      if (req.method === "POST") {
        const b = Number((req.body || {}).budget);
        if (!Number.isFinite(b) || b < 0) return res.status(400).json({ error: "Enter a valid budget." });
        await sql`INSERT INTO settings (key, value) VALUES ('budget', ${String(b)})
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
        return res.status(200).json({ budget: b });
      }
      const r = await sql`SELECT value FROM settings WHERE key = 'budget'`;
      return res.status(200).json({ budget: r[0] ? Number(r[0].value) : 0 });
    }

    if (req.method === "GET" && q.trend) {
      const rows = await sql`
        SELECT to_char(spent_on, 'YYYY-MM') AS m,
          SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END)::float AS inc,
          SUM(CASE WHEN type = 'income' THEN 0 ELSE amount END)::float AS exp
        FROM expenses
        WHERE spent_on >= date_trunc('month', CURRENT_DATE) - INTERVAL '5 months'
        GROUP BY 1 ORDER BY 1`;
      return res.status(200).json(rows);
    }

    if (req.method === "GET") {
      const month = /^\d{4}-\d{2}$/.test(q.month || "") ? q.month : new Date().toISOString().slice(0, 7);
      const start = `${month}-01`;
      const rows = await sql`
        SELECT e.id, e.title, e.amount::float AS amount, e.category, e.type, e.account_id, a.name AS account,
               to_char(e.spent_on, 'YYYY-MM-DD') AS spent_on
        FROM expenses e LEFT JOIN accounts a ON a.id = e.account_id
        WHERE e.spent_on >= ${start}::date AND e.spent_on < (${start}::date + INTERVAL '1 month')
        ORDER BY e.spent_on DESC, e.id DESC`;
      return res.status(200).json(rows);
    }

    if (req.method === "POST") {
      const { title, amount, category, spent_on, type, account_id } = req.body || {};
      const acc = parseInt(account_id, 10) || null;
      const amt = Number(amount);
      if (!title || !String(title).trim() || !Number.isFinite(amt) || amt < 0)
        return res.status(400).json({ error: "Title and a valid amount are required." });
      const t = type === "income" ? "income" : "expense";
      const rows = await sql`
        INSERT INTO expenses (title, amount, category, spent_on, type, account_id)
        VALUES (${String(title).trim().slice(0, 120)}, ${amt}, ${category || "Other"},
                ${spent_on || new Date().toISOString().slice(0, 10)}::date, ${t}, ${acc})
        RETURNING id`;
      return res.status(201).json(rows[0]);
    }

    if (req.method === "DELETE") {
      const id = parseInt(q.id, 10);
      if (!id) return res.status(400).json({ error: "id is required." });
      await sql`DELETE FROM expenses WHERE id = ${id}`;
      return res.status(200).json({ ok: true });
    }

    res.setHeader("Allow", "GET, POST, PUT, DELETE");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    ready = null;
    return res.status(500).json({ error: "Database error: " + e.message });
  }
};
