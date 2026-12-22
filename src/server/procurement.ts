// Tedarikçi, satın alma onayı, alış faturası, üçlü kontrol, cari hesap, ödeme planı, ödeme, iade ve nakit akışı.
// Bütün tutarlar kuruştur ve burada hesaplanır. Mali kayıtlar silinmez: iptal ve düzeltme yeni satırdır (bkz. 015_procurement.sql).
import { AppError, isUuid, type Tx } from './db';
import { emitBusiness } from './notify';
import { addEntry, cash, voidEntry } from './finance';
import * as W from './warehouse';
import { productDemand } from './forecasting';
import { addDays, fmtDay, fmtQty, ibanOk, money, today, UNITS, type Unit } from '@/lib/domain';

export type Who = W.Who;
export const SUPPLIER_KINDS: Record<string, string> = { toptanci: 'Gıda toptancısı', et_tavuk: 'Et ve tavuk firması', cig_kofte: 'Çiğ köfte üreticisi', doner: 'Döner ve et tedarikçisi', sebze_meyve: 'Sebze ve meyve satıcısı', sut: 'Peynir ve süt ürünleri firması', icecek: 'İçecek distribütörü', ambalaj: 'Ambalaj ve paketleme firması', temizlik: 'Temizlik malzemesi tedarikçisi', un_bakliyat: 'Un ve bakliyat tedarikçisi', firin: 'Ekmek ve fırın ürünleri tedarikçisi', yerel: 'Yerel üretici', sahis: 'Şahıs veya bireysel satıcı', diger: 'Diğer tedarikçi' };
export const PAY_METHODS: Record<string, string> = { banka: 'EFT / havale', nakit: 'Nakit', kart: 'Banka veya kredi kartı', diger: 'Diğer' };
export const INVOICE_KINDS: Record<string, string> = { alis: 'Alış faturası', gider: 'Gider faturası', iade: 'İade faturası (alacak)' };
export const LEDGER: Record<string, string> = { acilis: 'Önceki borç', fatura: 'Alış faturası', fatura_iptal: 'Fatura iptali', odeme: 'Ödeme', odeme_iptal: 'Ödeme iptali', iade: 'İade ve alacak', duzeltme: 'Düzeltme' };
export const INST_STATUS: Record<string, string> = { bekliyor: 'Bekliyor', yaklasiyor: 'Yaklaşıyor', kismi: 'Kısmi ödendi', odendi: 'Ödendi', gecikti: 'Gecikti', iptal: 'İptal edildi' };
const L = (k: number) => money(Math.round(k));
const D = (d: string) => fmtDay(d, { day: 'numeric', month: 'long' });

export async function settings(t: Tx) { return (await t.one('select approval_limit, remind_days, soon_days from procurement_settings')) ?? { approval_limit: null as number | null, remind_days: 1, soon_days: 3 }; }
export async function saveSettings(t: Tx, tenantId: string, s: { approvalLimit: number | null; remindDays: number; soonDays: number }) {
  if (s.remindDays < 0 || s.remindDays > 30 || s.soonDays < 1 || s.soonDays > 30) throw new AppError('Gün sayısı 0 ile 30 arasında olmalı.');
  await t.q(`insert into procurement_settings(tenant_id,approval_limit,remind_days,soon_days) values ($1,$2,$3,$4) on conflict (tenant_id) do update set approval_limit=excluded.approval_limit, remind_days=excluded.remind_days, soon_days=excluded.soon_days`, [tenantId, s.approvalLimit, s.remindDays, s.soonDays]);
}
export function instStatus(i: Record<string, any>, now = new Date(), soon = 3) {
  if (i.paid >= i.amount) return 'odendi'; if (i.cancelled) return 'iptal'; const d = today(now);
  if (i.due_on < d) return 'gecikti'; if (i.paid > 0) return 'kismi'; return i.due_on <= addDays(d, soon) ? 'yaklasiyor' : 'bekliyor';
}

// ───────── Tedarikçi ─────────
export interface SupplierInput { id?: string | null; name: string; kind: string; contact: string; phone: string; email: string; address: string; taxOffice: string; taxNo: string; bank: string; iban: string; groups: string; payMethod: string; termsDays: number | null; leadDays: number | null; rating: number | null; note: string; active?: boolean }
export async function saveSupplier(t: Tx, tenantId: string, i: SupplierInput) {
  const name = i.name.trim(); if (name.length < 2) throw new AppError('Firma veya kişi adını yazın.');
  if (!SUPPLIER_KINDS[i.kind]) throw new AppError('Tedarikçi türünü seçin.');
  const iban = i.iban.replace(/\s/g, '').toUpperCase(); if (iban && !ibanOk(iban)) throw new AppError('IBAN geçerli değil. TR ile başlayan 26 karakteri kontrol edin.');
  if (i.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email)) throw new AppError('E-posta adresi geçerli değil.');
  if (i.payMethod && !PAY_METHODS[i.payMethod]) throw new AppError('Ödeme yöntemini seçin.');
  if (i.termsDays != null && (i.termsDays < 0 || i.termsDays > 365)) throw new AppError('Ödeme vadesi 0 ile 365 gün arasında olmalı.');
  if (i.leadDays != null && (i.leadDays < 0 || i.leadDays > 180)) throw new AppError('Teslim süresi 0 ile 180 gün arasında olmalı.');
  if (i.rating != null && (i.rating < 1 || i.rating > 5)) throw new AppError('Değerlendirme 1 ile 5 arasında olmalı.');
  if (await t.one('select 1 from suppliers where lower(name)=lower($1) and id is distinct from $2::uuid', [name, isUuid(i.id) ? i.id : null])) throw new AppError('Bu adla kayıtlı bir tedarikçi zaten var.');
  const v = [name, i.kind, i.contact, i.phone, i.email, i.address, i.taxOffice, i.taxNo, i.bank, iban, i.groups, i.payMethod, i.termsDays, i.leadDays, i.rating, i.note].map((x) => (typeof x === 'string' ? x.trim().slice(0, 300) : x));
  if (i.id) {
    if (!isUuid(i.id)) throw new AppError('Tedarikçi bulunamadı.');
    const r = await t.one(`update suppliers set name=$2, kind=$3, contact=$4, phone=$5, email=$6, address=$7, tax_office=$8, tax_no=$9, bank=$10, iban=$11, groups=$12, pay_method=$13, terms_days=$14, lead_days=$15, rating=$16, note=$17,
      active=coalesce($18,active), archived_at=case when coalesce($18,active) then null else coalesce(archived_at,now()) end where id=$1 returning id`, [i.id, ...v, i.active ?? null]);
    if (!r) throw new AppError('Tedarikçi bulunamadı.'); return i.id;
  }
  return (await t.one<{ id: string }>(`insert into suppliers(tenant_id,name,kind,contact,phone,email,address,tax_office,tax_no,bank,iban,groups,pay_method,terms_days,lead_days,rating,note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id`, [tenantId, ...v]))!.id;
}
/** Silme yok: geçmiş alış ve ödemeler korunur, tedarikçi pasifleşir. */
export async function setSupplierActive(t: Tx, id: string, active: boolean) { if (!isUuid(id) || !(await t.one(`update suppliers set active=$2, archived_at=case when $2 then null else now() end where id=$1 returning id`, [id, active]))) throw new AppError('Tedarikçi bulunamadı.'); }
export async function addContact(t: Tx, tenantId: string, supplierId: string, c: { name: string; role: string; phone: string; email: string }) {
  if (!isUuid(supplierId) || !(await t.one('select 1 from suppliers where id=$1', [supplierId]))) throw new AppError('Tedarikçi bulunamadı.'); if (c.name.trim().length < 2) throw new AppError('Kişi adını yazın.');
  await t.q('insert into supplier_contacts(tenant_id,supplier_id,name,role,phone,email) values ($1,$2,$3,$4,$5,$6)', [tenantId, supplierId, c.name.trim().slice(0, 80), c.role.slice(0, 60), c.phone.slice(0, 30), c.email.slice(0, 120)]);
}
export async function removeContact(t: Tx, id: string) { if (!isUuid(id)) throw new AppError('Kişi bulunamadı.'); await t.q('delete from supplier_contacts where id=$1', [id]); }
/** Tedarikçiye ürün bağlar. Anlaşılan fiyat verilirse fiyat geçmişine "elle" kaydı düşer. */
export async function linkProduct(t: Tx, tenantId: string, supplierId: string, productId: string, o: { code?: string; price?: number | null; leadDays?: number | null } = {}) {
  if (!isUuid(supplierId) || !(await t.one('select 1 from suppliers where id=$1', [supplierId]))) throw new AppError('Tedarikçi bulunamadı.');
  const p = isUuid(productId) ? await t.one(`select id from products where id=$1 and kind<>'menu'`, [productId]) : null; if (!p) throw new AppError('Ürün seçin.');
  await t.q(`insert into supplier_products(tenant_id,supplier_id,product_id,code,last_price,last_on,lead_days,active) values ($1,$2,$3,$4,$5,case when $5::int is null then null else $7::date end,$6,true)
    on conflict (tenant_id,supplier_id,product_id) do update set code=excluded.code, last_price=coalesce(excluded.last_price,supplier_products.last_price), last_on=coalesce(excluded.last_on,supplier_products.last_on), lead_days=coalesce(excluded.lead_days,supplier_products.lead_days), active=true`,
    [tenantId, supplierId, productId, (o.code ?? '').slice(0, 40), o.price ?? null, o.leadDays ?? null, today()]);
  if (o.price != null) await priceSeen(t, tenantId, supplierId, productId, o.price, 'elle', null, today());
}
export async function unlinkProduct(t: Tx, supplierId: string, productId: string) { await t.q('update supplier_products set active=false where supplier_id=$1 and product_id=$2', [supplierId, productId]); }
/** Fiyat geçmişi ve tedarikçi-ürün bağının son fiyatı. Önceki fiyattan farklıysa önceki fiyatı döner. */
async function priceSeen(t: Tx, tenantId: string, supplierId: string, productId: string, price: number, source: string, refId: string | null, day: string): Promise<number | null> {
  const prev = await t.one<{ unit_price: number }>(`select unit_price from supplier_price_history where supplier_id=$1 and product_id=$2 order by day desc, id desc limit 1`, [supplierId, productId]);
  await t.q('insert into supplier_price_history(tenant_id,supplier_id,product_id,unit_price,source,ref_id,day) values ($1,$2,$3,$4,$5,$6,$7)', [tenantId, supplierId, productId, price, source, refId, day]);
  await t.q(`insert into supplier_products(tenant_id,supplier_id,product_id,last_price,last_on) values ($1,$2,$3,$4,$5) on conflict (tenant_id,supplier_id,product_id) do update set last_price=excluded.last_price, last_on=excluded.last_on, active=true`, [tenantId, supplierId, productId, price, day]);
  return prev && prev.unit_price !== price ? prev.unit_price : null;
}

