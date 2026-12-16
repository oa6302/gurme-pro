// Haftalık talep tahmini: üstel ağırlıklı ortalama, aralık geçmişteki gerçek tahmin hatalarından. Saf hesap.
export const MIN_WEEKS = 6, MIN_ACTIVE = 5;
export interface Demand { ok: boolean; reason: string; weeks: number; qty: number; low: number; high: number; confidence: 'yüksek' | 'orta' | 'düşük'; error: number | null }
const ewma = (w: number[], a = 0.35) => w.reduce((s, x, i) => (i ? a * x + (1 - a) * s : x), 0);
/** weeks: eskiden yeniye tam haftaların satış miktarı (ilk satıştan itibaren). Son hafta bugünden önce biter. */
export function demand(weeks: number[]): Demand {
  const n = weeks.length, active = weeks.filter((x) => x > 0).length, no = (reason: string): Demand => ({ ok: false, reason, weeks: n, qty: 0, low: 0, high: 0, confidence: 'düşük', error: null });
  if (n < MIN_WEEKS) return no(`En az ${MIN_WEEKS} haftalık satış geçmişi gerekir, ${n} hafta var.`); if (active < MIN_ACTIVE) return no(`Yalnızca ${active} haftada satılmış; güvenilir tahmin için satış seyrek.`);
  const w = weeks.slice(-26), errs: number[] = [], acts: number[] = []; for (let i = Math.max(4, w.length - 10); i < w.length; i++) { errs.push(Math.abs(w[i] - ewma(w.slice(0, i)))); acts.push(w[i]); }
  const qty = ewma(w), mae = errs.reduce((a, b) => a + b, 0) / errs.length, sum = acts.reduce((a, b) => a + b, 0), wape = sum > 0 ? errs.reduce((a, b) => a + b, 0) / sum : 1, band = Math.max(mae * 1.25, qty * 0.08);
  return { ok: true, reason: '', weeks: n, qty, low: Math.max(0, qty - band), high: qty + band, error: wape * 100, confidence: wape < 0.2 && n >= 12 ? 'yüksek' : wape < 0.4 && n >= 8 ? 'orta' : 'düşük' };
}
export interface Need { demand: number; safety: number; target: number; order: number; daysLeft: number | null; lead: number; late: boolean }
/** Önerilen alım = tedarik süresi + 7 gün talebi + güvenlik stoğu − (satılabilir stok + diğer depolar + yoldaki alım). */
export function need(d: Demand, o: { stock: number; other: number; open: number; recurring: number; lead: number | null; step: number }): Need {
  const lead = o.lead ?? 3, days = lead + 7, per = d.qty / 7, dem = Math.max(per * days, o.recurring), safety = ((d.high - d.qty) / 7) * Math.sqrt(days / 7) * 7, target = dem + safety, raw = target - o.stock - o.other - o.open, daysLeft = per > 0 ? (o.stock + o.other) / per : null;
  return { demand: dem, safety, target, order: raw > 0 ? Math.ceil(raw / o.step - 1e-9) * o.step : 0, daysLeft, lead, late: daysLeft != null && daysLeft <= lead };
}
// Diyanet takvimi. Yalnızca bu tarihlerin işletmedeki geçmiş etkisine bakmak için kullanılır; tek başına artış tahmini üretmez.
export const SPECIAL: { key: string; name: string; day: string }[] = [{ key: 'ramazan', name: 'Ramazan Bayramı', day: '2025-03-30' }, { key: 'kurban', name: 'Kurban Bayramı', day: '2025-06-06' }, { key: 'yilbasi', name: 'Yılbaşı', day: '2025-12-31' }, { key: 'ramazan', name: 'Ramazan Bayramı', day: '2026-03-20' }, { key: 'kurban', name: 'Kurban Bayramı', day: '2026-05-27' }, { key: 'yilbasi', name: 'Yılbaşı', day: '2026-12-31' }, { key: 'ramazan', name: 'Ramazan Bayramı', day: '2027-03-09' }, { key: 'kurban', name: 'Kurban Bayramı', day: '2027-05-16' }, { key: 'yilbasi', name: 'Yılbaşı', day: '2027-12-31' }];
