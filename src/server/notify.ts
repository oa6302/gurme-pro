// Bildirim motoru – üretim tarafı. Bildirimler, onları doğuran olayla AYNI işlemde yazılır: sipariş kaydedildiyse bildirimi de vardır,
// sipariş geri alındıysa bildirimi de yoktur. Dış gönderimler yalnızca kuyruğa girer; sipariş e-posta sunucusunu beklemez (bkz. dispatch.ts).
import { createHmac } from 'node:crypto';
import { AppError, withPlatform, type Tx } from './db';
import { newToken, appSecret, safeEqual, sha } from './crypto';
import { channelReady, providerFor, type Channel } from './channels';
import { fmtDay, money, statusName } from '@/lib/domain';

// ───────── Olay türleri ─────────
/** perm: bildirimi almak için gereken yetki. pref: işletme ayarındaki aç/kapa anahtarı. genel: şube personeline gitmeyen, işletme geneli bilgi. */
export const BIZ: Record<string, { name: string; perm: string; pref?: string; genel?: boolean; email?: boolean; priority: number }> = {
  yeni_siparis: { name: 'Yeni sipariş', perm: 'siparis', pref: 'yeni_siparis', email: true, priority: 1 },
  siparis_iptal: { name: 'Sipariş iptali', perm: 'siparis', pref: 'iptal', email: true, priority: 1 },
  siparis_degisti: { name: 'Teslimat değişikliği', perm: 'siparis', pref: 'iptal', email: true, priority: 1 },
  siparis_teslim: { name: 'Sipariş teslim edildi', perm: 'siparis', pref: 'yeni_siparis', priority: 3 },
  odeme: { name: 'Ödeme durumu', perm: 'siparis', pref: 'yeni_siparis', priority: 3 },
  stok: { name: 'Stok uyarısı', perm: 'stok', pref: 'stok', email: true, priority: 2 },
  depo: { name: 'Depo uyarısı', perm: 'stok', pref: 'stok', email: true, priority: 2 },
  kurye: { name: 'Teslimat görevi', perm: 'kurye', priority: 1 },
  yorum: { name: 'Müşteri yorumu', perm: 'yorum', pref: 'yorum', genel: true, email: true, priority: 2 },
  talep: { name: 'İade ve şikâyet', perm: 'talep', pref: 'yorum', email: true, priority: 1 },
  mesaj: { name: 'WhatsApp mesajı', perm: 'iletisim', pref: 'yorum', genel: true, priority: 1 },
  sosyal: { name: 'Sosyal medya', perm: 'sosyal', genel: true, priority: 2 },
  tekrar: { name: 'Tekrarlayan sipariş', perm: 'siparis', pref: 'yeni_siparis', priority: 2 },
  kampanya: { name: 'Kampanya', perm: 'kampanya', genel: true, email: true, priority: 2 },
  satinalma: { name: 'Satın alma', perm: 'satinalma', pref: 'stok', genel: true, priority: 2 },
  tedarik: { name: 'Tedarik, teslimat ve fatura', perm: 'satinalma', pref: 'stok', genel: true, email: true, priority: 2 },
  tedarik_onay: { name: 'Onay bekleyen satın alma ve mal kabul', perm: 'satinalma_onay', genel: true, email: true, priority: 1 },
  finans_odeme: { name: 'Gider ödemesi hatırlatması', perm: 'finans', pref: 'odeme', genel: true, email: true, priority: 1 },
  tedarik_odeme: { name: 'Tedarikçi ödemesi', perm: 'cari', pref: 'odeme', genel: true, email: true, priority: 1 },
  urun: { name: 'Ürün önerisi', perm: 'urun', pref: 'stok', genel: true, priority: 3 },
  hatirlatma: { name: 'Teslimat hatırlatması', perm: 'siparis', pref: 'hatirlatma', priority: 2 },
  gunluk_rapor: { name: 'Günlük özet', perm: 'rapor', pref: 'gunluk_rapor', genel: true, email: true, priority: 3 },
  haftalik_rapor: { name: 'Haftalık rapor', perm: 'rapor', pref: 'haftalik_rapor', genel: true, email: true, priority: 3 },
  abonelik: { name: 'Abonelik', perm: 'abonelik', genel: true, email: true, priority: 1 },
  destek: { name: 'Destek yanıtı', perm: 'destek', genel: true, email: true, priority: 2 },
  guvenlik: { name: 'Hesap güvenliği', perm: '', genel: true, email: true, priority: 1 },
};
/** Bildirim kategorileri: merkezde süzgeç, kişisel tercihte satır. Zorunlu kategoriler kapatılamaz. */
export const CATS: { key: string; name: string; types: string[]; zorunlu?: boolean }[] = [
  { key: 'siparis', name: 'Siparişler', types: ['yeni_siparis', 'siparis_iptal', 'siparis_degisti', 'siparis_teslim', 'tekrar', 'hatirlatma', 'kurye'] },
  { key: 'odeme', name: 'Ödemeler', types: ['odeme'], zorunlu: true },
  { key: 'stok', name: 'Stok ve depo', types: ['stok', 'depo', 'urun'] },
  { key: 'tedarik', name: 'Tedarik ve ödeme hatırlatmaları', types: ['satinalma', 'tedarik', 'tedarik_onay', 'tedarik_odeme', 'finans_odeme'] },
  { key: 'musteri', name: 'Müşteri yorumları, talepler ve mesajlar', types: ['yorum', 'talep', 'mesaj'] },
  { key: 'kampanya', name: 'Kampanya ve sosyal medya', types: ['kampanya', 'sosyal'] },
  { key: 'rapor', name: 'Günlük ve haftalık raporlar', types: ['gunluk_rapor', 'haftalik_rapor'] },
  { key: 'sistem', name: 'Mağaza, abonelik, destek ve hesap güvenliği', types: ['abonelik', 'destek', 'guvenlik'], zorunlu: true },
];
export const catOf = (type: string) => CATS.find((c) => c.types.includes(type)) ?? CATS[CATS.length - 1];
/** Kişinin kapattığı kanal mı? Zorunlu kategoride hiçbir kanal kapatılamaz; panel bildirimi her zaman oluşur. */
export const mutedFor = (notify: any, type: string, ch: 'email' | 'push') => { const c = catOf(type); return !c.zorunlu && Array.isArray(notify?.kapat?.[c.key]) && notify.kapat[c.key].includes(ch); };
export const BIZ_PREFS = [
  ['yeni_siparis', 'Yeni sipariş, ödeme ve teslim bildirimleri'], ['iptal', 'İptal ve teslimat değişiklikleri'], ['stok', 'Stok uyarıları ve ürün önerileri'], ['hatirlatma', 'Teslimat hatırlatmaları'], ['odeme', 'Tedarikçi ödeme hatırlatmaları'],
  ['yorum', 'Müşteri yorumu, talep ve mesajları'], ['gunluk_rapor', 'Günlük özet'], ['haftalik_rapor', 'Haftalık rapor'], ['personel', 'Personele de gönder (kapalıysa yalnızca işletme sahibi alır)'], ['eposta', 'E-posta bildirimleri'], ['push', 'Tarayıcı ve telefon bildirimleri'],
] as const;
export const BIZ_DEFAULT = { yeni_siparis: true, odeme: true, iptal: true, stok: true, hatirlatma: true, yorum: true, gunluk_rapor: true, haftalik_rapor: true, personel: true, eposta: true, push: true, onceki_gun_saat: '18:00', once_saat: 2, ozet_saat: '21:00', saklama_gun: 180 };
export type BizNotify = typeof BIZ_DEFAULT;

