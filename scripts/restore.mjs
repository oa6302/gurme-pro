// Yedeği BOŞ bir veritabanına geri yükler. Kullanım: npm run restore -- yedek/gurme-....dump
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import pg from 'pg';
try { process.loadEnvFile('.env'); } catch { /* ortamdan okunur */ }
const f = process.argv[2], url = process.env.DATABASE_URL; if (!f || !fs.existsSync(f) || !url) { console.error('Kullanım: DATABASE_URL=... npm run restore -- dosya.dump'); process.exit(1); }
const u = new URL(url), local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname) || process.env.DATABASE_SSL === 'off', c = new pg.Client({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: process.env.DATABASE_SSL !== 'allow-self-signed' } }); await c.connect();
if ((await c.query(`select 1 from information_schema.tables where table_schema='public' limit 1`)).rowCount) { console.error('Veritabanı boş değil. Var olan veriyi ezmemek için geri yükleme durduruldu; boş bir veritabanı açın.'); process.exit(1); }
for (const r of ['gp_tenant', 'gp_platform']) if (!(await c.query('select 1 from pg_roles where rolname=$1', [r])).rowCount) await c.query(`create role ${r} nologin`); await c.query('grant gp_tenant, gp_platform to current_user').catch(() => {}); await c.end();
const r = spawnSync('pg_restore', ['--no-owner', '--exit-on-error', '--dbname', u.pathname.slice(1), f], { stdio: 'inherit', env: { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password) } });
if (r.error || r.status) { console.error('Geri yükleme tamamlanamadı.'); process.exit(1); } console.log('Yedek geri yüklendi.');
