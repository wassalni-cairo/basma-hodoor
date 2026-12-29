import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('sslmode=require') ? { rejectUnauthorized: false } : (process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined),
  max: 5,
});

function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => '$' + ++i);
}

// Minimal D1-compatible shim: db.prepare(sql).bind(...).first()/all()/run()
export function makeDb(p) {
  return {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async first() { const r = await p.query(toPg(sql), args); return r.rows[0] || null; },
        async all() { const r = await p.query(toPg(sql), args); return { results: r.rows }; },
        async run() { const r = await p.query(toPg(sql), args); return { success: true, changes: r.rowCount }; },
      };
      return stmt;
    },
  };
}

export const db = makeDb(pool);
