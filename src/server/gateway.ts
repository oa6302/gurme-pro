// Ödeme kuruluşu bağlantıları. Kart bilgisi bu yazılıma hiç gelmez: müşteri kartını kuruluşun kendi sayfasında veya çerçevesinde girer.
// Kaynak: docs.iyzico.com (Checkout Form, HMACSHA256 Auth, Response Signature, Webhook, Refund V2) ve dev.paytr.com (iFrame API 1–2, Durum Sorgu, İade).
import { createHmac, randomBytes } from 'node:crypto';
import { AppError } from './db';
import { safeEqual, seal, unseal } from './crypto';

export type Provider = 'iyzico' | 'paytr';
export const PROVIDERS: Record<Provider, { name: string; fields: [string, string][]; note: string }> = {
  iyzico: { name: 'iyzico', fields: [['apiKey', 'API anahtarı'], ['secretKey', 'Güvenlik anahtarı']], note: 'iyzico panelinde Ayarlar bölümündeki API anahtarlarını girin. Müşteri, iyzico’nun ödeme sayfasına yönlenir.' },
  paytr: { name: 'PayTR', fields: [['merchantId', 'Mağaza numarası'], ['merchantKey', 'Mağaza parolası (merchant key)'], ['merchantSalt', 'Mağaza gizli anahtarı (merchant salt)']], note: 'PayTR panelinde Bilgi sayfasındaki değerleri girin ve Ayarlar’daki Bildirim URL alanına aşağıdaki adresi yazın. Ödeme formu sitenizde, PayTR’nin çerçevesinde açılır.' },
};
export interface Account { provider: Provider; mode: 'test' | 'canli'; keys: Record<string, string> }
export const sealKeys = (k: Record<string, string>) => seal(JSON.stringify(k));
export const openAccount = (r: { provider: Provider; mode: 'test' | 'canli'; secret_enc: string }): Account => ({ provider: r.provider, mode: r.mode, keys: JSON.parse(unseal(r.secret_enc)) });
export interface StartIn { oid: string; amount: number; title: string; buyer: { id: string; name: string; email: string; phone: string; address: string; city: string; ip: string }; callbackUrl: string; backUrl: string }
export interface Started { token: string; pageUrl: string; frameUrl: string }
/** bekliyor: sonuç henüz yok. inceleme: kuruluş işlemi elle inceliyor; ödendi sayılmaz. */
export interface Outcome { state: 'odendi' | 'basarisiz' | 'bekliyor' | 'inceleme'; amount: number; ref: string; error: string }

const lira = (k: number) => (k / 100).toFixed(2);
const kurus = (v: unknown) => Math.round(Number(String(v ?? '0').replace(',', '.')) * 100);
/** Bağlantı koptuğunda sonuç belirsizdir; işletme kuralı hatasından ayrı tutulur. */
export class GatewayDown extends AppError {}
async function http(url: string, init: RequestInit) {
  let r: Response; try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), redirect: 'error' }); } catch { throw new GatewayDown('Ödeme kuruluşuna ulaşılamadı. Biraz sonra yeniden deneyin.'); }
  const x = await r.text(); try { return JSON.parse(x); } catch { throw new GatewayDown('Ödeme kuruluşu beklenmeyen bir yanıt verdi. Biraz sonra yeniden deneyin.'); }
}

