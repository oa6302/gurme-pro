// Web katmanı: oturumlar, yetki kapıları ve sunucu işlemleri için ortak sarmalayıcı.
import { cookies, headers } from 'next/headers';
import { notFound, redirect, unstable_rethrow } from 'next/navigation';
import { after } from 'next/server';
import { cache } from 'react';
import { AppError, isUuid, withPlatform, withTenant, type Tx } from './db';
import { newToken, sha } from './crypto';
import { entitlements, resolveStore, type Ent, type Store } from './tenants';
import { customerByToken } from './customers';
import { dispatch } from './dispatch';
import { parseMoney, parseQty } from '@/lib/domain';
import { deviceLabel } from '@/lib/device';

export type Result = { ok: boolean; message?: string; redirect?: string; data?: any; sudo?: boolean };
/** Hassas işlem: son 15 dakikada şifre girilmemişse ekran şifre sorar, işlem ancak sonra yapılır. */
export class Sudo extends AppError { constructor() { super('Devam etmek için şifrenizi yeniden girin.'); } }
const secure = () => (process.env.APP_URL ?? '').startsWith('https://');
const jar = (maxAge: number) => ({ httpOnly: true, sameSite: 'lax' as const, secure: secure(), path: '/', maxAge });

/** Hata yönetimi tek yerde: iş kuralı hataları kullanıcıya aynen gider, beklenmeyen hata günlüğe yazılır ve ayrıntısı gizlenir. */
export async function run(fn: () => Promise<Omit<Result, 'ok'> | void>): Promise<Result> {
  try { const r = await fn(); after(() => dispatch().catch((e) => console.error('[gonderim]', e.message))); return { ok: true, ...(r ?? {}) }; }
  catch (e: any) {
    unstable_rethrow(e);
    if (e instanceof Sudo) return { ok: false, sudo: true, message: e.message };
    if (e instanceof AppError) return { ok: false, message: e.message };
    if (e?.code === '23505') return { ok: false, message: 'Bu kayıt zaten var.' };
    if (e?.code === '23503') return { ok: false, message: 'Bu kayıt başka kayıtlarda kullanıldığı için işlem yapılamadı.' };
    console.error('[islem]', e);
    const { alertPlatform } = await import('./notify');
    await alertPlatform({ type: 'hata', key: `hata:${sha(String(e?.message)).slice(0, 12)}:${new Date().toISOString().slice(0, 13)}`, title: 'Beklenmeyen sistem hatası', body: String(e?.message ?? e).slice(0, 200), link: '/yonetim/bildirimler', priority: 1 });
    return { ok: false, message: 'Beklenmeyen bir sorun oluştu. Yeniden deneyin; sürerse destek isteyin.' };
  }
}
export const f = {
  s: (fd: FormData, k: string, max = 2000) => String(fd.get(k) ?? '').trim().slice(0, max),
  b: (fd: FormData, k: string) => fd.get(k) === 'on' || fd.get(k) === '1',
  id: (fd: FormData, k: string) => { const v = String(fd.get(k) ?? ''); return isUuid(v) ? v : null; },
  money: (fd: FormData, k: string, label: string, optional = false) => { const raw = String(fd.get(k) ?? '').trim(); if (!raw && optional) return null; const v = parseMoney(raw); if (v == null) throw new AppError(`${label} alanına geçerli bir tutar yazın. Örnek: 249,90`); return v; },
  qty: (fd: FormData, k: string, label: string, optional = false) => { const raw = String(fd.get(k) ?? '').trim(); if (!raw && optional) return null; const v = parseQty(raw); if (v == null) throw new AppError(`${label} alanına geçerli bir miktar yazın. Örnek: 1,5`); return v; },
  int: (fd: FormData, k: string, label: string, min: number, max: number) => { const v = Number(fd.get(k)); if (!Number.isInteger(v) || v < min || v > max) throw new AppError(`${label}, ${min} ile ${max} arasında olmalı.`); return v; },
  date: (fd: FormData, k: string) => { const v = String(fd.get(k) ?? ''); return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null; },
  json: <T,>(fd: FormData, k: string): T => { try { return JSON.parse(String(fd.get(k) || '[]')); } catch { throw new AppError('Form okunamadı. Sayfayı yenileyip yeniden deneyin.'); } },
  file: (fd: FormData, k: string) => { const v = fd.get(k); return v instanceof File && v.size > 0 ? v : null; },
};
export async function clientIp() { const h = await headers(); return (h.get('x-forwarded-for')?.split(',')[0] ?? h.get('x-real-ip') ?? 'yerel').trim(); }
/** Sabit pencereli sınır. Sınır aşılırsa AppError fırlatır. */
export async function rateLimit(key: string, max: number, minutes: number) {
  const r = await withPlatform((t) => t.one(`insert into rate_limits(key,hits,reset_at) values ($1,1,now()+make_interval(mins=>$2::int)) on conflict (key) do update set hits=case when rate_limits.reset_at<now() then 1 else rate_limits.hits+1 end, reset_at=case when rate_limits.reset_at<now() then excluded.reset_at else rate_limits.reset_at end returning hits`, [sha(key), minutes]));
  if (r!.hits > max) { const e = new AppError(`Çok fazla deneme yapıldı. ${minutes} dakika sonra yeniden deneyin.`); (e as any).limited = r!.hits === max + 1; throw e; }
}

