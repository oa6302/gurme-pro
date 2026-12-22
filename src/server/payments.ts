// Sipariş tahsilatı: müşteri → işletme. Her hareket payment_transactions defterine yazılır; siparişin ödeme durumu yalnızca defterden hesaplanır.
// Platformun abonelik tahsilatı bambaşka tablolardadır (billing.ts).
import { AppError, isUuid, withPlatform, withTenant, type Tx } from './db';
import { emitBusiness } from './notify';
import { GatewayDown, newOid, openAccount, queryPayment, refundPayment, startPayment, type Account, type Outcome } from './gateway';
import { ibanOk, money, onHand, payName } from '@/lib/domain';
import type { Actor } from './orders';

export const PAY_WINDOW = 35; // dakika: online ödeme için stok bu süre ayrılır
interface Entry { kind: 'tahsilat' | 'iade' | 'basarisiz'; amount: number; method: string; provider?: string; ref?: string; actor: string; note?: string }
const lock = async (t: Tx, id: string, a?: Actor) => { const o = isUuid(id) ? await t.one('select * from orders where id=$1 for update', [id]) : undefined; if (!o || (a?.branchId && o.branch_id !== a.branchId)) throw new AppError('Sipariş bulunamadı.'); return o; };
const event = (t: Tx, tenantId: string, id: string, kind: string, actor: string, note = '') => t.q('insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,$3,$4,$5)', [tenantId, id, kind, actor, note.slice(0, 300)]);