// ───────── Cari hesap ─────────
async function post(t: Tx, tenantId: string, e: { supplierId: string; kind: string; amount: number; day: string; refType?: string; refId?: string | null; note?: string; actor: string }) {
  if (!e.amount) return;
  try { await t.q('savepoint cari'); await t.q('insert into supplier_account_transactions(tenant_id,supplier_id,kind,amount,day,ref_type,ref_id,note,actor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, e.supplierId, e.kind, Math.round(e.amount), e.day, e.refType ?? '', e.refId ?? null, (e.note ?? '').slice(0, 300), e.actor]); await t.q('release savepoint cari'); }
  catch (x: any) { await t.q('rollback to savepoint cari'); if (x?.code === '23505') throw new AppError('Bu işlem cari hesaba zaten işlenmiş.'); throw x; }
}
export const balanceOf = async (t: Tx, supplierId: string) => (await t.one<{ n: number }>('select coalesce(sum(amount),0)::float8 as n from supplier_account_transactions where supplier_id=$1', [supplierId]))!.n;
/** Düzeltme kaydı: tutar artı ise borcu artırır, eksi ise azaltır. Eski satır değişmez. */
export async function correction(t: Tx, tenantId: string, w: Who, i: { supplierId: string; amount: number; note: string; opening?: boolean }) {
  if (!isUuid(i.supplierId) || !(await t.one('select 1 from suppliers where id=$1', [i.supplierId]))) throw new AppError('Tedarikçi bulunamadı.');
  if (!i.amount) throw new AppError('Tutarı yazın.'); if (i.note.trim().length < 5) throw new AppError('Düzeltmenin nedenini açıkça yazın.');
  if (i.opening) { if (i.amount < 0) throw new AppError('Önceki borç eksi olamaz; alacak için düzeltme kaydı girin.'); if (await t.one(`select 1 from supplier_account_transactions where supplier_id=$1 and kind='acilis'`, [i.supplierId])) throw new AppError('Bu tedarikçinin önceki borcu zaten girilmiş. Değişiklik için düzeltme kaydı girin.'); }
  await post(t, tenantId, { supplierId: i.supplierId, kind: i.opening ? 'acilis' : 'duzeltme', amount: i.amount, day: today(), note: i.note.trim(), actor: w.name });
}
export const ledger = (t: Tx, supplierId: string) => t.q(`select x.*, sum(x.amount) over (order by x.day, x.id)::float8 as bakiye from supplier_account_transactions x where x.supplier_id=$1 order by x.day, x.id`, [supplierId]);
/** Tedarikçi listesi: borç, vadesi geçen ve yaklaşan ödeme, son alış. */
export const suppliers = (t: Tx, sort: 'borc' | 'son' | 'vade' | 'ad' = 'ad', q = '', all = false) => t.q(`select s.*, coalesce(b.bal,0)::float8 as balance, coalesce(o.overdue,0)::float8 as overdue, o.next_due, coalesce(o.next_amount,0)::float8 as next_amount, g.last, coalesce(g.n,0)::int as n, coalesce(sp.n,0)::int as products
  from suppliers s left join (select supplier_id, sum(amount) as bal from supplier_account_transactions group by 1) b on b.supplier_id=s.id
  left join (select i.supplier_id, sum(i.amount-i.paid) filter (where i.due_on<$1::date) as overdue, min(i.due_on) filter (where i.due_on>=$1::date) as next_due, sum(i.amount-i.paid) filter (where i.due_on=(select min(j.due_on) from invoice_payment_installments j join purchase_invoices v on v.id=j.invoice_id where j.supplier_id=i.supplier_id and not j.cancelled and j.paid<j.amount and v.status='onaylandi' and j.due_on>=$1::date)) as next_amount
    from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where not i.cancelled and i.paid<i.amount and v.status='onaylandi' group by 1) o on o.supplier_id=s.id
  left join (select supplier_id, max(day) as last, count(*) as n from goods_receipts where status='onaylandi' group by 1) g on g.supplier_id=s.id left join (select supplier_id, count(*) as n from supplier_products where active group by 1) sp on sp.supplier_id=s.id
  where ($2::text='' or s.name ilike '%'||$2||'%' or s.contact ilike '%'||$2||'%' or s.groups ilike '%'||$2||'%') and ($3::boolean or s.active)
  order by s.active desc, ${sort === 'borc' ? 'balance desc' : sort === 'son' ? 'g.last desc nulls last' : sort === 'vade' ? 'o.overdue desc nulls last, o.next_due nulls last' : 's.name'}, s.name`, [today(), q.trim().slice(0, 60), all]);

/** Tedarikçi dosyası: ürünler, alışlar, faturalar, ödemeler, cari hareketler, yaklaşan taksitler ve belgeler. */
export async function supplierFile(t: Tx, id: string, now = new Date()) {
  const s = isUuid(id) ? await t.one('select * from suppliers where id=$1', [id]) : null; if (!s) return null; const set = await settings(t);
  const [contacts, products, receipts, invoices, payments, moves, inst, docs, orders] = await Promise.all([
    t.q('select * from supplier_contacts where supplier_id=$1 order by name', [id]),
    t.q(`select p.id, p.name, p.unit, p.unit_label, (select media_id from product_images i where i.product_id=p.id order by position, id limit 1) as photo_id, sp.code, sp.last_price, sp.last_on, sp.lead_days, sp.active, (select sum(m.delta) from stock_movements m join goods_receipts g on g.id=m.ref_id where m.kind='giris' and g.supplier_id=$1 and m.product_id=p.id)::float8 as bought,
      (select unit_price from supplier_price_history h where h.supplier_id=$1 and h.product_id=p.id order by day desc, id desc offset 1 limit 1) as prev_price from supplier_products sp join products p on p.id=sp.product_id where sp.supplier_id=$1 order by sp.active desc, p.name`, [id]),
    t.q(`select g.*, (select count(*)::int from goods_receipt_items i where i.receipt_id=g.id) as lines from goods_receipts g where g.supplier_id=$1 order by g.day desc, g.no desc limit 100`, [id]),
    t.q(`select v.*, coalesce((select sum(a.amount) from payment_allocations a where a.invoice_id=v.id and not a.void),0)::float8 as paid from purchase_invoices v where v.supplier_id=$1 order by v.invoice_date desc, v.no desc limit 100`, [id]),
    t.q('select * from supplier_payments where supplier_id=$1 order by day desc, no desc limit 100', [id]),
    ledger(t, id),
    t.q(`select i.*, v.invoice_no, v.no as inv_no from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where i.supplier_id=$1 and v.status='onaylandi' and not i.cancelled and i.paid<i.amount order by i.due_on`, [id]),
    t.q(`select d.*, m.name, m.mime, v.invoice_no from invoice_documents d join media m on m.id=d.media_id left join purchase_invoices v on v.id=d.invoice_id left join goods_receipts g on g.id=d.receipt_id where coalesce(v.supplier_id,g.supplier_id)=$1 order by d.created_at desc`, [id]),
    t.q(`select p.*, w.name as warehouse from purchase_orders p join warehouses w on w.id=p.warehouse_id where p.supplier_id=$1 order by p.created_at desc limit 50`, [id]),
  ]);
  const sum = (k: string) => moves.filter((m) => m.kind === k).reduce((a, m) => a + m.amount, 0);
  return { s, contacts, products, receipts, invoices, payments, moves, docs, orders, inst: inst.map((i): Record<string, any> => ({ ...i, status: instStatus(i, now, set.soon_days) })),
    totals: { bought: invoices.filter((v) => v.status === 'onaylandi' && v.kind !== 'iade').reduce((a, v) => a + v.total, 0), balance: moves.length ? moves[moves.length - 1].bakiye : 0, paid: -(sum('odeme') + sum('odeme_iptal')), opening: sum('acilis'), overdue: inst.filter((i) => i.due_on < today(now)).reduce((a, i) => a + i.amount - i.paid, 0), last: receipts.find((r) => r.status === 'onaylandi')?.day ?? null } };
}

// ───────── Satın alma ─────────
export interface PoLine { productId: string; variantId?: string | null; qty: number; unit?: string; unitPrice: number; discount?: number; taxRate?: number }
export async function purchaseTotals(t: Tx, id: string) {
  const ls = await t.q(`select i.*, i.qty::float8 as qty, i.tax_rate::float8 as tax_rate, p.unit from purchase_order_items i join products p on p.id=i.product_id where i.purchase_id=$1`, [id]);
  let net = 0, tax = 0; for (const l of ls) { const n = Math.max(0, W.costOf(l.qty, l.unit_price, l.unit) - l.discount); net += n; tax += Math.round((n * l.tax_rate) / 100); }
  return { net, tax, total: net + tax };
}
export async function createPurchase(t: Tx, tenantId: string, w: Who, i: { supplierId: string; warehouseId: string; expectedOn?: string | null; note?: string; lines: PoLine[] }) {
  for (const l of i.lines) { if (l.unitPrice < 0 || (l.discount ?? 0) < 0) throw new AppError('Fiyat ve indirim eksi olamaz.'); if ((l.taxRate ?? 0) < 0 || (l.taxRate ?? 0) > 100) throw new AppError('Vergi oranı 0 ile 100 arasında olmalı.'); }
  if (i.expectedOn && i.expectedOn < today()) throw new AppError('Beklenen teslim tarihi geçmiş bir gün olamaz.');
  const id = await W.savePurchase(t, tenantId, w, i);
  const items = await t.q('select id from purchase_order_items where purchase_id=$1 order by ctid', [id]);
  for (const [k, l] of i.lines.entries()) if (items[k]) await t.q('update purchase_order_items set discount=$2, tax_rate=$3 where id=$1', [items[k].id, Math.round(l.discount ?? 0), l.taxRate ?? 0]);
  for (const l of i.lines) await t.q(`insert into supplier_products(tenant_id,supplier_id,product_id) values ($1,$2,$3) on conflict do nothing`, [tenantId, i.supplierId, l.productId]);
  return id;
}
/** Onaya gönderme. Onay yetkisi olan kişi ya da belirlenen tutarın altındaki alış doğrudan onaylanır; diğerleri yöneticinin onayını bekler. */
export async function submitPurchase(t: Tx, tenantId: string, w: Who, id: string, canApprove: boolean) {
  const p = isUuid(id) ? await t.one('select p.*, s.name as supplier from purchase_orders p join suppliers s on s.id=p.supplier_id where p.id=$1', [id]) : null; if (!p || p.status !== 'taslak') throw new AppError('Onaya gönderilecek taslak bulunamadı.');
  const { total } = await purchaseTotals(t, id), lim = (await settings(t)).approval_limit, self = canApprove || (lim != null && total <= lim);
  await W.advancePurchase(t, w, id, self ? 'onaylandi' : 'onay_bekliyor', true);
  if (!self) await emitBusiness(t, tenantId, { type: 'tedarik_onay', key: `po-onay:${id}`, title: 'Onay bekleyen satın alma', body: `${p.supplier} için #${p.no} numaralı ${L(total)} tutarındaki satın alma onayınızı bekliyor.`, safe: 'Onay bekleyen bir satın alma var.', link: `/panel/tedarik/satinalma/${id}` });
  return self ? 'onaylandi' : 'onay_bekliyor';
}

// ───────── Mal kabul ─────────
export async function receive(t: Tx, tenantId: string, w: Who, purchaseId: string, r: Parameters<typeof W.countPurchase>[4], o: { approveNow: boolean; canApprove: boolean }) {
  const c = await W.countPurchase(t, tenantId, w, purchaseId, r), p = (await t.one('select p.no, s.name from purchase_orders p join suppliers s on s.id=p.supplier_id where p.id=$1', [purchaseId]))!;
  if (o.approveNow && o.canApprove) await approveReceipt(t, tenantId, w, c.id, true);
  else await emitBusiness(t, tenantId, { type: 'tedarik_onay', key: `mk-onay:${c.id}`, title: 'Onay bekleyen mal kabul', body: `${p.name} firmasından gelen #${p.no} numaralı satın almanın ürünleri sayıldı; depoya girmesi için onayınız gerekiyor.${c.issues.length ? ' Farklar: ' + c.issues.join('; ') + '.' : ''}`, safe: 'Onay bekleyen bir mal kabul var.', link: `/panel/tedarik/mal-kabul/${c.id}` });
  return c;
}
export async function approveReceipt(t: Tx, tenantId: string, w: Who, id: string, ok: boolean, note = '') {
  const r = isUuid(id) ? await t.one('select g.*, s.name as supplier, p.no as po_no from goods_receipts g left join suppliers s on s.id=g.supplier_id left join purchase_orders p on p.id=g.purchase_id where g.id=$1', [id]) : null;
  const st = await W.approveReceipt(t, tenantId, w, id, ok, note); if (!ok || !r) return st;
  for (const l of await t.q('select product_id, unit_cost from goods_receipt_items where receipt_id=$1 and received>0 and unit_cost is not null', [id])) if (r.supplier_id) await priceSeen(t, tenantId, r.supplier_id, l.product_id, l.unit_cost, 'mal_kabul', id, r.day);
  if (r.issues) await emitBusiness(t, tenantId, { type: 'tedarik', key: `mk-fark:${id}`, title: 'Teslimatta fark var', body: `${r.supplier ?? 'Tedarikçi'}, #${r.po_no ?? r.no}: ${r.issues}.`, safe: 'Bir teslimatta eksik, fazla veya hasarlı ürün var.', link: `/panel/tedarik/mal-kabul/${id}` });
  if (r.purchase_id) for (const v of await t.q(`select id from purchase_invoices where purchase_id=$1 and status='taslak'`, [r.purchase_id])) await matchInvoice(t, v.id);
  return st;
}

// ───────── Alış faturası ─────────
export interface InvoiceLine { productId?: string | null; variantId?: string | null; description?: string; qty: number; unitPrice: number; discount?: number; taxRate?: number }
export interface InvoiceInput { id?: string | null; supplierId: string; purchaseId?: string | null; invoiceNo: string; invoiceDate: string; dueDate?: string | null; kind: string; discount?: number; statedTotal?: number | null; method?: string; note?: string; source?: 'elle' | 'okuma'; lines: InvoiceLine[] }
export async function lineTotals(t: Tx, lines: InvoiceLine[]) {
  const out = []; for (const l of lines) {
    if (!(l.qty > 0)) throw new AppError('Her kalemin miktarını yazın.'); if (l.unitPrice < 0 || (l.discount ?? 0) < 0) throw new AppError('Fiyat ve indirim eksi olamaz.'); const rate = l.taxRate ?? 0; if (rate < 0 || rate > 100) throw new AppError('Vergi oranı 0 ile 100 arasında olmalı.');
    let unit: Unit | null = null, name = (l.description ?? '').trim();
    if (l.productId) { const p = await W.product(t, l.productId, l.variantId); unit = p.unit; name = name || p.label; } else if (name.length < 2) throw new AppError('Ürün seçmediğiniz kalem için açıklama yazın (ör. nakliye).');
    const gross = unit ? W.costOf(l.qty, l.unitPrice, unit) : Math.round(l.qty * l.unitPrice), net = gross - Math.round(l.discount ?? 0); if (net < 0) throw new AppError(`${name}: indirim tutarı kalem tutarından büyük.`);
    const tax = Math.round((net * rate) / 100); out.push({ ...l, description: name, unit, net, tax, total: net + tax, taxRate: rate });
  }
  return out;
}
/** Taslak fatura. Taslak borç oluşturmaz; onaylanınca cari hesaba işlenir. Fatura stok değiştirmez. */
export async function saveInvoice(t: Tx, tenantId: string, w: Who, i: InvoiceInput) {
  if (!isUuid(i.supplierId) || !(await t.one('select 1 from suppliers where id=$1', [i.supplierId]))) throw new AppError('Tedarikçiyi seçin.');
  const no = i.invoiceNo.trim().toUpperCase(); if (!no) throw new AppError('Fatura numarasını yazın.'); if (!INVOICE_KINDS[i.kind]) throw new AppError('Fatura türünü seçin.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.invoiceDate) || i.invoiceDate > today()) throw new AppError('Fatura tarihini kontrol edin; ileri bir gün olamaz.'); if (i.dueDate && i.dueDate < i.invoiceDate) throw new AppError('Son ödeme tarihi fatura tarihinden önce olamaz.');
  if (!i.lines.length) throw new AppError('En az bir kalem ekleyin.'); if (i.method && !PAY_METHODS[i.method]) throw new AppError('Ödeme şeklini seçin.');
  if (i.purchaseId && (!isUuid(i.purchaseId) || !(await t.one('select 1 from purchase_orders where id=$1 and supplier_id=$2', [i.purchaseId, i.supplierId])))) throw new AppError('Seçilen satın alma bu tedarikçiye ait değil.');
  const dup = await t.one(`select no from purchase_invoices where supplier_id=$1 and lower(invoice_no)=lower($2) and status<>'iptal' and id is distinct from $3::uuid`, [i.supplierId, no, isUuid(i.id) ? i.id : null]);
  if (dup) throw new AppError(`Bu tedarikçinin ${no} numaralı faturası zaten kayıtlı (kayıt #${dup.no}). Aynı fatura iki kez girilemez.`);
  const ls = await lineTotals(t, i.lines), sub = ls.reduce((a, l) => a + l.net, 0), tax = ls.reduce((a, l) => a + l.tax, 0), disc = Math.round(i.discount ?? 0); if (disc < 0 || disc > sub) throw new AppError('Fatura altı indirim tutarını kontrol edin.');
  const total = sub - disc + tax, v = [i.supplierId, i.purchaseId || null, no, i.invoiceDate, i.dueDate || null, i.kind, sub, disc, tax, total, i.method ?? '', (i.note ?? '').slice(0, 500), i.source ?? 'elle', i.statedTotal ?? null];
  let id = i.id ?? null;
  try {
    await t.q('savepoint fatura');
    if (id) { const o = isUuid(id) ? await t.one('select status from purchase_invoices where id=$1 for update', [id]) : null; if (!o) throw new AppError('Fatura bulunamadı.'); if (o.status !== 'taslak') throw new AppError('Onaylanmış fatura değiştirilemez. Hata varsa faturayı iptal edip yeniden girin.');
      await t.q('update purchase_invoices set supplier_id=$2, purchase_id=$3, invoice_no=$4, invoice_date=$5, due_date=$6, kind=$7, subtotal=$8, discount=$9, tax=$10, total=$11, method=$12, note=$13, source=$14, stated_total=$15 where id=$1', [id, ...v]); await t.q('delete from purchase_invoice_items where invoice_id=$1', [id]); }
    else id = (await t.one<{ id: string }>('insert into purchase_invoices(tenant_id,no,supplier_id,purchase_id,invoice_no,invoice_date,due_date,kind,subtotal,discount,tax,total,method,note,source,stated_total,created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) returning id', [tenantId, await W.nextNo(t, tenantId, 'purchase_invoices'), ...v, w.name]))!.id;
    await t.q('release savepoint fatura');
  } catch (x: any) { await t.q('rollback to savepoint fatura'); if (x?.code === '23505') throw new AppError(`Bu tedarikçinin ${no} numaralı faturası zaten kayıtlı. Aynı fatura iki kez girilemez.`); throw x; }
  for (const [k, l] of ls.entries()) await t.q('insert into purchase_invoice_items(tenant_id,invoice_id,product_id,variant_id,description,qty,unit_price,discount,tax_rate,net,tax,total,position) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)', [tenantId, id, l.productId || null, l.productId ? l.variantId || null : null, l.description.slice(0, 200), l.qty, l.unitPrice, Math.round(l.discount ?? 0), l.taxRate, l.net, l.tax, l.total, k]);
  await matchInvoice(t, id!);
  return id!;
}
/** Üçlü kontrol: satın alma siparişi, onaylı mal kabul ve fatura karşılaştırılır. Farklar yazılır; kendiliğinden kabul edilmez. */
export async function matchInvoice(t: Tx, id: string) {
  const v = (await t.one('select * from purchase_invoices where id=$1', [id]))!, notes: string[] = [];
  const items = await t.q(`select i.product_id, max(i.description) as name, sum(i.qty)::float8 as qty, max(i.unit_price) as price, min(i.unit_price) as pmin, max(p.unit) as unit, max(p.unit_label) as unit_label from purchase_invoice_items i left join products p on p.id=i.product_id where i.invoice_id=$1 group by i.product_id`, [id]);
  if (v.stated_total != null && Math.abs(v.stated_total - v.total) > 1) notes.push(`Faturada yazan genel toplam ${L(v.stated_total)}, kalemlerden hesaplanan ${L(v.total)}`);
  if (v.purchase_id && v.kind !== 'iade') {
    const po = await t.q(`select i.product_id, max(p.name) as name, max(p.unit) as unit, max(p.unit_label) as unit_label, sum(i.qty)::float8 as ordered, sum(i.received)::float8 as received, max(i.unit_price) as price from purchase_order_items i join products p on p.id=i.product_id where i.purchase_id=$1 group by i.product_id`, [v.purchase_id]);
    const pending = (await t.one(`select count(*)::int as n from goods_receipts where purchase_id=$1 and status='bekliyor'`, [v.purchase_id]))!.n;
    const other = await t.q(`select i.product_id, sum(i.qty)::float8 as qty from purchase_invoice_items i join purchase_invoices x on x.id=i.invoice_id where x.purchase_id=$1 and x.status='onaylandi' and x.kind<>'iade' and x.id<>$2 and i.product_id is not null group by 1`, [v.purchase_id, id]);
    for (const it of items.filter((x) => x.product_id)) {
      const o = po.find((x) => x.product_id === it.product_id), Q = (n: number) => fmtQty(Math.round(n * 1000) / 1000, it.unit, it.unit_label), before = other.find((x) => x.product_id === it.product_id)?.qty ?? 0;
      if (!o) { notes.push(`${it.name}: siparişte yok, ${Q(it.qty)} faturalanmış`); continue; }
      const billed = before + it.qty; if (Math.abs(billed - o.received) > 1e-6) notes.push(`${o.name}: sipariş edilen ${Q(o.ordered)}, teslim alınan ${Q(o.received)}, faturalanan ${Q(billed)}`);
      if (it.price !== o.price || it.pmin !== o.price) notes.push(`${o.name}: birim fiyat siparişte ${L(o.price)}, faturada ${L(it.price)}`);
    }
    for (const o of po.filter((x) => !items.some((i) => i.product_id === x.product_id) && x.received > 0 && !other.some((y) => y.product_id === x.product_id))) notes.push(`${o.name}: teslim alındı ama faturada yok`);
    if (pending) notes.push('Bu satın almanın onay bekleyen mal kabulü var; teslim miktarı kesinleşmedi');
  }
  const st = notes.length ? 'fark_var' : v.purchase_id && v.kind !== 'iade' ? 'uyumlu' : 'siparissiz';
  await t.q('update purchase_invoices set match_status=$2, match_note=$3 where id=$1', [id, st, notes.join('; ')]);
  return { status: st, notes };
}
/** Onay: fatura kesin kayıt olur, cari hesaba borç (iade faturasında alacak) yazılır, ödeme planı yoksa vadeye göre tek taksit oluşur. */
export async function approveInvoice(t: Tx, tenantId: string, w: Who, id: string, o: { acceptDiff?: boolean; diffNote?: string } = {}) {
  const v = isUuid(id) ? await t.one('select v.*, s.name as supplier, s.terms_days from purchase_invoices v join suppliers s on s.id=v.supplier_id where v.id=$1 for update of v', [id]) : null;
  if (!v || v.status !== 'taslak') throw new AppError('Onaylanacak taslak fatura bulunamadı. Daha önce onaylanmış olabilir.');
  const m = await matchInvoice(t, id);
  if (m.status === 'fark_var') { if (!o.acceptDiff) throw new AppError(`Fatura ile sipariş veya teslimat arasında fark var: ${m.notes.join('; ')}. Farkı inceleyin; kabul ediyorsanız açıklama yazarak onaylayın.`); if ((o.diffNote ?? '').trim().length < 5) throw new AppError('Farkı neden kabul ettiğinizi açıklayın.'); }
  await t.q(`update purchase_invoices set status='onaylandi', approved_by=$2, approved_at=now(), diff_ok_by=case when $3 then $2 end, diff_ok_note=case when $3 then $4 end where id=$1`, [id, w.name, m.status === 'fark_var', (o.diffNote ?? '').trim().slice(0, 300)]);
  await post(t, tenantId, { supplierId: v.supplier_id, kind: v.kind === 'iade' ? 'iade' : 'fatura', amount: v.kind === 'iade' ? -v.total : v.total, day: v.invoice_date, refType: 'fatura', refId: id, note: `${INVOICE_KINDS[v.kind]} ${v.invoice_no}`, actor: w.name });
  const changes: string[] = [];
  if (v.kind !== 'iade') for (const l of await t.q('select i.product_id, i.unit_price, p.name from purchase_invoice_items i join products p on p.id=i.product_id where i.invoice_id=$1', [id])) {
    const prev = await priceSeen(t, tenantId, v.supplier_id, l.product_id, l.unit_price, 'fatura', id, v.invoice_date); if (prev != null) changes.push(`${l.name} ${L(prev)} → ${L(l.unit_price)}`);
  }
  if (v.kind !== 'iade' && v.total > 0) {
    const plan = await t.one('select id from invoice_payment_plans where invoice_id=$1 and active', [id]);
    if (plan) { const s = (await t.one('select coalesce(sum(amount),0)::int as n from invoice_payment_installments where plan_id=$1', [plan.id]))!.n; if (s !== v.total) throw new AppError(`Ödeme planının toplamı (${L(s)}) fatura tutarına (${L(v.total)}) eşit değil. Planı düzeltin.`); }
    else await writePlan(t, tenantId, id, v.supplier_id, [{ dueOn: v.due_date ?? (v.terms_days ? addDays(v.invoice_date, v.terms_days) : v.invoice_date), amount: v.total }], 'Vade tarihine göre tek ödeme', w.name);
  }
  if (v.purchase_id) await W.purchaseProgress(t, v.purchase_id);
  await emitBusiness(t, tenantId, { type: 'tedarik', key: `fatura:${id}`, title: 'Yeni fatura kaydı', body: `${v.supplier} faturası ${v.invoice_no} onaylandı: ${L(v.total)}.${m.status === 'fark_var' ? ' Sipariş veya teslimatla fark açıklamayla kabul edildi.' : ''}`, safe: 'Yeni bir alış faturası onaylandı.', link: `/panel/tedarik/faturalar/${id}` });
  if (changes.length) await emitBusiness(t, tenantId, { type: 'tedarik', key: `fiyat:${id}`, title: 'Tedarikçi fiyatı değişti', body: `${v.supplier}: ${changes.slice(0, 4).join(', ')}. Satış fiyatlarınız kendiliğinden değişmedi; gerekirse Fiyatlandırma bölümünden gözden geçirin.`, safe: 'Bir tedarikçinin alış fiyatı değişti.', link: '/panel/tedarik/fiyatlar' });
  return m;
}
/** İptal: cari hesaba ters kayıt düşer, planı kapanır. Bu faturaya dağıtılmış ödemeler tedarikçide alacak (avans) olarak kalır. */
export async function voidInvoice(t: Tx, tenantId: string, w: Who, id: string, note: string) {
  const v = isUuid(id) ? await t.one('select * from purchase_invoices where id=$1 for update', [id]) : null; if (!v || v.status === 'iptal') throw new AppError('İptal edilecek fatura bulunamadı.');
  if (note.trim().length < 5) throw new AppError('İptal nedenini açıkça yazın.');
  await t.q(`update purchase_invoices set status='iptal', void_by=$2, void_at=now(), void_note=$3 where id=$1`, [id, w.name, note.trim().slice(0, 300)]);
  if (v.status === 'onaylandi') {
    await post(t, tenantId, { supplierId: v.supplier_id, kind: 'fatura_iptal', amount: v.kind === 'iade' ? v.total : -v.total, day: today(), refType: 'fatura', refId: id, note: `${v.invoice_no} iptal: ${note.trim()}`, actor: w.name });
    for (const a of await t.q('select id, installment_id, amount from payment_allocations where invoice_id=$1 and not void', [id])) { await t.q('update payment_allocations set void=true where id=$1', [a.id]); if (a.installment_id) await t.q('update invoice_payment_installments set paid=paid-$2 where id=$1', [a.installment_id, a.amount]); }
  }
  await t.q('update invoice_payment_plans set active=false where invoice_id=$1 and active', [id]); await t.q('update invoice_payment_installments set cancelled=true where invoice_id=$1 and paid<amount', [id]);
  if (v.purchase_id) await W.purchaseProgress(t, v.purchase_id);
}

// ───────── Ödeme planı ─────────
export interface PlanRow { dueOn: string; amount: number; remindOn?: string | null }
async function writePlan(t: Tx, tenantId: string, invoiceId: string, supplierId: string, rows: PlanRow[], reason: string, actor: string) {
  const ver = (await t.one('select coalesce(max(version),0)+1 as n from invoice_payment_plans where invoice_id=$1', [invoiceId]))!.n;
  await t.q('update invoice_payment_plans set active=false where invoice_id=$1 and active', [invoiceId]);
  await t.q('update invoice_payment_installments set cancelled=true where invoice_id=$1 and not cancelled and paid<amount', [invoiceId]);
  const plan = (await t.one('insert into invoice_payment_plans(tenant_id,invoice_id,version,reason,actor) values ($1,$2,$3,$4,$5) returning id', [tenantId, invoiceId, ver, reason.slice(0, 300), actor]))!.id;
  for (const [k, r] of rows.entries()) await t.q('insert into invoice_payment_installments(tenant_id,plan_id,invoice_id,supplier_id,seq,due_on,amount,remind_on) values ($1,$2,$3,$4,$5,$6,$7,$8)', [tenantId, plan, invoiceId, supplierId, k + 1, r.dueOn, Math.round(r.amount), r.remindOn || null]);
  return plan as string;
}
export const invoicePaid = async (t: Tx, id: string) => (await t.one('select coalesce(sum(amount),0)::int as n from payment_allocations where invoice_id=$1 and not void', [id]))!.n as number;
/** Plan değişikliği yeni sürümdür; eski plan ve taksitleri geçmişte görünür. Yeni plan, faturanın ödenmemiş kalanına eşit olmalıdır. */
export async function setPlan(t: Tx, tenantId: string, w: Who, invoiceId: string, rows: PlanRow[], reason: string) {
  const v = isUuid(invoiceId) ? await t.one('select * from purchase_invoices where id=$1 for update', [invoiceId]) : null; if (!v || v.status === 'iptal') throw new AppError('Fatura bulunamadı.');
  if (v.kind === 'iade') throw new AppError('İade faturası için ödeme planı yapılmaz.'); if (!rows.length) throw new AppError('En az bir ödeme tarihi girin.'); if (rows.length > 60) throw new AppError('En fazla 60 taksit girilebilir.');
  for (const r of rows) { if (!/^\d{4}-\d{2}-\d{2}$/.test(r.dueOn) || r.dueOn < v.invoice_date) throw new AppError('Ödeme tarihleri fatura tarihinden önce olamaz.'); if (!(r.amount > 0)) throw new AppError('Her taksitin tutarı sıfırdan büyük olmalı.'); if (r.remindOn && r.remindOn > r.dueOn) throw new AppError('Hatırlatma tarihi ödeme tarihinden sonra olamaz.'); }
  const has = await t.one('select 1 from invoice_payment_plans where invoice_id=$1', [invoiceId]); if (has && reason.trim().length < 3) throw new AppError('Plan değişikliğinin nedenini yazın (ör. tedarikçiyle anlaşıldı).');
  const left = v.total - (await invoicePaid(t, invoiceId)), sum = rows.reduce((a, r) => a + Math.round(r.amount), 0);
  if (sum !== left) throw new AppError(`Taksitlerin toplamı ${L(sum)}; ${v.status === 'onaylandi' ? 'faturanın ödenmemiş kalanı' : 'fatura tutarı'} ${L(left)}. Tutarlar eşit olmalı.`);
  return writePlan(t, tenantId, invoiceId, v.supplier_id, [...rows].sort((a, b) => a.dueOn.localeCompare(b.dueOn)), reason.trim() || 'İlk plan', w.name);
}
/** Eşit taksit: kuruş farkı son taksite eklenir. */
export function evenPlan(total: number, n: number, first: string, everyDays: number): PlanRow[] {
  if (n < 1 || n > 60) throw new AppError('Taksit sayısı 1 ile 60 arasında olmalı.'); if (everyDays < 1 || everyDays > 365) throw new AppError('Taksit aralığı 1 ile 365 gün arasında olmalı.');
  const part = Math.floor(total / n); return Array.from({ length: n }, (_, k) => ({ dueOn: addDays(first, k * everyDays), amount: k === n - 1 ? total - part * (n - 1) : part }));
}
export const planHistory = (t: Tx, invoiceId: string) => t.q(`select p.*, coalesce((select json_agg(json_build_object('id',i.id,'seq',i.seq,'due_on',i.due_on,'amount',i.amount,'paid',i.paid,'cancelled',i.cancelled,'remind_on',i.remind_on) order by i.seq) from invoice_payment_installments i where i.plan_id=p.id),'[]') as rows from invoice_payment_plans p where p.invoice_id=$1 order by p.version desc`, [invoiceId]);

// ───────── Ödeme ─────────
export interface PaymentInput { supplierId: string; amount: number; method: string; methodNote?: string; day: string; note?: string; idem: string; installmentIds?: string[]; invoiceId?: string | null; mediaId?: string | null; branchId?: string | null; accountId?: string | null }
/** Gerçekleşmiş ödeme. İleri tarih kabul edilmez; aynı form iki kez gönderilirse ikinci kayıt oluşmaz. Önce seçilen taksitlere, kalanı vadesi en eski taksite dağıtılır; artan tutar avans olarak kalır. */
export async function recordPayment(t: Tx, tenantId: string, w: Who, i: PaymentInput) {
  const s = isUuid(i.supplierId) ? await t.one('select id, name from suppliers where id=$1', [i.supplierId]) : null; if (!s) throw new AppError('Tedarikçiyi seçin.');
  if (!(i.amount > 0)) throw new AppError('Ödeme tutarını yazın.'); if (!PAY_METHODS[i.method]) throw new AppError('Ödeme şeklini seçin.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.day) || i.day > today()) throw new AppError('Ödeme tarihi bugünden ileri olamaz. Yapılmamış ödeme kaydedilmez; planlanan ödemeler ödeme planında durur.');
  if (!/^[A-Za-z0-9_-]{12,80}$/.test(i.idem)) throw new AppError('Sayfayı yenileyip yeniden deneyin.');
  if (await t.one('select 1 from supplier_payments where idem=$1', [i.idem])) throw new AppError('Bu ödeme zaten kaydedildi. Aynı ödeme iki kez girilmez.');
  const amount = Math.round(i.amount), fe = await addEntry(t, tenantId, { kind: 'tedarikci', category: 'Tedarikçi ödemesi', amount, method: i.method, day: i.day, note: [i.methodNote, i.note].filter(Boolean).join(' – ').slice(0, 300), supplierId: s.id, branchId: i.branchId ?? null, mediaId: i.mediaId ?? null, accountId: i.accountId ?? null }, w.name);
  let pay: { id: string; no: number };
  try { await t.q('savepoint odeme'); pay = (await t.one('insert into supplier_payments(tenant_id,no,supplier_id,amount,method,method_note,day,note,media_id,finance_entry_id,idem,actor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id, no', [tenantId, await W.nextNo(t, tenantId, 'supplier_payments'), s.id, amount, i.method, (i.methodNote ?? '').slice(0, 120), i.day, (i.note ?? '').slice(0, 300), i.mediaId ?? null, fe, i.idem, w.name]))! as any; await t.q('release savepoint odeme'); }
  catch (x: any) { await t.q('rollback to savepoint odeme'); if (x?.code === '23505') throw new AppError('Bu ödeme zaten kaydedildi. Aynı ödeme iki kez girilmez.'); throw x; }
  await post(t, tenantId, { supplierId: s.id, kind: 'odeme', amount: -amount, day: i.day, refType: 'odeme', refId: pay.id, note: `${PAY_METHODS[i.method]}${i.methodNote ? ' – ' + i.methodNote : ''}`, actor: w.name });
  const open = await t.q(`select i.id, i.invoice_id, i.amount, i.paid from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where i.supplier_id=$1 and v.status='onaylandi' and not i.cancelled and i.paid<i.amount and ($2::uuid is null or i.invoice_id=$2::uuid) order by i.due_on, i.seq for update of i`, [s.id, isUuid(i.invoiceId) ? i.invoiceId : null]);
  const chosen = (i.installmentIds ?? []).filter((x) => isUuid(x)); if (chosen.some((x) => !open.some((o) => o.id === x))) throw new AppError('Seçilen taksit ödenmiş ya da bu tedarikçiye ait değil.');
  let left = amount; const used: { installment: string; amount: number }[] = [];
  for (const o of [...chosen.map((x) => open.find((y) => y.id === x)!), ...open.filter((y) => !chosen.includes(y.id))]) { if (left <= 0) break; const take = Math.min(left, o.amount - o.paid); if (take <= 0) continue; await t.q('update invoice_payment_installments set paid=paid+$2 where id=$1', [o.id, take]); await t.q('insert into payment_allocations(tenant_id,payment_id,invoice_id,installment_id,amount) values ($1,$2,$3,$4,$5)', [tenantId, pay.id, o.invoice_id, o.id, take]); left -= take; used.push({ installment: o.id, amount: take }); }
  return { id: pay.id, no: pay.no, allocated: amount - left, advance: left, balance: await balanceOf(t, s.id) };
}
/** Hatalı ödeme silinmez: iptal kaydı cari hesaba ters işlenir, taksit yeniden açılır, gelir-gider kaydı da iptal edilir. */
export async function voidPayment(t: Tx, tenantId: string, w: Who, id: string, note: string) {
  const p = isUuid(id) ? await t.one('select * from supplier_payments where id=$1 for update', [id]) : null; if (!p || p.void_at) throw new AppError('İptal edilecek ödeme bulunamadı.'); if (note.trim().length < 5) throw new AppError('İptal nedenini açıkça yazın.');
  await t.q('update supplier_payments set void_at=now(), void_by=$2, void_note=$3 where id=$1', [id, w.name, note.trim().slice(0, 300)]);
  await post(t, tenantId, { supplierId: p.supplier_id, kind: 'odeme_iptal', amount: p.amount, day: today(), refType: 'odeme', refId: id, note: `#${p.no} ödeme iptali: ${note.trim()}`, actor: w.name });
  for (const a of await t.q('select id, installment_id, amount from payment_allocations where payment_id=$1 and not void', [id])) { await t.q('update payment_allocations set void=true where id=$1', [a.id]); if (a.installment_id) await t.q('update invoice_payment_installments set paid=greatest(0,paid-$2) where id=$1', [a.installment_id, a.amount]); }
  if (p.finance_entry_id) await voidEntry(t, p.finance_entry_id, `Tedarikçi ödemesi #${p.no} iptal: ${note.trim()}`.slice(0, 300), w.name).catch(() => undefined);
}

// ───────── Tedarikçiye iade ─────────
/** İade: ürün depodan ayrı hareketle çıkar; alacak tutarı yazılırsa cari hesapta borcu düşürür. */
export async function supplierReturn(t: Tx, tenantId: string, w: Who, i: { supplierId: string; warehouseId: string; productId: string; variantId?: string | null; qty: number; unit?: string; credit: number; note: string }) {
  if (!isUuid(i.supplierId) || !(await t.one('select 1 from suppliers where id=$1', [i.supplierId]))) throw new AppError('Tedarikçiyi seçin.'); if (i.credit < 0) throw new AppError('Alacak tutarı eksi olamaz.'); if (i.note.trim().length < 3) throw new AppError('İade nedenini yazın.');
  await W.issueGoods(t, tenantId, w, { warehouseId: i.warehouseId, productId: i.productId, variantId: i.variantId, qty: i.qty, unit: i.unit, reason: 'tedarikci_iade', note: i.note });
  const r = (await t.one('insert into supplier_returns(tenant_id,supplier_id,warehouse_id,product_id,variant_id,qty,credit,note,actor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [tenantId, i.supplierId, i.warehouseId, i.productId, i.variantId ?? null, i.qty, Math.round(i.credit), i.note.trim().slice(0, 300), w.name]))!;
  if (i.credit > 0) await post(t, tenantId, { supplierId: i.supplierId, kind: 'iade', amount: -Math.round(i.credit), day: today(), refType: 'iade', refId: r.id, note: i.note.trim(), actor: w.name });
  return r.id as string;
}

// ───────── Ödeme takvimi, hatırlatma ve nakit akışı ─────────
export async function calendar(t: Tx, from: string, to: string, now = new Date()) {
  const set = await settings(t), r = await t.q(`select i.*, v.invoice_no, v.no as inv_no, s.name as supplier, s.iban, s.bank from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id join suppliers s on s.id=i.supplier_id where v.status='onaylandi' and not i.cancelled and i.due_on between $1 and $2 order by i.due_on, s.name`, [from, to]);
  return r.map((i): Record<string, any> => ({ ...i, left: i.amount - i.paid, status: instStatus(i, now, set.soon_days) }));
}
export async function overdue(t: Tx, now = new Date()) { return t.q(`select i.*, i.amount-i.paid as left, v.invoice_no, s.name as supplier from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id join suppliers s on s.id=i.supplier_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on<$1 order by i.due_on`, [today(now)]); }
/** Hatırlatma: işletmenin seçtiği gün (yoksa vadeden "remind_days" gün önce) bir kez; gecikmede ilk gün ve sonra haftada bir. */
export async function scanPayments(t: Tx, tenantId: string, now = new Date()) {
  const set = await settings(t), d = today(now); let n = 0;
  const open = await t.q(`select i.*, i.amount-i.paid as left, v.invoice_no, s.name as supplier from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id join suppliers s on s.id=i.supplier_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on <= $1::date + 30`, [d]);
  for (const i of open) {
    const when = i.due_on === d ? 'Bugün' : i.due_on === addDays(d, 1) ? 'Yarın' : `${D(i.due_on)} tarihinde`;
    if (i.due_on >= d && (i.remind_on ?? addDays(i.due_on, -set.remind_days)) <= d && (await t.one(`insert into payment_reminders(tenant_id,installment_id,kind,day) values ($1,$2,'yaklasan',$3) on conflict do nothing returning id`, [tenantId, i.id, i.due_on]))) {
      n++; await emitBusiness(t, tenantId, { type: 'tedarik_odeme', key: `odeme:${i.id}`, title: 'Ödeme hatırlatması', body: `Hatırlatma: ${when} ${i.supplier} firmasına ${L(i.left)} ödeme yapılması gerekiyor (fatura ${i.invoice_no}).`, safe: `${when} bir tedarikçi ödemeniz var.`, link: '/panel/tedarik/takvim' });
    }
    const late = Math.round((Date.parse(d) - Date.parse(i.due_on)) / 864e5);
    if (late >= 1 && (late - 1) % 7 === 0 && (await t.one(`insert into payment_reminders(tenant_id,installment_id,kind,day) values ($1,$2,'gecikti',$3) on conflict do nothing returning id`, [tenantId, i.id, d]))) {
      n++; await emitBusiness(t, tenantId, { type: 'tedarik_odeme', key: `gecikti:${i.id}:${d}`, title: 'Vadesi geçen ödeme', body: `${i.supplier} firmasına ${D(i.due_on)} tarihinde yapılması gereken ${L(i.left)} ödeme ${late} gündür gecikmede (fatura ${i.invoice_no}).`, safe: 'Vadesi geçen bir tedarikçi ödemeniz var.', link: '/panel/tedarik/takvim' });
    }
  }
  for (const g of await t.q(`select g.id, g.no, s.name from goods_receipts g left join suppliers s on s.id=g.supplier_id where g.status='bekliyor' and g.created_at < $1::timestamptz - interval '20 hours'`, [now]))
    if (await emitBusiness(t, tenantId, { type: 'tedarik_onay', key: `mk-bekliyor:${g.id}:${d}`, title: 'Bekleyen mal kabul', body: `${g.name ?? 'Tedarikçi'} teslimatı (#${g.no}) hâlâ onay bekliyor; ürünler onaylanana kadar stokta görünmez.`, safe: 'Onay bekleyen bir mal kabul var.', link: `/panel/tedarik/mal-kabul/${g.id}` })) n++;
  return n;
}
/** Nakit akışı tahmini. Planlanan ödemeler ve beklenen tahsilatlar tahmindir; gerçekleşmiş bakiye yalnızca kasa sayımından bilinir. Banka bağlantısı yoktur, banka bakiyesi gösterilmez. */
export async function cashFlow(t: Tx, branchId: string | null, now = new Date()) {
  const d = today(now), end = addDays(d, 30);
  const inst = await t.q(`select i.due_on, (i.amount-i.paid)::float8 as left, s.name from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id join suppliers s on s.id=i.supplier_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on <= $1`, [end]);
  const plan = await t.q(`select * from cash_plan_items where not done and due_on <= $1 order by due_on`, [end]);
  const orders = (await t.one(`select coalesce(sum(total-paid_amount),0)::float8 as n, count(*)::int as c from orders where status not in ('iptal','tamamlandi') and pay_status in ('bekliyor','kismi') and ($1::uuid is null or branch_id=$1::uuid)`, [branchId]))!;
  const win = (n: number) => { const to = addDays(d, n), out = inst.filter((i) => i.due_on >= d && i.due_on <= to).reduce((a, i) => a + i.left, 0), exp = plan.filter((p) => p.kind === 'gider' && p.due_on >= d && p.due_on <= to).reduce((a, p) => a + p.amount, 0), inc = plan.filter((p) => p.kind === 'tahsilat' && p.due_on >= d && p.due_on <= to).reduce((a, p) => a + p.amount, 0); return { days: n, supplier: out, expenses: exp, planned_in: inc, open_orders: orders.n, net: inc + orders.n - out - exp }; };
  const late = inst.filter((i) => i.due_on < d).reduce((a, i) => a + i.left, 0), k = await cash(t, branchId);
  const series = Array.from({ length: 31 }, (_, j) => { const day = addDays(d, j); return { day, out: inst.filter((i) => i.due_on === day).reduce((a, i) => a + i.left, 0) + plan.filter((p) => p.kind === 'gider' && p.due_on === day).reduce((a, p) => a + p.amount, 0), in: plan.filter((p) => p.kind === 'tahsilat' && p.due_on === day).reduce((a, p) => a + p.amount, 0) }; });
  return { windows: [7, 15, 30].map(win), late, cash: k.expected, cashCounted: !!k.last, bank: null as number | null, plan, openOrders: orders, series };
}
export async function addPlanItem(t: Tx, tenantId: string, w: Who, i: { kind: string; title: string; amount: number; dueOn: string }) {
  if (!['tahsilat', 'gider'].includes(i.kind)) throw new AppError('Türü seçin.'); if (i.title.trim().length < 2) throw new AppError('Açıklama yazın.'); if (!(i.amount > 0)) throw new AppError('Tutarı yazın.'); if (!/^\d{4}-\d{2}-\d{2}$/.test(i.dueOn)) throw new AppError('Tarihi seçin.');
  await t.q('insert into cash_plan_items(tenant_id,kind,title,amount,due_on,actor) values ($1,$2,$3,$4,$5,$6)', [tenantId, i.kind, i.title.trim().slice(0, 80), Math.round(i.amount), i.dueOn, w.name]);
}

// ───────── Fiyat karşılaştırma ve satın alma önerisi ─────────
/** Aynı ürünün tedarikçilerdeki son ve önceki fiyatı, teslim süresi, teslimat sorunu oranı ve ek maliyet payı. En ucuz olan kendiliğinden "en iyi" sayılmaz. */
export async function priceCompare(t: Tx, productId?: string | null) {
  const rows = await t.q(`with h as (select supplier_id, product_id, unit_price, day, row_number() over (partition by supplier_id, product_id order by day desc, id desc) as rn from supplier_price_history where ($1::uuid is null or product_id=$1::uuid))
    select p.id as product_id, p.name as product, p.unit, p.unit_label, s.id as supplier_id, s.name as supplier, s.rating, s.terms_days, s.active, a.unit_price as last, a.day as last_on, b.unit_price as prev,
      (select avg(extract(epoch from (g.approved_at - coalesce(o.sent_at,o.created_at)))/86400)::float8 from goods_receipts g join purchase_orders o on o.id=g.purchase_id where o.supplier_id=s.id and g.status='onaylandi') as lead,
      coalesce(sp.lead_days, s.lead_days) as lead_set, (select count(*) filter (where issues<>'')::float8 / nullif(count(*),0) from goods_receipts g where g.supplier_id=s.id and g.purchase_id is not null and g.status<>'bekliyor') as issue_rate,
      (select sum(i.net) filter (where i.product_id is null)::float8 / nullif(sum(i.net),0) from purchase_invoice_items i join purchase_invoices v on v.id=i.invoice_id where v.supplier_id=s.id and v.status='onaylandi') as extra_share,
      (select count(*)::int from supplier_price_history x where x.supplier_id=s.id and x.product_id=p.id) as n
    from h a join products p on p.id=a.product_id join suppliers s on s.id=a.supplier_id left join h b on b.supplier_id=a.supplier_id and b.product_id=a.product_id and b.rn=2 left join supplier_products sp on sp.supplier_id=s.id and sp.product_id=p.id
    where a.rn=1 order by p.name, a.unit_price`, [isUuid(productId) ? productId : null]);
  const by = new Map<string, any[]>(); for (const r of rows) (by.get(r.product_id) ?? by.set(r.product_id, []).get(r.product_id)!).push(<Record<string, any>>{ ...r, change: r.prev ? (r.last - r.prev) / r.prev : null, effective: Math.round(r.last * (1 + (r.extra_share ?? 0))) });
  return [...by.values()].map((list) => { const min = Math.min(...list.map((x) => x.effective)), maxLead = Math.max(1, ...list.map((x) => x.lead ?? x.lead_set ?? 1));
    for (const x of list) { x.score = Math.round(100 * (0.5 * (min / Math.max(1, x.effective)) + 0.3 * (1 - (x.issue_rate ?? 0)) + 0.1 * (x.rating ? x.rating / 5 : 0.6) + 0.1 * (1 - ((x.lead ?? x.lead_set ?? maxLead) / maxLead) * 0.5))); }
    return { product: list[0].product, productId: list[0].product_id, unit: list[0].unit, unitLabel: list[0].unit_label, suppliers: list.sort((a, b) => b.score - a.score), cheapest: list.reduce((a, b) => (b.effective < a.effective ? b : a)).supplier_id }; });
}
/** Satın alma önerisi: satış hızına göre gereken miktar ve en düşük stok seviyesinin altına inen malzemeler. Öneridir; sipariş işletme onayıyla oluşur. */
export async function suggestions(t: Tx, now = new Date()) {
  const dem = (await productDemand(t, null, now)).filter((r) => r.order > 0).map((r) => ({ id: r.id, name: r.name, unit: r.unit, unitLabel: r.unitLabel, stock: r.stock, need: r.order, why: `Satış hızına göre ${fmtQty(r.order, r.unit, r.unitLabel)} gerekiyor` }));
  const low = await t.q(`select p.id, p.name, p.unit, p.unit_label, sum(l.min_qty)::float8 as min, coalesce(sum(l.max_qty),0)::float8 as max, coalesce((select sum(s.sellable) from stock_status s where s.product_id=p.id),0)::float8 as stock,
      coalesce((select sum(i.qty-i.received) from purchase_order_items i join purchase_orders o on o.id=i.purchase_id where i.product_id=p.id and o.status in ('onay_bekliyor','onaylandi','siparis_verildi','hazirlaniyor','kismi')),0)::float8 as open
    from warehouse_levels l join products p on p.id=l.product_id where p.status<>'archived' group by p.id having coalesce((select sum(s.sellable) from stock_status s where s.product_id=p.id),0) < sum(l.min_qty)`);
  const out = new Map<string, any>(dem.map((d) => [d.id, d]));
  for (const l of low) { const need = Math.max(0, (l.max > l.min ? l.max : l.min * 2) - l.stock - l.open); if (need > 0 && !out.has(l.id)) out.set(l.id, { id: l.id, name: l.name, unit: l.unit, unitLabel: l.unit_label, stock: l.stock, need: Math.round(need * 1000) / 1000, why: `Stok en düşük seviyenin (${fmtQty(l.min, l.unit, l.unit_label)}) altında${l.open ? `, ${fmtQty(l.open, l.unit, l.unit_label)} siparişte` : ''}` }); }
  const cmp = new Map((await priceCompare(t)).map((c) => [c.productId, c]));
  const linked = await t.q(`select sp.product_id, s.id, s.name from supplier_products sp join suppliers s on s.id=sp.supplier_id where sp.active and s.active`);
  return [...out.values()].map((x) => { const c = cmp.get(x.id), best = c?.suppliers.find((s: any) => s.active), fall = linked.find((l) => l.product_id === x.id);
    return { ...x, supplierId: best?.supplier_id ?? fall?.id ?? null, supplier: best?.supplier ?? fall?.name ?? null, price: best?.last ?? null, reason: best ? `${best.supplier}: son fiyat ${L(best.last)}${c!.suppliers.length > 1 ? `, ${c!.suppliers.length} tedarikçi arasında puanı en yüksek (fiyat, teslimat sorunu, teslim süresi ve değerlendirme birlikte)` : ''}` : fall ? `${fall.name} bu ürünü veriyor; fiyat geçmişi yok` : 'Bu ürün için kayıtlı tedarikçi yok' }; });
}

// ───────── Raporlar ─────────
export async function reports(t: Tx, from: string, to: string) {
  const [bySupplier, invoices, payments, byProduct, monthly] = await Promise.all([
    t.q(`select s.id, s.name, coalesce(sum(v.total) filter (where v.kind<>'iade'),0)::float8 as bought, count(v.id) filter (where v.kind<>'iade')::int as n, coalesce((select sum(amount) from supplier_account_transactions x where x.supplier_id=s.id),0)::float8 as balance,
      (select avg(greatest(0, p.day - i.due_on))::float8 from payment_allocations a join supplier_payments p on p.id=a.payment_id join invoice_payment_installments i on i.id=a.installment_id where p.supplier_id=s.id and not a.void) as late_days
      from suppliers s left join purchase_invoices v on v.supplier_id=s.id and v.status='onaylandi' and v.invoice_date between $1 and $2 group by s.id order by bought desc, s.name`, [from, to]),
    t.one(`select coalesce(sum(total) filter (where kind<>'iade'),0)::float8 as total, coalesce(sum(tax) filter (where kind<>'iade'),0)::float8 as tax, coalesce(sum(discount),0)::float8 as discount, count(*)::int as n,
      count(*) filter (where id in (select invoice_id from invoice_payment_installments group by 1 having bool_and(paid>=amount or cancelled)))::int as paid, count(*) filter (where id in (select invoice_id from invoice_payment_installments where not cancelled and paid<amount and due_on<$3))::int as late
      from purchase_invoices where status='onaylandi' and invoice_date between $1 and $2`, [from, to, today()]),
    t.q(`select p.day, s.name, p.amount::float8 as amount, p.method, p.no, p.void_at from supplier_payments p join suppliers s on s.id=p.supplier_id where p.day between $1 and $2 order by p.day desc, p.no desc`, [from, to]),
    t.q(`select p.id, p.name, p.unit, p.unit_label, sum(m.delta)::float8 as qty, sum(m.delta*coalesce(m.unit_cost,0)/(case p.unit when 'gram' then 100 when 'ml' then 100 else 1 end))::float8 as cost, (select unit_price from supplier_price_history h where h.product_id=p.id order by day desc, id desc limit 1) as last_price
      from stock_movements m join products p on p.id=m.product_id where m.kind='giris' and m.day between $1 and $2 group by p.id order by cost desc nulls last`, [from, to]),
    t.q(`select to_char(invoice_date,'YYYY-MM') as month, sum(total) filter (where kind<>'iade')::float8 as total, sum(tax) filter (where kind<>'iade')::float8 as tax from purchase_invoices where status='onaylandi' and invoice_date between $1 and $2 group by 1 order by 1`, [from, to]),
  ]);
  const inst = await t.q(`select i.due_on, (i.amount-i.paid)::float8 as left from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount`), d = today();
  return { bySupplier, invoices, payments, byProduct, monthly, future: inst.filter((i) => i.due_on >= d).reduce((a, i) => a + i.left, 0), late: inst.filter((i) => i.due_on < d).reduce((a, i) => a + i.left, 0), debt: bySupplier.reduce((a, s) => a + s.balance, 0) };
}
/** Ürün bazında alış fiyatı geçmişi. */
export const priceHistory = (t: Tx, productId: string) => t.q(`select h.day, h.unit_price, h.source, s.name as supplier from supplier_price_history h join suppliers s on s.id=h.supplier_id where h.product_id=$1 order by h.day, h.id`, [productId]);

// ───────── Genel bakış ─────────
export async function overview(t: Tx, now = new Date()) {
  const d = today(now), set = await settings(t);
  const r = (await t.one<Record<string, any>>(`select (select coalesce(sum(amount),0) from supplier_account_transactions)::float8 as debt,
    (select coalesce(sum(i.amount-i.paid),0) from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on<$1)::float8 as late,
    (select coalesce(sum(i.amount-i.paid),0) from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on between $1 and $1::date + 7)::float8 as week,
    (select count(*)::int from goods_receipts where status='bekliyor') as receipts, (select count(*)::int from purchase_orders where status='onay_bekliyor') as approvals, (select count(*)::int from purchase_invoices where status='taslak') as drafts,
    (select count(*)::int from purchase_invoices where status='taslak' and match_status='fark_var') as diffs, (select count(*)::int from purchase_orders where status in ('siparis_verildi','hazirlaniyor','kismi')) as open_po,
    (select count(*)::int from purchase_orders where status in ('fatura_bekleniyor','teslim_alindi')) as await_invoice`, [d]))!;
  return { ...(r as { debt: number; late: number; week: number; receipts: number; approvals: number; drafts: number; diffs: number; open_po: number; await_invoice: number }), soon: (await calendar(t, d, addDays(d, set.soon_days), now)).filter((i) => i.left > 0) };
}
export { UNITS };
