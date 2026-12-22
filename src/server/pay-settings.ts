import { AppError, type Tx } from './db';
import { PAY } from '@/lib/domain';

export const GROUPS: { key: string; title: string; text: string; methods: string[] }[] = [
  { key: 'her', title: 'Her siparişte', text: 'Adrese teslim ve gel-al siparişlerinde sunulur.', methods: ['online', 'havale'] },
  { key: 'teslim', title: 'Adrese teslim', text: 'Ödeme teslimat sırasında kuryeye yapılır. Tahsilatı kurye kaydeder.', methods: ['kapida_nakit', 'kapida_kart'] },
  { key: 'gelal', title: 'Gel-al', text: 'Müşteri siparişini işletmeden teslim alırken öder. Tahsilatı kasadaki personel kaydeder.', methods: ['isletmede_nakit', 'isletmede_kart'] },
];
export const WHO: Record<string, string> = { online: 'Ödeme kuruluşu', havale: 'İşletme (dekont onayı)', kapida_nakit: 'Kurye', kapida_kart: 'Kurye (POS)', isletmede_nakit: 'Kasa', isletmede_kart: 'Kasa (POS)' };
export type Ready = { ok: boolean; why: string; href?: string; warn?: string };
export type OnlineState = 'yok' | 'kuruluyor' | 'bagli' | 'dogrulama' | 'hata';
export const ONLINE: Record<OnlineState, [string, string]> = { yok: ['Bağlı değil', 'gray'], kuruluyor: ['Bağlantı kuruluyor', 'amber'], bagli: ['Bağlı', 'green'], dogrulama: ['Doğrulama gerekiyor', 'amber'], hata: ['Bağlantı hatası', 'red'] };
export const onlineState = (acc: { status: string; mode: string } | null | undefined): OnlineState => (!acc ? 'yok' : acc.status === 'hata' ? 'hata' : acc.status === 'denenmedi' ? 'kuruluyor' : acc.mode === 'test' ? 'dogrulama' : 'bagli');

/** Her yöntemin açılabilmesi için gereken bilgi. Açılamayan yöntem müşteriye hiç gösterilmez. */
export async function readiness(t: Tx, ent: Record<string, number>): Promise<Record<string, Ready>> {
  const acc = await t.one('select status, mode from payment_accounts'), banks = (await t.one('select count(*) filter (where active)::int n from bank_accounts'))!.n,
    b = (await t.one('select coalesce(bool_or(delivery),false) d, coalesce(bool_or(pickup),false) p from branches where active'))!, couriers = (await t.one(`select count(*)::int n from couriers where active`))!.n;
  const st = onlineState(acc as { status: string; mode: string } | undefined);
  return {
    online: !ent.online_odeme ? { ok: false, why: 'Paketinizde yok', href: '/panel/abonelik' } : st === 'yok' ? { ok: false, why: 'Ödeme kuruluşu bağlantısı gerekli', href: '#online' } : st === 'hata' || st === 'kuruluyor' ? { ok: false, why: 'Ödeme kuruluşu bağlantısı çalışmıyor', href: '#online' } : { ok: true, why: '', warn: st === 'dogrulama' ? 'Deneme ortamında: müşteriden gerçek para çekilmez.' : undefined },
    havale: banks ? { ok: true, why: '' } : { ok: false, why: 'Geçerli banka hesabı gerekli', href: '#banka' },
    kapida_nakit: b.d ? { ok: true, why: '' } : { ok: false, why: 'Hiçbir şubede adrese teslim açık değil', href: '/panel/subeler' },
    kapida_kart: b.d ? { ok: true, why: '', warn: couriers ? undefined : 'Kuryeniz kayıtlı değil. Kuryenizin POS cihazı olduğundan emin olun.' } : { ok: false, why: 'Hiçbir şubede adrese teslim açık değil', href: '/panel/subeler' },
    isletmede_nakit: b.p ? { ok: true, why: '' } : { ok: false, why: 'Hiçbir şubede gel-al açık değil', href: '/panel/subeler' },
    isletmede_kart: b.p ? { ok: true, why: '', warn: 'İşletmenizde POS cihazı olmalı.' } : { ok: false, why: 'Hiçbir şubede gel-al açık değil', href: '/panel/subeler' },
  };
}

