import { AppError, withPlatform, type Tx } from './db';
import { looksRecovery, newRecoveryCodes, newTotpSecret, recoveryHash, seal, sha, totpStep, unseal } from './crypto';
import { emitAccount } from './notify';

/** Bekleyen 2FA kurulumunun geçerlilik süresi. Süresi dolan kurulum kullanılamaz, ekranda da gösterilmez. */
export const SETUP_MINUTES = 15;
export type Me = { token_hash: string; id: string; email: string; name: string; is_platform_admin: boolean; totp_enabled: boolean; tenant_id: string | null; fresh: boolean };
const who = (s: Me) => ({ id: s.id, email: s.email, tenantId: s.tenant_id, admin: s.is_platform_admin });
const home = (s: Me) => (s.tenant_id ? '/panel/hesap' : '/yonetim/hesap');
const notice = (t: Tx, s: Me, key: string, title: string, body: string) => emitAccount(t, who(s), { key: `${key}:${Date.now()}`, title, body, link: home(s) });

/** Hesabım sayfasının ihtiyaç duyduğu her şey. Gizli anahtar yalnızca süresi dolmamış bekleyen kurulumda, o kullanıcıya döner. */
export async function accountView(s: Me) {
  return withPlatform(async (t) => {
    const u = (await t.one(`select name, email, created_at, last_login_at, password_changed_at, totp_enabled, totp_pending, totp_pending_at > now()-make_interval(mins => $2) as pending_live from users where id=$1`, [s.id, SETUP_MINUTES]))!;
    const codes = (await t.one<{ left: number; total: number }>('select count(*) filter (where used_at is null)::int as left, count(*)::int as total from user_recovery_codes where user_id=$1', [s.id]))!;
    const sessions = await t.q(`select token_hash, device, created_at, last_seen_at, mfa_ok from sessions where user_id=$1 and expires_at>now() order by last_seen_at desc limit 30`, [s.id]);
    const roles = await t.q(`select te.name, r.name as role from tenant_memberships m join tenants te on te.id=m.tenant_id join roles r on r.key=m.role_key where m.user_id=$1 and m.active order by m.created_at`, [s.id]);
    const setup = u.pending_live && u.totp_pending ? unseal(u.totp_pending) : null;
    return { name: u.name as string, email: u.email as string, createdAt: u.created_at as Date, lastLogin: u.last_login_at as Date | null, pwChanged: u.password_changed_at as Date | null, totp: u.totp_enabled as boolean, setup, codes,
      sessions: sessions.map((r) => ({ id: sha(`oturum:${r.token_hash}`).slice(0, 24), current: r.token_hash === s.token_hash, device: r.device || 'Bilinmeyen cihaz', createdAt: r.created_at as Date, lastSeen: r.last_seen_at as Date, verified: !!r.mfa_ok })), roles: roles as { name: string; role: string }[] };
  });
}

/** Yeni bir anahtar üretip şifreli olarak bekletir. 2FA açıkken de çalışır: eski anahtar, yeni kod doğrulanana kadar geçerli kalır. */
export async function startSetup(s: Me) {
  const sec = newTotpSecret();
  await withPlatform((t) => t.q('update users set totp_pending=$2, totp_pending_at=now() where id=$1', [s.id, seal(sec)]));
}
export async function cancelSetup(s: Me) { await withPlatform((t) => t.q('update users set totp_pending=null, totp_pending_at=null where id=$1', [s.id])); }

/** Bekleyen anahtarı uygulamadaki kodla doğrular, etkinleştirir ve kurtarma kodlarını bir kez döndürür. */
export async function finishSetup(s: Me, code: string): Promise<string[]> {
  return withPlatform(async (t) => {
    const u = (await t.one(`select totp_pending, totp_enabled, totp_pending_at > now()-make_interval(mins => $2) as live from users where id=$1 for update`, [s.id, SETUP_MINUTES]))!;
    if (!u.totp_pending || !u.live) throw new AppError('Kurulumun süresi doldu. "Kurulumu başlat" ile yeni bir karekod alın.');
    const sec = unseal(u.totp_pending), step = totpStep(sec, code);
    if (step == null) throw new AppError('Kod hatalı. Uygulamada bu hesap için görünen güncel 6 haneli kodu yazın.');
    const replaced = u.totp_enabled;
    await t.q('update users set totp_secret=$2, totp_enabled=true, totp_pending=null, totp_pending_at=null, totp_last_step=$3 where id=$1', [s.id, seal(sec), step]);
    await t.q('update sessions set mfa_ok=true where token_hash=$1', [s.token_hash]);
    await t.q('delete from sessions where user_id=$1 and token_hash<>$2', [s.id, s.token_hash]);
    const codes = await putCodes(t, s.id);
    await notice(t, s, replaced ? '2fa-yenilendi' : '2fa-acildi', replaced ? 'Doğrulama uygulaması değiştirildi' : 'İki adımlı doğrulama açıldı',
      replaced ? 'Hesabınız artık yeni doğrulama uygulamasındaki kodlarla açılıyor. Eski uygulamadaki kodlar geçersiz. Diğer cihazlardaki oturumlar kapatıldı.' : 'Hesabınıza girişte şifrenizin yanında doğrulama kodu da istenecek. Diğer cihazlardaki oturumlar kapatıldı.');
    return codes;
  });
}

