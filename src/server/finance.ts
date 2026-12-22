// Gelir, gider, kasa ve para hesapları. Ayrı tutulan şeyler: sipariş tahsilatı (ödeme defterinden okunur, elle girilmez), elle girilen gelir/gider,
// finansman (sermaye, borç alma: gelir sayılmaz), hesaplar arası aktarım (gelir/gider sayılmaz), ödenecek gider (gerçekleşmiş sayılmaz), kasa sayımı.
import { AppError, isUuid, type Tx } from './db';
import { addDays, today } from '@/lib/domain';
import { emitBusiness } from './notify';

export const GROUPS: Record<'gider' | 'gelir', [string, string[]][]> = {
  gider: [
    ['Sabit giderler', ['Kira', 'Elektrik', 'Su', 'Doğal gaz', 'İnternet', 'Telefon', 'Aidat']],
    ['Personel giderleri', ['Maaş', 'Personel yemek gideri', 'Sigorta ve personel yan giderleri', 'Diğer personel ödemeleri']],
    ['İşletme giderleri', ['Yakıt', 'Nakliye', 'Temizlik', 'Ambalaj', 'Bakım ve onarım', 'Reklam', 'Pazarlama', 'Kargo', 'Banka ve hizmet masrafları']],
    ['Ürün ve malzeme giderleri', ['Et ve tavuk alışları', 'Sebze ve meyve alışları', 'İçecek alışları', 'Süt ve süt ürünleri', 'Un ve bakliyat', 'Ambalaj malzemeleri', 'Diğer hammadde alışları']],
    ['Diğer', ['Vergi ve harçlar', 'Sigorta', 'Diğer harcamalar']],
  ],
  gelir: [['Gelirler', ['Diğer ürün satışları', 'Hizmet geliri', 'Ek satış', 'Diğer tahsilatlar', 'Diğer gelirler']]],
};
export const FINANCING = ['Sermaye girişi', 'Borç alma (kredi, ortak)', 'Diğer finansman'];
/** Tedarikçi faturasıyla zaten borçlanılan alışlar. Bunlar elle gider girilirse uyarılır: ödeme tedarikçi ödemesinden yapılmalı. */
export const MATERIAL = new Set(GROUPS.gider[3][1]);
export const CATS: Record<string, string[]> = { gider: GROUPS.gider.flatMap(([, c]) => c), gelir: GROUPS.gelir[0][1], finansman: FINANCING };
export const METHOD: Record<string, string> = { nakit: 'Nakit', banka: 'Banka / EFT', kart: 'Kart', diger: 'Diğer' };
export const ACCOUNT_KIND: Record<string, string> = { nakit: 'Nakit kasa', banka: 'Banka hesabı', pos: 'Fiziksel POS', online: 'Online kart tahsilatları', diger: 'Diğer ödeme kanalı' };
export const ACCOUNT_HINT: Record<string, string> = { nakit: 'Kasadaki nakit. Kasa sayımıyla doğrulanır.', banka: 'Banka bağlantısı yoktur; bakiye girdiğiniz açılış ve kayıtlardan hesaplanır.', pos: 'POS ile alınan, bankaya geçmeyi bekleyen tutar. Banka hesabınıza geçince "Aktarım" kaydedin.', online: 'Ödeme kuruluşunda bekleyen tutar. Hesabınıza aktarılınca komisyonuyla birlikte aktarım kaydedin.', diger: 'Yemek kartı, çek gibi diğer kanallar.' };
const METHOD_ACCOUNT = (m: string, incoming: boolean) => (m === 'nakit' ? 'nakit' : m === 'kart' ? (incoming ? 'pos' : 'banka') : m === 'diger' ? 'diger' : 'banka');
const ACC_METHOD: Record<string, string> = { nakit: 'nakit', banka: 'banka', pos: 'kart', online: 'kart', diger: 'diger' };

