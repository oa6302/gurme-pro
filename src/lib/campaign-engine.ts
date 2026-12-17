// Kampanya hesap çekirdeği: saf fonksiyon. Girdisi sunucunun veritabanından okuduğu fiyatlar ve kurallardır; tarayıcıdan tutar almaz.
// Kurallar
//  1. Bir satıra varsayılan olarak tek indirim uygulanır. İki indirim ancak İKİSİ DE birleştirmeye açıksa birlikte uygulanır.
//  2. Aday birden çoksa önceliği yüksek olan, eşitlikte müşteriye daha çok kazandıran seçilir.
//  3. Ürünün kendi indirimli fiyatı da bir indirimdir: birleştirmeye kapalı kampanya onun üstüne eklenmez; hangisi düşükse o geçerli olur.
//  4. Kampanyaya dahil olmayan ürüne indirim yazılmaz. Hiçbir satırın indirimi kendi tutarını aşamaz.
import { counted, lineTotal, type Unit } from './domain';

export type Kind = 'urun' | 'sepet' | 'xaly' | 'birlikte' | 'teslimat';
export interface Rule {
  id: string; name: string; kind: Kind; type: 'percent' | 'amount' | 'price'; value: number; minCart: number; maxDiscount: number | null; buy: number; get: number; priority: number; stackable: boolean; withCoupon: boolean;
  products: { id: string; qty: number }[]; categories: string[]; stockLeft: number | null; endsAt?: string | null; couponId?: string | null;
}
export interface Line { key: string; productId: string; categories: string[]; unit: Unit; qty: number; list: number; price: number; name: string; /** Fiyatın içindeki ücretli seçenek payı: sabit fiyatlı kampanya ekstraları bedava yapmaz. */ extra?: number }
export interface Alloc { rule: Rule; line: string; amount: number; qty: number; proportional: boolean }
export interface Result { gross: number; discount: number; net: number; perLine: Record<string, number>; allocs: Alloc[]; freeDelivery: Rule | null; couponError: string; hints: { text: string; ruleId: string }[]; applied: { id: string; name: string; amount: number }[] }

export const inScope = (r: Rule, l: { productId: string; categories: string[] }) => (!r.products.length && !r.categories.length) || r.products.some((p) => p.id === l.productId) || l.categories.some((c) => r.categories.includes(c));
/** Birim fiyata uygulanmış hâli (liste ve ürün sayfasında gösterilen fiyat). */
export const unitPrice = (r: Rule, price: number, extra = 0) => Math.max(0, r.type === 'percent' ? Math.round((price * (100 - r.value)) / 100) : r.type === 'amount' ? price - r.value : Math.min(price, r.value + extra));
const tl = (k: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', minimumFractionDigits: k % 100 ? 2 : 0 }).format(k / 100);

/** Tutarı satırlara oranlı dağıtır; kuruş farkı en büyük kalandan verilir, toplam her zaman tutar. */
export function spread(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0); if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const t = Math.min(total, sum), raw = weights.map((w) => (t * w) / sum), out = raw.map(Math.floor); let left = t - out.reduce((a, b) => a + b, 0);
  for (const i of raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]).map((x) => x[1])) { if (left <= 0) break; if (out[i] < weights[i]) { out[i]++; left--; } }
  return out;
}

