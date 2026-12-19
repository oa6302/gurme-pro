// Hesap güvenliği: bekleyen kurulum, kod doğrulama ve tekrar koruması, kurtarma kodları, kapatma, oturumlar, şifre kuralları, bildirimler.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform } from '@/server/db';
import * as A from '@/server/account';
import { assertPassword, hashPassword, looksRecovery, newRecoveryCodes, sha, totp, totpStep, unseal } from '@/server/crypto';
import { deviceLabel } from '@/lib/device';
import { shop, uid, type Shop } from './helpers';

let S: Shop, me: A.Me, other: A.Me;
const P = withPlatform;
const user = async (email: string) => (await P((t) => t.one<{ id: string }>('insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [email, 'Deneme Kişi', 'x'])))!.id;
const sess = async (u: string, tenant: string | null, device = 'Chrome, Windows') => { const tk = `tk-${uid()}`; await P((t) => t.q(`insert into sessions(token_hash,user_id,tenant_id,mfa_ok,expires_at,device) values ($1,$2,$3,true,now()+interval '1 day',$4)`, [sha(tk), u, tenant, device])); return sha(tk); };
const pendingSecret = async (u: string) => unseal((await P((t) => t.one('select totp_pending from users where id=$1', [u])))!.totp_pending);
const notes = async (u: string) => P((t) => t.q(`select title, body, tenant_id from notifications where user_id=$1 and type='guvenlik' order by created_at`, [u]));
const nextStep = (sec: string, after: number) => totp(sec, (after + 1) * 30000 + 1000);

beforeAll(async () => {
  S = await shop('Hesap güvenliği'); const e = `hesap-${uid()}@deneme.local`, u = await user(e);
  await P((t) => t.q(`insert into tenant_memberships(tenant_id,user_id,role_key,active) values ($1,$2,'sahip',true)`, [S.id, u]));
  me = { token_hash: await sess(u, S.id), id: u, email: e, name: 'Deneme Kişi', is_platform_admin: false, totp_enabled: false, tenant_id: S.id, fresh: true };
  const e2 = `baska-${uid()}@deneme.local`, u2 = await user(e2); other = { token_hash: await sess(u2, null), id: u2, email: e2, name: 'Başka', is_platform_admin: false, totp_enabled: false, tenant_id: null, fresh: true };
});
afterAll(async () => { await closeDb(); });

describe('Hesabım ve iki adımlı doğrulama', () => {
  it('kurulum başlamadan karekod anahtarı yok; başlayınca şifreli bekletilir ve yalnızca sahibine görünür', async () => {
    expect((await A.accountView(me)).setup).toBeNull();
    await A.startSetup(me);
    const raw = (await P((t) => t.one('select totp_pending, totp_secret, totp_enabled from users where id=$1', [me.id])))!;
    const sec = unseal(raw.totp_pending); expect(sec).toMatch(/^[A-Z2-7]{32}$/); expect(raw.totp_pending).not.toContain(sec); expect(raw.totp_secret).toBeNull(); expect(raw.totp_enabled).toBe(false);
    expect((await A.accountView(me)).setup).toBe(sec); expect((await A.accountView(other)).setup).toBeNull();
  });
  it('yanlış kodla açılmaz; süresi dolan kurulum kullanılamaz', async () => {
    await expect(A.finishSetup(me, '000000')).rejects.toThrow(/Kod hatalı/);
    const sec = await pendingSecret(me.id);
    await P((t) => t.q(`update users set totp_pending_at=now()-interval '16 minutes' where id=$1`, [me.id]));
    await expect(A.finishSetup(me, totp(sec))).rejects.toThrow(/süresi doldu/); expect((await A.accountView(me)).setup).toBeNull();
  });
  it('doğru kodla açılır, 10 tek kullanımlık kurtarma kodu bir kez döner, diğer oturumlar kapanır, bildirim gider', async () => {
    const extra = await sess(me.id, S.id, 'Safari, iPhone');
    await A.startSetup(me); const sec = await pendingSecret(me.id);
    const codes = await A.finishSetup(me, totp(sec)); expect(codes).toHaveLength(10); expect(new Set(codes).size).toBe(10); codes.forEach((c) => expect(looksRecovery(c)).toBe(true));
    const u = (await P((t) => t.one('select totp_enabled, totp_pending, totp_secret from users where id=$1', [me.id])))!; expect(u.totp_enabled).toBe(true); expect(u.totp_pending).toBeNull(); expect(unseal(u.totp_secret)).toBe(sec);
    const stored = await P((t) => t.q('select code_hash from user_recovery_codes where user_id=$1', [me.id])); expect(stored).toHaveLength(10); expect(JSON.stringify(stored)).not.toContain(codes[0]);
    expect(await P((t) => t.one('select 1 from sessions where token_hash=$1', [extra]))).toBeFalsy();
    const v = await A.accountView(me); expect(v.totp).toBe(true); expect(v.setup).toBeNull(); expect(v.codes).toEqual({ left: 10, total: 10 });
    const n = await notes(me.id); expect(n.at(-1)!.title).toBe('İki adımlı doğrulama açıldı'); expect(n.at(-1)!.tenant_id).toBe(S.id); expect(JSON.stringify(n)).not.toContain(sec);
    (me as any).codes = codes;
  });
  it('girişte aynı kod iki kez kabul edilmez; kurtarma kodu bir kez çalışır ve kalan sayı bildirilir', async () => {
    const sec = unseal((await P((t) => t.one('select totp_secret from users where id=$1', [me.id])))!.totp_secret);
    const last = Number((await P((t) => t.one('select totp_last_step from users where id=$1', [me.id])))!.totp_last_step);
    await expect(P((t) => A.checkSecondFactor(t, me, totp(sec, last * 30000 + 1000)))).rejects.toThrow(/az önce kullanıldı/);
    await P((t) => t.q('update users set totp_last_step=totp_last_step-5 where id=$1', [me.id]));
    expect(await P((t) => A.checkSecondFactor(t, me, totp(sec)))).toBe('kod');
    await expect(P((t) => A.checkSecondFactor(t, me, totp(sec)))).rejects.toThrow(/az önce kullanıldı/);
    const c = (me as any).codes[0] as string;
    expect(await P((t) => A.checkSecondFactor(t, me, c.toLowerCase().replace('-', ' ')))).toBe('kurtarma');
    await expect(P((t) => A.checkSecondFactor(t, me, c))).rejects.toThrow(/daha önce kullanılmış/);
    expect((await A.accountView(me)).codes.left).toBe(9); expect((await notes(me.id)).at(-1)!.body).toMatch(/Kullanılmamış 9 kod kaldı/);
    await expect(P((t) => A.checkSecondFactor(t, me, 'AAAAA-BBBBB'))).rejects.toThrow(/Kurtarma kodu hatalı/);
  });
  it('kodları yenilemek eskileri geçersiz kılar', async () => {
    const old = (me as any).codes[1] as string, fresh = await A.regenerateCodes(me); expect(fresh).toHaveLength(10);
    await expect(P((t) => A.checkSecondFactor(t, me, old))).rejects.toThrow(/Kurtarma kodu hatalı/);
    expect(await P((t) => A.checkSecondFactor(t, me, fresh[0]))).toBe('kurtarma'); (me as any).codes = fresh;
  });
  it('yeni anahtarla yeniden kurulum: doğrulanana kadar eski anahtar çalışır, sonra eski anahtar geçersiz', async () => {
    const oldSec = unseal((await P((t) => t.one('select totp_secret from users where id=$1', [me.id])))!.totp_secret);
    await A.startSetup(me); const newSec = await pendingSecret(me.id); expect(newSec).not.toBe(oldSec);
    let last = Number((await P((t) => t.one('select totp_last_step from users where id=$1', [me.id])))!.totp_last_step);
    await P((t) => t.q('update users set totp_last_step=$2 where id=$1', [me.id, last - 5])); last -= 5;
    expect(totpStep(oldSec, totp(oldSec))).not.toBeNull(); expect(await P((t) => A.checkSecondFactor(t, me, totp(oldSec)))).toBe('kod');
    await A.finishSetup(me, totp(newSec)); await P((t) => t.q('update users set totp_last_step=totp_last_step-5 where id=$1', [me.id]));
    await expect(P((t) => A.checkSecondFactor(t, me, totp(oldSec)))).rejects.toThrow(/Kod hatalı/);
    expect((await notes(me.id)).at(-1)!.title).toBe('Doğrulama uygulaması değiştirildi'); void nextStep;
  });
  it('kapatmak geçerli kod veya kurtarma kodu ister; kapanınca kodlar silinir', async () => {
    await expect(A.disableTotp(me, '123456')).rejects.toThrow(/Kod hatalı/); expect((await A.accountView(me)).totp).toBe(true);
    const codes = await A.regenerateCodes(me); await A.disableTotp(me, codes[3]);
    const v = await A.accountView(me); expect(v.totp).toBe(false); expect(v.codes.total).toBe(0);
    expect((await notes(me.id)).at(-1)!.title).toBe('İki adımlı doğrulama kapatıldı');
  });
  it('oturumlar: yalnızca kendi oturumlarını görür, başkasını kapatır, bu cihazı kapatamaz, diğerlerini topluca kapatır', async () => {
    await sess(me.id, S.id, 'Firefox, Linux'); await sess(me.id, S.id, 'Chrome, Android');
    let v = await A.accountView(me); expect(v.sessions.filter((x) => x.current)).toHaveLength(1); expect(v.sessions.length).toBe(3);
    expect((await A.accountView(other)).sessions.map((x) => x.device)).not.toContain('Firefox, Linux');
    expect(JSON.stringify(v.sessions)).not.toContain(me.token_hash);
    await expect(A.endSession(me, v.sessions.find((x) => x.current)!.id)).rejects.toThrow(/Çıkış yap/);
    await expect(A.endSession(other, v.sessions.find((x) => !x.current)!.id)).rejects.toThrow(/zaten kapanmış/);
    await A.endSession(me, v.sessions.find((x) => x.device === 'Firefox, Linux')!.id); v = await A.accountView(me); expect(v.sessions.length).toBe(2);
    expect(await A.endOtherSessions(me)).toBe(1); expect((await A.accountView(me)).sessions).toHaveLength(1);
    expect(await A.endOtherSessions(me)).toBe(0);
  });
  it('ad soyad güncellenir ve doğrulanır', async () => {
    await A.renameMe(me, '  Halil   Gurme '); expect((await A.accountView(me)).name).toBe('Halil Gurme');
    await expect(A.renameMe(me, 'x')).rejects.toThrow(); await expect(A.renameMe(me, '<script>')).rejects.toThrow();
  });
  it('şifre kuralları: kısa, yaygın ve e-postayı içeren şifre kabul edilmez; şifre özetle saklanır', async () => {
    expect(() => assertPassword('kisa12')).toThrow(/10 karakter/); expect(() => assertPassword('Sifre12345')).toThrow(/kolay tahmin/); expect(() => assertPassword('galatasaray')).toThrow(/kolay tahmin/);
    expect(() => assertPassword('halilgurme2026!', { email: 'halilgurme@ornek.com' })).toThrow(/e-posta/); expect(() => assertPassword('Kayısı-Reçeli 77 bahçe')).not.toThrow();
    const h = await hashPassword('Kayısı-Reçeli 77 bahçe'); expect(h).not.toContain('Kayısı'); expect(h.startsWith('scrypt$')).toBe(true);
  });
  it('kurtarma kodu biçimi ve cihaz etiketi', () => {
    const c = newRecoveryCodes(50); c.forEach((x) => expect(x).toMatch(/^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/)); expect(looksRecovery('123456')).toBe(false);
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome, Windows');
    expect(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari, iPhone');
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36 Edg/131.0')).toBe('Edge, Android'); expect(deviceLabel('')).toBe('Bilinmeyen cihaz');
  });
});
