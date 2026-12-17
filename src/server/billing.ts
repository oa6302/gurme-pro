// Platformun kendi tahsilatı: işletme → platform. Abonelik, ek hizmet ve komisyon. Sipariş parasıyla (payments.ts) hiçbir tablosu ortak değildir.
import { AppError, isUuid, withPlatform, type Tx } from './db';
import { log } from './tenants';
import { emitBusiness, emitPlatform } from './notify';
import { newOid, openAccount, queryPayment, startPayment, type Account, type Outcome } from './gateway';
import { addDays, fmtDate, money, today } from '@/lib/domain';

type Who = { id?: string | null; name: string };
export const CHARGE: Record<string, { name: string; tone: string }> = { bekliyor: { name: 'Ödeme bekliyor', tone: 'amber' }, odendi: { name: 'Ödendi', tone: 'green' }, basarisiz: { name: 'Ödeme başarısız', tone: 'red' }, iptal: { name: 'İptal', tone: 'gray' }, iade: { name: 'İade edildi', tone: 'gray' } };
export const CHARGE_KIND: Record<string, string> = { abonelik: 'Abonelik', ek_hizmet: 'Ek hizmet', komisyon: 'Komisyon', diger: 'Diğer' };
export const PERIOD: Record<string, string> = { month: 'Aylık', year: 'Yıllık', ozel: 'Özel anlaşma' };
export const BILLING: Record<string, string> = { tek: 'tek sefer', month: 'aylık', year: 'yıllık' };
const DAY: Record<string, number> = { month: 30.4375, year: 365.25 };

/** Paket değişince kalan süre boşa gitmez: kalan günlerin değeri yeni paketin gününe çevrilir. Fiyat girilmemiş pakette gün sayısı aynen taşınır. */
export function carryDays(leftDays: number, oldPrice: number, oldPeriod: string, newPrice: number, newPeriod: string) { if (leftDays <= 0) return 0; const a = oldPrice / (DAY[oldPeriod] ?? 0), b = newPrice / (DAY[newPeriod] ?? 0); return Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0 ? leftDays * Math.min(a / b, 24) : leftDays; }
const priceOf = (p: any, period: string) => (period === 'year' ? p.price_year : p.price_month) as number;

/** Aboneliği başlatır veya uzatır. Deneme ve durmuş abonelikte süre bugünden, etkin abonelikte dönem sonundan başlar. */
export async function applySubscription(t: Tx, i: { tenantId: string; planId: string; period: 'month' | 'year' }, now = new Date()) {
  const plan = await t.one('select * from subscription_plans where id=$1', [i.planId]), cur = await t.one('select s.*, p.price_month, p.price_year from subscriptions s join subscription_plans p on p.id=s.plan_id where tenant_id=$1 for update of s', [i.tenantId]);
  if (!plan || !cur) throw new AppError('İşletme veya paket bulunamadı.');
  const live = cur.status === 'active' && new Date(cur.current_end) > now, same = cur.plan_id === i.planId, left = live ? (new Date(cur.current_end).getTime() - now.getTime()) / 864e5 : 0;
  const base = live && same ? new Date(cur.current_end) : new Date(now.getTime() + (live ? carryDays(left, cur.period === 'ozel' ? 0 : priceOf(cur, cur.period), cur.period, priceOf(plan, i.period), i.period) : 0) * 864e5);
  await t.q(`update subscriptions set plan_id=$2, period=$3, status='active', started_at=case when status='trialing' then $5::timestamptz else started_at end, current_end=$4::timestamptz + (case when $3='year' then interval '1 year' else interval '1 month' end), custom_price=null, custom_note='', notified_at=null, updated_at=now() where tenant_id=$1`, [i.tenantId, i.planId, i.period, base, now]);
  return { plan, was: cur.status as string };
}
async function applyAddon(t: Tx, c: any, now: Date) {
  const a = (await t.one('select * from platform_addons where id=$1', [c.addon_id]))!, cur = await t.one('select * from tenant_addons where tenant_id=$1 and addon_id=$2 for update', [c.tenant_id, a.id]), service = !Object.keys(a.grants).length;
  // Yenilemede süre, var olan bitişin üzerine eklenir; ek satın alma adedi artırır.
  const renew = (c.dedupe ?? '').startsWith('yenile:'), alive = cur?.status === 'aktif' && (!cur.ends_at || new Date(cur.ends_at) > now), step = a.billing === 'tek' ? null : a.billing === 'year' ? '1 year' : '1 month', from = alive && cur!.ends_at && renew ? cur!.ends_at : now;
  const qty = alive && !renew ? cur!.qty + c.qty : c.qty, status = service ? 'bekliyor' : 'aktif';
  await t.q(`insert into tenant_addons(tenant_id,addon_id,qty,grants,status,started_at,ends_at) values ($1,$2,$3,$4,$5,$6,$7::timestamptz+$8::interval) on conflict (tenant_id,addon_id) do update set qty=excluded.qty, grants=excluded.grants, status=excluded.status, ends_at=case when $9 and tenant_addons.ends_at is not null then greatest(tenant_addons.ends_at, excluded.ends_at) else excluded.ends_at end`, [c.tenant_id, a.id, qty, JSON.stringify(a.grants), status, now, step ? from : null, step ?? '0', alive]);
  if (service) await emitPlatform(t, { type: 'destek', key: `hizmet:${c.id}`, title: `Yapılacak hizmet: ${a.name}`, body: 'İşletme bu hizmeti satın aldı.', link: `/yonetim/isletmeler/${c.tenant_id}`, priority: 1 });
}