export function evaluate(lines: Line[], rules: Rule[], coupon: Rule | null = null): Result {
  const gross = new Map(lines.map((l) => [l.key, lineTotal(l.price, l.qty, l.unit)])), disc = new Map(lines.map((l) => [l.key, 0])), allocs: Alloc[] = [];
  const used = new Map<string, Rule[]>(lines.map((l) => [l.key, []])), onSale = new Set(lines.filter((l) => l.price < l.list).map((l) => l.key));
  const net = (k: string) => gross.get(k)! - disc.get(k)!, sum = () => lines.reduce((a, l) => a + net(l.key), 0);
  const free = (r: Rule, k: string) => used.get(k)!.every((u) => u.stackable && r.stackable) && (r.stackable || !onSale.has(k));
  const put = (r: Rule, list: { key: string; amount: number; qty: number }[], proportional: boolean) => {
    let a = list.map((x) => ({ ...x, amount: Math.min(x.amount, net(x.key)) })).filter((x) => x.amount > 0); const t = a.reduce((s, x) => s + x.amount, 0);
    if (r.maxDiscount != null && t > r.maxDiscount) { const s = spread(r.maxDiscount, a.map((x) => x.amount)); a = a.map((x, i) => ({ ...x, amount: s[i] })); proportional = false; }
    for (const x of a) if (x.amount > 0) { disc.set(x.key, disc.get(x.key)! + x.amount); used.get(x.key)!.push(r); allocs.push({ rule: r, line: x.key, amount: x.amount, qty: x.qty, proportional }); }
  };
  const byPrio = (a: Rule, b: Rule) => b.priority - a.priority;
  const total0 = sum();

  // 1) Ürün ve kategori indirimleri (birim fiyat)
  const unitRules = rules.filter((r) => r.kind === 'urun' && total0 >= r.minCart), left = new Map(unitRules.map((r) => [r.id, r.stockLeft ?? Infinity])), pending = new Map<Rule, { key: string; amount: number; qty: number }[]>();
  for (const l of lines) {
    const gain = (r: Rule, from: number) => { const q = Math.min(l.qty, left.get(r.id)!); return { q, a: q > 0 ? Math.max(0, lineTotal(from, q, l.unit) - lineTotal(unitPrice(r, from, l.extra), q, l.unit)) : 0 }; };
    const cand = unitRules.filter((r) => inScope(r, l)).map((r) => { const q = Math.min(l.qty, left.get(r.id)!), target = r.stackable ? unitPrice(r, l.price, l.extra) : Math.min(l.price, unitPrice(r, l.list, l.extra)); return { r, q, a: q > 0 ? lineTotal(l.price, q, l.unit) - lineTotal(target, q, l.unit) : 0, target }; }).filter((x) => x.a > 0).sort((a, b) => byPrio(a.r, b.r) || b.a - a.a);
    if (!cand.length) continue; let cur = cand[0].target; const take = (r: Rule, amount: number, qty: number) => { pending.set(r, [...(pending.get(r) ?? []), { key: l.key, amount, qty }]); left.set(r.id, left.get(r.id)! - qty); };
    take(cand[0].r, cand[0].a, cand[0].q);
    if (cand[0].r.stackable) for (const c of cand.slice(1)) if (c.r.stackable) { const g = gain(c.r, cur); if (g.a > 0) { take(c.r, g.a, g.q); cur = unitPrice(c.r, cur, l.extra); } }
  }
  for (const [r, l] of pending) put(r, l, r.stockLeft == null);

  // 2) Adet ve birlikte alım kampanyaları
  for (const r of rules.filter((x) => (x.kind === 'xaly' || x.kind === 'birlikte') && total0 >= x.minCart).sort(byPrio)) {
    if (r.kind === 'xaly') {
      const ls = lines.filter((l) => counted(l.unit) && inScope(r, l) && free(r, l.key)), units = ls.flatMap((l) => Array.from({ length: Math.min(1000, Math.floor(l.qty + 1e-9)) }, () => ({ key: l.key, p: l.price }))).sort((a, b) => a.p - b.p), sets = Math.min(Math.floor(units.length / (r.buy + r.get)), r.stockLeft != null ? Math.floor(r.stockLeft / r.get) : Infinity);
      const m = new Map<string, { amount: number; qty: number }>(); for (const u of units.slice(0, sets * r.get)) { const o = m.get(u.key) ?? { amount: 0, qty: 0 }; o.amount += u.p - unitPrice(r, u.p); o.qty++; m.set(u.key, o); }
      put(r, [...m].map(([key, o]) => ({ key, ...o })), false);
    } else if (r.products.length > 1) {
      const ls = r.products.map((p) => ({ p, l: lines.find((l) => l.productId === p.id && free(r, l.key)) })); if (ls.some((x) => !x.l)) continue;
      const sets = Math.min(...ls.map((x) => Math.floor(x.l!.qty / x.p.qty + 1e-9)), r.stockLeft != null ? Math.floor(r.stockLeft) : Infinity); if (sets < 1) continue;
      const w = ls.map((x) => lineTotal(x.l!.price, x.p.qty * sets, x.l!.unit)), full = w.reduce((a, b) => a + b, 0), d = r.type === 'percent' ? Math.round((full * r.value) / 100) : r.type === 'amount' ? r.value * sets : Math.max(0, full - r.value * sets), s = spread(d, w);
      put(r, ls.map((x, i) => ({ key: x.l!.key, amount: s[i], qty: x.p.qty * sets })), false);
    }
  }
  // 3) Sepet indirimi ve kupon: aynı hesap, tek fark kuponun kampanyalı satırlara girme izni
  const cart = (r: Rule, allowed: (k: string) => boolean): number => {
    const ls = lines.filter((l) => inScope(r, l) && allowed(l.key) && net(l.key) > 0); if (!ls.length) return 0;
    if (r.kind === 'urun' || r.type === 'percent') { const before = allocs.length; put(r, ls.map((l) => { const n = net(l.key); return { key: l.key, qty: l.qty, amount: r.type === 'percent' ? Math.round((n * r.value) / 100) : r.type === 'amount' ? Math.min(n, lineTotal(r.value, l.qty, l.unit)) : Math.max(0, n - lineTotal(r.value + (l.extra ?? 0), l.qty, l.unit)) }; }), true); return allocs.slice(before).reduce((a, x) => a + x.amount, 0); }
    const w = ls.map((l) => net(l.key)), s = spread(r.value, w), before = allocs.length; put(r, ls.map((l, i) => ({ key: l.key, qty: l.qty, amount: s[i] })), false); return allocs.slice(before).reduce((a, x) => a + x.amount, 0);
  };
  const afterUnits = sum();
  for (const r of rules.filter((x) => x.kind === 'sepet').sort((a, b) => byPrio(a, b) || b.minCart - a.minCart)) { if (afterUnits < r.minCart) continue; if (cart(r, (k) => free(r, k)) > 0 && !r.stackable) break; }
  let couponError = '', freeDelivery: Rule | null = null;
  if (coupon) {
    const base = sum();
    if (base < coupon.minCart) couponError = `Bu kupon ${tl(coupon.minCart)} ve üzeri alışverişte geçerli.`;
    else if (coupon.kind === 'teslimat') freeDelivery = coupon;
    else if (!lines.some((l) => inScope(coupon, l))) couponError = 'Bu kupon sepetinizdeki ürünlerde geçerli değil.';
    else if (cart(coupon, (k) => used.get(k)!.every((u) => u.withCoupon) && (coupon.stackable || !onSale.has(k))) === 0) couponError = 'Bu kupon indirimli ürünlerle birlikte kullanılamaz.';
  }
  const n = sum(); freeDelivery ??= rules.filter((r) => r.kind === 'teslimat' && n >= r.minCart).sort(byPrio)[0] ?? null;

  // 4) Müşteriye yol gösteren ipuçları
  const hints: Result['hints'] = [], H = (r: Rule, text: string) => hints.push({ ruleId: r.id, text });
  if (lines.length) for (const r of rules) {
    if (allocs.some((a) => a.rule.id === r.id) && r.kind !== 'xaly') continue;
    if (r.kind === 'teslimat' && !freeDelivery && n < r.minCart) H(r, `Ücretsiz teslimat için sepetinize ${tl(r.minCart - n)} değerinde ürün daha ekleyebilirsiniz.`);
    if (r.kind === 'sepet' && afterUnits < r.minCart && afterUnits >= r.minCart * 0.4) H(r, `${tl(r.minCart - afterUnits)} değerinde ürün daha eklerseniz ${r.type === 'percent' ? `yüzde ${r.value}` : tl(r.value)} sepet indirimi kazanırsınız.`);
    if (r.kind === 'xaly') { const c = lines.filter((l) => counted(l.unit) && inScope(r, l) && (free(r, l.key) || used.get(l.key)!.includes(r))).reduce((a, l) => a + Math.floor(l.qty + 1e-9), 0), g = r.buy + r.get, miss = g - (c % g); if (c > 0 && c % g >= r.buy && miss > 0 && miss < g) H(r, `${r.name}: ${miss} ürün daha ekleyin, ${r.value === 100 ? 'hediye olsun' : `yüzde ${r.value} indirimli olsun`}.`); }
    if (r.kind === 'birlikte' && r.products.length > 1) { const have = r.products.filter((p) => lines.some((l) => l.productId === p.id && l.qty >= p.qty - 1e-9)).length; if (have > 0 && have < r.products.length) H(r, `${r.name}: paketin ${r.products.length - have} ürünü eksik. Tamamlarsanız indirim uygulanır.`); }
  }
  const ap = new Map<string, { id: string; name: string; amount: number }>(); for (const a of allocs) { const o = ap.get(a.rule.id) ?? { id: a.rule.id, name: a.rule.name, amount: 0 }; o.amount += a.amount; ap.set(a.rule.id, o); }
  return { gross: total0, net: n, discount: total0 - n, perLine: Object.fromEntries(disc), allocs, freeDelivery, couponError, hints: hints.slice(0, 3), applied: [...ap.values()] };
}

/** Kâr sınırını koruyan en yüksek indirim yüzdesi (5'in katı). Maliyet bilinmiyorsa null: oran uydurulmaz. */
export function safePercent(price: number, cost: number | null, minMargin: number, cap: number): number | null {
  if (cost == null || price <= 0) return null;
  const floor = cost / (1 - minMargin / 100); return Math.max(0, Math.min(cap, Math.floor(((price - floor) / price) * 100 / 5) * 5));
}
