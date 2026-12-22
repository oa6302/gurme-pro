// Zamanlanmış işler. Hepsi yeniden çalıştırılabilir: tekrar, benzersiz olay anahtarlarıyla veritabanında engellenir.
import { withPlatform, withTenant, type Tx } from './db';
import { runSubscriptionCycle } from './subscription';
import { openRenewals, sweepCharges } from './billing';
import { sweepOnline } from './payments';
import { dispatch } from './dispatch';
import { BIZ_DEFAULT, emitBusiness, emitCustomer, emitOrder, type BizNotify } from './notify';
import { refresh, stockStats, storedReport, TARGET_DAYS, tips } from './analytics';
import { runRecurring } from './recurring';
import { publishDue, syncAccounts } from './social';
import { weeklyForecast } from './forecasting';
import { scanAlerts } from './warehouse';
import { scanPayments } from './procurement';
import { groupCustomers, tickCampaigns } from './campaigns';
import { addDays, fmtDay, fmtQty, money, slotInstant, today, weekday } from '@/lib/domain';

const hhmm = (now: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }).format(now);
async function eachTenant(fn: (t: Tx, ten: { id: string; name: string }, p: BizNotify) => Promise<void>) {
  for (const ten of await withPlatform((t) => t.q<{ id: string; name: string }>(`select id, name from tenants where status='active'`))) {
    try { await withTenant(ten.id, async (t) => fn(t, ten, { ...BIZ_DEFAULT, ...(await t.one('select notify from tenant_settings'))!.notify })); }
    catch (e) { console.error('[zamanlanmis-is]', ten.id, (e as Error).message); }
  }
}

/** Günün özeti – tamamı kayıtlardan sayılır. */
export async function dailyDigest(t: Tx, day: string) {
  const r = (await t.one(`select count(*) filter (where ist_day(created_at)=$1 and status not in ('iptal','iade'))::int as fresh, coalesce(sum(total) filter (where ist_day(completed_at)=$1 and status='tamamlandi'),0)::float8 as done,
    count(*) filter (where status in ('alindi','onaylandi','hazirlaniyor','yolda'))::int as pending, count(*) filter (where delivery_date=$1::date+1 and status in ('alindi','onaylandi','hazirlaniyor'))::int as tomorrow, count(*) filter (where ist_day(cancelled_at)=$1)::int as cancelled
    from orders where created_at > $1::date - interval '90 days'`, [day]))!;
  const critical = (await t.one(`select count(*)::int as n from stock_alerts where resolved_at is null and kind in ('kritik','tukendi')`))!.n;
  return { ...r, critical } as { fresh: number; done: number; pending: number; tomorrow: number; cancelled: number; critical: number };
}