/** Ödeme durumunu defterden yeniden hesaplar. */
export async function settle(t: Tx, id: string): Promise<string> {
  const o = (await t.one(`select o.status, o.total, o.pay_status, x.p, x.r, x.last, (select count(*)::int from refund_records f where f.order_id=o.id and f.status in ('bekliyor','gonderiliyor')) as plan from orders o,
    lateral (select coalesce(sum(amount) filter (where kind='tahsilat'),0)::int as p, coalesce(sum(amount) filter (where kind='iade'),0)::int as r, (select kind from payment_transactions where order_id=o.id order by id desc limit 1) as last from payment_transactions where order_id=o.id) x where o.id=$1`, [id]))!;
  const closed = ['iptal', 'iade'].includes(o.status), s = o.p === 0 ? (o.last === 'basarisiz' ? 'basarisiz' : 'bekliyor') : o.r >= o.p ? 'iade' : closed || o.plan ? 'iade_bekliyor' : o.p >= o.total ? 'odendi' : 'kismi';
  await t.q('update orders set paid_amount=$2, refunded_amount=$3, pay_status=$4 where id=$1', [id, o.p, o.r, s]); return s;
}
async function write(t: Tx, tenantId: string, id: string, e: Entry) {
  await t.q('insert into payment_transactions(tenant_id,order_id,kind,amount,method,provider,provider_ref,actor,note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, id, e.kind, e.amount, e.method, e.provider ?? 'elle', (e.ref ?? '').slice(0, 120), e.actor, (e.note ?? '').slice(0, 300)]); return settle(t, id);
}
export const remaining = (o: any) => Math.max(0, o.total - o.paid_amount);

/** Elden alınan veya hesaba geçen ödemeyi kaydeder. Tutar verilmezse kalanın tamamı. Kalandan fazlası kaydedilemez. */
export async function collect(t: Tx, tenantId: string, id: string, a: Actor, i: { amount?: number | null; method?: string | null; note?: string; quiet?: boolean } = {}) {
  const o = await lock(t, id, a), left = remaining(o), amount = i.amount ?? left;
  if (['iptal', 'iade'].includes(o.status)) throw new AppError('Kapanmış siparişe ödeme kaydedilemez.');
  if (left <= 0) throw new AppError('Bu siparişin ödemesi zaten alınmış.'); if (amount <= 0 || amount > left) throw new AppError(`En fazla ${money(left)} kaydedebilirsiniz.`);
  const method = i.method || o.pay_method; if (method === 'online') throw new AppError('Online ödeme elle işaretlenemez. Ödemeyi başka yolla aldıysanız yöntemi seçin.');
  const s = await write(t, tenantId, id, { kind: 'tahsilat', amount, method, actor: a.name, note: i.note }); await event(t, tenantId, id, 'odendi', a.name, amount < left ? `${money(amount)}, kalan ${money(left - amount)}` : '');
  if (o.pay_due_at) await release(t, tenantId, { ...o, pay_due_at: null });
  if (!i.quiet) await emitBusiness(t, tenantId, { type: 'odeme', key: `siparis:${id}:odendi:${o.paid_amount}`, title: `#${o.order_no} ödemesi alındı`, body: `${money(amount)}, ${a.name} işaretledi.`, link: `/panel/siparisler/${id}`, branchId: o.branch_id, orderId: id });
  return s;
}
export async function uncollected(t: Tx, tenantId: string, id: string, a: Actor, note = '') {
  const o = await lock(t, id, a); if (remaining(o) <= 0) throw new AppError('Bu siparişin ödemesi zaten alınmış.'); if (o.pay_status === 'basarisiz') return;
  await write(t, tenantId, id, { kind: 'basarisiz', amount: 0, method: o.pay_method, actor: a.name, note: note || 'Tahsil edilemedi' }); await event(t, tenantId, id, 'tahsil_edilemedi', a.name, note);
  await emitBusiness(t, tenantId, { type: 'odeme', key: `siparis:${id}:tahsilsiz`, title: `#${o.order_no} ödemesi tahsil edilemedi`, body: `${money(remaining(o))}, ${a.name} bildirdi.${note ? ` ${note}` : ''}`, safe: `Sipariş #${o.order_no} için ödeme alınamadı.`, link: `/panel/siparisler/${id}`, branchId: o.branch_id, orderId: id });
}

// ───────── İade ─────────
export const refundLeft = async (t: Tx, id: string) => (await t.one(`select (paid_amount-refunded_amount-(select coalesce(sum(amount),0) from refund_records where order_id=o.id and status in ('bekliyor','gonderiliyor')))::int as n from orders o where id=$1`, [id]))!.n as number;
/** İadesi planlanmış kaydı deftere işler. */
export async function postRefund(t: Tx, tenantId: string, refundId: string, actor: string, reference: string, provider = 'elle') {
  const r = (await t.one(`update refund_records set status='yapildi', done_at=now(), done_by=$2, reference=$3 where id=$1 and status in ('bekliyor','gonderiliyor') returning *`, [refundId, actor, reference.trim().slice(0, 100)])); if (!r) throw new AppError('Bekleyen iade bulunamadı.');
  await write(t, tenantId, r.order_id, { kind: 'iade', amount: r.amount, method: r.method === 'saglayici' ? 'online' : r.method, provider, ref: provider === 'elle' ? '' : refundId, actor, note: reference }); await event(t, tenantId, r.order_id, 'para_iade', actor, money(r.amount)); return r;
}
/** Elden, havaleyle veya POS cihazından yapılmış iadeyi belge numarasıyla kaydeder. */
export async function refundByHand(t: Tx, tenantId: string, id: string, a: Actor, i: { amount: number; method: string; reference: string }) {
  await lock(t, id, a); const left = await refundLeft(t, id); if (!['nakit', 'havale', 'kart'].includes(i.method)) throw new AppError('İade yöntemini seçin.'); if (i.amount <= 0 || i.amount > left) throw new AppError(left > 0 ? `En fazla ${money(left)} iade edilebilir.` : 'Bu siparişte iade edilecek ödeme yok.'); if (i.reference.trim().length < 3) throw new AppError('Dekont, POS fişi veya tahsilat fişi numarasını yazın.');
  const r = (await t.one<{ id: string }>('insert into refund_records(tenant_id,order_id,amount,method,created_by) values ($1,$2,$3,$4,$5) returning id', [tenantId, id, i.amount, i.method, a.name]))!; await postRefund(t, tenantId, r.id, a.name, i.reference);
}
/** Kart iadesi ödeme kuruluşuna gönderilir. Önce kayıt ayrılır, çağrı veritabanı işlemi dışında yapılır; yanıt belirsizse iade "gönderiliyor" kalır ve ikinci kez gönderilmez. */
export async function refundOnline(tenantId: string, id: string, a: Actor, amount: number, planned?: string) {
  const x = await withTenant(tenantId, async (t) => {
    const o = await lock(t, id, a); if (planned) { const r = isUuid(planned) ? await t.one(`update refund_records set status='gonderiliyor' where id=$1 and order_id=$2 and status='bekliyor' and method='saglayici' returning amount`, [planned, id]) : null; if (!r) throw new AppError('Bekleyen iade bulunamadı.'); amount = r.amount; }
    else if (amount <= 0 || amount > (await refundLeft(t, id))) throw new AppError(`En fazla ${money(await refundLeft(t, id))} iade edilebilir.`);
    const p = await t.one(`select * from online_payments where order_id=$1 and status='odendi' order by finished_at desc limit 1`, [id]), acc = await account(t); if (!p) throw new AppError('Bu siparişte online kart ödemesi yok.'); if (!acc || acc.provider !== p.provider || acc.mode !== p.mode) throw new AppError('Ödemenin alındığı hesap artık bağlı değil. İadeyi ödeme kuruluşunun panelinden yapıp kaydedin.');
    const used = (await t.one(`select coalesce(sum(amount),0)::int as n from refund_records where order_id=$1 and method='saglayici' and status in ('gonderiliyor','yapildi')${planned ? ' and id<>$2' : ''}`, planned ? [id, planned] : [id]))!.n; if (amount > p.amount - used) throw new AppError(`Karta en fazla ${money(p.amount - used)} iade edilebilir.`);
    const rid = planned ?? (await t.one<{ id: string }>(`insert into refund_records(tenant_id,order_id,amount,method,status,created_by) values ($1,$2,$3,'saglayici','gonderiliyor',$4) returning id`, [tenantId, id, amount, a.name]))!.id; await settle(t, id); return { o, p, acc, rid };
  });
  let ref: string; try { ref = await refundPayment(x.acc, { ref: x.p.provider_ref, oid: x.p.oid, amount, key: x.rid }); }
  catch (e) { if (!(e instanceof AppError)) throw e; if (e instanceof GatewayDown) throw new AppError('Ödeme kuruluşundan yanıt alınamadı. İadenin yapılıp yapılmadığını kuruluşun panelinden denetleyip sonucu siparişte işaretleyin.'); await withTenant(tenantId, async (t) => { await t.q(`update refund_records set status=$2 where id=$1`, [x.rid, planned ? 'bekliyor' : 'iptal']); await settle(t, id); }); throw e; }
  await withTenant(tenantId, (t) => postRefund(t, tenantId, x.rid, a.name, ref.length >= 3 ? ref : x.rid, x.p.provider)); return x.rid;
}
/** Yanıtı belirsiz kalan iadenin sonucunu kişi, kuruluşun panelinden bakıp işaretler. */
export async function resolveRefund(t: Tx, tenantId: string, rid: string, a: Actor, done: boolean, reference: string) {
  const r = isUuid(rid) ? await t.one(`select * from refund_records where id=$1 and status='gonderiliyor' for update`, [rid]) : null; if (!r) throw new AppError('Bekleyen iade bulunamadı.'); await lock(t, r.order_id, a);
  if (done) { if (reference.trim().length < 3) throw new AppError('Kuruluşun panelindeki işlem numarasını yazın.'); await postRefund(t, tenantId, rid, a.name, reference, 'saglayici'); } else { await t.q(`update refund_records set status=$2 where id=$1`, [rid, r.request_id ? 'bekliyor' : 'iptal']); await settle(t, r.order_id); }
}

// ───────── Havale ─────────
export const banks = (t: Tx) => t.q<{ id: string; bank: string; holder: string; iban: string }>('select id, bank, holder, iban from bank_accounts where active order by created_at');
export async function addBank(t: Tx, tenantId: string, i: { bank: string; holder: string; iban: string; note?: string }) { const iban = i.iban.toUpperCase().replace(/\s/g, ''); if (i.bank.length < 2 || i.holder.length < 3) throw new AppError('Banka adını ve hesap sahibini yazın.'); if (!ibanOk(iban)) throw new AppError('IBAN hatalı. TR ile başlayan 26 karakteri denetleyin.'); await t.q('insert into bank_accounts(tenant_id,bank,holder,iban,note) values ($1,$2,$3,$4,$5) on conflict (tenant_id,iban) do update set bank=excluded.bank, holder=excluded.holder, note=excluded.note, active=true', [tenantId, i.bank.trim().slice(0, 60), i.holder.trim().slice(0, 120), iban, (i.note ?? '').trim().slice(0, 200)]); }
export async function sendReceipt(t: Tx, tenantId: string, token: string, mediaId: string | null, note: string) {
  const o = await t.one('select * from orders where track_token=$1 for update', [token]); if (!o || o.pay_method !== 'havale') throw new AppError('Sipariş bulunamadı.'); if (['iptal', 'iade'].includes(o.status) || remaining(o) <= 0) throw new AppError('Bu sipariş için ödeme beklenmiyor.'); if (!mediaId && note.trim().length < 3) throw new AppError('Dekontun fotoğrafını yükleyin veya gönderen adını yazın.');
  if ((await t.one(`select count(*)::int as n from payment_receipts where order_id=$1`, [o.id]))!.n >= 10) throw new AppError('Çok fazla bildirim gönderildi. Mağazayı arayın.');
  const r = (await t.one<{ id: string }>('insert into payment_receipts(tenant_id,order_id,media_id,note) values ($1,$2,$3,$4) returning id', [tenantId, o.id, mediaId, note.trim().slice(0, 300)]))!; await event(t, tenantId, o.id, 'dekont', 'müşteri');
  await emitBusiness(t, tenantId, { type: 'odeme', key: `dekont:${r.id}`, title: `#${o.order_no} için dekont geldi`, body: `${o.contact_name}, ${money(remaining(o))}. Hesabınızı denetleyip onaylayın.`, safe: 'Havale bildirimi onayınızı bekliyor.', link: `/panel/siparisler/${o.id}`, branchId: o.branch_id, orderId: o.id });
}
export async function decideReceipt(t: Tx, tenantId: string, rid: string, a: Actor, i: { ok: boolean; amount?: number | null; reason?: string }) {
  const r = isUuid(rid) ? await t.one(`select * from payment_receipts where id=$1 and status='bekliyor' for update`, [rid]) : null; if (!r) throw new AppError('Bekleyen dekont bulunamadı.'); await lock(t, r.order_id, a);
  if (!i.ok && (i.reason ?? '').trim().length < 3) throw new AppError('Müşteriye gösterilecek nedeni yazın.'); if (i.ok) await collect(t, tenantId, r.order_id, a, { amount: i.amount, method: 'havale', note: 'Dekont onayı' }); else await event(t, tenantId, r.order_id, 'dekont_red', a.name, i.reason);
  await t.q('update payment_receipts set status=$2, decided_by=$3, decided_at=now(), reason=$4 where id=$1', [rid, i.ok ? 'onay' : 'red', a.name, (i.reason ?? '').trim().slice(0, 300)]);
}

// ───────── Online kart ─────────
export async function account(t: Tx): Promise<Account | null> { const r = await t.one(`select * from payment_accounts where status='bagli'`); return r ? openAccount(r as any) : null; }
/** Mağazada kartla ödeme gösterilebilir mi? Hesap denenip bağlanmadan asla gösterilmez. */
export const onlineReady = async (t: Tx, ent: Record<string, number>) => !!ent.online_odeme && !!(await t.one(`select 1 from payment_accounts where status='bagli'`));
/** Ödemesi tamamlanan (ya da başka yolla alınan) sipariş mutfağa ve bildirimlere açılır. */
async function release(t: Tx, tenantId: string, o: any) { await t.q('update orders set pay_due_at=null where id=$1', [o.id]); const { announce } = await import('./orders'); await announce(t, tenantId, { ...o, pay_due_at: null }); }
export async function beginOnline(tenantId: string, token: string, i: { ip: string; origin: string; path: string }) {
  const x = await withTenant(tenantId, async (t) => {
    const o = await t.one('select o.*, z.name as zone from orders o left join delivery_zones z on z.id=o.zone_id where track_token=$1', [token]); if (!o || o.pay_method !== 'online') throw new AppError('Sipariş bulunamadı.'); if (['iptal', 'iade'].includes(o.status)) throw new AppError('Bu sipariş iptal edildi. Yeniden sipariş verebilirsiniz.'); if (remaining(o) <= 0) throw new AppError('Bu siparişin ödemesi alınmış.');
    const acc = await account(t); if (!acc) throw new AppError('Kartla ödeme şu an kapalı. Mağazayı arayın.'); if (await t.one(`select 1 from online_payments where order_id=$1 and status='inceleme'`, [o.id])) throw new AppError('Önceki ödemeniz inceleniyor. Sonuç bu sayfada görünecek.');
    const open = await t.one(`select * from online_payments where order_id=$1 and status='bekliyor' and amount=$2 and provider=$3 and frame_url<>'' and created_at > now()-interval '20 minutes' order by created_at desc limit 1`, [o.id, remaining(o), acc.provider]); return { o, acc, open };
  });
  if (x.open) return { frameUrl: x.open.frame_url as string, pageUrl: '' };
  const { o, acc } = x, oid = newOid('S'), amount = remaining(o), back = i.origin + i.path;
  const s = await startPayment(acc, { oid, amount, title: `Sipariş ${o.order_no}`, buyer: { id: o.customer_id, name: o.contact_name, email: o.contact_email, phone: o.contact_phone, address: o.address || 'Mağazadan teslim', city: o.zone || 'Belirtilmedi', ip: i.ip }, callbackUrl: `${i.origin}/api/odeme/iyzico`, backUrl: back });
  await withTenant(tenantId, async (t) => { await t.q('insert into online_payments(tenant_id,order_id,provider,mode,oid,token,frame_url,amount,back_url) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, o.id, acc.provider, acc.mode, oid, s.token, s.frameUrl, amount, back]); await t.q(`update orders set pay_due_at=greatest(pay_due_at, now()+make_interval(mins=>$2::int)) where id=$1 and pay_due_at is not null`, [o.id, PAY_WINDOW]); });
  return { frameUrl: s.frameUrl, pageUrl: s.pageUrl };
}
/** Sonucu işler. Aynı bildirim kaç kez gelirse gelsin para bir kez yazılır; tutar eksikse ödendi sayılmaz. */
export async function finishOnline(tenantId: string, oid: string, r: Outcome): Promise<'odendi' | 'basarisiz' | 'bekliyor' | 'inceleme'> {
  return withTenant(tenantId, async (t) => {
    const p = await t.one('select * from online_payments where oid=$1 for update', [oid]); if (!p) throw new AppError('Ödeme bulunamadı.'); if (p.status === 'odendi') return 'odendi';
    if (r.state === 'bekliyor') return 'bekliyor'; if (r.state === 'odendi' && r.amount < p.amount) r = { ...r, state: 'basarisiz', error: 'Ödenen tutar sipariş tutarıyla uyuşmuyor.' };
    if (r.state === 'basarisiz' && p.status === 'basarisiz') return 'basarisiz';
    await t.q(`update online_payments set status=$2, provider_ref=$3, error=$4, finished_at=case when $2='inceleme' then null else now() end where id=$1`, [p.id, r.state, r.ref, r.error]); if (r.state === 'inceleme') return 'inceleme';
    const o = await lock(t, p.order_id);
    if (r.state === 'basarisiz') { await write(t, tenantId, o.id, { kind: 'basarisiz', amount: 0, method: 'online', provider: p.provider, ref: oid, actor: 'ödeme kuruluşu', note: r.error }); await event(t, tenantId, o.id, 'odeme_basarisiz', 'ödeme kuruluşu', r.error); return 'basarisiz'; }
    await write(t, tenantId, o.id, { kind: 'tahsilat', amount: p.amount, method: 'online', provider: p.provider, ref: oid, actor: 'ödeme kuruluşu', note: p.mode === 'test' ? 'Deneme ödemesi' : '' }); await event(t, tenantId, o.id, 'odendi', 'ödeme kuruluşu', p.mode === 'test' ? 'Deneme ödemesi, gerçek para çekilmedi' : '');
    const late = ['iptal', 'iade'].includes(o.status);
    if (o.pay_due_at && !late) await release(t, tenantId, o);
    await emitBusiness(t, tenantId, { type: 'odeme', key: `online:${p.id}`, title: late ? `#${o.order_no} iptal edildikten sonra ödendi` : `#${o.order_no} kartla ödendi`, body: late ? `${money(p.amount)} müşteriye iade edilmeli.` : `${money(p.amount)}${p.mode === 'test' ? ', deneme ödemesi' : ''}.`, link: `/panel/siparisler/${o.id}`, branchId: o.branch_id, orderId: o.id }); return 'odendi';
  });
}
/** Bildirim gelmediyse sonucu kuruluştan sorar. */
export async function checkOnline(tenantId: string, oid: string) {
  const x = await withTenant(tenantId, async (t) => { const p = await t.one('select * from online_payments where oid=$1', [oid]), r = await t.one('select * from payment_accounts'); return { p, acc: r && p && r.provider === p.provider && r.mode === p.mode ? openAccount(r as any) : null }; });
  if (!x.p) throw new AppError('Ödeme bulunamadı.'); if (['odendi', 'basarisiz'].includes(x.p.status) || !x.acc) return x.p.status as Outcome['state']; return finishOnline(tenantId, oid, await queryPayment(x.acc, { oid, token: x.p.token }));
}
/** Ödemesi yarım kalan siparişler: önce kuruluşa sorulur, süre dolduysa sipariş iptal edilir ve stok serbest kalır. */
export async function sweepOnline(tenantId: string, now = new Date()) {
  const l = await withTenant(tenantId, async (t) => ({ p: await t.q(`select oid from online_payments where status in ('bekliyor','inceleme') and created_at between $1::timestamptz - interval '2 days' and $1::timestamptz - interval '3 minutes' order by created_at limit 30`, [now]) }));
  for (const p of l.p) await checkOnline(tenantId, p.oid).catch((e) => console.error('[odeme-sorgu]', tenantId, (e as Error).message));
  const { setStatus } = await import('./orders');
  return withTenant(tenantId, async (t) => { const os = await t.q(`select id from orders o where pay_due_at < $1 and status='alindi' and not exists (select 1 from online_payments p where p.order_id=o.id and p.status='inceleme') for update skip locked`, [now]); for (const o of os) await setStatus(t, tenantId, o.id, 'iptal', { name: 'sistem' }, 'Ödeme tamamlanmadı'); return os.length; });
}
export const ownerOf = (oid: string, token = '') => withPlatform((t) => t.one(`select tenant_id, oid, back_url, 'siparis' as scope from online_payments where ($1<>'' and oid=$1) or ($2<>'' and token=$2) union all select tenant_id, oid, back_url, 'platform' from platform_online_payments where ($1<>'' and oid=$1) or ($2<>'' and token=$2) limit 1`, [oid, token]));
export const payLines = (t: Tx, id: string) => t.q('select * from payment_transactions where order_id=$1 order by id', [id]);
export { onHand, payName };
