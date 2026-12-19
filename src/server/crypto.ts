import { createHash, createHmac, randomBytes, scrypt as _scrypt, timingSafeEqual, createCipheriv, createDecipheriv } from 'node:crypto';
import { AppError } from './db';

const N = 2 ** 15, R = 8, P = 1;
const derive = (pw: string, salt: Buffer) => new Promise<Buffer>((ok, no) => _scrypt(pw.normalize('NFKC'), salt, 32, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(pw: string) { const s = randomBytes(16); return `scrypt$${s.toString('base64')}$${(await derive(pw, s)).toString('base64')}`; }
const DUMMY = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(32).toString('base64')}`;
/** Kayıt yoksa bile aynı süreyi harcar; e-posta varlığı süre farkından anlaşılamaz. */
export async function verifyPassword(pw: string, stored?: string | null) {
  const [, s, h] = (stored ?? DUMMY).split('$');
  const ok = timingSafeEqual(await derive(pw, Buffer.from(s, 'base64')), Buffer.from(h, 'base64'));
  return ok && !!stored;
}
const WEAK = new Set(['password1', 'password12', 'password123', 'passw0rd123', 'sifre12345', 'sifre123456', 'sifremsifre', 'parola1234', 'parola12345', '12345678910', 'qwerty1234', 'qwerty12345', 'asdfghjkl1', 'abcdefghij', 'abc1234567', '1q2w3e4r5t', 'q1w2e3r4t5', 'iloveyou12', 'galatasaray', 'fenerbahce', 'besiktas1903', 'galatasaray1905', 'fenerbahce1907', 'trabzonspor', 'gurmepro123', 'gurmepro2026', 'admin12345', 'yonetici123', '1111111111', '123123123123', 'qazwsxedc1']);
export function assertPassword(pw: string, ctx?: { email?: string }) {
  if (pw.length < 10) throw new AppError('Şifre en az 10 karakter olmalı.');
  if (pw.length > 200) throw new AppError('Şifre çok uzun.');
  if (/^(.)\1+$/.test(pw) || /^(0123456789|1234567890|qwertyuiop)/i.test(pw) || WEAK.has(pw.toLowerCase().replace(/[\s._-]/g, ''))) throw new AppError('Bu şifre kolay tahmin edilir, başka bir şifre seçin.');
  const local = (ctx?.email ?? '').split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && pw.toLowerCase().includes(local)) throw new AppError('Şifreniz e-posta adresinizi içermesin.');
}
export const newToken = () => randomBytes(32).toString('base64url');
export const sha = (v: string) => createHash('sha256').update(v).digest('hex');
export const safeEqual = (a: string, b: string) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

// ── İki adımlı doğrulama (TOTP, RFC 6238). Gizli anahtar veritabanında AES-256-GCM ile şifreli durur. ──
/** Canlıda APP_SECRET yoksa herkesin bildiği bir anahtara düşmek yerine durur. */
export const appSecret = () => {
  const s = process.env.APP_SECRET;
  if (!s && process.env.NODE_ENV === 'production' && process.env.GP_DEMO !== '1') throw new Error('APP_SECRET tanımlı değil.');
  return s ?? 'yalnizca-yerel-gelistirme';
};
/** Gizli anahtar saklanabilir mi? Canlıda APP_SECRET ister. */
export const secretsReady = () => { try { return !!appSecret(); } catch { return false; } };
const secretKey = () => createHash('sha256').update(appSecret()).digest();
export function seal(v: string) { const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', secretKey(), iv); const d = Buffer.concat([c.update(v, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), d]).toString('base64'); }
export function unseal(v: string) { const b = Buffer.from(v, 'base64'), d = createDecipheriv('aes-256-gcm', secretKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newTotpSecret = () => Array.from(randomBytes(32), (b) => B32[b & 31]).join('');
export function totp(secret: string, at = Date.now()) {
  let bits = ''; for (const c of secret) bits += B32.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', key).update(ctr).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
export const checkTotp = (secret: string, code: string) => totpStep(secret, code) != null;
/** Kodun geçerli olduğu 30 saniyelik dilim; geçersizse null. Aynı dilimin ikinci kez kullanılmasını önlemek için saklanır. */
export function totpStep(secret: string, code: string, at = Date.now()): number | null {
  const c = code.replace(/\s/g, ''); if (!/^\d{6}$/.test(c)) return null;
  for (const w of [0, -1, 1]) if (safeEqual(totp(secret, at + w * 30000), c)) return Math.floor(at / 30000) + w;
  return null;
}
// Karışabilecek harfler (0/O, 1/I/L) çıkarıldı.
const RC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** 10 adet tek kullanımlık kurtarma kodu (XXXXX-XXXXX). Yalnızca özetleri saklanır. */
export const newRecoveryCodes = (n = 10) => Array.from({ length: n }, () => { const r = randomBytes(10); const s = Array.from(r, (b) => RC[b % RC.length]).join(''); return `${s.slice(0, 5)}-${s.slice(5)}`; });
export const normRecovery = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const looksRecovery = (v: string) => normRecovery(v).length === 10 && !/^\d+$/.test(normRecovery(v));
export const recoveryHash = (v: string) => sha(`kurtarma:${normRecovery(v)}`);
