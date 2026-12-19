// Sunucu ve istemcinin paylaştığı saf iş kuralları: birimler, fiyat hesabı, biçimlendirme, renk erişilebilirliği.

export const UNITS = {
  adet: { label: 'adet', per: 1, step: 1, weighed: false }, kg: { label: 'kg', per: 1, step: 0.05, weighed: true },
  gram: { label: '100 g', per: 100, step: 50, weighed: true }, litre: { label: 'litre', per: 1, step: 0.5, weighed: false },
  ml: { label: '100 ml', per: 100, step: 50, weighed: false }, paket: { label: 'paket', per: 1, step: 1, weighed: false },
  kutu: { label: 'kutu', per: 1, step: 1, weighed: false }, demet: { label: 'demet', per: 1, step: 1, weighed: false },
  porsiyon: { label: 'porsiyon', per: 1, step: 1, weighed: false }, tabak: { label: 'tabak', per: 1, step: 1, weighed: false }, durum: { label: 'dürüm', per: 1, step: 1, weighed: false },
  ekmek_arasi: { label: 'ekmek arası', per: 1, step: 1, weighed: false }, menu: { label: 'menü', per: 1, step: 1, weighed: false },
  diger: { label: 'birim', per: 1, step: 1, weighed: false },
} as const;
export type Unit = keyof typeof UNITS;
export const UNIT_NAMES: Record<Unit, string> = { adet: 'Adet', kg: 'Kilogram', gram: 'Gram (fiyat 100 g için)', litre: 'Litre', ml: 'Mililitre (fiyat 100 ml için)', paket: 'Paket', kutu: 'Kutu', demet: 'Demet', porsiyon: 'Porsiyon', tabak: 'Tabak', durum: 'Dürüm', ekmek_arasi: 'Ekmek arası', menu: 'Menü', diger: 'Diğer' };
/** Sayılarak satılan birim: ücretli seçenek yalnızca bunlarda birim fiyata eklenebilir. */
export const counted = (u: Unit) => !UNITS[u].weighed && u !== 'litre' && u !== 'ml';
export const unitLabel = (u: Unit, custom = '') => (u === 'diger' && custom ? custom : UNITS[u].label);

