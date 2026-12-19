'use server';
import { after } from 'next/server';
import { AppError, withPlatform } from '@/server/db';
import { clientIp, closeStaffSession, f, openStaffSession, rateLimit, run, staffSession, Sudo } from '@/server/web';
import { assertPassword, hashPassword, sha, verifyPassword } from '@/server/crypto';
import * as A from '@/server/account';
import { alertPlatform, startReset } from '@/server/notify';
import { createTenant } from '@/server/tenants';
import { picksOf } from '@/server/sectors';
const safe = (n: string, d: string) => (/^\/(panel|yonetim|bildirim)(\/|$|\?)/.test(n) ? n : d);
export const login = async (fd: FormData) => run(async () => {
  const email = f.s(fd, 'email', 150).toLowerCase(), ip = await clientIp();
  try { await rateLimit(`personel:${email}`, 8, 15); await rateLimit(`personel-ip:${ip}`, 40, 15); } catch (e: any) { if (e.limited) await alertPlatform({ type: 'guvenlik', key: `giris:${sha(email + ip).slice(0, 12)}:${new Date().toISOString().slice(0, 13)}`, title: 'Çok sayıda hatalı giriş', body: 'Bir panel hesabı için kısa sürede çok fazla giriş denemesi yapıldı ve geçici olarak engellendi.', link: '/yonetim/kayitlar', priority: 1 }); throw e; }
  const u = await withPlatform((t) => t.one('select * from users where email=$1', [email]));
  if (!(await verifyPassword(String(fd.get('password') ?? ''), u?.password_hash))) throw new AppError('E-posta veya şifre hatalı.');
  await withPlatform((t) => t.q('delete from rate_limits where key=$1', [sha(`personel:${email}`)]));
  await openStaffSession(u!.id, !u!.totp_enabled); const next = safe(f.s(fd, 'sonra'), u!.is_platform_admin ? '/yonetim' : '/panel');
  return { redirect: u!.totp_enabled ? `!/giris/dogrula?sonra=${encodeURIComponent(next)}` : `!${next}` };
});
export const verify2fa = async (fd: FormData) => run(async () => {
  const s = await staffSession(); if (!s) throw new AppError('Yeniden giriş yapın.'); await rateLimit(`2fa:${s.id}`, 6, 15);
  await withPlatform(async (t) => { await A.checkSecondFactor(t, s as A.Me, f.s(fd, 'code', 20)); await t.q('update sessions set mfa_ok=true where token_hash=$1', [s.token_hash]); });
  return { redirect: `!${safe(f.s(fd, 'sonra'), s.is_platform_admin ? '/yonetim' : '/panel')}` };
});
export const logout = async () => run(async () => { await closeStaffSession(); return { redirect: '!/giris' }; });
export const forgot = async (fd: FormData) => run(async () => { const email = f.s(fd, 'email', 150).toLowerCase(); await rateLimit(`sifre:${email}`, 3, 60); const u = await withPlatform((t) => t.one('select id from users where email=$1', [email])); if (u) after((await startReset({ tenantId: null, subject: 'user', id: u.id, email })).send); return { message: 'Bu e-posta kayıtlıysa şifre yenileme bağlantısı gönderildi.' }; });
export const reset = async (fd: FormData) => run(async () => {
  const pw = String(fd.get('password') ?? ''); assertPassword(pw); const h = await hashPassword(pw);
  await withPlatform(async (t) => { const k = await t.one(`update auth_tokens set used_at=now() where token_hash=$1 and subject='user' and used_at is null and expires_at>now() returning subject_id`, [sha(f.s(fd, 'token'))]); if (!k) throw new AppError('Bağlantının süresi dolmuş veya daha önce kullanılmış. Yeni bir bağlantı isteyin.'); await t.q('update users set password_hash=$2, password_changed_at=now() where id=$1', [k.subject_id, h]); await t.q('delete from sessions where user_id=$1', [k.subject_id]); }); return { redirect: '/giris', message: 'Şifreniz kaydedildi. Giriş yapabilirsiniz.' };
});
// ── Hesap güvenliği (panel ve yönetim ortak) ──
const me = async () => { const s = await staffSession(); if (!s || (s.totp_enabled && !s.mfa_ok)) throw new AppError('Oturumunuz kapanmış. Yeniden giriş yapın.'); return s; };
export const confirmMe = async (fd: FormData) => run(async () => { const s = await me(); await rateLimit(`onay:${s.id}`, 6, 15); const u = await withPlatform((t) => t.one('select password_hash from users where id=$1', [s.id])); if (!(await verifyPassword(String(fd.get('password') ?? ''), u!.password_hash))) throw new AppError('Şifre hatalı.'); await withPlatform((t) => t.q('update sessions set confirmed_at=now() where token_hash=$1', [s.token_hash])); });
export const changePassword = async (fd: FormData) => run(async () => {
  const s = await me(); await rateLimit(`sifre-degis:${s.id}`, 6, 15); const u = await withPlatform((t) => t.one('select password_hash from users where id=$1', [s.id]));
  if (!(await verifyPassword(String(fd.get('old') ?? ''), u!.password_hash))) throw new AppError('Mevcut şifreniz hatalı.');
  const pw = String(fd.get('password') ?? ''); if (fd.has('password2') && pw !== String(fd.get('password2') ?? '')) throw new AppError('Yeni şifre ile tekrarı aynı değil.');
  assertPassword(pw, { email: s.email }); if (await verifyPassword(pw, u!.password_hash)) throw new AppError('Yeni şifre mevcut şifrenizle aynı olamaz.');
  const h = await hashPassword(pw); await withPlatform(async (t) => { await t.q('update users set password_hash=$2 where id=$1', [s.id, h]); await t.q('delete from sessions where user_id=$1 and token_hash<>$2', [s.id, s.token_hash]); });
  await A.passwordChanged(s as A.Me); return { message: 'Şifreniz değişti, diğer cihazlardaki oturumlar kapatıldı.' };
});
/** 2FA kurulumu, oturum yönetimi ve kurtarma kodları kimlik yeniden doğrulanmadan yapılamaz. */
const fresh = async () => { const s = await me(); if (!s.fresh) throw new Sudo(); return s as A.Me; };
export const start2fa = async () => run(async () => { await A.startSetup(await fresh()); });
export const cancel2fa = async () => run(async () => { await A.cancelSetup((await me()) as A.Me); return { message: 'Kurulum iptal edildi; karekod artık geçersiz.' }; });
export const enable2fa = async (fd: FormData) => run(async () => { const s = await me(); await rateLimit(`2fa-kur:${s.id}`, 8, 15); const codes = await A.finishSetup(s as A.Me, f.s(fd, 'code', 10)); return { message: 'İki adımlı doğrulama açıldı.', data: { codes } }; });
export const disable2fa = async (fd: FormData) => run(async () => {
  const s = await me(); await rateLimit(`2fa-kapat:${s.id}`, 6, 15); const u = await withPlatform((t) => t.one('select password_hash from users where id=$1', [s.id]));
  if (!(await verifyPassword(String(fd.get('password') ?? ''), u!.password_hash))) throw new AppError('Şifreniz hatalı.');
  await A.disableTotp(s as A.Me, f.s(fd, 'code', 20)); return { message: 'İki adımlı doğrulama kapatıldı.' };
});
export const newRecovery = async () => run(async () => { const codes = await A.regenerateCodes(await fresh()); return { message: 'Yeni kurtarma kodları oluşturuldu.', data: { codes } }; });
export const endSession = async (fd: FormData) => run(async () => { await A.endSession(await fresh(), f.s(fd, 'id', 40)); return { message: 'Oturum kapatıldı.' }; });
export const endOthers = async () => run(async () => { const n = await A.endOtherSessions(await fresh()); return { message: n ? `${n} oturum kapatıldı.` : 'Başka açık oturum yoktu.' }; });
export const saveProfile = async (fd: FormData) => run(async () => { await A.renameMe((await me()) as A.Me, f.s(fd, 'name', 120)); return { message: 'Bilgileriniz kaydedildi.' }; });
// ── Başvuru ──
const needPicks = (fd: FormData) => { const p = picksOf(fd); if (!p.length) throw new AppError('Ne sattığınızı seçin. Birden çok seçebilirsiniz.'); return p; };
export const apply = async (fd: FormData) => run(async () => {
  await rateLimit(`basvuru:${await clientIp()}`, 5, 60); if (!f.b(fd, 'kosul')) throw new AppError('Devam etmek için onay kutusunu işaretleyin.'); if (f.s(fd, 'web_sitesi')) throw new AppError('Başvuru alınamadı.');
  const auto = (await withPlatform((t) => t.one('select auto_approve from platform_settings')))!.auto_approve, email = f.s(fd, 'email', 150).toLowerCase(), password = String(fd.get('password') ?? '');
  const r = await createTenant({ name: f.s(fd, 'name', 80), slug: f.s(fd, 'slug', 48), sectors: needPicks(fd), phone: f.s(fd, 'phone', 30), planKey: f.s(fd, 'plan', 40), approve: auto, owner: { name: f.s(fd, 'owner', 100), email, password } }); await openStaffSession(r.userId, true); return { redirect: '!/panel' };
});
/** Bağlantıyı önizleyen uygulamalar tüketmesin diye giriş, düğmeye basılınca (POST) tamamlanır. */
export const courierEnter = async (fd: FormData) => run(async () => { await rateLimit(`kurye:${await clientIp()}`, 20, 15); const k = await withPlatform((t) => t.one(`update auth_tokens set used_at=now() where token_hash=$1 and subject='kurye' and used_at is null and expires_at>now() returning subject_id`, [sha(f.s(fd, 'token'))])); if (!k) throw new AppError('Bağlantının süresi dolmuş veya kullanılmış. Mağazadan yeni bağlantı isteyin.'); await openStaffSession(k.subject_id, true); return { redirect: '!/kurye' }; });