/** Her birkaç dakikada bir: hatırlatmalar, günün özeti, zamanlanmış kampanyalar, gönderim kuyruğu. */
export async function runTick(now = new Date()) {
  const day = today(now), time = hhmm(now), tomorrow = addDays(day, 1);
  await eachTenant(async (t, ten, p) => {
    await tickCampaigns(t, ten.id, now);
    if (time >= p.onceki_gun_saat) {
      for (const o of await t.q(`select id, delivery_date, slot_start from orders where delivery_date=$1 and status in ('alindi','onaylandi','hazirlaniyor') and created_at < $2::timestamptz - interval '1 hour'`, [tomorrow, now]))
        await emitOrder(t, ten.id, o.id, 'hatirlatma', `hatirlatma:onceki-gun:${o.id}:${o.delivery_date}:${o.slot_start}`);
      for (const s of await t.q(`select branch_id, slot_label, count(*)::int as n from orders where delivery_date=$1 and status in ('alindi','onaylandi','hazirlaniyor') group by 1,2 order by 2`, [tomorrow]))
        await emitBusiness(t, ten.id, { type: 'hatirlatma', key: `yarin:${tomorrow}:${s.branch_id}:${s.slot_label}`, title: `Yarın ${s.slot_label}: ${s.n} sipariş`, body: `Hatırlatma: Yarın ${s.slot_label} saatleri arasında teslim edilmesi gereken ${s.n} siparişiniz bulunuyor.`, link: `/panel/hazirlik?gun=${tomorrow}`, branchId: s.branch_id });
    }
    if (p.once_saat > 0) for (const o of await t.q(`select id, branch_id, delivery_date, slot_start, slot_label from orders where delivery_date between $1 and $2 and status in ('alindi','onaylandi','hazirlaniyor') and created_at < $3::timestamptz - interval '30 minutes'`, [day, tomorrow, now])) {
      const start = slotInstant(o.delivery_date, o.slot_start).getTime();
      if (now.getTime() < start - p.once_saat * 3600e3 || now.getTime() >= start) continue;
      await emitOrder(t, ten.id, o.id, 'hatirlatma', `hatirlatma:once:${o.id}:${o.delivery_date}:${o.slot_start}`);
      const n = (await t.one(`select count(*)::int as n from orders where delivery_date=$1 and slot_start=$2 and branch_id=$3 and status in ('alindi','onaylandi','hazirlaniyor')`, [o.delivery_date, o.slot_start, o.branch_id]))!.n;
      await emitBusiness(t, ten.id, { type: 'hatirlatma', key: `once:${o.delivery_date}:${o.branch_id}:${o.slot_start}`, title: `${o.slot_label} teslimatı yaklaşıyor`, body: `${o.slot_label} aralığında teslim edilecek ${n} sipariş hazırlanmayı bekliyor.`, link: `/panel/hazirlik?gun=${o.delivery_date}`, branchId: o.branch_id });
    }
    if (time >= p.ozet_saat && p.gunluk_rapor) {
      const d = await dailyDigest(t, day);
      if (d.fresh || d.pending || d.done) await emitBusiness(t, ten.id, { type: 'gunluk_rapor', key: `ozet:${day}`, title: 'Günün özeti', body: `${d.fresh} yeni sipariş.\n${money(d.done)} tamamlanan satış cirosu.\n${d.pending} bekleyen sipariş.\n${d.critical} kritik stok uyarısı.\nYarın için ${d.tomorrow} planlanmış sipariş.`, safe: `${d.fresh} yeni, ${d.pending} bekleyen sipariş. Yarın için ${d.tomorrow} sipariş planlı.`, link: `/panel/istatistik/rapor?tur=gunluk&son=${day}` });
    }
    for (const b of await t.q(`select * from broadcasts where status='bekliyor' and scheduled_at<=$1 order by scheduled_at for update`, [now])) {
      let n = 0;
      for (const c of await groupCustomers(t, b.group_id)) if (await emitCustomer(t, ten.id, c.id, { kind: b.kind, key: `duyuru:${b.id}`, title: b.title, body: b.body, link: b.link || '/' })) n++;
      await t.q(`update broadcasts set status='gonderildi', recipients=$2 where id=$1`, [b.id, n]);
    }
  });
  await eachTenant(async (t, ten) => {
    // Değerlendirme isteği: teslimden 3 saat sonra, bir kez.
    for (const o of await t.q(`select o.id from orders o where o.status='tamamlandi' and o.completed_at between $1::timestamptz - interval '4 days' and $1::timestamptz - interval '3 hours' and o.completed_at > o.created_at and o.idempotency_key not like 'gecmis-%' and not exists (select 1 from notifications n where n.tenant_id=o.tenant_id and n.order_id=o.id and n.type='degerlendirme') limit 50`, [now])) await emitOrder(t, ten.id, o.id, 'degerlendirme', `degerlendirme:${o.id}`);
    for (const a of await t.q(`select a.id, o.order_no, o.branch_id, o.id as oid from courier_assignments a join orders o on o.id=a.order_id where a.status in ('atandi','bekliyor','yolda','ulasti') and a.due_at between $1::timestamptz - interval '6 hours' and $1::timestamptz`, [now])) await emitBusiness(t, ten.id, { type: 'siparis_degisti', key: `gecikti:${a.id}`, title: `#${a.order_no} teslimatı gecikti`, body: 'Söz verilen teslimat saati geçti.', link: '/panel/kurye', branchId: a.branch_id, orderId: a.oid });
  });
  for (const ten of await withPlatform((t) => t.q<{ id: string }>(`select t.id from tenants t join subscriptions s on s.tenant_id=t.id where t.status='active' and s.status<>'suspended'`))) for (const fn of [runRecurring, publishDue]) await fn(ten.id, now).catch((e) => console.error('[zamanlanmis-is]', ten.id, (e as Error).message));
  // Yarım kalan kart ödemeleri: aboneliği durmuş işletmede de müşterinin parası sahipsiz kalmaz.
  for (const x of await withPlatform((t) => t.q<{ id: string }>(`select distinct tenant_id as id from orders where pay_due_at < $1::timestamptz union select distinct tenant_id from online_payments where status in ('bekliyor','inceleme') and created_at > $1::timestamptz - interval '2 days'`, [now]))) await sweepOnline(x.id, now).catch((e) => console.error('[odeme-sorgu]', x.id, (e as Error).message));
  await sweepCharges(now).catch((e) => console.error('[odeme-sorgu]', (e as Error).message));
  return dispatch(100, now);
}