/** Tahsil edilen tutarı işler, alınan hizmeti açar. Aynı borç iki kez işlenmez. */
export async function settleCharge(t: Tx, id: string, who: Who, i: { method: string; provider?: string; ref?: string; note?: string; amount?: number }, now = new Date()) {
  const c = isUuid(id) ? await t.one('select * from platform_charges where id=$1 for update', [id]) : null; if (!c) throw new AppError('Ödeme kaydı bulunamadı.'); if (c.status === 'odendi') return false; if (!['bekliyor', 'basarisiz'].includes(c.status)) throw new AppError('Bu ödeme kaydı kapatılmış.');
  const amount = i.amount ?? c.amount; let plan = '', first = false;
  if (c.kind === 'abonelik') { const r = await applySubscription(t, { tenantId: c.tenant_id, planId: c.plan_id, period: c.period }, now); plan = r.plan.name; first = r.was === 'trialing'; } else if (c.kind === 'ek_hizmet') await applyAddon(t, c, now);
  await t.q(`update platform_charges set status='odendi', paid_at=$2, amount=$3 where id=$1`, [id, now, amount]);
  await t.q('insert into subscription_payments(tenant_id,plan_name,period,amount,provider,note,charge_id,kind,method,title,paid_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [c.tenant_id, plan, c.period === 'ozel' ? null : c.period, amount, i.provider ?? 'manuel', [i.note, i.ref].filter(Boolean).join(' ').slice(0, 300), id, c.kind, i.method, c.title, now]);
  // Aynı dönem için açılmış başka yenileme isteği kalmasın.
  if (c.kind === 'abonelik') await t.q(`update platform_charges set status='iptal', note='Başka bir abonelik ödemesi işlendi' where tenant_id=$1 and kind='abonelik' and status in ('bekliyor','basarisiz')`, [c.tenant_id]);
  await log(t, c.tenant_id, who, 'abonelik.odeme', { no: c.no, baslik: c.title, tutar: amount, yontem: i.method });
  await emitBusiness(t, c.tenant_id, { type: 'abonelik', key: `tahsilat:${id}`, title: c.kind === 'abonelik' ? 'Abonelik ödemeniz işlendi' : 'Ödemeniz işlendi', body: c.kind === 'abonelik' ? `${plan} paketiniz etkin.` : `${c.title}: ${money(amount)}.`, link: '/panel/abonelik' });
  await emitPlatform(t, { type: 'odeme', key: `tahsilat:${id}`, title: c.kind === 'abonelik' ? `${first ? 'Yeni abonelik' : 'Abonelik yenilendi'}: ${plan}` : `Ödeme alındı: ${c.title}`, body: `${money(amount)}.`, link: `/yonetim/isletmeler/${c.tenant_id}` }); return true;
}
interface NewCharge { tenantId: string; kind: 'abonelik' | 'ek_hizmet' | 'komisyon' | 'diger'; title: string; amount: number; planId?: string; addonId?: string; qty?: number; period?: string; dueOn?: string; dedupe?: string; by: string; note?: string }
const charge = (t: Tx, i: NewCharge) => t.one<{ id: string; no: number }>(`insert into platform_charges(tenant_id,kind,title,amount,plan_id,addon_id,qty,period,due_on,dedupe,created_by,note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (tenant_id,dedupe) where dedupe is not null and status<>'iptal' do nothing returning id, no`, [i.tenantId, i.kind, i.title, i.amount, i.planId ?? null, i.addonId ?? null, i.qty ?? 1, i.period ?? null, i.dueOn ?? null, i.dedupe ?? null, i.by, i.note ?? '']);

/** İşletme paketini seçer: fiyat sunucuda paketten okunur, ödeme gelene kadar paket değişmez. */
export async function orderPlan(t: Tx, tenantId: string, who: Who, i: { planId: string; period: string }) {
  const p = isUuid(i.planId) ? await t.one('select * from subscription_plans where id=$1 and active', [i.planId]) : null; if (!p || !['month', 'year'].includes(i.period)) throw new AppError('Paketi ve dönemi seçin.'); const amount = priceOf(p, i.period); if (!amount) throw new AppError('Bu paketin fiyatı için platformla görüşün.');
  const open = await t.one(`select id from platform_charges where tenant_id=$1 and kind='abonelik' and status in ('bekliyor','basarisiz') and plan_id=$2 and period=$3 and amount=$4`, [tenantId, p.id, i.period, amount]); if (open) return open.id as string;
  await t.q(`update platform_charges set status='iptal', note='Yeni paket seçildi' where tenant_id=$1 and kind='abonelik' and status in ('bekliyor','basarisiz')`, [tenantId]);
  const c = (await charge(t, { tenantId, kind: 'abonelik', title: `${p.name} paketi, ${PERIOD[i.period].toLocaleLowerCase('tr')}`, amount, planId: p.id, period: i.period, by: who.name }))!; await log(t, tenantId, who, 'abonelik.istek', { paket: p.name, donem: i.period }); return c.id;
}
export async function orderAddon(t: Tx, tenantId: string, who: Who, i: { addonId: string; qty: number }) {
  const a = isUuid(i.addonId) ? await t.one('select * from platform_addons where id=$1 and active and price>0', [i.addonId]) : null; if (!a) throw new AppError('Bu hizmet şu an satışta değil.'); const flag = Object.values(a.grants as Record<string, number>).every((v) => v === 1) && !('kullanici' in a.grants), qty = flag ? 1 : i.qty; if (!Number.isInteger(qty) || qty < 1 || qty > 100) throw new AppError('Adedi 1 ile 100 arasında seçin.');
  const open = await t.one(`select id from platform_charges where tenant_id=$1 and addon_id=$2 and status in ('bekliyor','basarisiz') and qty=$3 and amount=$4`, [tenantId, a.id, qty, a.price * qty]); if (open) return open.id as string;
  const c = (await charge(t, { tenantId, kind: 'ek_hizmet', title: qty > 1 ? `${a.name}, ${qty} adet` : a.name, amount: a.price * qty, addonId: a.id, qty, period: a.billing === 'tek' ? undefined : a.billing, by: who.name }))!; await log(t, tenantId, who, 'ekhizmet.istek', { hizmet: a.name, adet: qty }); return c.id;
}
export async function cancelCharge(t: Tx, id: string, tenantId: string | null, who: Who) { const r = isUuid(id) ? await t.one(`update platform_charges set status='iptal', note=$3 where id=$1 and ($2::uuid is null or (tenant_id=$2 and kind in ('abonelik','ek_hizmet'))) and status in ('bekliyor','basarisiz') returning tenant_id, title`, [id, tenantId, `${who.name} vazgeçti`]) : null; if (!r) throw new AppError('Bekleyen ödeme bulunamadı.'); await log(t, r.tenant_id, who, 'tahsilat.iptal', { baslik: r.title }); }
export async function bankNote(t: Tx, id: string, tenantId: string, note: string) { if (note.trim().length < 3) throw new AppError('Gönderen adını veya dekont numarasını yazın.'); const r = isUuid(id) ? await t.one(`update platform_charges set bank_note=$3 where id=$1 and tenant_id=$2 and status in ('bekliyor','basarisiz') returning no, title, amount, (select name from tenants x where x.id=tenant_id) as name`, [id, tenantId, note.trim().slice(0, 300)]) : null; if (!r) throw new AppError('Bekleyen ödeme bulunamadı.'); await emitPlatform(t, { type: 'odeme', key: `havale:${id}:${Date.now()}`, title: `Havale bildirimi: ${r.name}`, body: `${r.title}, ${money(r.amount)}. Hesabınızı denetleyip onaylayın.`, link: '/yonetim/tahsilat', priority: 1 }); }
/** Yöneticinin elle girdiği abonelik ödemesi. */
export async function recordSubscriptionPayment(t: Tx, admin: Who, i: { tenantId: string; planId: string; period: 'month' | 'year'; amount: number; note: string; method?: string }) {
  const p = await t.one('select name from subscription_plans where id=$1', [i.planId]); if (!p || !(await t.one('select 1 from tenants where id=$1', [i.tenantId]))) throw new AppError('İşletme veya paket bulunamadı.');
  const c = (await charge(t, { tenantId: i.tenantId, kind: 'abonelik', title: `${p.name} paketi, ${PERIOD[i.period].toLocaleLowerCase('tr')}`, amount: i.amount, planId: i.planId, period: i.period, by: admin.name }))!; await settleCharge(t, c.id, admin, { method: i.method ?? 'havale', note: i.note });
}
export async function specialDeal(t: Tx, admin: Who, i: { tenantId: string; planId: string; price: number; end: string; note: string; paid: boolean }) {
  if (i.end <= today()) throw new AppError('Bitiş tarihi ileri bir gün olmalı.'); const p = await t.one('select name from subscription_plans where id=$1', [i.planId]); if (!p) throw new AppError('Paketi seçin.');
  await t.q(`update subscriptions set plan_id=$2, period='ozel', status='active', started_at=now(), current_end=($3::date + 1)::timestamp at time zone 'Europe/Istanbul' - interval '1 second', custom_price=$4, custom_note=$5, notified_at=null, updated_at=now() where tenant_id=$1`, [i.tenantId, i.planId, i.end, i.price, i.note]);
  await t.q(`update platform_charges set status='iptal', note='Özel anlaşma yapıldı' where tenant_id=$1 and kind='abonelik' and status in ('bekliyor','basarisiz')`, [i.tenantId]);
  if (i.price) { const c = (await charge(t, { tenantId: i.tenantId, kind: 'diger', title: `${p.name}, özel anlaşma (${fmtDate(i.end)} tarihine kadar)`, amount: i.price, dueOn: today(), by: admin.name, note: i.note }))!; if (i.paid) await settleCharge(t, c.id, admin, { method: 'havale', note: i.note }); }
  await log(t, i.tenantId, admin, 'abonelik.ozel', { paket: p.name, tutar: i.price, bitis: i.end }); await emitBusiness(t, i.tenantId, { type: 'abonelik', key: `ozel:${i.end}:${Date.now()}`, title: 'Aboneliğiniz güncellendi', body: `${p.name} paketi, özel anlaşma. Bitiş: ${fmtDate(i.end)}.`, link: '/panel/abonelik' });
}

/** Dönem sonu yaklaşınca yenileme borcu açılır. Para kendiliğinden çekilmez; işletme öder, ödeme gelince süre uzar. */
export async function openRenewals(now = new Date()) {
  const n = await withPlatform(async (t) => {
    let k = 0; const days = (await t.one('select renew_days as d from platform_settings'))!.d;
    for (const s of await t.q(`select s.*, p.name, p.price_month, p.price_year from subscriptions s join subscription_plans p on p.id=s.plan_id join tenants t on t.id=s.tenant_id where t.status='active' and s.status in ('active','past_due') and s.period in ('month','year') and s.current_end < $1::timestamptz + make_interval(days=>$2::int) and not exists (select 1 from platform_charges c where c.tenant_id=s.tenant_id and c.kind='abonelik' and c.status in ('bekliyor','basarisiz'))`, [now, days])) {
      const amount = priceOf(s, s.period), end = today(new Date(s.current_end)); if (!amount) continue; const c = await charge(t, { tenantId: s.tenant_id, kind: 'abonelik', title: `${s.name} paketi, ${PERIOD[s.period].toLocaleLowerCase('tr')} yenileme`, amount, planId: s.plan_id, period: s.period, dueOn: end, dedupe: `yenile:${end}`, by: 'sistem' }); if (!c) continue; k++;
      await emitBusiness(t, s.tenant_id, { type: 'abonelik', key: `yenile:${end}`, title: 'Abonelik yenileme ödemeniz hazır', body: `${money(amount)}, son gün ${fmtDate(s.current_end)}.`, link: '/panel/abonelik' });
    }
    for (const a of await t.q(`select x.*, a.name, a.price, a.billing from tenant_addons x join platform_addons a on a.id=x.addon_id join tenants t on t.id=x.tenant_id where t.status='active' and x.status='aktif' and x.ends_at between $1::timestamptz and $1::timestamptz + make_interval(days=>$2::int) and a.price>0`, [now, days])) {
      const end = today(new Date(a.ends_at)), c = await charge(t, { tenantId: a.tenant_id, kind: 'ek_hizmet', title: `${a.name}, yenileme`, amount: a.price * a.qty, addonId: a.addon_id, qty: a.qty, period: a.billing, dueOn: end, dedupe: `yenile:${a.addon_id}:${end}`, by: 'sistem' }); if (!c) continue; k++;
      await emitBusiness(t, a.tenant_id, { type: 'abonelik', key: `yenile:${a.id}:${end}`, title: `${a.name} yenileme ödemesi hazır`, body: `${money(a.price * a.qty)}, son gün ${fmtDate(a.ends_at)}. Ödenmezse ek hak kapanır, verileriniz silinmez.`, link: '/panel/abonelik' });
    }
    return k;
  });
  return n;
}
/** Komisyon yalnızca oran girildiyse hesaplanır: ayın tahsil edilen sipariş tutarı eksi iadeler. */
export const commissionRows = (t: Tx, month: string) => t.q(`select t.id, t.name, coalesce(t.commission_bp,(select commission_bp from platform_settings)) as bp, x.net::float8 as net, (select status from platform_charges c where c.tenant_id=t.id and c.dedupe='komisyon:'||$1 and c.status<>'iptal') as done from tenants t join lateral (select coalesce(sum(case kind when 'tahsilat' then amount when 'iade' then -amount else 0 end),0) as net from payment_transactions p where p.tenant_id=t.id and to_char(p.created_at at time zone 'Europe/Istanbul','YYYY-MM')=$1) x on true where coalesce(t.commission_bp,(select commission_bp from platform_settings))>0 and x.net>0 order by t.name`, [month]);
export async function chargeCommission(t: Tx, admin: Who, month: string) { if (!/^\d{4}-\d{2}$/.test(month) || month >= today().slice(0, 7)) throw new AppError('Yalnızca bitmiş bir ay için komisyon çıkarılabilir.'); let n = 0; for (const r of await commissionRows(t, month)) { const amount = Math.round((r.net * r.bp) / 10000); if (r.done || amount <= 0) continue; if (await charge(t, { tenantId: r.id, kind: 'komisyon', title: `Komisyon, ${month}`, amount, dueOn: addDays(today(), 7), dedupe: `komisyon:${month}`, by: admin.name, note: `${money(r.net)} üzerinden yüzde ${(r.bp / 100).toLocaleString('tr-TR')}` })) { n++; await emitBusiness(t, r.id, { type: 'abonelik', key: `komisyon:${month}`, title: 'Komisyon borcunuz çıktı', body: `${month} dönemi: ${money(amount)}.`, link: '/panel/abonelik' }); } } await log(t, null, admin, 'komisyon.cikarildi', { ay: month, adet: n }); return n; }

// ───────── Online ödeme (platformun kendi hesabı) ─────────
export async function platformAccount(t: Tx): Promise<Account | null> { const r = await t.one(`select * from platform_payment_account where status='bagli'`); return r ? openAccount(r as any) : null; }
export async function beginCharge(tenantId: string, id: string, i: { ip: string; origin: string; buyer: { name: string; email: string; phone: string; address: string } }) {
  const x = await withPlatform(async (t) => { const c = isUuid(id) ? await t.one(`select * from platform_charges where id=$1 and tenant_id=$2 and status in ('bekliyor','basarisiz')`, [id, tenantId]) : null; if (!c) throw new AppError('Bekleyen ödeme bulunamadı.'); const acc = await platformAccount(t); if (!acc) throw new AppError('Kartla ödeme şu an kapalı. Havaleyle ödeyebilirsiniz.'); return { c, acc }; });
  const oid = newOid('P'), back = `${i.origin}/panel/abonelik/ode/${id}`, s = await startPayment(x.acc, { oid, amount: x.c.amount, title: x.c.title, buyer: { id: tenantId, ...i.buyer, address: i.buyer.address || 'Belirtilmedi', city: 'Belirtilmedi', ip: i.ip }, callbackUrl: `${i.origin}/api/odeme/iyzico`, backUrl: back });
  await withPlatform((t) => t.q('insert into platform_online_payments(tenant_id,charge_id,provider,mode,oid,token,frame_url,amount,back_url) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [tenantId, id, x.acc.provider, x.acc.mode, oid, s.token, s.frameUrl, x.c.amount, back])); return s;
}
export async function finishCharge(oid: string, r: Outcome): Promise<Outcome['state']> {
  return withPlatform(async (t) => {
    const p = await t.one('select p.*, c.title, c.status as cs from platform_online_payments p join platform_charges c on c.id=p.charge_id where oid=$1 for update', [oid]); if (!p) throw new AppError('Ödeme bulunamadı.'); if (p.status === 'odendi') return 'odendi'; if (r.state === 'bekliyor') return 'bekliyor'; if (r.state === 'odendi' && r.amount < p.amount) r = { ...r, state: 'basarisiz', error: 'Ödenen tutar uyuşmuyor.' }; if (r.state === 'basarisiz' && p.status === 'basarisiz') return 'basarisiz';
    await t.q(`update platform_online_payments set status=$2, provider_ref=$3, error=$4, finished_at=case when $2='inceleme' then null else now() end where id=$1`, [p.id, r.state, r.ref, r.error]); if (r.state === 'inceleme') return 'inceleme';
    if (r.state === 'basarisiz') { await t.q(`update platform_charges set status='basarisiz' where id=$1 and status='bekliyor'`, [p.charge_id]); await emitBusiness(t, p.tenant_id, { type: 'abonelik', key: `odeme-basarisiz:${p.id}`, title: 'Ödemeniz alınamadı', body: `${p.title}, ${money(p.amount)}. ${r.error} Yeniden deneyebilir veya havaleyle ödeyebilirsiniz.`, link: '/panel/abonelik' }); return 'basarisiz'; }
    if (['bekliyor', 'basarisiz'].includes(p.cs)) await settleCharge(t, p.charge_id, { name: 'ödeme kuruluşu' }, { method: 'online', provider: p.provider, ref: oid, note: p.mode === 'test' ? 'Deneme ödemesi' : '', amount: p.amount });
    else await emitPlatform(t, { type: 'odeme', key: `fazla:${p.id}`, title: `Kapanmış borca ödeme geldi: ${p.title}`, body: `${money(p.amount)}. İade etmeniz gerekebilir.`, link: `/yonetim/isletmeler/${p.tenant_id}`, priority: 1 }); return 'odendi';
  });
}
export async function checkCharge(oid: string) { const x = await withPlatform(async (t) => { const p = await t.one('select * from platform_online_payments where oid=$1', [oid]), r = await t.one('select * from platform_payment_account'); return { p, acc: r && p && r.provider === p.provider && r.mode === p.mode ? openAccount(r as any) : null }; }); if (!x.p) throw new AppError('Ödeme bulunamadı.'); if (['odendi', 'basarisiz'].includes(x.p.status) || !x.acc) return x.p.status as Outcome['state']; return finishCharge(oid, await queryPayment(x.acc, { oid, token: x.p.token })); }
export async function sweepCharges(now = new Date()) { for (const p of await withPlatform((t) => t.q(`select oid from platform_online_payments where status in ('bekliyor','inceleme') and created_at between $1::timestamptz - interval '2 days' and $1::timestamptz - interval '3 minutes' order by created_at limit 30`, [now]))) await checkCharge(p.oid).catch((e) => console.error('[odeme-sorgu]', (e as Error).message)); }