// ───────── Para hesapları ─────────
const DEFAULTS: [string, string, number][] = [['nakit', 'Nakit kasa', 1], ['banka', 'Banka hesabım', 2], ['pos', 'Fiziksel POS', 3], ['online', 'Online kart tahsilatları', 4]];
export async function ensureAccounts(t: Tx, tenantId: string) {
  if ((await t.one('select count(*)::int n from money_accounts'))!.n) return;
  for (const [k, n, p] of DEFAULTS) await t.q('insert into money_accounts(tenant_id,kind,name,position) values ($1,$2,$3,$4)', [tenantId, k, n, p]);
}
const DEF = `def as (select kind, (array_agg(id order by position, created_at))[1] as id from money_accounts where active group by kind)`;
const PAYKIND = `case when x.method in ('nakit','kapida_nakit','isletmede_nakit','masada_nakit') then 'nakit' when x.method in ('kart','kapida_kart','isletmede_kart','masada_kart') then 'pos' when x.method in ('online','saglayici') then 'online' when x.method='diger' then 'diger' else 'banka' end`;
/** Her para hareketi tek satır: hesabı, günü, zamanı, işaretli tutarı. Sipariş tahsilatı kendi kanalına (nakit, POS, online, banka) yazılır; online tutar bankaya değil ödeme kuruluşu hesabına. */
const MOVES = `${DEF}, mv as (
  select coalesce(f.account_id, (select id from def where kind = case f.method when 'nakit' then 'nakit' when 'kart' then case when f.kind in ('gelir','finansman') then 'pos' else 'banka' end when 'diger' then 'diger' else 'banka' end)) as acc, f.day, greatest(f.created_at, f.day::timestamp at time zone 'Europe/Istanbul') as at, case when f.kind in ('gelir','finansman') then f.amount else -f.amount end as amt from finance_entries f where f.void_at is null
  union all select (select id from def where kind = ${PAYKIND}), (x.created_at at time zone 'Europe/Istanbul')::date, x.created_at, case x.kind when 'tahsilat' then x.amount else -x.amount end from payment_transactions x where x.kind in ('tahsilat','iade')
  union all select m.from_account, m.day, m.created_at, -m.amount from money_transfers m where m.void_at is null
  union all select m.to_account, m.day, m.created_at, m.amount - m.fee from money_transfers m where m.void_at is null)`;
/** Bakiye: nakit kasada son sayım + sonraki hareketler; diğer hesaplarda açılış bakiyesi + açılış gününden sonraki hareketler. Açılış girilmemişse bakiye bilinmez (null). */
export async function accounts(t: Tx, tenantId: string) {
  await ensureAccounts(t, tenantId);
  const rows = await t.q(`with ${MOVES.slice(0)} , cc as (select distinct on (account_id) account_id, counted, expected, created_at, actor from cash_counts where account_id is not null order by account_id, id desc)
    select a.*, cc.counted as last_count, cc.expected as last_expected, cc.created_at as last_count_at, cc.actor as last_count_by,
      case when cc.account_id is not null then cc.counted + coalesce((select sum(amt) from mv where mv.acc=a.id and mv.at > cc.created_at),0)
           when a.opening is not null then a.opening + coalesce((select sum(amt) from mv where mv.acc=a.id and mv.day >= a.opening_on),0) end::float8 as balance,
      coalesce((select sum(amt) from mv where mv.acc=a.id and mv.day = $1::date),0)::float8 as today
    from money_accounts a left join cc on cc.account_id=a.id order by a.active desc, a.position, a.created_at`, [today()]);
  return rows as (Record<string, any> & { id: string; kind: string; name: string; balance: number | null; active: boolean })[];
}
const accOf = async (t: Tx, id: unknown) => { if (!isUuid(id)) return null; return (await t.one('select * from money_accounts where id=$1 and active', [id])) ?? null; };
export async function saveAccount(t: Tx, tenantId: string, i: { id?: string | null; kind: string; name: string; bankAccountId?: string | null }) {
  const name = i.name.trim().replace(/\s+/g, ' '); if (name.length < 2) throw new AppError('Hesaba bir ad verin, ör. Ziraat işletme hesabı.');
  const bank = isUuid(i.bankAccountId) && (await t.one('select 1 from bank_accounts where id=$1', [i.bankAccountId])) ? i.bankAccountId : null;
  if (i.id) { if (!(await t.one('update money_accounts set name=$2, bank_account_id=coalesce($3, bank_account_id) where id=$1 returning id', [i.id, name, bank]))) throw new AppError('Hesap bulunamadı.'); return i.id; }
  if (!ACCOUNT_KIND[i.kind]) throw new AppError('Hesap türünü seçin.');
  if ((await t.one('select count(*)::int n from money_accounts'))!.n >= 20) throw new AppError('En fazla 20 para hesabı açılabilir.');
  return (await t.one<{ id: string }>('insert into money_accounts(tenant_id,kind,name,bank_account_id,position) values ($1,$2,$3,$4,50) returning id', [tenantId, i.kind, name, bank]))!.id;
}
/** Açılış bakiyesi bir kez girilir. Sonradan değişmez; fark düzeltme kaydıyla (iz bırakarak) giderilir. */
export async function setOpening(t: Tx, id: string, amount: number, day: string, actor: string) {
  if (!Number.isInteger(amount)) throw new AppError('Tutarı yazın.'); if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today()) throw new AppError('Başlangıç tarihi bugünden ileri olamaz.');
  const r = await t.one(`update money_accounts set opening=$2, opening_on=$3, opening_by=$4, opening_at=now() where id=$1 and opening is null returning kind`, [id, amount, day, actor]);
  if (!r) throw new AppError('Bu hesabın başlangıç bakiyesi zaten girilmiş. Fark varsa "Düzeltme" kaydı girin.');
  if (r.kind === 'nakit') await t.q('insert into cash_counts(tenant_id,branch_id,counted,expected,note,actor,account_id) select tenant_id,null,$2,$2,$3,$4,id from money_accounts where id=$1', [id, amount, 'Başlangıç bakiyesi', actor]);
}
export async function closeAccount(t: Tx, id: string, active: boolean) {
  const a = await t.one('select kind from money_accounts where id=$1', [id]); if (!a) throw new AppError('Hesap bulunamadı.');
  if (!active && (await t.one('select count(*)::int n from money_accounts where kind=$1 and active and id<>$2', [a.kind, id]))!.n === 0) throw new AppError(`Bu türde açık tek hesap bu. Sipariş tahsilatları buraya yazıldığı için kapatılamaz.`);
  await t.q('update money_accounts set active=$2 where id=$1', [id, active]);
}