/** zorunlu: siparişin kendisi için gereken işlem bildirimi, kapatılamaz. pazarlama: yalnızca açık izinle gider. */
export const CUST: Record<string, { pref?: string; zorunlu?: boolean; pazarlama?: boolean; priority: number }> = {
  alindi: { zorunlu: true, priority: 1 }, iptal: { zorunlu: true, priority: 1 }, iade: { zorunlu: true, priority: 1 }, tarih: { zorunlu: true, priority: 1 },
  onaylandi: { pref: 'durum', priority: 2 }, hazirlaniyor: { pref: 'durum', priority: 2 }, yolda: { pref: 'durum', priority: 1 }, tamamlandi: { pref: 'durum', priority: 2 }, tartim: { pref: 'durum', priority: 2 },
  teslim_edilemedi: { zorunlu: true, priority: 1 }, degerlendirme: { pref: 'degerlendirme', priority: 3 }, talep: { zorunlu: true, priority: 1 }, tekrar: { zorunlu: true, priority: 1 },
  hatirlatma: { pref: 'hatirlatma', priority: 2 }, stok_geldi: { priority: 2 }, kampanya: { pref: 'kampanya', pazarlama: true, priority: 3 }, yeni_urun: { pref: 'yeni_urun', pazarlama: true, priority: 3 },
};
export const CUST_PREFS = [['durum', 'Sipariş durumu değişiklikleri'], ['hatirlatma', 'Teslimat hatırlatmaları'], ['degerlendirme', 'Teslimat sonrası değerlendirme isteği'], ['eposta', 'E-posta ile bildirim'], ['push', 'Tarayıcı ve telefon bildirimi']] as const;