// ───────── Personel oturumu ─────────
const STAFF = 'gp_oturum';
export async function openStaffSession(userId: string, mfaOk: boolean) {
  const token = newToken();
  const device = deviceLabel((await headers()).get('user-agent')).slice(0, 80);
  await withPlatform(async (t) => {
    const m = await t.one('select m.tenant_id, u.name from tenant_memberships m join users u on u.id=m.user_id where m.user_id=$1 and m.active order by m.created_at limit 1', [userId]);
    if (m?.tenant_id) await t.q(`insert into activity_logs(tenant_id,user_id,actor,action,detail) values ($1,$2,$3,'giris',$4)`, [m.tenant_id, userId, m.name, JSON.stringify({ cihaz: device })]);
    await t.q(`insert into sessions(token_hash,user_id,tenant_id,mfa_ok,expires_at,device) values ($1,$2,$3,$4, now()+interval '14 days',$5)`, [sha(token), userId, m?.tenant_id ?? null, mfaOk, device]); await t.q('update users set last_login_at=now() where id=$1', [userId]);
    // İlk kez görülen cihaz: hesap sahibine haber ver (hesabın ilk cihazı hariç).
    const known = await t.one<{ n: number }>('select count(*)::int n from user_known_devices where user_id=$1', [userId]);
    const fresh = await t.one(`insert into user_known_devices(user_id,device_hash,device) values ($1,$2,$3) on conflict (user_id,device_hash) do update set last_seen_at=now() returning (xmax = 0) as added`, [userId, sha(`cihaz:${device}`), device]);
    if (fresh?.added && known!.n > 0) { const u = await t.one('select email, is_platform_admin from users where id=$1', [userId]); const { emitAccount } = await import('./notify');
      await emitAccount(t, { id: userId, email: u!.email, tenantId: m?.tenant_id ?? null, admin: u!.is_platform_admin }, { key: `cihaz:${sha(device + Date.now()).slice(0, 12)}`, title: 'Yeni bir cihazdan giriş yapıldı', body: `Hesabınıza ${device} ile giriş yapıldı. Bu siz değilseniz Hesabım sayfasından diğer oturumları kapatın ve şifrenizi değiştirin.`, link: m?.tenant_id ? '/panel/hesap' : '/yonetim/hesap' }); }
  });
  (await cookies()).set(STAFF, token, jar(14 * 86400));
}
export async function closeStaffSession() { const c = await cookies(), tk = c.get(STAFF)?.value; if (tk) await withPlatform((t) => t.q('delete from sessions where token_hash=$1', [sha(tk)])); c.delete(STAFF); }
export const staffSession = cache(async () => {
  const tk = (await cookies()).get(STAFF)?.value; if (!tk) return null;
  return (await withPlatform(async (t) => { const s = await t.one(`select s.token_hash, s.tenant_id, s.mfa_ok, s.last_seen_at < now()-interval '5 minutes' as stale, u.id, u.email, u.name, u.is_platform_admin, u.totp_enabled, s.confirmed_at > now()-make_interval(secs => $2) as fresh from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now()`, [sha(tk), 60 * Number(process.env.CONFIRM_MINUTES ?? 15)]);
    if (s?.stale) await t.q('update sessions set last_seen_at=now() where token_hash=$1', [s.token_hash]); return s; })) ?? null;
});
export interface Ctx { user: { id: string; name: string; email: string; totp: boolean; admin: boolean }; tenantId: string; tenant: { name: string; slug: string; status: string; status_note: string }; role: string; roleName: string; branchId: string | null; perms: Set<string>; ent: Ent; sub: { status: string; current_end: Date; plan: string; period: string }; readOnly: boolean; tx: <T>(fn: (t: Tx) => Promise<T>) => Promise<T>; who: { id: string; name: string; branchId: string | null } }
export const panelCtx = cache(async (): Promise<Ctx | null> => {
  const s = await staffSession(); if (!s || (s.totp_enabled && !s.mfa_ok)) return null;
  const m = s.tenant_id ? await withPlatform((t) => t.one(`select m.*, t.name, t.slug, t.status, t.status_note, r.name as role_name, b.status as sub, b.current_end, b.period, p.name as plan, (select array_agg(key) from permissions where member_can(m.role_key,m.perm_overrides,key)) as perms from tenant_memberships m join tenants t on t.id=m.tenant_id join roles r on r.key=m.role_key join subscriptions b on b.tenant_id=t.id join subscription_plans p on p.id=b.plan_id where m.user_id=$1 and m.tenant_id=$2 and m.active`, [s.id, s.tenant_id])) : undefined;
  if (!m) return null;
  return { user: { id: s.id, name: s.name, email: s.email, totp: s.totp_enabled, admin: s.is_platform_admin }, tenantId: m.tenant_id, tenant: { name: m.name, slug: m.slug, status: m.status, status_note: m.status_note }, role: m.role_key, roleName: m.role_name, branchId: m.branch_id, perms: new Set(m.perms ?? []), ent: await withTenant(m.tenant_id, (t) => entitlements(t, m.tenant_id)),
    sub: { status: m.sub, current_end: m.current_end, plan: m.plan, period: m.period }, readOnly: m.sub === 'suspended' || m.status === 'stopped', tx: (fn) => withTenant(m.tenant_id, fn), who: { id: s.id, name: s.name, branchId: m.branch_id } };
});
const loginUrl = async () => { const h = await headers(); return `/giris?sonra=${encodeURIComponent(h.get('x-yol') ?? '/panel')}`; };
/** Panel sayfası kapısı. Yetki yoksa sayfa var olduğunu bile söylemez. */
export async function panel(perm?: string): Promise<Ctx> {
  const s = await staffSession(); if (!s) redirect(await loginUrl()); if (s.totp_enabled && !s.mfa_ok) redirect('/giris/dogrula');
  const c = await panelCtx(); if (!c) redirect(s.is_platform_admin ? '/yonetim' : '/giris?durum=uyelik-yok');
  if (perm && !perm.split('|').some((p) => c.perms.has(p))) notFound();
  return c;
}
/** Panel işlemi: oturum, yetki ve salt okunurluk her çağrıda sunucuda yeniden denetlenir. */
export const panelAct = (perm: string | null, fn: (c: Ctx, fd: FormData) => Promise<Omit<Result, 'ok'> | void>, o: { whenSuspended?: boolean; sudo?: boolean } = {}) => async (fd: FormData): Promise<Result> => run(async () => {
  const c = await panelCtx(); if (!c) throw new AppError('Oturumunuz kapanmış. Yeniden giriş yapın.');
  if (perm && !c.perms.has(perm)) throw new AppError('Bu işlem için yetkiniz yok.');
  if (c.readOnly && !o.whenSuspended) throw new AppError('Aboneliğiniz durdurulduğu için değişiklik yapılamıyor. Ödeme sonrası panel yeniden açılır.');
  if (o.sudo && !(await staffSession())?.fresh) throw new Sudo();
  return fn(c, fd);
});
export async function admin() {
  const s = await staffSession(); if (!s) redirect('/giris?sonra=/yonetim'); if (s.totp_enabled && !s.mfa_ok) redirect('/giris/dogrula'); if (!s.is_platform_admin) notFound();
  return { id: s.id as string, name: s.name as string, email: s.email as string, totp: s.totp_enabled as boolean };
}
export const adminAct = (fn: (a: { id: string; name: string }, fd: FormData) => Promise<Omit<Result, 'ok'> | void>) => async (fd: FormData): Promise<Result> => run(async () => {
  const s = await staffSession(); if (!s || !s.is_platform_admin || (s.totp_enabled && !s.mfa_ok)) throw new AppError('Bu işlem için yetkiniz yok.');
  if (process.env.REQUIRE_ADMIN_MFA === '1' && !s.totp_enabled) throw new AppError('Önce Hesabım sayfasından iki adımlı doğrulamayı açın.');
  return fn({ id: s.id, name: s.name }, fd);
});

