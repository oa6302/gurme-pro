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
export function assertPassword(pw: string) {
  if (pw.length < 10) throw new AppError('Şifre en az 10 karakter olmalı.');
  if (pw.length > 200) throw new AppError('Şifre çok uzun.');
  if (/^(.)\1+$/.test(pw) || /^(0123456789|1234567890|qwertyuiop)/i.test(pw)) throw new AppError('Bu şifre kolay tahmin edilir, başka bir şifre seçin.');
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
export const checkTotp = (secret: string, code: string) => [-1, 0, 1].some((w) => safeEqual(totp(secret, Date.now() + w * 30000), code.replace(/\s/g, '')));