// ───────── Kayıtlar ─────────
export interface Entry { kind: 'gelir' | 'gider' | 'tedarikci' | 'finansman'; category: string; amount: number; method: string; day: string; note: string; supplierId?: string | null; branchId?: string | null; mediaId?: string | null; accountId?: string | null; payee?: string; planItemId?: string | null; idem?: string | null; force?: boolean }
export async function addEntry(t: Tx, tenantId: string, i: Entry, actor: string) {
  if (!['gelir', 'gider', 'tedarikci', 'finansman'].includes(i.kind)) throw new AppError('Kayıt türünü seçin.'); if (!(i.amount > 0) || !Number.isInteger(i.amount)) throw new AppError('Tutar sıfırdan büyük olmalı.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.day) || i.day > today()) throw new AppError('İleri tarihli gerçekleşmiş kayıt girilemez. Ödenecek bir gideri "Ödenecek" olarak ekleyin.');
  let method = i.method, account: string | null = null;
  if (i.accountId) { const a = await accOf(t, i.accountId); if (!a) throw new AppError('Para hesabını seçin.'); account = a.id; method = ACC_METHOD[a.kind]; }
  if (!METHOD[method]) throw new AppError('Ödeme şeklini seçin.');
  let cat = i.category.trim();
  if (i.kind === 'tedarikci') { const s = isUuid(i.supplierId) ? await t.one('select name from suppliers where id=$1', [i.supplierId]) : null; if (!s) throw new AppError('Tedarikçiyi seçin.'); cat = 'Tedarikçi ödemesi'; }
  else if (cat.length < 2) throw new AppError('Kategori seçin.');
  else if (i.kind === 'finansman' && !FINANCING.includes(cat)) throw new AppError('Finansman türünü seçin.');
  else if (i.kind !== 'finansman' && !CATS[i.kind].includes(cat) && !(await t.one('select 1 from finance_categories where kind=$1 and name=$2 and active', [i.kind, cat]))) throw new AppError('Kategoriyi listeden seçin veya yeni kategori ekleyin.');
  if (i.idem && !/^[A-Za-z0-9_-]{12,80}$/.test(i.idem)) throw new AppError('Sayfayı yenileyip yeniden deneyin.');
  if (i.idem && (await t.one('select 1 from finance_entries where idem=$1', [i.idem]))) throw new AppError('Bu kayıt zaten kaydedildi. Aynı form iki kez gönderilmez.');
  if (!i.force && !i.planItemId && i.kind !== 'tedarikci') { const d = await t.one(`select 1 from finance_entries where kind=$1 and category=$2 and amount=$3 and day=$4 and void_at is null limit 1`, [i.kind, cat, i.amount, i.day]); if (d) throw new AppError('Aynı gün, aynı kategoride ve tutarda bir kayıt zaten var. Yine de eklemek istiyorsanız "Bu ayrı bir kayıt" kutusunu işaretleyin.'); }
  try {
    return (await t.one<{ id: string }>('insert into finance_entries(tenant_id,branch_id,kind,category,amount,method,day,note,supplier_id,media_id,actor,account_id,payee,plan_item_id,idem) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id',
      [tenantId, i.branchId ?? null, i.kind, cat.slice(0, 60), i.amount, method, i.day, i.note.slice(0, 300), i.kind === 'tedarikci' ? i.supplierId : null, i.mediaId ?? null, actor, account, (i.payee ?? '').trim().slice(0, 120), i.planItemId ?? null, i.idem ?? null]))!.id;
  } catch (e) { if ((e as { code?: string }).code === '23505') throw new AppError('Bu ödeme zaten kaydedildi.'); throw e; }
}
export async function voidEntry(t: Tx, id: string, note: string, actor: string) {
  if (note.trim().length < 3) throw new AppError('İptal nedenini yazın.');
  if (isUuid(id) && (await t.one('select 1 from supplier_payments where finance_entry_id=$1 and void_at is null', [id]))) throw new AppError('Bu kayıt bir tedarikçi ödemesine bağlı. Ödemeyi Tedarikçilerim > Ödemeler bölümünden iptal edin; cari hesap da düzelir.');
  const r = isUuid(id) ? await t.one('update finance_entries set void_at=now(), void_by=$2, void_note=$3 where id=$1 and void_at is null returning kind, plan_item_id', [id, actor, note.trim().slice(0, 200)]) : null;
  if (!r) throw new AppError('Kayıt bulunamadı veya zaten iptal edilmiş.');
  if (r.plan_item_id) await t.q('update cash_plan_items set done=false where id=$1', [r.plan_item_id]);
}
/** Hesaplar arası para aktarımı: bankaya yatırma, bankadan çekme, POS veya ödeme kuruluşundan hesaba geçiş. Gelir veya gider sayılmaz; yalnızca kesilen komisyon gider sayılır. */
export async function transfer(t: Tx, tenantId: string, i: { from: string; to: string; amount: number; fee: number; day: string; note: string; idem: string }, actor: string) {
  const a = await accOf(t, i.from), b = await accOf(t, i.to); if (!a || !b) throw new AppError('Paranın çıktığı ve girdiği hesabı seçin.'); if (a.id === b.id) throw new AppError('Aynı hesaba aktarım yapılamaz.');
  if (!(i.amount > 0)) throw new AppError('Aktarılan tutarı yazın.'); if (i.fee < 0 || i.fee >= i.amount) throw new AppError('Komisyon, aktarılan tutardan küçük olmalı.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.day) || i.day > today()) throw new AppError('Aktarım tarihi bugünden ileri olamaz.'); if (!/^[A-Za-z0-9_-]{12,80}$/.test(i.idem)) throw new AppError('Sayfayı yenileyip yeniden deneyin.');
  try { return (await t.one<{ id: string }>('insert into money_transfers(tenant_id,from_account,to_account,amount,fee,day,note,idem,actor) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [tenantId, a.id, b.id, Math.round(i.amount), Math.round(i.fee), i.day, i.note.trim().slice(0, 200), i.idem, actor]))!.id; }
  catch (e) { if ((e as { code?: string }).code === '23505') throw new AppError('Bu aktarım zaten kaydedildi.'); throw e; }
}
export async function voidTransfer(t: Tx, id: string, note: string, actor: string) { if (note.trim().length < 3) throw new AppError('İptal nedenini yazın.'); if (!isUuid(id) || !(await t.one('update money_transfers set void_at=now(), void_by=$2, void_note=$3 where id=$1 and void_at is null returning id', [id, actor, note.trim()]))) throw new AppError('Aktarım bulunamadı veya zaten iptal edilmiş.'); }

// ───────── Kasa sayımı ─────────
/** Kasada olması gereken nakit (varsayılan nakit kasa). Hiç sayım veya açılış yoksa bilinmez. */
export async function cash(t: Tx, _branchId: string | null, accountId?: string | null) {
  const tid = (await t.one<{ id: string }>('select current_tenant() as id'))!.id; await ensureAccounts(t, tid);
  const acc = accountId ? await t.one('select id from money_accounts where id=$1', [accountId]) : await t.one(`select id from money_accounts where kind='nakit' and active order by position, created_at limit 1`);
  const last = acc ? await t.one('select * from cash_counts where account_id=$1 order by id desc limit 1', [acc.id]) : null;
  if (!acc) return { last: null, in: 0, out: 0, expected: null as number | null, accountId: null as string | null };
  const r = (await t.one(`with ${MOVES} select coalesce(sum(amt) filter (where amt>0),0)::float8 as i, coalesce(-sum(amt) filter (where amt<0),0)::float8 as o from mv where acc=$1 and at > $2`, [acc.id, last?.created_at ?? new Date(0)]))!;
  const a = (await accounts(t, tid)).find((x) => x.id === acc.id)!;
  return { last, in: r.i as number, out: r.o as number, expected: a.balance, accountId: acc.id as string };
}
/** Sayım: fark varsa açıklama zorunlu. Fark kasa bakiyesini sayılan tutara getirir; önceki sayımlar saklanır. */
export async function countCash(t: Tx, tenantId: string, branchId: string | null, counted: number, note: string, actor: string, accountId?: string | null) {
  const c = await cash(t, branchId, accountId); if (!c.accountId) throw new AppError('Nakit kasa hesabı bulunamadı.'); if (!(counted >= 0)) throw new AppError('Saydığınız tutarı yazın.');
  const e = c.expected == null ? counted : Math.round(c.expected), d = counted - e; if (d !== 0 && note.trim().length < 3) throw new AppError(`Sistemde görünen ile saydığınız arasında ${d > 0 ? '+' : ''}${(d / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL fark var. Farkın nedenini kısaca yazın.`);
  await t.q('insert into cash_counts(tenant_id,branch_id,counted,expected,note,actor,account_id) values ($1,$2,$3,$4,$5,$6,$7)', [tenantId, branchId, counted, e, note.trim().slice(0, 200), actor, c.accountId]); return d;
}
export const counts = (t: Tx) => t.q(`select c.*, a.name as account from cash_counts c left join money_accounts a on a.id=c.account_id order by c.id desc limit 20`);

// ───────── Özet ─────────
export const FLOW_METHOD: Record<string, string> = { nakit: 'Nakit', banka: 'Banka / EFT', pos: 'Kart (POS)', online: 'Online kart', diger: 'Diğer' };
const FLOW = `select (x.created_at at time zone 'Europe/Istanbul')::date as day, case x.kind when 'tahsilat' then 'satis' else 'iade' end as kind, case x.kind when 'tahsilat' then 'Sipariş tahsilatı' else 'Müşteri iadesi' end as category, case x.kind when 'tahsilat' then x.amount else -x.amount end as amount, ${PAYKIND} as method, x.method as raw, o.branch_id from payment_transactions x join orders o on o.id=x.order_id where x.kind in ('tahsilat','iade')
  union all select day, kind, category, case when kind in ('gelir','finansman') then amount else -amount end, case method when 'kart' then case when kind in ('gelir','finansman') then 'pos' else 'banka' end else method end, method, branch_id from finance_entries where void_at is null
  union all select day, 'komisyon', 'Komisyon ve banka masrafları', -fee, 'banka', 'aktarim', null from money_transfers where void_at is null and fee > 0`;
/** Satış tahsilatı, diğer gelir, harcama ve finansman ayrı; "Gelir − Gider" kesin net kâr değildir (ürün maliyeti burada yoktur). */
export async function summary(t: Tx, from: string, to: string, branchId: string | null) {
  const r = await t.q(`select kind, category, method, raw, sum(amount)::float8 as amount from (${FLOW}) x where day between $1 and $2 and ($3::uuid is null or branch_id=$3::uuid or branch_id is null) group by 1,2,3,4`, [from, to, branchId]),
    S = (fn: (x: Record<string, any>) => boolean) => r.filter(fn).reduce((s, x) => s + x.amount, 0), by = new Map<string, number>();
  for (const x of r.filter((y) => ['gider', 'tedarikci', 'komisyon'].includes(y.kind))) by.set(x.category, (by.get(x.category) ?? 0) - x.amount);
  const sales = S((x) => x.kind === 'satis'), refunds = -S((x) => x.kind === 'iade') || 0, other = S((x) => x.kind === 'gelir'), out = -S((x) => ['gider', 'tedarikci', 'komisyon'].includes(x.kind)) || 0, financing = S((x) => x.kind === 'finansman');
  const pm = new Map<string, number>(); for (const x of r.filter((y) => y.kind === 'satis')) pm.set(x.raw, (pm.get(x.raw) ?? 0) + x.amount);
  return { sales, refunds, other, out, financing, net: sales - refunds + other - out, supplier: -S((x) => x.kind === 'tedarikci') || 0, fees: -S((x) => x.kind === 'komisyon') || 0,
    methods: Object.keys(FLOW_METHOD).map((m) => ({ m, v: S((x) => x.method === m && x.kind !== 'finansman') })), salesBy: [...pm].sort((a, b) => b[1] - a[1]), outBy: [...by].sort((a, b) => b[1] - a[1]) };
}
/** Günlük (62 güne kadar) veya aylık giren ve çıkan. Finansman ve aktarımlar dahil değildir. */
export async function series(t: Tx, from: string, to: string, branchId: string | null) {
  const monthly = Date.parse(to) - Date.parse(from) > 62 * 864e5, k = monthly ? `to_char(day,'YYYY-MM')` : `to_char(day,'YYYY-MM-DD')`;
  const r = await t.q(`select ${k} as k, coalesce(sum(amount) filter (where amount>0 and kind in ('satis','gelir')),0)::float8 as inn, coalesce(-sum(amount) filter (where amount<0 and kind<>'finansman'),0)::float8 as out from (${FLOW}) x where day between $1 and $2 and ($3::uuid is null or branch_id=$3::uuid or branch_id is null) group by 1`, [from, to, branchId]);
  const m = new Map(r.map((x) => [x.k as string, x])), keys: string[] = [];
  if (monthly) { for (let d = from.slice(0, 7); d <= to.slice(0, 7); ) { keys.push(d); const [y, mo] = d.split('-').map(Number); d = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; } } else for (let d = from; d <= to; d = addDays(d, 1)) keys.push(d);
  return { monthly, rows: keys.map((k) => ({ k, in: m.get(k)?.inn ?? 0, out: m.get(k)?.out ?? 0 })) };
}
/** Son işlemler: elle kayıtlar, sipariş tahsilatları, aktarımlar ve sayımlar tek listede; her biri kendi türüyle. */
export const recent = (t: Tx, from: string, to: string, limit = 60) => t.q(`
  select 'kayit' as src, f.id::text, f.kind, coalesce(s.name, f.category) as title, f.category, f.amount, f.day, f.created_at, f.actor, f.note, f.payee, f.media_id, f.void_at, f.void_note, a.name as account, f.method from finance_entries f left join suppliers s on s.id=f.supplier_id left join money_accounts a on a.id=f.account_id where f.day between $1 and $2
  union all select 'tahsilat', x.id::text, x.kind, '#' || o.order_no, x.method, x.amount, (x.created_at at time zone 'Europe/Istanbul')::date, x.created_at, coalesce(x.actor,''), '', '', null, null, null, null, x.method from payment_transactions x join orders o on o.id=x.order_id where x.kind in ('tahsilat','iade') and (x.created_at at time zone 'Europe/Istanbul')::date between $1 and $2
  union all select 'aktarim', m.id::text, 'aktarim', fa.name || ' → ' || ta.name, '', m.amount, m.day, m.created_at, m.actor, m.note, '', null, m.void_at, m.void_note, null, '' from money_transfers m join money_accounts fa on fa.id=m.from_account join money_accounts ta on ta.id=m.to_account where m.day between $1 and $2
  order by created_at desc limit ${Math.min(200, Math.max(1, limit))}`, [from, to]);
export const entries = recent;

// ───────── Tedarikçi borçları ─────────
/** Cari hesaptan: alış (faturalar), ödenen, kalan; vadesi geçen ve en yakın vade. Ödeme yalnızca tedarikçi ödemesinden yapılır; ikinci kez gider oluşmaz. */
export const debts = (t: Tx) => t.q(`select s.id, s.name, s.phone, coalesce(sum(x.amount) filter (where x.kind in ('acilis','fatura','fatura_iptal')),0)::float8 as bought, coalesce(-sum(x.amount) filter (where x.kind in ('odeme','odeme_iptal')),0)::float8 as paid, coalesce(sum(x.amount),0)::float8 as debt,
  (select count(*)::int from purchase_orders o where o.supplier_id=s.id and o.status in ('fatura_bekleniyor','teslim_alindi','kismi') and not exists (select 1 from purchase_invoices v where v.purchase_id=o.id and v.status='onaylandi')) as missing, max(x.day) filter (where x.kind='fatura') as last, max(x.day) filter (where x.kind='odeme') as last_paid,
  (select min(i.due_on) from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where i.supplier_id=s.id and v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on >= $1::date) as next_due,
  (select coalesce(sum(i.amount-i.paid),0)::float8 from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id where i.supplier_id=s.id and v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on < $1::date) as late
  from suppliers s left join supplier_account_transactions x on x.supplier_id=s.id group by s.id having coalesce(sum(x.amount),0)<>0 or count(x.id)>0 order by debt desc, s.name`, [today()]);

// ───────── Ödenecekler ve tekrarlayan giderler ─────────
/** Ödenecek gider: gerçekleşmiş sayılmaz, yalnızca yaklaşan ödemelerde görünür. Ödendi işaretlenince gerçek kayıt oluşur (aynı plan için bir kez). */
export async function addDue(t: Tx, tenantId: string, i: { title: string; category: string; amount: number; dueOn: string; payee: string; note: string }, actor: string) {
  if (i.title.trim().length < 2) throw new AppError('Ödemeye bir ad verin.'); if (!(i.amount > 0)) throw new AppError('Tutarı yazın.'); if (!/^\d{4}-\d{2}-\d{2}$/.test(i.dueOn)) throw new AppError('Son ödeme tarihini seçin.');
  if (!CATS.gider.includes(i.category) && !(await t.one(`select 1 from finance_categories where kind='gider' and name=$1 and active`, [i.category]))) throw new AppError('Kategori seçin.');
  return (await t.one<{ id: string }>(`insert into cash_plan_items(tenant_id,kind,title,amount,due_on,actor,category,payee,note) values ($1,'gider',$2,$3,$4,$5,$6,$7,$8) returning id`, [tenantId, i.title.trim().slice(0, 80), Math.round(i.amount), i.dueOn, actor, i.category, i.payee.trim().slice(0, 120), i.note.trim().slice(0, 200)]))!.id;
}
export async function payDue(t: Tx, tenantId: string, id: string, i: { accountId: string; day: string; amount?: number | null; note?: string; mediaId?: string | null }, actor: string) {
  const p = isUuid(id) ? await t.one(`select * from cash_plan_items where id=$1 and kind='gider' and not cancelled for update`, [id]) : null; if (!p) throw new AppError('Ödeme planı bulunamadı.'); if (p.done) throw new AppError('Bu ödeme zaten kaydedildi.');
  const eid = await addEntry(t, tenantId, { kind: 'gider', category: p.category || 'Diğer harcamalar', amount: i.amount ?? p.amount, method: 'banka', accountId: i.accountId, day: i.day, note: [p.title, i.note].filter(Boolean).join(' – '), payee: p.payee, planItemId: p.id, mediaId: i.mediaId ?? null }, actor);
  await t.q('update cash_plan_items set done=true where id=$1', [id]); return eid;
}
export async function cancelDue(t: Tx, id: string, note: string) { if (note.trim().length < 3) throw new AppError('Neden yazın.'); if (!isUuid(id) || !(await t.one(`update cash_plan_items set cancelled=true, note=left(note || ' [Vazgeçildi: ' || $2 || ']', 300) where id=$1 and not done and not cancelled returning id`, [id, note.trim()]))) throw new AppError('Ödeme planı bulunamadı.'); }
export const EVERY: Record<string, string> = { gun: 'Her gün', hafta: 'Her hafta', ay: 'Her ay', yil: 'Her yıl', ozel: 'Her … günde bir' };
export function nextDate(d: string, every: string, step: number, anchorDay?: number) {
  if (every === 'gun') return addDays(d, 1); if (every === 'hafta') return addDays(d, 7); if (every === 'ozel') return addDays(d, Math.max(1, step));
  const [y, m] = d.split('-').map(Number), day = anchorDay ?? Number(d.slice(8)), [ny, nm] = every === 'yil' ? [y + 1, m] : m === 12 ? [y + 1, 1] : [y, m + 1], last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}
/** Tekrarlayan gider planı. Plan, ödeme yapıldığı anlamına gelmez: yalnızca ödenecekler listesine ve hatırlatmalara girer. */
export async function addRecurring(t: Tx, tenantId: string, i: { title: string; category: string; amount: number; payee: string; every: string; step: number; startOn: string; endOn?: string | null }, actor: string) {
  if (!EVERY[i.every]) throw new AppError('Tekrar sıklığını seçin.'); if (i.every === 'ozel' && !(i.step >= 2 && i.step <= 365)) throw new AppError('Kaç günde bir tekrarlanacağını yazın (2–365).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(i.startOn)) throw new AppError('İlk ödeme tarihini seçin.'); if (i.endOn && i.endOn < i.startOn) throw new AppError('Bitiş tarihi ilk ödemeden önce olamaz.');
  if (i.title.trim().length < 2) throw new AppError('Gidere bir ad verin, ör. Dükkân kirası.'); if (!(i.amount > 0)) throw new AppError('Tutarı yazın.');
  if (!CATS.gider.includes(i.category) && !(await t.one(`select 1 from finance_categories where kind='gider' and name=$1 and active`, [i.category]))) throw new AppError('Kategori seçin.');
  const id = (await t.one<{ id: string }>('insert into finance_recurring(tenant_id,title,category,amount,payee,every,step,start_on,next_on,end_on,actor) values ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10) returning id', [tenantId, i.title.trim().slice(0, 80), i.category, Math.round(i.amount), i.payee.trim().slice(0, 120), i.every, i.every === 'ozel' ? i.step : 1, i.startOn, i.endOn || null, actor]))!.id;
  await planRecurring(t, tenantId); return id;
}
export async function stopRecurring(t: Tx, id: string) { if (!isUuid(id) || !(await t.one('update finance_recurring set active=false where id=$1 returning id', [id]))) throw new AppError('Tekrarlayan gider bulunamadı.'); await t.q(`update cash_plan_items set cancelled=true where recurring_id=$1 and not done and due_on > $2`, [id, today()]); }
/** 35 gün ilerisine kadar ödenecek kalemleri oluşturur (aynı gün için bir kez). */
export async function planRecurring(t: Tx, tenantId: string, now = new Date()) {
  const until = addDays(today(now), 35); let n = 0;
  for (const r of await t.q('select * from finance_recurring where active and next_on <= $1 for update', [until])) {
    let d = r.next_on as string; const anchor = Number((r.start_on as string).slice(8));
    while (d <= until && (!r.end_on || d <= r.end_on)) { if (await t.one(`insert into cash_plan_items(tenant_id,kind,title,amount,due_on,actor,category,payee,recurring_id) values ($1,'gider',$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`, [tenantId, r.title, r.amount, d, r.actor, r.category, r.payee, r.id])) n++; d = nextDate(d, r.every, r.step, anchor); }
    await t.q('update finance_recurring set next_on=$2, active = ($3::date is null or $2::date <= $3::date) where id=$1', [r.id, d, r.end_on]);
  }
  return n;
}
/** Hatırlatma: vadesi bugün veya yarın olan ve gecikmiş ödenecek giderler için panel bildirimi (gün başına bir kez). Gerçekleşmemiş ödeme tamamlandı sayılmaz. */
export async function remindDues(t: Tx, tenantId: string, now = new Date()) {
  const d = today(now); let n = 0;
  for (const p of await t.q(`select * from cash_plan_items where kind='gider' and not done and not cancelled and due_on <= $1::date + 1 and due_on >= $1::date - 30`, [d])) {
    const when = p.due_on === d ? 'bugün' : p.due_on > d ? 'yarın' : 'gecikmede';
    if (await emitBusiness(t, tenantId, { type: 'finans_odeme', key: `gider:${p.id}:${when === 'gecikmede' ? d : when}`, title: when === 'gecikmede' ? 'Gecikmiş ödeme' : 'Yaklaşan ödeme', body: `${p.title}: ${(p.amount / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL ödemesi ${when === 'gecikmede' ? 'vadesini geçti' : when + ' yapılmalı'}. Ödediğinizde Finans sayfasından işaretleyin.`, safe: 'Yaklaşan bir ödemeniz var.', link: '/panel/finans#odemeler' })) n++;
  }
  return n;
}
/** Yaklaşan ödemeler: tedarikçi taksitleri ve ödenecek giderler (tekrarlayanlar dahil) tek takvimde. */
export async function upcoming(t: Tx, days: number) {
  const d = today(), end = addDays(d, days);
  const a = await t.q(`select 'taksit' as src, i.id::text, i.due_on, (i.amount-i.paid)::float8 as amount, s.name as title, 'Tedarikçi ödemesi' as category, v.invoice_no as ref, i.supplier_id::text as supplier_id from invoice_payment_installments i join purchase_invoices v on v.id=i.invoice_id join suppliers s on s.id=i.supplier_id where v.status='onaylandi' and not i.cancelled and i.paid<i.amount and i.due_on <= $1`, [end]);
  const b = await t.q(`select 'gider' as src, p.id::text, p.due_on, p.amount::float8, p.title, p.category, p.payee as ref, null as supplier_id, p.recurring_id from cash_plan_items p where p.kind='gider' and not p.done and not p.cancelled and p.due_on <= $1`, [end]);
  return [...a, ...b].map((x): Record<string, any> => ({ ...x, late: x.due_on < d })).sort((x, y) => (x.due_on < y.due_on ? -1 : x.due_on > y.due_on ? 1 : 0));
}
export async function categories(t: Tx) { const own = await t.q('select * from finance_categories where active order by name'); return { gider: [...GROUPS.gider, ...(own.some((c) => c.kind === 'gider') ? [['Kendi kategorilerim', own.filter((c) => c.kind === 'gider').map((c) => c.name)] as [string, string[]]] : [])], gelir: [...GROUPS.gelir, ...(own.some((c) => c.kind === 'gelir') ? [['Kendi kategorilerim', own.filter((c) => c.kind === 'gelir').map((c) => c.name)] as [string, string[]]] : [])] }; }
export async function addCategory(t: Tx, tenantId: string, kind: string, name: string) {
  const n = name.trim().replace(/\s+/g, ' '); if (!['gelir', 'gider'].includes(kind)) throw new AppError('Türü seçin.'); if (n.length < 2 || n.length > 60) throw new AppError('Kategori adı 2–60 karakter olmalı.');
  const low = n.toLocaleLowerCase('tr'), all = [...CATS[kind], ...(await t.q('select name from finance_categories where kind=$1', [kind])).map((x) => x.name as string)];
  if (all.some((x) => x.toLocaleLowerCase('tr') === low)) throw new AppError('Bu kategori zaten var.');
  await t.q('insert into finance_categories(tenant_id,kind,name) values ($1,$2,$3)', [tenantId, kind, n]);
}
