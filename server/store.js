import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { initDatabase } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Converts SQLite-style `?` positional placeholders to PostgreSQL `$1, $2, ...`
 */
function toPgParams(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

/**
 * Unified async database adapter:
 * - Uses Supabase PostgreSQL (`pg.Pool`) whenever `DATABASE_URL` is provided
 * - Falls back to local built-in SQLite (`node:sqlite`) for local dev / offline unit tests
 */
export async function createStore({ dbPath, databaseUrl = process.env.DATABASE_URL } = {}) {
  if (databaseUrl && String(databaseUrl).trim().startsWith('postgres')) {
    const pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000
    });

    // Auto-apply schema & safe column migrations on boot
    const schemaPath = path.join(__dirname, '..', 'supabase', 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      const schemaSql = fs.readFileSync(schemaPath, 'utf8');
      await pool.query(schemaSql);
    }
    await pool.query(`ALTER TABLE workers ADD COLUMN IF NOT EXISTS admin_status TEXT NOT NULL DEFAULT 'approved'`);
    await pool.query(`ALTER TABLE workers ADD COLUMN IF NOT EXISTS request_note TEXT DEFAULT ''`);
    await pool.query(`ALTER TABLE workers ADD COLUMN IF NOT EXISTS email TEXT DEFAULT ''`);
    await pool.query(`ALTER TABLE workers ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-master'`);
    await pool.query(`ALTER TABLE field_sessions ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-master'`);
    await pool.query(`ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-master'`);
    await pool.query(`ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS workspace_id TEXT NOT NULL DEFAULT 'ws-master'`);

    return {
      engine: 'supabase-postgres',
      async all(sql, ...params) {
        const pgSql = toPgParams(sql).replace(/datetime\('now'\)/gi, 'NOW()');
        const res = await pool.query(pgSql, params);
        return res.rows;
      },
      async get(sql, ...params) {
        const pgSql = toPgParams(sql).replace(/datetime\('now'\)/gi, 'NOW()');
        const res = await pool.query(pgSql, params);
        return res.rows[0] || undefined;
      },
      async run(sql, ...params) {
        let pgSql = toPgParams(sql).replace(/datetime\('now'\)/gi, 'NOW()');
        const isInsertLocation = /^INSERT\s+INTO\s+location_points/i.test(pgSql.trim());
        if (isInsertLocation && !/RETURNING/i.test(pgSql)) {
          pgSql += ' RETURNING id';
        }
        const res = await pool.query(pgSql, params);
        return {
          changes: res.rowCount || 0,
          lastInsertRowid: res.rows?.[0]?.id ?? 0
        };
      },
      async close() {
        await pool.end();
      }
    };
  }

  // Local SQLite fallback
  const db = initDatabase(dbPath);
  return {
    engine: 'sqlite',
    async all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async get(sql, ...params) {
      return db.prepare(sql).get(...params);
    },
    async run(sql, ...params) {
      return db.prepare(sql).run(...params);
    },
    async close() {
      db.close();
    }
  };
}