// ───────── iyzico ─────────
const iyziBase = (a: Account) => process.env.IYZICO_URL ?? (a.mode === 'canli' ? 'https://api.iyzipay.com' : 'https://sandbox-api.iyzipay.com');
const hex = (key: string, v: string) => createHmac('sha256', key).update(v, 'utf8').digest('hex');
/** İmzada ondalık sondaki sıfırlar atılır: 10.50 → 10.5, 10.0 → 10 */
export const trimZero = (v: unknown) => { const s = String(v ?? ''); return /^\d+\.\d+$/.test(s) ? s.replace(/0+$/, '').replace(/\.$/, '') : s; };
export const iyziSign = (secret: string, parts: unknown[]) => hex(secret, parts.map((p) => String(p ?? '')).join(':'));
export function iyziAuth(a: Account, path: string, body: string, rnd = randomBytes(12).toString('hex')) {
  return { authorization: 'IYZWSv2 ' + Buffer.from(`apiKey:${a.keys.apiKey}&randomKey:${rnd}&signature:${hex(a.keys.secretKey, rnd + path + body)}`).toString('base64'), 'x-iyzi-rnd': rnd, 'content-type': 'application/json', accept: 'application/json' };
}
const iyzi = (a: Account, path: string, body: object) => { const b = JSON.stringify(body); return http(iyziBase(a) + path, { method: 'POST', headers: iyziAuth(a, path, b), body: b }); };
const CF = '/payment/iyzipos/checkoutform';
async function iyziStart(a: Account, i: StartIn): Promise<Started> {
  const parts = i.buyer.name.trim().split(/\s+/), surname = parts.length > 1 ? parts.pop()! : parts[0], phone = i.buyer.phone.replace(/\D/g, '').replace(/^0/, ''), adr = { address: i.buyer.address, contactName: i.buyer.name, city: i.buyer.city, country: 'Turkey' };
  const r = await iyzi(a, `${CF}/initialize/auth/ecom`, { locale: 'tr', conversationId: i.oid, price: lira(i.amount), paidPrice: lira(i.amount), currency: 'TRY', basketId: i.oid, paymentGroup: 'PRODUCT', callbackUrl: i.callbackUrl, enabledInstallments: [1],
    // T.C. kimlik numarası müşteriden istenmez; iyzico'nun zorunlu alanına dolgu değeri yazılır.
    buyer: { id: i.buyer.id, name: parts.join(' '), surname, identityNumber: '11111111111', email: i.buyer.email, gsmNumber: phone ? `+90${phone}` : '+900000000000', registrationAddress: i.buyer.address, city: i.buyer.city, country: 'Turkey', ip: i.buyer.ip },
    shippingAddress: adr, billingAddress: adr, basketItems: [{ id: i.oid, name: i.title.slice(0, 100), category1: 'Sipariş', itemType: 'PHYSICAL', price: lira(i.amount) }] });
  if (r.status !== 'success' || !r.token || !/^https:\/\//.test(r.paymentPageUrl ?? '') && !process.env.IYZICO_URL) throw new AppError(`Ödeme sayfası açılamadı: ${String(r.errorMessage ?? 'bilinmeyen hata').slice(0, 160)}`);
  if (r.signature && !safeEqual(r.signature, iyziSign(a.keys.secretKey, [r.conversationId, r.token]))) throw new AppError('Ödeme kuruluşunun yanıtı doğrulanamadı.');
  return { token: r.token, pageUrl: r.paymentPageUrl, frameUrl: '' };
}
async function iyziQuery(a: Account, p: { oid: string; token: string }): Promise<Outcome> {
  const r = await iyzi(a, `${CF}/auth/ecom/detail`, { locale: 'tr', conversationId: p.oid, token: p.token }), ref = String(r.paymentId ?? ''), no = (error: string): Outcome => ({ state: 'basarisiz', amount: 0, ref, error });
  if (r.paymentStatus === 'SUCCESS') {
    const want = iyziSign(a.keys.secretKey, [r.paymentStatus, r.paymentId, r.currency, r.basketId, r.conversationId, trimZero(r.paidPrice), trimZero(r.price), r.token]);
    if (!r.signature || !safeEqual(r.signature, want) || r.basketId !== p.oid || r.token !== p.token || r.currency !== 'TRY') throw new AppError('Ödeme sonucu doğrulanamadı.');
    if (Number(r.fraudStatus) === 1) return { state: 'odendi', amount: kurus(r.paidPrice), ref, error: '' };
    return Number(r.fraudStatus) === 0 ? { state: 'inceleme', amount: kurus(r.paidPrice), ref, error: 'Ödeme, iyzico tarafından inceleniyor.' } : no('Ödeme, güvenlik denetiminden geçmedi.');
  }
  if (r.paymentStatus === 'FAILURE') return no(String(r.errorMessage ?? 'Ödeme tamamlanamadı.').slice(0, 200));
  return { state: 'bekliyor', amount: 0, ref: '', error: '' };
}
async function iyziRefund(a: Account, p: { ref: string; oid: string; amount: number; key: string }): Promise<string> {
  const r = await iyzi(a, '/v2/payment/refund', { locale: 'tr', conversationId: p.key, paymentId: p.ref, price: lira(p.amount), currency: 'TRY', ip: '127.0.0.1' });
  if (r.status !== 'success') throw new AppError(`İade yapılamadı: ${String(r.errorMessage ?? 'bilinmeyen hata').slice(0, 200)}`);
  return String(r.refundHostReference ?? r.hostReference ?? r.paymentId ?? p.ref);
}
/** Bildirim imzası (X-IYZ-SIGNATURE-V3). Doğrulansa bile sonuç ayrıca sorgulanır. */
export const iyziHook = (secret: string, b: any) => hex(secret, `${secret}${b.iyziEventType}${b.iyziPaymentId}${b.token}${b.paymentConversationId}${b.status}`);

// ───────── PayTR ─────────
const PT = () => process.env.PAYTR_URL ?? 'https://www.paytr.com';
export const ptSign = (key: string, v: string) => createHmac('sha256', key).update(v, 'utf8').digest('base64');
const form = (o: Record<string, string>) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
async function ptStart(a: Account, i: StartIn): Promise<Started> {
  const k = a.keys, v = { merchant_id: k.merchantId, user_ip: i.buyer.ip.slice(0, 39), merchant_oid: i.oid, email: i.buyer.email.slice(0, 100), payment_amount: String(i.amount), user_basket: Buffer.from(JSON.stringify([[i.title.slice(0, 100), lira(i.amount), 1]])).toString('base64'), no_installment: '1', max_installment: '0', currency: 'TL', test_mode: a.mode === 'test' ? '1' : '0' };
  const r = await http(`${PT()}/odeme/api/get-token`, form({ ...v, paytr_token: ptSign(k.merchantKey, Object.values(v).join('') + k.merchantSalt), user_name: i.buyer.name.slice(0, 60), user_address: i.buyer.address.slice(0, 400), user_phone: (i.buyer.phone || '0').slice(0, 20), merchant_ok_url: i.backUrl, merchant_fail_url: i.backUrl, timeout_limit: '30', debug_on: a.mode === 'test' ? '1' : '0', lang: 'tr' }));
  if (r.status !== 'success' || !r.token) throw new AppError(`Ödeme formu açılamadı: ${String(r.reason ?? 'bilinmeyen hata').slice(0, 160)}`);
  return { token: r.token, pageUrl: '', frameUrl: `${PT()}/odeme/guvenli/${encodeURIComponent(r.token)}` };
}
/** PayTR'nin sunucudan sunucuya bildirimi. Özet tutmuyorsa null döner ve hiçbir şey değişmez. */
export function ptCallback(a: Account, f: Record<string, string>): Outcome | null {
  if (!f.hash || !safeEqual(f.hash, ptSign(a.keys.merchantKey, f.merchant_oid + a.keys.merchantSalt + f.status + f.total_amount))) return null;
  if (f.status === 'success') return a.mode === 'canli' && f.test_mode === '1' ? { state: 'basarisiz', amount: 0, ref: '', error: 'Canlı mağazaya deneme ödemesi bildirildi.' } : { state: 'odendi', amount: Number(f.total_amount), ref: f.merchant_oid, error: '' };
  return { state: 'basarisiz', amount: 0, ref: '', error: (f.failed_reason_msg || 'Ödeme tamamlanamadı.').slice(0, 200) };
}
async function ptQuery(a: Account, p: { oid: string }): Promise<Outcome> {
  const k = a.keys, r = await http(`${PT()}/odeme/durum-sorgu`, form({ merchant_id: k.merchantId, merchant_oid: p.oid, paytr_token: ptSign(k.merchantKey, k.merchantId + p.oid + k.merchantSalt) }));
  return r.status === 'success' ? { state: 'odendi', amount: kurus(r.payment_total ?? r.payment_amount), ref: p.oid, error: '' } : { state: 'bekliyor', amount: 0, ref: '', error: '' };
}
async function ptRefund(a: Account, p: { oid: string; amount: number; key: string }): Promise<string> {
  const k = a.keys, amt = lira(p.amount), no = p.key.replace(/[^a-zA-Z0-9]/g, '').slice(0, 64), r = await http(`${PT()}/odeme/iade`, form({ merchant_id: k.merchantId, merchant_oid: p.oid, return_amount: amt, reference_no: no, paytr_token: ptSign(k.merchantKey, k.merchantId + p.oid + amt + k.merchantSalt) }));
  if (r.status !== 'success') throw new AppError(`İade yapılamadı: ${String(r.err_msg ?? 'bilinmeyen hata').slice(0, 200)}`); return no;
}

export const startPayment = (a: Account, i: StartIn) => (a.provider === 'iyzico' ? iyziStart(a, i) : ptStart(a, i));
export const queryPayment = (a: Account, p: { oid: string; token: string }) => (a.provider === 'iyzico' ? iyziQuery(a, p) : ptQuery(a, p));
export const refundPayment = (a: Account, p: { ref: string; oid: string; amount: number; key: string }) => (a.provider === 'iyzico' ? iyziRefund(a, p) : ptRefund(a, p));
/** Anahtarları dener: 1 liralık bir ödeme oturumu açar, kimseden para çekilmez. */
export async function tryAccount(a: Account, origin: string) { await startPayment(a, { oid: 'DENEME' + randomBytes(8).toString('hex'), amount: 100, title: 'Bağlantı denemesi', buyer: { id: 'deneme', name: 'Bağlantı Denemesi', email: 'deneme@ornek.com', phone: '05320000000', address: 'Bağlantı denemesi', city: 'Istanbul', ip: '85.34.78.112' }, callbackUrl: `${origin}/api/odeme/iyzico`, backUrl: origin }); }
export const newOid = (p: 'S' | 'P') => p + Date.now().toString(36) + randomBytes(10).toString('hex');