/** Satır tutarı (kuruş). Miktar binde bir hassasiyetle tam sayıya çevrilir; kayan nokta hatası oluşmaz. */
export function lineTotal(unitPrice: number, qty: number, unit: Unit): number {
  const milli = Math.round(qty * 1000);
  return Math.round((unitPrice * milli) / (1000 * UNITS[unit].per));
}
/** Miktar en az alt sınırda ve adımın katı mı? */
export function qtyValid(qty: number, min: number, step: number): boolean {
  if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) return false;
  const q = Math.round(qty * 1000), m = Math.round(min * 1000), s = Math.round(step * 1000);
  return Math.abs(qty * 1000 - q) < 1e-6 && q >= m && (q - m) % s === 0;
}
const nf = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3 });
export function fmtQty(qty: number, unit: Unit, custom = ''): string {
  if (unit === 'kg' && qty < 1) return `${nf.format(Math.round(qty * 1000))} g`;
  if ((unit === 'gram' || unit === 'ml') && qty >= 1000) return `${nf.format(qty / 1000)} ${unit === 'gram' ? 'kg' : 'litre'}`;
  const l = unit === 'gram' ? 'g' : unit === 'ml' ? 'ml' : unit === 'diger' ? custom || 'birim' : UNITS[unit].label;
  return `${nf.format(qty)} ${l}`;
}
const tl = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
export const money = (k: number) => tl.format(k / 100);
/** "1.249,90" veya "1249.9" → 124990 kuruş; geçersizse null */
export function parseMoney(v: unknown): number | null {
  let s = String(v ?? '').replace(/[₺\s]|TL/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Math.round(Number(s) * 100);
  return n <= 2_000_000_00 ? n : null;
}
export const moneyInput = (k: number | null | undefined) => (k == null ? '' : (k / 100).toFixed(2).replace('.', ','));
export function parseQty(v: unknown): number | null {
  const s = String(v ?? '').trim().replace(',', '.');
  return /^\d+(\.\d{1,3})?$/.test(s) ? Number(s) : null;
}

const MAP: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const slugify = (s: string) => s.toLocaleLowerCase('tr-TR').replace(/[çğıöşüâîû]/g, (c) => MAP[c]).normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');

// ── Tarih (Europe/Istanbul, sabit UTC+3) ──
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });
export const today = (d = new Date()) => dayFmt.format(d);
export const addDays = (day: string, n: number) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const weekday = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay() || 7;
export const slotInstant = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+03:00`);
export const fmtDay = (day: string, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', weekday: 'long' }) => new Intl.DateTimeFormat('tr-TR', { ...o, timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));
export const fmtTime = (d: Date | string) => new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(new Date(d));
export const fmtDate = (d: Date | string) => new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }).format(new Date(d));
export const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

// ── Sipariş durumları ──
export const STATUS: Record<string, { name: string; pickup?: string; masa?: string; next: string[]; tone: string }> = {
  alindi: { name: 'Sipariş alındı', next: ['onaylandi', 'iptal'], tone: 'red' },
  onaylandi: { name: 'Onaylandı', next: ['hazirlaniyor', 'iptal'], tone: 'amber' },
  hazirlaniyor: { name: 'Hazırlanıyor', next: ['yolda', 'iptal'], tone: 'amber' },
  yolda: { name: 'Teslimata çıktı', pickup: 'Teslim almaya hazır', masa: 'Servise hazır', next: ['tamamlandi', 'iptal'], tone: 'navy' },
  tamamlandi: { name: 'Tamamlandı', next: ['iade'], tone: 'green' },
  iptal: { name: 'İptal edildi', next: [], tone: 'gray' },
  iade: { name: 'İade edildi', next: [], tone: 'gray' },
};
export const statusName = (s: string, method = 'delivery') => (method === 'pickup' && STATUS[s]?.pickup) || (method === 'masa' && STATUS[s]?.masa) || STATUS[s]?.name || s;
export const PAY: Record<string, string> = { online: 'Online kart', kapida_nakit: 'Kapıda nakit', kapida_kart: 'Kapıda kart', isletmede_nakit: 'Teslim alırken nakit', isletmede_kart: 'Teslim alırken kart', havale: 'Havale / EFT' };
export const PAY_HINT: Record<string, string> = { online: 'Kredi veya banka kartıyla, ödeme kuruluşunun güvenli sayfasında', kapida_nakit: 'Kuryeye nakit', kapida_kart: 'Kuryenin POS cihazından', isletmede_nakit: 'Mağazada nakit', isletmede_kart: 'Mağazanın POS cihazından', havale: 'Hesaba havale, dekontu sipariş sayfasından yükleyin' };
/** Yöntemin hangi hizmette sunulabileceği. */
export const payFits = (k: string, method: string) => (k.startsWith('kapida') ? method === 'delivery' : k.startsWith('isletmede') ? method === 'pickup' : method !== 'masa');
/** Gel-al seçilince "kapıda" yöntemi işletmedeki karşılığına çevrilir. */
export const payFor = (k: string, method: string) => (method === 'pickup' ? k.replace(/^kapida_/, 'isletmede_') : method === 'delivery' ? k.replace(/^isletmede_/, 'kapida_') : k);
/** Teslim sırasında elden alınan ödeme mi? */
export const onHand = (k: string) => /^(kapida|isletmede|masada)_/.test(k);
/** Adisyon kapatılırken işletmede alınan ödeme. */
export const PAY_IN: Record<string, string> = { masada: 'Masada ödenecek', masada_nakit: 'Masada nakit', masada_kart: 'Masada kart' };
export const PAY_MORE: Record<string, string> = { nakit: 'Nakit', kart: 'Kart (POS)', banka: 'Banka' , saglayici: 'Online ödeme sağlayıcısı' };
// ── Ödeme durumları: sipariş durumundan bağımsızdır ──
export const PAY_STATUS: Record<string, { name: string; tone: string }> = { bekliyor: { name: 'Ödeme bekleniyor', tone: 'amber' }, odendi: { name: 'Ödendi', tone: 'green' }, basarisiz: { name: 'Ödeme başarısız', tone: 'red' }, kismi: { name: 'Kısmi ödendi', tone: 'amber' }, iade_bekliyor: { name: 'İade bekliyor', tone: 'red' }, iade: { name: 'İade edildi', tone: 'gray' } };
export const payStatusName = (s: string, method = '') => (s === 'odendi' && onHand(method) ? 'Tahsil edildi' : s === 'basarisiz' && onHand(method) ? 'Tahsil edilemedi' : PAY_STATUS[s]?.name ?? s);
/** KDV dahil tutarın içindeki KDV (kuruş). */
export const vatIn = (gross: number, rate: number) => Math.round((gross * rate) / (100 + rate));
/** TR IBAN: 26 karakter ve mod 97 denetimi. */
export function ibanOk(v: string) { const x = v.toUpperCase().replace(/\s/g, ''); if (!/^TR\d{24}$/.test(x)) return false; let r = 0; for (const d of x.slice(4) + '2927' + x.slice(2, 4)) r = (r * 10 + Number(d)) % 97; return r === 1; }
export const fmtIban = (v: string) => v.replace(/(.{4})(?=.)/g, '$1 ');
export const payName = (k: string) => PAY[k] ?? PAY_IN[k] ?? PAY_MORE[k] ?? k;

// ── Paket özellikleri ──
export const FEATURES: { key: string; name: string; kind: 'limit' | 'flag' }[] = [
  { key: 'urun', name: 'Ürün sayısı', kind: 'limit' }, { key: 'kullanici', name: 'Kullanıcı sayısı', kind: 'limit' },
  { key: 'depolama_mb', name: 'Depolama (MB)', kind: 'limit' }, { key: 'sube', name: 'Şube sayısı', kind: 'limit' },
  { key: 'depo', name: 'Gelişmiş depo (transfer, sayım, satın alma)', kind: 'flag' }, { key: 'kurye', name: 'Kurye yönetimi', kind: 'flag' }, { key: 'online_odeme', name: 'Online kart ödemesi bağlama', kind: 'flag' },
  { key: 'kampanya', name: 'Kampanya yönetimi', kind: 'flag' }, { key: 'gelismis_rapor', name: 'Gelişmiş raporlar', kind: 'flag' },
  { key: 'ozel_tasarim', name: 'Özel renk ve kapak', kind: 'flag' }, { key: 'marka_gizleme', name: 'Platform markasını gizleme', kind: 'flag' },
  { key: 'alan_adi', name: 'Özel alan adı', kind: 'flag' }, { key: 'mobil_uygulama', name: 'Markaya özel Android uygulaması', kind: 'flag' },
  { key: 'whatsapp', name: 'WhatsApp Business bağlantısı', kind: 'flag' }, { key: 'tekrar_siparis', name: 'Tekrarlayan sipariş', kind: 'flag' }, { key: 'sosyal', name: 'Sosyal medya içerik merkezi', kind: 'flag' }, { key: 'sosyal_zamanli', name: 'Zamanlanmış paylaşım', kind: 'flag' }, { key: 'yapay_zeka', name: 'Danışmana aylık soru sayısı', kind: 'limit' },
  { key: 'oncelikli_destek', name: 'Öncelikli destek', kind: 'flag' },
  { key: 'tedarik', name: 'Tedarikçi, fatura arşivi ve cari hesap', kind: 'flag' }, { key: 'odeme_plani', name: 'Taksitli ödeme planı ve nakit akışı', kind: 'flag' }, { key: 'qr', name: 'QR kod ve etiket sistemi', kind: 'flag' },
  { key: 'tedarik_ai', name: 'Yapay zekâ tedarik ve ödeme danışmanı', kind: 'flag' }, { key: 'fatura_okuma', name: 'Fatura fotoğrafından okuma', kind: 'flag' }, { key: 'efatura', name: 'E-Fatura entegrasyonu (sağlayıcı bağlantısı gerekir)', kind: 'flag' },
];

// ── Renk ──
export const PALETTES = [
  { name: 'Tente', p: '#C8202F', s: '#F5A11A', h: '#14264B', b: '#C8202F' }, { name: 'Lacivert', p: '#14264B', s: '#F5A11A', h: '#14264B', b: '#C8202F' },
  { name: 'Zeytin', p: '#4C5B23', s: '#E0A526', h: '#2B3514', b: '#4C5B23' }, { name: 'Vişne', p: '#7B1E3A', s: '#E9A23B', h: '#3D0F1E', b: '#7B1E3A' },
  { name: 'Ege', p: '#0F6E84', s: '#F2B33D', h: '#0B3A47', b: '#0F6E84' }, { name: 'Bal', p: '#B86A00', s: '#14264B', h: '#4A2A00', b: '#9A5800' },
];
export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v);
const lum = (h: string) => { const c = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
export const inkOn = (bg: string) => (contrast(bg, '#FFFFFF') >= 4.5 || contrast(bg, '#FFFFFF') >= contrast(bg, '#14264B') ? '#FFFFFF' : '#14264B');
/** Seçilen renk beyaz zeminde okunmuyorsa metin için koyulaştırılmış halini verir. */
export function readable(h: string): string {
  let c = h;
  for (let i = 0; i < 20 && contrast(c, '#FFFFFF') < 4.5; i++) c = '#' + [1, 3, 5].map((k) => Math.round(parseInt(c.slice(k, k + 2), 16) * 0.9).toString(16).padStart(2, '0')).join('');
  return c;
}
export const ARTS = ['peynir', 'zeytin', 'bal', 'sucuk', 'tereyag', 'yumurta', 'recel', 'zeytinyagi', 'ekmek', 'domates', 'ceviz', 'et', 'salca', 'cay', 'sut', 'bakliyat', 'baharat', 'durum', 'burger', 'pizza', 'pide', 'tabak', 'tatli', 'dondurma', 'balik', 'patates', 'bardak', 'sepet'];
export const ART_NAMES: Record<string, string> = { peynir: 'Peynir', zeytin: 'Zeytin', bal: 'Bal', sucuk: 'Sucuk', tereyag: 'Tereyağı', yumurta: 'Yumurta', recel: 'Reçel', zeytinyagi: 'Zeytinyağı', ekmek: 'Ekmek', domates: 'Sebze', ceviz: 'Kuruyemiş', et: 'Et', salca: 'Salça', cay: 'Çay', sut: 'Süt', bakliyat: 'Bakliyat', baharat: 'Baharat', durum: 'Dürüm', burger: 'Burger', pizza: 'Pizza', pide: 'Pide', tabak: 'Yemek tabağı', tatli: 'Tatlı', dondurma: 'Dondurma', balik: 'Balık', patates: 'Patates kızartması', bardak: 'Soğuk içecek', sepet: 'Sepet' };