async function putCodes(t: Tx, userId: string) {
  const codes = newRecoveryCodes();
  await t.q('delete from user_recovery_codes where user_id=$1', [userId]);
  for (const c of codes) await t.q('insert into user_recovery_codes(user_id, code_hash) values ($1,$2)', [userId, recoveryHash(c)]);
  return codes;
}
export async function regenerateCodes(s: Me) {
  return withPlatform(async (t) => {
    if (!(await t.one('select totp_enabled from users where id=$1', [s.id]))?.totp_enabled) throw new AppError('Önce iki adımlı doğrulamayı açın.');
    const codes = await putCodes(t, s.id);
    await notice(t, s, 'kurtarma', 'Kurtarma kodları yenilendi', 'Yeni kurtarma kodları oluşturuldu; eski kodların hiçbiri artık çalışmaz.');
    return codes;
  });
}

/** Girişte veya kritik işlemde ikinci adımı doğrular: 6 haneli kod (aynı kod iki kez kabul edilmez) ya da tek kullanımlık kurtarma kodu. */
export async function checkSecondFactor(t: Tx, s: Me, value: string): Promise<'kod' | 'kurtarma'> {
  const u = (await t.one('select totp_secret, totp_last_step from users where id=$1 for update', [s.id]))!;
  if (!u.totp_secret) throw new AppError('İki adımlı doğrulama bu hesapta kapalı.');
  if (looksRecovery(value)) {
    const r = await t.one('update user_recovery_codes set used_at=now() where user_id=$1 and code_hash=$2 and used_at is null returning id', [s.id, recoveryHash(value)]);
    if (!r) throw new AppError('Kurtarma kodu hatalı veya daha önce kullanılmış.');
    const left = (await t.one<{ n: number }>('select count(*)::int n from user_recovery_codes where user_id=$1 and used_at is null', [s.id]))!.n;
    await notice(t, s, 'kurtarma-kullanildi', 'Kurtarma kodu kullanıldı', `Hesabınıza bir kurtarma koduyla girildi. Kullanılmamış ${left} kod kaldı.${left <= 3 ? ' Hesabım sayfasından yeni kodlar oluşturun.' : ''}`);
    return 'kurtarma';
  }
  const step = totpStep(unseal(u.totp_secret), value);
  if (step == null) throw new AppError('Kod hatalı veya süresi geçmiş.');
  if (u.totp_last_step != null && step <= Number(u.totp_last_step)) throw new AppError('Bu kod az önce kullanıldı. Uygulamada yeni kodun çıkmasını bekleyip onu yazın.');
  await t.q('update users set totp_last_step=$2 where id=$1', [s.id, step]);
  return 'kod';
}

export async function disableTotp(s: Me, second: string) {
  await withPlatform(async (t) => {
    await checkSecondFactor(t, s, second);
    await t.q('update users set totp_secret=null, totp_enabled=false, totp_pending=null, totp_pending_at=null, totp_last_step=null where id=$1', [s.id]);
    await t.q('delete from user_recovery_codes where user_id=$1', [s.id]);
    await notice(t, s, '2fa-kapandi', 'İki adımlı doğrulama kapatıldı', 'Hesabınıza artık yalnızca şifreyle girilebiliyor. Bu işlemi siz yapmadıysanız hemen şifrenizi değiştirin ve doğrulamayı yeniden açın.');
  });
}

export async function endSession(s: Me, id: string) {
  await withPlatform(async (t) => {
    const all = await t.q('select token_hash from sessions where user_id=$1', [s.id]);
    const hit = all.find((r) => sha(`oturum:${r.token_hash}`).slice(0, 24) === id);
    if (!hit) throw new AppError('Bu oturum zaten kapanmış.');
    if (hit.token_hash === s.token_hash) throw new AppError('Bu cihazdaki oturumu kapatmak için "Çıkış yap" düğmesini kullanın.');
    await t.q('delete from sessions where token_hash=$1 and user_id=$2', [hit.token_hash, s.id]);
    await notice(t, s, 'oturum', 'Bir oturum kapatıldı', 'Hesabım sayfasından başka bir cihazdaki oturum kapatıldı.');
  });
}
export async function endOtherSessions(s: Me) {
  return withPlatform(async (t) => {
    const n = (await t.q('delete from sessions where user_id=$1 and token_hash<>$2 returning 1', [s.id, s.token_hash])).length;
    if (n) await notice(t, s, 'oturumlar', 'Diğer oturumlar kapatıldı', `Bu cihaz dışındaki ${n} oturum kapatıldı.`);
    return n;
  });
}
export async function passwordChanged(s: Me) {
  await withPlatform(async (t) => { await t.q('update users set password_changed_at=now() where id=$1', [s.id]); await notice(t, s, 'sifre', 'Şifreniz değiştirildi', 'Hesabınızın şifresi değiştirildi ve diğer cihazlardaki oturumlar kapatıldı. Bu işlemi siz yapmadıysanız hemen şifre yenileme bağlantısı isteyin.'); });
}
export async function renameMe(s: Me, name: string) {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length < 2) throw new AppError('Adınızı ve soyadınızı yazın.'); if (n.length > 80) throw new AppError('Ad soyad en fazla 80 karakter olabilir.');
  if (/[<>{}]/.test(n)) throw new AppError('Ad soyad yalnızca harf ve boşluk içermeli.');
  await withPlatform((t) => t.q('update users set name=$2 where id=$1', [s.id, n]));
}
