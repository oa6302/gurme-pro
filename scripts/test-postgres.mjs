// Birim testlerini geçici, gerçek bir PostgreSQL sunucusunda çalıştırır. Tablo sahibi bilerek süper kullanıcı DEĞİLDİR (yönetilen servislerdeki gibi).
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-pg-')), port = 54329;
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port, persistent: false, createPostgresUser: process.getuid?.() === 0, onLog() {}, onError() {} });
let code = 1;
try {
  await pg.initialise(); await pg.start();
  const c = pg.getPgClient(); await c.connect();
  await c.query(`create role sahip login createrole password 'sahip'`); await c.query('create database gurme owner sahip');
  console.log((await c.query('select version()')).rows[0].version); await c.end();
  // Eşzamansız çalıştırılır: bu süreç beklerken sunucunun günlük çıktısı okunmazsa PostgreSQL yazmada takılır.
  const p = spawn('npx', ['vitest', 'run', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: `postgres://sahip:sahip@127.0.0.1:${port}/gurme` } });
  code = await new Promise((r) => p.on('exit', (c) => r(c ?? 1)));
} finally { await pg.stop().catch(() => {}); }
process.exit(code);