/** Günde bir kez: abonelikler, raporlar, son kullanma tarihi taraması, öneriler, saklama süresi temizliği. */
export async function runDaily(now = new Date()) {
  const yenileme = await openRenewals(now), subscription = { ...(await runSubscriptionCycle(now)), yenileme }, day = today(now); let reports = 0;
  await eachTenant(async (t, ten, p) => {
    await scanAlerts(t, ten.id, now);
    await scanPayments(t, ten.id, now);
    { const { planRecurring, remindDues } = await import('./finance'); await planRecurring(t, ten.id, now); await remindDues(t, ten.id, now); }
    await storedReport(t, ten.id, 'gunluk', addDays(day, -1));
    const end = addDays(day, -weekday(day)), w = await storedReport(t, ten.id, 'haftalik', end);
    if (w.created) reports++;
    if (w.created && (w.report.cur.orders || w.report.prev.orders)) await emitBusiness(t, ten.id, { type: 'haftalik_rapor', key: `hafta:${end}`, title: 'Haftalık raporunuz hazır', body: `${w.report.cur.orders} sipariş, ${money(w.report.cur.revenue)} satış.${w.report.events.length ? ' ' + w.report.events.join(' ') : ''}`, safe: 'Geçen haftanın satış raporu hazır.', link: `/panel/istatistik/rapor?tur=haftalik&son=${end}` });
    await refresh(t, ten.id); await weeklyForecast(t, ten.id, now);
    const week = addDays(day, 1 - weekday(day));
    for (const s of (await stockStats(t, {}, now)).filter((x) => x.fast && x.suggest > 0).slice(0, 5))
      await emitBusiness(t, ten.id, { type: 'stok', key: `yenile:${s.id}:${week}`, title: `${s.name} hızlı satılıyor`, body: `Son ${s.basis} günün satış hızına göre stok yaklaşık ${Math.max(0, Math.round(s.daysLeft!))} gün yeter. ${TARGET_DAYS} günlük ihtiyaç için yaklaşık ${fmtQty(s.suggest, s.unit, s.unit_label)} alım planlayabilirsiniz.`, link: `/panel/depo/stok?q=${encodeURIComponent(s.name)}` });
    const idle = (await tips(t, {}, now)).find((x) => x.kind === 'durgun');
    if (idle) await emitBusiness(t, ten.id, { type: 'urun', key: `durgun:${day.slice(0, 7)}`, title: idle.title, body: idle.text, link: idle.href });
    const old = (await t.one(`select count(*)::int as n from products p where status='active' and created_at < now() - interval '90 days' and not exists (select 1 from price_history h where h.product_id=p.id and h.created_at > now() - interval '90 days')`))!.n;
    if (old) await emitBusiness(t, ten.id, { type: 'urun', key: `fiyat:${day.slice(0, 7)}`, title: `${old} ürünün fiyatı 90 gündür değişmedi`, body: 'Maliyetleriniz değiştiyse fiyatları gözden geçirin.', link: '/panel/urunler' });
    await t.q(`delete from notifications where created_at < now() - make_interval(days => $1::int)`, [Math.max(30, p.saklama_gun)]);
  });
  for (const ten of await withPlatform((t) => t.q<{ id: string }>('select distinct tenant_id as id from social_accounts'))) await syncAccounts(ten.id, now).catch((e) => console.error('[sosyal]', (e as Error).message));
  await withPlatform(async (t) => {
    await t.q(`delete from shared_carts where expires_at < now() - interval '7 days'`);
    await t.q(`delete from sessions where expires_at < now()`); await t.q(`delete from customer_sessions where expires_at < now()`); await t.q(`delete from auth_tokens where expires_at < now() - interval '1 day'`);
    await t.q(`delete from rate_limits where reset_at < now()`); await t.q(`delete from carts where updated_at < now() - interval '60 days'`); await t.q(`delete from notifications where audience='platform' and created_at < now() - interval '365 days'`);
  });
  return { subscription, reports, gonderim: await dispatch(200, now), tarih: fmtDay(day) };
}