/** Yöntemler, KDV ve komisyon birlikte kaydedilir. Başkası arada kaydettiyse üzerine yazılmaz. Gereken bilgisi eksik yöntem açılmaz. */
export async function saveMethods(t: Tx, ent: Record<string, number>, i: { pays: string[]; vat: string; version: number; feePct: string; feeFixed: number }) {
  const cur = (await t.one('select pay_version, pay_methods from tenant_settings for update'))!;
  if (cur.pay_version !== i.version) throw new AppError('Bu ayarlar siz sayfayı açtıktan sonra başka biri tarafından değiştirildi. Sayfayı yenileyip yeniden deneyin.');
  const pays = Object.keys(PAY).filter((k) => i.pays.includes(k)); if (!pays.length) throw new AppError('En az bir ödeme yöntemi açın; yoksa müşteri sipariş veremez.');
  const r = await readiness(t, ent), bad = pays.filter((k) => !r[k].ok && (!(cur.pay_methods as string[]).includes(k) || k === 'online' || k === 'havale'));
  if (bad.length) throw new AppError(bad.map((k) => `${PAY[k]}: ${r[k].why}.`).join(' '));
  const vat = i.vat.trim() === '' ? null : Number(i.vat.replace(',', '.')); if (vat != null && (!Number.isInteger(vat) || vat < 0 || vat > 50)) throw new AppError('KDV oranını 0 ile 50 arasında tam sayı olarak yazın.');
  const pct = i.feePct.trim() === '' ? 0 : Number(i.feePct.replace(',', '.')); if (!Number.isFinite(pct) || pct < 0 || pct > 20) throw new AppError('Komisyon oranını 0 ile 20 arasında yazın, ör. 2,49.');
  await t.q('update tenant_settings set pay_methods=$1, vat_rate=$2, online_fee_bp=$3, online_fee_fixed=$4, pay_version=pay_version+1', [JSON.stringify(pays), vat, Math.round(pct * 100), i.feeFixed]);
  return pays;
}

/** Tahsilat özeti: yönteme göre gerçekleşen tahsilat, iade ve net. Bekleyen ödeme gelir sayılmaz. Online komisyon işletmenin girdiği orana göre tahmindir. */
export async function collections(t: Tx, from: string, to: string, branchId: string | null) {
  const rows = await t.q(`select x.method, coalesce(sum(x.amount) filter (where x.kind='tahsilat'),0)::bigint as tahsilat, coalesce(sum(x.amount) filter (where x.kind='iade'),0)::bigint as iade, count(*) filter (where x.kind='tahsilat')::int as adet
    from payment_transactions x join orders o on o.id=x.order_id where (x.created_at at time zone 'Europe/Istanbul')::date between $1::date and $2::date and ($3::uuid is null or o.branch_id=$3::uuid) group by 1 order by 2 desc`, [from, to, branchId]) as Record<string, any>[];
  const s = (await t.one('select online_fee_bp, online_fee_fixed from tenant_settings'))!;
  const list = rows.map((r) => { const g = Number(r.tahsilat), ref = Number(r.iade), fee = r.method === 'online' && (s.online_fee_bp || s.online_fee_fixed) ? Math.round((g * s.online_fee_bp) / 10000) + r.adet * s.online_fee_fixed : 0; return { method: r.method as string, gross: g, refund: ref, count: r.adet as number, fee, net: g - ref - fee }; });
  const pending = (await t.one(`select count(*)::int n, coalesce(sum(total - paid_amount),0)::bigint a from orders where pay_status in ('bekliyor','kismi') and status not in ('iptal','iade') and ($1::uuid is null or branch_id=$1::uuid)`, [branchId]))!;
  return { list, total: list.reduce((a, r) => a + r.net, 0), feeKnown: !!(s.online_fee_bp || s.online_fee_fixed), pending: { n: Number(pending.n), amount: Number(pending.a) } };
}
