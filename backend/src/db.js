// db.js: one query() function for the whole app.
// Locally we use PGlite (PostgreSQL inside Node). In production, a real PostgreSQL server.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

let client;

export async function initDb() {
  const schema = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    client = new pg.Pool({ connectionString: config.databaseUrl });
    await client.query(schema);
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.join(config.dataDir, 'db');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    client = new PGlite(dir);
    await client.exec(schema);
  }
}

// Always pass values in `params`, never inside the SQL text. That blocks SQL injection.
export async function query(sql, params = []) {
  return (await client.query(sql, params)).rows;
}
export async function one(sql, params = []) {
  return (await query(sql, params))[0] || null;
}
export async function closeDb() {
  await (client?.end ? client.end() : client?.close());
}
