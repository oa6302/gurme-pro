// Gönderim kanalları. Her kanal ortam değişkenleri tanımlıysa çalışır; değilse neden çalışmadığını söyler, gönderilmiş gibi davranmaz.
import { createSign } from 'node:crypto';

export type Channel = 'email' | 'web_push' | 'android_push' | 'sms' | 'whatsapp';
export const CHANNEL_NAMES: Record<Channel, string> = { email: 'E-posta', web_push: 'Tarayıcı bildirimi (web push)', android_push: 'Android bildirimi (FCM)', sms: 'SMS', whatsapp: 'WhatsApp Business' };
export interface Message { to: string; title: string; text: string; html: string; url: string; fromName: string; icon: string; tag: string; urgent: boolean; subscription?: { endpoint: string; p256dh: string; auth: string }; unsubscribe?: string }
/** gone: adres kalıcı olarak geçersiz (abonelik silinir). permanent: yeniden denemek anlamsız. */
export class SendError extends Error { constructor(m: string, public gone = false, public permanent = false) { super(m); } }
export interface Provider { name: string; send(m: Message): Promise<string | void> }

const E = process.env;
const MISSING: Record<Channel, () => string> = {
  email: () => (E.SMTP_URL && E.MAIL_FROM ? '' : 'E-posta sunucusu ayarlanmamış (SMTP_URL, MAIL_FROM)'),
  web_push: () => (E.VAPID_PUBLIC_KEY && E.VAPID_PRIVATE_KEY ? '' : 'Web push anahtarları ayarlanmamış (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)'),
  android_push: () => (E.FCM_SERVICE_ACCOUNT ? '' : 'Firebase hizmet hesabı ayarlanmamış (FCM_SERVICE_ACCOUNT)'),
  sms: () => (E.SMS_WEBHOOK_URL ? '' : 'SMS sağlayıcısı ayarlanmamış (SMS_WEBHOOK_URL)'),
  whatsapp: () => 'WhatsApp Business henüz bağlanmadı',
};
const override: Partial<Record<Channel, Provider>> = {};
/** Testlerde ve ileride eklenecek sağlayıcılarda kullanılır. */
export const registerProvider = (c: Channel, p: Provider | null) => { if (p) override[c] = p; else delete override[c]; };
export const channelReady = (c: Channel) => (override[c] ? '' : MISSING[c]());

async function timed(url: string, init: RequestInit) { return fetch(url, { ...init, signal: AbortSignal.timeout(15000) }); }

const email: Provider = {
  name: 'smtp',
  async send(m) {
    const tr = ((globalThis as any).__gpsmtp ??= (await import('nodemailer')).default.createTransport(E.SMTP_URL, {}));
    try {
      const r = await tr.sendMail({ from: { name: m.fromName, address: E.MAIL_FROM! }, to: m.to, subject: m.title.replace(/[\r\n]+/g, ' '), text: m.text, html: m.html, headers: m.unsubscribe ? { 'List-Unsubscribe': `<${m.unsubscribe}>` } : {} });
      return r.messageId;
    } catch (e: any) { throw new SendError(e.message, false, e.responseCode >= 550 && e.responseCode < 560); }
  },
};
const webPush: Provider = {
  name: 'web-push',
  async send(m) {
    const wp = (await import('web-push')).default;
    try {
      const r = await wp.sendNotification({ endpoint: m.subscription!.endpoint, keys: { p256dh: m.subscription!.p256dh, auth: m.subscription!.auth } }, JSON.stringify({ title: m.title, body: m.text, url: m.url, icon: m.icon, tag: m.tag }),
        { vapidDetails: { subject: `mailto:${E.MAIL_FROM || 'destek@example.com'}`, publicKey: E.VAPID_PUBLIC_KEY!, privateKey: E.VAPID_PRIVATE_KEY! }, TTL: 86400, urgency: m.urgent ? 'high' : 'normal', timeout: 15000 });
      return r.headers?.location;
    } catch (e: any) { throw new SendError(`Push servisi ${e.statusCode ?? ''} ${e.body || e.message}`.trim(), e.statusCode === 404 || e.statusCode === 410, e.statusCode >= 400 && e.statusCode < 500 && e.statusCode !== 429); }
  },
};
/** Firebase Cloud Messaging HTTP v1. Hizmet hesabı JSON'u FCM_SERVICE_ACCOUNT değişkeninde durur. */
let fcmToken = { value: '', until: 0 };
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
const fcm: Provider = {
  name: 'fcm',
  async send(m) {
    const sa = JSON.parse(E.FCM_SERVICE_ACCOUNT!), now = Math.floor(Date.now() / 1000);
    if (fcmToken.until < now + 60) {
      const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
      const r = await timed('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${createSign('RSA-SHA256').update(head).sign(sa.private_key, 'base64url')}` }) });
      if (!r.ok) throw new SendError(`Firebase kimlik doğrulaması başarısız (${r.status})`);
      const j = await r.json(); fcmToken = { value: j.access_token, until: now + j.expires_in };
    }
    const r = await timed(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, { method: 'POST', headers: { authorization: `Bearer ${fcmToken.value}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token: m.subscription!.endpoint, notification: { title: m.title, body: m.text }, data: { url: m.url }, android: { priority: m.urgent ? 'HIGH' : 'NORMAL', notification: { tag: m.tag, channel_id: 'siparis' } } } }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new SendError(`FCM ${r.status} ${j.error?.message ?? ''}`.trim(), r.status === 404 || /UNREGISTERED/.test(JSON.stringify(j)), r.status === 400);
    return j.name;
  },
};
/** SMS: {to, text, sender} gövdesini yetki başlığıyla tanımlı adrese gönderir. Seçilen SMS firmasının API'sine bu adres üzerinden bağlanılır. */
const sms: Provider = {
  name: 'sms-webhook',
  async send(m) {
    const r = await timed(E.SMS_WEBHOOK_URL!, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${E.SMS_WEBHOOK_TOKEN ?? ''}` }, body: JSON.stringify({ to: m.to, text: m.text, sender: m.fromName }) });
    if (!r.ok) throw new SendError(`SMS servisi ${r.status}`, false, r.status === 400);
  },
};
export const providerFor = (c: Channel): Provider | null => override[c] ?? (MISSING[c]() ? null : ({ email, web_push: webPush, android_push: fcm, sms } as Partial<Record<Channel, Provider>>)[c] ?? null);