// ───────── Şablonlar ─────────
export const TEMPLATES: Record<string, { name: string; title: string; body: string }> = {
  alindi: { name: 'Sipariş alındı', title: 'Siparişinizi aldık', body: '{{magaza}} siparişinizi aldık. Siparişiniz değerlendirilip onaylandığında size haber vereceğiz.' },
  onaylandi: { name: 'Sipariş onaylandı', title: 'Siparişiniz onaylandı', body: 'Siparişiniz onaylandı. Seçtiğiniz teslimat gün ve saati için hazırlıklarımız başlayacak.' },
  hazirlaniyor: { name: 'Sipariş hazırlanıyor', title: 'Siparişiniz hazırlanıyor', body: 'Siparişiniz özenle hazırlanıyor.' },
  yolda: { name: 'Yola çıktı / teslim almaya hazır', title: '{{durum}}', body: 'Siparişinizin yeni durumu: {{durum}}. Güzel günlerde tüketmeniz dileğiyle.' },
  tamamlandi: { name: 'Sipariş teslim edildi', title: 'Siparişiniz teslim edildi', body: 'Siparişiniz teslim edildi. Bizi tercih ettiğiniz için teşekkür ederiz.' },
  iptal: { name: 'Sipariş iptal edildi', title: 'Siparişiniz iptal edildi', body: 'Siparişiniz iptal edildi. Ayrıntıları sipariş sayfanızdan inceleyebilirsiniz.' },
  iade: { name: 'Sipariş iade edildi', title: 'İadeniz işlendi', body: 'Siparişiniz iade olarak işaretlendi. Ayrıntıları sipariş sayfanızdan inceleyebilirsiniz.' },
  tarih: { name: 'Teslimat zamanı değişti', title: 'Teslimat zamanınız değişti', body: 'Siparişinizin yeni teslimat zamanı: {{teslimat}}.' },
  hatirlatma: { name: 'Teslimat hatırlatması', title: 'Teslimat hatırlatması', body: 'Hatırlatma: {{teslimat}} için planlanan {{magaza}} siparişiniz var.' },
  teslim_edilemedi: { name: 'Teslim edilemedi', title: 'Siparişinizi teslim edemedik', body: 'Kuryemiz siparişinizi teslim edemedi. Yeni teslimat için sizinle iletişime geçeceğiz.' },
  talep: { name: 'Talep güncellendi', title: 'Talebiniz güncellendi', body: 'İade veya şikâyet talebinizde yeni bir gelişme var. Ayrıntıları sipariş sayfanızda görebilirsiniz.' },
  degerlendirme: { name: 'Değerlendirme isteği', title: 'Siparişiniz nasıldı?', body: 'Aldığınız ürünleri ve teslimatı değerlendirmek ister misiniz? Yorumunuz diğer müşterilere yol gösterir.' },
  tartim: { name: 'Tartım sonrası tutar', title: 'Siparişinizin tutarı güncellendi', body: 'Tartılı ürünleriniz hazırlandı. Sipariş tutarı gerçek gramaja göre güncellendi.' },
};
export const TOKENS = ['magaza', 'ad', 'durum', 'teslimat', 'urunler'];
/** İşletme metni düzenleyebilir; sipariş no, tutar ve tarih sistem tarafından ayrı bölümde yazılır ve metne elle eklenemez. */
export function checkTemplate(kind: string, title: string, body: string) {
  if (!TEMPLATES[kind]) throw new AppError('Şablon bulunamadı.');
  if (title.trim().length < 3 || title.length > 80) throw new AppError('Başlık 3 ile 80 karakter arasında olmalı.');
  if (body.trim().length < 3 || body.length > 600) throw new AppError('Metin 3 ile 600 karakter arasında olmalı.');
  for (const m of (title + body).matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) if (!TOKENS.includes(m[1])) throw new AppError(`{{${m[1]}}} kullanılamaz. Kullanılabilir alanlar: ${TOKENS.map((x) => `{{${x}}}`).join(', ')}`);
  if (/(₺|\bTL\b|#\s*\d|\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{1,2}[:.]\d{2}\b)/i.test(title + ' ' + body)) throw new AppError('Tutar, sipariş numarası, tarih ve saat metne elle yazılamaz; sistem doğru değerleri kendisi ekler.');
}
const fill = (s: string, v: Record<string, string>) => s.replace(/\{\{(\w+)\}\}/g, (_, k) => v[k] ?? '');

// ───────── Yazma ─────────
interface Row { tenantId: string | null; audience: 'musteri' | 'isletme' | 'platform'; userId?: string | null; customerId?: string | null; orderId?: string | null; type: string; key: string; priority: number; title: string; body: string; link: string }
interface Out { email?: { to: string; body: string } | null; push?: { body: string } | null; sms?: { to: string; body: string } | null; wa?: { to: string } | null; marketing?: boolean; expiresHours?: number }

/** Kaydı ekler. Aynı olay anahtarı daha önce yazılmışsa hiçbir şey yapmaz ve null döner. */
async function write(t: Tx, r: Row, o: Out): Promise<string | null> {
  const n = await t.one<{ id: string }>(`insert into notifications(tenant_id,audience,user_id,customer_id,order_id,type,event_key,priority,title,body,link) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict do nothing returning id`,
    [r.tenantId, r.audience, r.userId ?? null, r.customerId ?? null, r.orderId ?? null, r.type, r.key, r.priority, r.title.slice(0, 160), r.body, r.link]);
  if (!n) return null;
  const put = (ch: Channel, target: string, body: string, sub: string | null = null) => {
    // Sağlayıcısı ayarlanmamış kanal "gönderildi" sayılmaz; nedeni yazılarak atlanır.
    const why = ch === 'whatsapp' ? '' : channelReady(ch);
    return t.q(`insert into notification_deliveries(tenant_id,notification_id,channel,target,subscription_id,title,body,marketing,priority,status,error,expires_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now() + make_interval(hours => $12::int)) on conflict do nothing`,
      [r.tenantId, n.id, ch, target, sub, r.title.slice(0, 160), body, !!o.marketing, r.priority, why ? 'atlandi' : 'kuyrukta', why, o.expiresHours ?? 24]);
  };
  if (o.email?.to) await put('email', o.email.to, o.email.body);
  if (o.sms?.to) await put('sms', o.sms.to, o.sms.body);
  if (o.wa?.to) await put('whatsapp', o.wa.to, r.body);
  if (o.push) {
    const subs = await t.q(`select id, kind from push_subscriptions where tenant_id is not distinct from $1::uuid and audience=$2 and ((user_id=$3::uuid) or (customer_id=$4::uuid) or (order_id=$5::uuid))`, [r.tenantId, r.audience, r.userId ?? null, r.customerId ?? null, r.orderId ?? null]);
    for (const s of subs) await put(s.kind === 'web' ? 'web_push' : 'android_push', s.id, o.push.body, s.id);
  }
  return n.id;
}

// ───────── İşletme ve personel ─────────
export interface BizEvent { type: keyof typeof BIZ & string; key: string; title: string; body: string; safe?: string; link: string; branchId?: string | null; orderId?: string | null; userId?: string }
/** Olayı yalnızca yetkisi olan kişilere dağıtır. Şube personeli başka şubenin ve işletme genelinin bilgisini almaz.
    safe: kilit ekranında görünebilecek, kişisel bilgi içermeyen kısa metin (push ve e-posta bunu kullanır). */
export async function emitBusiness(t: Tx, tenantId: string, e: BizEvent): Promise<number> {
  const k = BIZ[e.type], p = { ...BIZ_DEFAULT, ...((await t.one('select notify from tenant_settings where tenant_id=$1', [tenantId]))?.notify ?? {}) } as BizNotify & Record<string, any>;
  if (k.pref && p[k.pref] === false) return 0;
  const people = await t.q(`select u.id, u.email, m.role_key, m.branch_id, m.notify from tenant_memberships m join users u on u.id=m.user_id where m.tenant_id=$1 and m.active and member_can(m.role_key, m.perm_overrides, $2)`, [tenantId, k.perm]);
  let n = 0;
  for (const u of people) {
    if (e.userId ? u.id !== e.userId : u.role_key !== 'sahip' && !p.personel) continue;
    if (u.branch_id && (k.genel || (e.branchId && u.branch_id !== e.branchId))) continue;
    const id = await write(t, { tenantId, audience: 'isletme', userId: u.id, orderId: e.orderId, type: e.type, key: e.key, priority: k.priority, title: e.title, body: e.body, link: e.link },
      { email: k.email && p.eposta && u.notify?.eposta !== false && !mutedFor(u.notify, e.type, 'email') ? { to: u.email, body: e.safe ?? e.body } : null, push: p.push && u.notify?.push !== false && !mutedFor(u.notify, e.type, 'push') ? { body: e.safe ?? e.body } : null });
    if (id) n++;
  }
  return n;
}

// ───────── Müşteri ─────────
/** Sipariş olayı. Üyeye hesabında, misafire sipariş sayfasında görünür. */
export async function emitOrder(t: Tx, tenantId: string, orderId: string, kind: string, key: string): Promise<string | null> {
  const o = await t.one(`select o.*, c.password_hash is not null as member, c.notify, t.name as store, t.slug, s.templates, (select string_agg(name, ', ' order by name) from order_items i where i.tenant_id=o.tenant_id and i.order_id=o.id) as items
    from orders o join customers c on c.tenant_id=o.tenant_id and c.id=o.customer_id join tenants t on t.id=o.tenant_id join tenant_settings s on s.tenant_id=o.tenant_id where o.id=$1 and o.tenant_id=$2`, [orderId, tenantId]);
  if (!o) return null;
  const c = CUST[kind], pref = o.notify ?? {}, tpl = { ...TEMPLATES[kind], ...(o.templates?.[kind] ?? {}) };
  const optional = !c.zorunlu && c.pref && pref[c.pref] === false;
  const when = `${fmtDay(o.delivery_date)} ${o.slot_label}`, v = { magaza: o.store, ad: o.contact_name, durum: statusName(o.status, o.method), teslimat: when, urunler: o.items ?? '' };
  const title = fill(tpl.title, v), body = fill(tpl.body, v);
  // Kritik bilgiler şablondan bağımsızdır: her e-postada sistemin yazdığı bu bölüm bulunur.
  const facts = `Sipariş no: #${o.order_no}\nTeslimat: ${when}\nToplam: ${money(o.total)}${o.cancel_reason ? `\nNot: ${o.cancel_reason}` : ''}`;
  return write(t, { tenantId, audience: 'musteri', customerId: o.member ? o.customer_id : null, orderId, type: kind, key, priority: c.priority, title: `${title} (#${o.order_no})`, body, link: `/magaza/${o.slug}/siparis/${o.track_token}` },
    { email: o.contact_email && !optional && (c.zorunlu || pref.eposta !== false) ? { to: o.contact_email, body: `${body}\n\n${facts}` } : null, push: !optional && pref.push !== false ? { body } : null, wa: o.wa_ok && !optional ? await (await import('./whatsapp')).waTarget(t, tenantId, kind, o.contact_phone) : null });
}
/** Tartım birden çok kalemde yapılabilir: tek bildirim tutulur, metni yenilenir. */
export async function emitWeighed(t: Tx, tenantId: string, orderId: string) {
  const key = `tartim:${orderId}`;
  if (!(await emitOrder(t, tenantId, orderId, 'tartim', key))) await t.q('update notifications set read_at=null, created_at=now() where tenant_id=$1 and event_key=$2', [tenantId, key]);
}
/** Pazarlama ve stok bildirimi. Pazarlama türleri, gönderim anında geçerli izin yoksa yazılmaz. */
export async function emitCustomer(t: Tx, tenantId: string, customerId: string, e: { kind: string; key: string; title: string; body: string; link: string }) {
  const c = await t.one(`select c.*, t.slug, t.name as store from customers c join tenants t on t.id=c.tenant_id where c.id=$1 and c.tenant_id=$2 and c.anonymized_at is null and c.password_hash is not null`, [customerId, tenantId]);
  const k = CUST[e.kind];
  if (!c || (k.pazarlama && !c.marketing_ok) || (k.pref && c.notify?.[k.pref] === false)) return null;
  const tail = k.pazarlama ? `\n\nBu iletileri almak istemiyorsanız: ${process.env.APP_URL ?? 'http://localhost:3000'}/magaza/${c.slug}/izin-iptal?m=${c.id}&k=${unsubscribeKey(tenantId, c.id)}` : '';
  return write(t, { tenantId, audience: 'musteri', customerId, type: e.kind, key: e.key, priority: k.priority, title: e.title, body: e.body, link: e.link.startsWith('/magaza/') ? e.link : `/magaza/${c.slug}${e.link}` },
    { email: c.notify?.eposta !== false ? { to: c.email, body: e.body + tail } : null, push: c.notify?.push !== false ? { body: e.body } : null, wa: (k.pazarlama ? c.wa_marketing : e.kind === 'tekrar') && c.phone ? await (await import('./whatsapp')).waTarget(t, tenantId, k.pazarlama ? 'kampanya' : e.kind, c.phone) : null, marketing: !!k.pazarlama, expiresHours: 48 });
}
export const unsubscribeKey = (tenantId: string, customerId: string) => createHmac('sha256', appSecret()).update(`izin:${tenantId}:${customerId}`).digest('base64url');
export const unsubscribeValid = (tenantId: string, customerId: string, key: string) => safeEqual(unsubscribeKey(tenantId, customerId), key);
export async function setMarketing(t: Tx, tenantId: string, customerId: string, granted: boolean, source: string) {
  const r = await t.one('update customers set marketing_ok=$2 where id=$1 and marketing_ok is distinct from $2 returning id', [customerId, granted]);
  if (r) await t.q('insert into consent_logs(tenant_id,customer_id,granted,source) values ($1,$2,$3,$4)', [tenantId, customerId, granted, source]);
}

// ───────── Platform yöneticisi ─────────
export const PLATFORM: Record<string, string> = { yeni_isletme: 'Yeni işletme', abonelik: 'Abonelik', odeme: 'Abonelik ödemesi', destek: 'Destek talebi', hata: 'Sistem hatası', kesinti: 'Servis kesintisi', guvenlik: 'Güvenlik' };
/** İşletme bildirimlerinden ayrıdır; sipariş veya müşteri ayrıntısı içermez. */
export async function emitPlatform(t: Tx, e: { type: keyof typeof PLATFORM & string; key: string; title: string; body: string; link: string; priority?: number }) {
  for (const u of await t.q('select id, email from users where is_platform_admin'))
    await write(t, { tenantId: null, audience: 'platform', userId: u.id, type: e.type, key: e.key, priority: e.priority ?? 2, title: e.title, body: e.body, link: e.link }, { email: { to: u.email, body: e.body }, push: { body: e.body } });
}
/** Hesap güvenliği bildirimi yalnızca hesabın sahibine gider. Gizli anahtar, kod veya şifre içermez.
    İşletme hesabında o işletmenin panelinde, yönetici hesabında yönetim panelinde görünür; e-posta ayarlıysa e-postayla da gider. */
export async function emitAccount(t: Tx, u: { id: string; email: string; tenantId: string | null; admin: boolean }, e: { key: string; title: string; body: string; link: string }) {
  const tenantId = u.tenantId ?? null; if (!tenantId && !u.admin) return;
  await write(t, { tenantId, audience: tenantId ? 'isletme' : 'platform', userId: u.id, type: 'guvenlik', key: `guvenlik:${e.key}`, priority: 1, title: e.title, body: e.body, link: e.link }, { email: { to: u.email, body: e.body }, push: { body: e.title } });
}
/** Asıl işlemi bozmadan platforma haber verir. */
export const alertPlatform = (e: Parameters<typeof emitPlatform>[1]) => withPlatform((t) => emitPlatform(t, e)).catch((x) => console.error('[bildirim]', (x as Error).message));

// ───────── Şifre yenileme ─────────
/** Bağlantı bir saat geçerlidir ve bir kez kullanılır. E-posta doğrudan kuyruğa yazılır; uygulama içi kayıtta bağlantı bulunmaz. */
export async function startReset(i: { tenantId: string | null; subject: 'user' | 'customer'; id: string; email: string; store?: { name: string; slug: string } }): Promise<{ link: string; send: () => Promise<void> }> {
  const token = newToken(), link = i.subject === 'customer' ? `/magaza/${i.store!.slug}/hesap?yenile=${token}` : `/giris/yenile?t=${token}`;
  await withPlatform((p) => p.q(`insert into auth_tokens(token_hash,subject,subject_id,tenant_id,expires_at) values ($1,$2,$3,$4,now()+interval '1 hour')`, [sha(token), i.subject, i.id, i.tenantId]));
  const url = (process.env.APP_URL ?? 'http://localhost:3000') + link, from = i.store?.name ?? 'GURME PRO';
  const text = `Şifrenizi yenilemek için bağlantıyı açın. Bağlantı bir saat geçerlidir. Bu isteği siz yapmadıysanız bu iletiyi dikkate almayın.\n\n${url}`;
  return { link, send: async () => { const p = providerFor('email'); if (!p) return console.error('[sifre] e-posta sağlayıcısı ayarlı değil, bağlantı gönderilemedi'); await p.send({ to: i.email, title: `${from}: şifre yenileme`, text, html: `<p style="font-family:Arial;font-size:16px;white-space:pre-line">${text}</p>`, url, fromName: from, icon: '', tag: '', urgent: true }).catch((e) => console.error('[sifre]', e.message)); } };
}