// ───────── Mağaza ve müşteri oturumu ─────────
export const store = cache(async (slug: string): Promise<Store> => { const s = await resolveStore(slug); if (!s) notFound(); return s; });
const short = (id: string) => id.replace(/-/g, '').slice(0, 12);
export const cartToken = async (s: Store) => (await cookies()).get(`gps_${short(s.id)}`)?.value;
export async function ensureCartToken(s: Store) { const c = await cookies(), k = `gps_${short(s.id)}`, v = c.get(k)?.value ?? newToken(); c.set(k, v, jar(60 * 86400)); return v; }
export const branchOf = cache(async (s: Store) => { const v = (await cookies()).get(`gpb_${short(s.id)}`)?.value; return s.branches.find((b) => b.id === v) ?? s.branches[0]; });
export async function setBranchCookie(s: Store, id: string) { (await cookies()).set(`gpb_${short(s.id)}`, id, jar(180 * 86400)); }
export const customer = cache(async (s: Store) => { const v = (await cookies()).get(`gpc_${short(s.id)}`)?.value; return v ? (await withTenant(s.id, (t) => customerByToken(t, v))) ?? null : null; });
export async function setCustomerCookie(s: Store, token: string | null) { const c = await cookies(), k = `gpc_${short(s.id)}`; if (token) c.set(k, token, jar(60 * 86400)); else { const v = c.get(k)?.value; if (v) await withTenant(s.id, (t) => t.q('delete from customer_sessions where token_hash=$1', [sha(v)])); c.delete(k); } }
const tableKey = (s: Store) => `gpt_${short(s.id)}`;
/** Müşteri masadaki karekodu okuttuysa hangi masada olduğu. */
export const tableOf = cache(async (s: Store) => { const v = (await cookies()).get(tableKey(s))?.value; if (!v) return null; const { tableByToken } = await import('./kitchen'); return (await withTenant(s.id, (t) => tableByToken(t, v))) ?? null; });
export async function setTable(s: Store, token: string | null) { const c = await cookies(); if (token) c.set(tableKey(s), token, jar(4 * 3600)); else c.delete(tableKey(s)); }
const trackKey = (s: Store) => `gpk_${short(s.id)}`;
/** Paylaşım ölçümü: yalnızca ziyaretçi izin verince yazılan 7 günlük çerez. */
export const trackOf = async (s: Store) => (await cookies()).get(trackKey(s))?.value;
export async function setTrack(s: Store, code: string) { (await cookies()).set(trackKey(s), code, jar(7 * 86400)); }
/** Yayınlanmamış mağazayı yalnızca o işletmenin ekibi ve platform yönetimi önizler. */
export const canPreview = cache(async (tenantId: string) => { const u = await staffSession(); if (!u || (u.totp_enabled && !u.mfa_ok)) return false; return u.is_platform_admin || !!(await withPlatform((t) => t.one('select 1 from tenant_memberships where user_id=$1 and tenant_id=$2 and active', [u.id, tenantId]))); });
export const storeAct = (fn: (s: Store, fd: FormData) => Promise<Omit<Result, 'ok'> | void>) => async (fd: FormData): Promise<Result> => run(async () => { const s = await resolveStore(String(fd.get('_m') ?? '')); if (!s) throw new AppError('Mağaza bulunamadı.'); return fn(s, fd); });
