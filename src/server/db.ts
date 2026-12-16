// Veritabanı erişimi. Ham bağlantı bilerek dışa aktarılmaz: her sorgu ya withTenant ya da withPlatform içinde,
// rolü ve tenant'ı sabitlenmiş bir işlemde (transaction) çalışır. Asıl izolasyonu PostgreSQL RLS sağlar.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { onVercel } from '@/lib/setup';

export interface Tx {
  q<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T | undefined>;
}
interface Driver { tx<T>(fn: (t: Tx) => Promise<T>): Promise<T>; script(sql: string): Promise<void>; close(): Promise<void>; kind: 'postgres' | 'pglite' }

const DATE = 1082;
const wrap = (run: (s: string, p: unknown[]) => Promise<{ rows: any[] }>): Tx => ({
  q: async (s, p = []) => (await run(s, p)).rows,
  one: async (s, p = []) => (await run(s, p)).rows[0],
});

async function open(): Promise<Driver> {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL; // Supabase eklentisi POSTGRES_URL adını kullanır
  if (url) {
    const pg = (await import('pg')).default;
    pg.types.setTypeParser(DATE, (v: string) => v);
    const pool = new pg.Pool({
      connectionString: url, max: Number(process.env.DB_POOL || (process.env.VERCEL ? 3 : 10)),
      ssl: process.env.DATABASE_SSL === 'off' || /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: process.env.DATABASE_SSL !== 'allow-self-signed', ca: process.env.DATABASE_CA },
    });
    pool.on('error', (e) => console.error('[db] boşta bağlantı hatası', e.message));
    return {
      kind: 'postgres',
      async tx(fn) {
        const c = await pool.connect();
        let broken: Error | undefined;
        try {
          await c.query('begin');
          const r = await fn(wrap((s, p) => c.query(s, p as any[])));
          await c.query('commit');
          return r;
        } catch (e) { await c.query('rollback').catch((x) => { broken = x; }); throw e; } finally { c.release(broken); }
      },
      async script(sql) { const c = await pool.connect(); try { await c.query(sql); } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); } },
      close: () => pool.end(),
    };
  }
  if (process.env.NODE_ENV === 'production' && process.env.GP_DEMO !== '1') throw new Error('DATABASE_URL tanımlı değil.');
  // Kurulum gerektirmeyen yerel PostgreSQL (PGlite). Yalnızca deneme ve geliştirme içindir.
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = process.env.PGLITE_DIR ?? path.join(process.cwd(), '.data', 'pg');
  if (dir !== 'memory://') fs.mkdirSync(dir, { recursive: true });
  const db = await PGlite.create(dir, { parsers: { [DATE]: (v: string) => v } });
  return {
    kind: 'pglite',
    tx: (fn) => db.transaction((t) => fn(wrap((s, p) => t.query(s, p as any[]) as any))) as any,
    script: async (sql) => { await db.exec(sql); },
    close: () => db.close(),
  };
}

const g = globalThis as unknown as { __gpdb?: Promise<Driver> };
export const driver = () => (g.__gpdb ??= open().then(async (d) => {
  if (d.kind === 'pglite' || process.env.AUTO_MIGRATE === '1' || (onVercel() && process.env.AUTO_MIGRATE !== '0')) await migrate(d);
  return d;
}).catch((e) => { g.__gpdb = undefined; throw e; }));

export async function migrate(d: Driver) {
  const dir = path.join(process.cwd(), 'db', 'migrations');
  await d.script('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await d.tx((t) => t.q<{ name: string }>('select name from schema_migrations'))).map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    // Aynı anda açılan iki sunucudan biri bekler; beklerken diğeri bitirdiyse hata yok sayılır.
    try { await d.script(`begin;\nselect pg_advisory_xact_lock(731605);\n${sql}\ninsert into schema_migrations(name) values ('${f.replace(/'/g, "''")}');\ncommit;`); }
    catch (e) { if ((await d.tx((t) => t.one('select 1 from schema_migrations where name=$1', [f])))) continue; throw e; }
    console.log('[db] uygulandı:', f);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** İşlem içinde ikinci işlem açmak bağlantı havuzunu (PGlite'ta tek bağlantıyı) kilitler. Sessizce donmak yerine hemen hata verir. */
const inTx = new AsyncLocalStorage<true>();
const guard = () => { if (inTx.getStore()) throw new Error('İç içe veritabanı işlemi açılamaz: açık olan t kullanılmalı.'); };
/** Tek bir işletmenin sınırları içinde çalışır; başka işletmenin satırları veritabanı düzeyinde görünmez. */
export async function withTenant<T>(tenantId: string, fn: (t: Tx) => Promise<T>): Promise<T> {
  if (!isUuid(tenantId)) throw new Error('Geçersiz işletme kimliği'); guard();
  return (await driver()).tx(async (t) => {
    await t.q('set local role gp_tenant');
    await t.q(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    return inTx.run(true, () => fn(t));
  });
}
/** Platform düzeyi işlemler: yalnızca kimlik doğrulama, mağaza çözümleme ve Super Admin kodu kullanır. */
export async function withPlatform<T>(fn: (t: Tx) => Promise<T>): Promise<T> {
  guard(); return (await driver()).tx(async (t) => { await t.q('set local role gp_platform'); return inTx.run(true, () => fn(t)); });
}
export async function closeDb() { if (g.__gpdb) { await (await g.__gpdb).close(); g.__gpdb = undefined; } }

/** Kullanıcıya aynen gösterilebilecek iş kuralı hatası. */
export class AppError extends Error {}
