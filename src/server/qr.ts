// QR ve barkod. Kodda yalnızca tahmin edilemeyen anahtar bulunur; açan kişinin yetkisi her okutmada sunucuda denetlenir.
import { randomBytes } from 'node:crypto';
import { AppError, isUuid, withPlatform, type Tx } from './db';
import * as W from './warehouse';

export const INTERNAL: Record<string, string> = { urun: 'Ürün (depo)', depo: 'Depo', raf: 'Raf veya konum', parti: 'Parti / lot' };
export const PUBLIC: Record<string, string> = { magaza: 'Mağaza', vitrin: 'Ürün sayfası', kampanya: 'Kampanya', menu: 'Menü', sube: 'Şube', tanitim: 'İşletme tanıtımı' };
export const QR_KINDS = { ...INTERNAL, ...PUBLIC };
export const isInternal = (k: string) => k in INTERNAL;
const TARGET: Record<string, string | null> = { urun: `select name from products where id=$1 and kind<>'menu'`, vitrin: `select name from products where id=$1 and status='active'`, depo: 'select name from warehouses where id=$1', raf: `select w.name || ' / ' || coalesce(nullif(l.name,''), l.code) as name from warehouse_locations l join warehouses w on w.id=l.warehouse_id where l.id=$1`,
  parti: `select p.name || coalesce(' · ' || nullif(b.lot,''), '') as name from stock_batches b join products p on p.id=b.product_id where b.id=$1`, kampanya: 'select name from campaigns where id=$1', sube: 'select name from branches where id=$1 and active', magaza: null, menu: null, tanitim: null };
export const newToken = () => randomBytes(18).toString('base64url');

/** Kayıt başına tek etkin kod. Yeniden üretilen kod eskisini geçersiz kılar. */
export async function ensureQr(t: Tx, tenantId: string, actor: string, kind: string, targetId: string | null, o: { label?: string; renew?: boolean } = {}) {
  if (!(kind in QR_KINDS)) throw new AppError('Kod türünü seçin.');
  const q = TARGET[kind]; let name = o.label?.trim() || PUBLIC[kind] || '';
  if (q) { const r = isUuid(targetId) ? await t.one(q, [targetId]) : null; if (!r) throw new AppError('Kodun bağlanacağı kayıt bulunamadı.'); name = o.label?.trim() || r.name; } else targetId = null;
  const old = await t.one('select id, token from qr_codes where kind=$1 and target_id is not distinct from $2::uuid and active', [kind, targetId]);
  if (old && !o.renew) return old.token as string;
  if (old) await t.q('update qr_codes set active=false where id=$1', [old.id]);
  const token = newToken(); await t.q('insert into qr_codes(tenant_id,token,kind,target_id,label,created_by) values ($1,$2,$3,$4,$5,$6)', [tenantId, token, kind, targetId, name.slice(0, 80), actor]); return token;
}
export async function revokeQr(t: Tx, id: string) { if (!isUuid(id) || !(await t.one('update qr_codes set active=false where id=$1 and active returning id', [id]))) throw new AppError('Kod bulunamadı.'); }
/** Herkese açık çözümleme: yalnızca etkin kodun işletmesini ve türünü verir; okutma sayısını artırır. */
export async function resolveToken(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  return withPlatform((t) => t.one<{ tenant_id: string; kind: string; target_id: string | null; slug: string; status: string }>(`update qr_codes q set scans=scans+1 from tenants n where q.token=$1 and q.active and n.id=q.tenant_id returning q.tenant_id, q.kind, q.target_id, n.slug, n.status`, [token])).then((r) => r ?? null);
}
/** Müşteri kodunun açacağı mağaza adresi. */
export async function publicPath(t: Tx, slug: string, kind: string, targetId: string | null) {
  const base = `/magaza/${slug}`;
  if (kind === 'vitrin') { const p = await t.one(`select slug from products where id=$1 and status='active'`, [targetId]); return p ? `${base}/urun/${p.slug}` : base; }
  if (kind === 'kampanya') return (await t.one('select 1 from campaigns where id=$1', [targetId])) ? `${base}/kampanya/${targetId}` : base;
  if (kind === 'menu') return `${base}/urunler`;
  return base;
}
/** Okutulan metin: QR adresi, QR anahtarı ya da barkod. RLS altında çalışır; başka işletmenin kodu bulunmaz. */
export async function lookup(t: Tx, raw: string) {
  const v = raw.trim(), m = v.match(/\/q\/([A-Za-z0-9_-]{16,64})/), token = m ? m[1] : /^[A-Za-z0-9_-]{16,64}$/.test(v) && !/^\d+$/.test(v) ? v : null;
  if (token) { const q = await t.one('select kind, target_id, active from qr_codes where token=$1', [token]); if (!q) return { found: false as const, why: 'Bu kod bu işletmeye ait değil veya tanımlı değil.' }; if (!q.active) return { found: false as const, why: 'Bu kod iptal edilmiş; yeni etiket basın.' }; return { found: true as const, kind: q.kind as string, id: q.target_id as string | null, token }; }
  if (!/^[0-9A-Za-z-]{4,40}$/.test(v)) return { found: false as const, why: 'Okunan değer tanınmadı.' };
  const p = await t.one(`select p.id from products p where p.barcode=$1 and p.status<>'archived' union all select b.product_id from barcode_records b where b.code=$1 limit 1`, [v]);
  return p ? { found: true as const, kind: 'urun', id: p.id as string, token: null } : { found: false as const, why: `${v} barkodlu ürün bulunamadı. Ürüne barkod ekleyebilirsiniz.` };
}
export async function addBarcode(t: Tx, tenantId: string, productId: string, code: string, note = '') {
  const c = code.trim(); if (!/^[0-9A-Za-z-]{4,40}$/.test(c)) throw new AppError('Barkod 4-40 karakter, harf ve rakam olmalı.');
  if (!isUuid(productId) || !(await t.one('select 1 from products where id=$1', [productId]))) throw new AppError('Ürün bulunamadı.');
  if (await t.one('select 1 from products where barcode=$1 and id<>$2 union all select 1 from barcode_records where code=$1', [c, productId])) throw new AppError('Bu barkod başka bir ürüne tanımlı.');
  await t.q('insert into barcode_records(tenant_id,code,product_id,note) values ($1,$2,$3,$4)', [tenantId, c, productId, note.slice(0, 80)]);
}
/** Depo içi kodun açtığı bilgi. Alış fiyatı yalnızca maliyet yetkisi olana verilir. */
export async function internalInfo(t: Tx, kind: string, id: string | null, w: W.Who, canCost: boolean) {
  const hs = await W.userWarehouses(t, w), ids = hs.map((h) => h.id);
  if (kind === 'urun' || kind === 'parti') {
    const b = kind === 'parti' ? await t.one('select b.*, s.name as supplier from stock_batches b left join suppliers s on s.id=b.supplier_id where b.id=$1', [id]) : null, pid = b?.product_id ?? id;
    const p = isUuid(pid) ? await t.one(`select p.id, p.name, p.slug, p.barcode, p.unit, p.unit_label, coalesce(p.sale_price,p.price) as price, p.cost, p.track_stock, (select media_id from product_images i where i.product_id=p.id order by position, id limit 1) as photo,
      (select string_agg(code, ', ') from barcode_records r where r.product_id=p.id) as codes from products p where p.id=$1`, [pid]) : null;
    if (!p) return null;
    const [stock, lots, moves, sold, sups] = await Promise.all([
      t.q('select s.warehouse_id, w.name, s.on_hand::float8 as on_hand, s.reserved::float8 as reserved, s.sellable::float8 as sellable, s.expired::float8 as expired from stock_status s join warehouses w on w.id=s.warehouse_id where s.product_id=$1 and s.warehouse_id=any($2::uuid[]) order by w.name', [p.id, ids]),
      t.q(`select b.id, b.lot, b.expires_on, b.unit_cost, i.qty::float8 as qty, w.name as warehouse, s.name as supplier from warehouse_inventory i join stock_batches b on b.id=i.batch_id join warehouses w on w.id=i.warehouse_id left join suppliers s on s.id=b.supplier_id where i.product_id=$1 and i.qty>0 and i.warehouse_id=any($2::uuid[]) order by b.expires_on nulls last`, [p.id, ids]),
      t.q(`select m.created_at, m.kind, m.delta::float8 as delta, m.reason, m.actor, w.name as warehouse from stock_movements m join warehouses w on w.id=m.warehouse_id where m.product_id=$1 and m.warehouse_id=any($2::uuid[]) order by m.id desc limit 8`, [p.id, ids]),
      t.one(`select coalesce(-sum(delta) filter (where kind='siparis'),0)::float8 as qty from stock_movements where product_id=$1 and created_at > now() - interval '30 days'`, [p.id]),
      t.q(`select s.id, s.name, sp.last_price, sp.code from supplier_products sp join suppliers s on s.id=sp.supplier_id where sp.product_id=$1 and sp.active order by sp.last_on desc nulls last`, [p.id]),
    ]);
    if (!canCost) { p.cost = null; for (const l of lots) l.unit_cost = null; for (const s of sups) s.last_price = null; }
    return { kind, product: p, batch: b ? { ...b, unit_cost: canCost ? b.unit_cost : null } : null, stock, lots: b ? lots.filter((l) => l.id === b.id) : lots, moves, sold30: sold!.qty, suppliers: sups, warehouses: hs.filter((h) => h.active) };
  }
  if (kind === 'depo' || kind === 'raf') {
    const loc = kind === 'raf' ? await t.one('select l.*, w.name as warehouse from warehouse_locations l join warehouses w on w.id=l.warehouse_id where l.id=$1', [id]) : null, wid = loc?.warehouse_id ?? id;
    if (!wid || !ids.includes(wid)) return { kind, denied: true as const };
    const wh = hs.find((h) => h.id === wid)!;
    const items = await t.q(`select p.id, p.name, p.unit, p.unit_label, s.on_hand::float8 as on_hand, s.sellable::float8 as sellable, l.min_qty::float8 as min from stock_status s join products p on p.id=s.product_id left join warehouse_levels l on l.warehouse_id=s.warehouse_id and l.product_id=s.product_id and l.variant_id is not distinct from s.variant_id
      where s.warehouse_id=$1 and ($2::uuid is null or l.location_id=$2::uuid) and (s.on_hand>0 or l.min_qty>0) order by p.name limit 300`, [wid, loc?.id ?? null]);
    return { kind, warehouse: wh, location: loc, items };
  }
  return null;
}
