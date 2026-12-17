import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { briefing, buildReport, categoryStats, change, comparison, customerStats, forecast, heatmap, pairs, period, productStats, profitSummary, qtyByUnit, refresh, sortProducts, stockStats, storedReport, tips, totals } from '@/server/analytics';
import { csv } from '@/server/reports';
import { markPaid, setStatus } from '@/server/orders';
import { registerProvider, SendError } from '@/server/channels';
import { dispatch, notificationStats } from '@/server/dispatch';
import { dailyDigest, runTick } from '@/server/jobs';
import { checkTemplate, emitBusiness, emitCustomer, emitPlatform, setMarketing, unsubscribeKey, unsubscribeValid } from '@/server/notify';
import { registerCustomer, customerByToken } from '@/server/customers';
import { addDays, slotInstant, today } from '@/lib/domain';
import { me, notes, order, product, shop, staff, uid, type Shop } from './helpers';

afterAll(closeDb);
const done = async (s: Shop, id: string) => { for (const x of ['onaylandi', 'hazirlaniyor', 'yolda', 'tamamlandi']) await withTenant(s.id, (t) => setStatus(t, s.id, id, x, me, '', x === 'tamamlandi' ? 'kapida_nakit' : undefined)); };

describe('Satış ve İstatistikler', () => {
  let S: Shop, O: Shop, peynir: string, zeytin: string, cat: string; const T = <R,>(f: (t: import('@/server/db').Tx) => Promise<R>) => withTenant(S.id, f), d = today();
  beforeAll(async () => {
    S = await shop('Analiz'); O = await shop('Diger'); cat = (await T((t) => t.one(`insert into categories(tenant_id,name,slug) values ($1,'Peynir','peynir') returning id`, [S.id])))!.id;
    peynir = await product(S, { name: 'Peynir', price: 40000, cost: 30000, stock: 50, category: cat }); zeytin = await product(S, { name: 'Zeytin', price: 20000, stock: 50 });
    const a = await order(S, [[peynir, 1], [zeytin, 1]]), b = await order(S, [[peynir, 2]]), c = await order(S, [[peynir, 5]], { phone: '05339998877' }), r = await order(S, [[zeytin, 1]]), old = await order(S, [[peynir, 1]]);
    await done(S, a.orderId); await T((t) => setStatus(t, S.id, c.orderId, 'iptal', me)); await done(S, r.orderId); await T((t) => setStatus(t, S.id, r.orderId, 'iade', me)); void b;
    await T((t) => t.q(`update orders set created_at=created_at - interval '1 day' where id=$1`, [old.orderId])); await order(O, [[await product(O, { price: 999900, stock: 9 }), 1]]);
    await T((t) => refresh(t, S.id));
  });
  it('iptal ve iade ciroya girmez; ciro, tahsilat, iptal ve iade ayrı tutulur', async () => {
    const x = await T((t) => totals(t, d, d)); expect(x).toMatchObject({ orders: 2, completed: 1, pending: 1, cancelled: 1, returned: 1, revenue: 63500 + 83500, collected: 63500, completed_total: 63500, cancelled_total: 200000, returned_total: 23500 });
  });
  it('özet tablo ham siparişlerle birebir aynıdır ve tekrar hesaplama çift saymaz', async () => {
    const raw = async () => (await T((t) => t.one(`select sum(total)::float8 as s, count(*)::int as n from orders where status not in ('iptal','iade')`)))!, sum = async () => (await T((t) => t.one('select sum(revenue)::float8 as s, sum(orders)::int as n from sales_hourly')))!;
    expect(await sum()).toEqual(await raw()); await T((t) => t.q('insert into analytics_dirty select distinct tenant_id, day from sales_hourly on conflict do nothing')); await T((t) => refresh(t, S.id)); expect(await sum()).toEqual(await raw()); expect(await T((t) => refresh(t, S.id))).toBe(0);
  });
  it('ürün cirosu ve brüt kâr: maliyeti olmayan üründe kâr uydurulmaz', async () => {
    const p = await T((t) => productStats(t, d, d)), a = p.find((x) => x.id === peynir)!, b = p.find((x) => x.id === zeytin)!;
    expect(a).toMatchObject({ qty: 3, revenue: 120000, profit: 30000, orders: 2, prevQty: 1 }); expect(a.margin).toBeCloseTo(25); expect(a.pct).toBeCloseTo(200); expect(b).toMatchObject({ qty: 1, profit: null, cost: null });
    const s = await T((t) => profitSummary(t, d, d)); expect(s.net).toBeNull(); expect(s.full).toBe(false); expect(s.gross).toBe(30000); expect(s.coverage).toBeCloseTo(120000 / 140000);
    await T((t) => t.q('update products set cost=15000 where id=$1', [zeytin])); await T((t) => t.q(`insert into finance_entries(tenant_id,day,kind,category,amount,method,actor) values ($1,$2,'gider','Kira',5000,'banka','x')`, [S.id, d])); expect((await T((t) => profitSummary(t, d, d))).net).toBeNull(); // eski siparişe sonradan maliyet yazılmaz
    const c = await T((t) => categoryStats(t, d, d)); expect(c[0]).toMatchObject({ name: 'Peynir', revenue: 120000, orders: 2, profit: 30000, qtyText: '3 kg' });
  });
  it('yüzde değişim: önceki dönem sıfırsa hesaplanmaz; süren ay aynı güne kadar karşılaştırılır', async () => {
    expect(change(50, 0)).toBeNull(); expect(change(120, 100)).toBeCloseTo(20); const p = period('ay', new Date('2026-03-31T12:00:00+03:00')); expect([p.from, p.prevFrom, p.prevTo]).toEqual(['2026-03-01', '2026-02-01', '2026-02-28']);
    const h = period('hafta', new Date('2026-12-16T12:00:00+03:00')); expect([h.from, h.prevFrom, h.prevTo]).toEqual(['2026-12-14', '2026-12-07', '2026-12-09']);
    const c = await T((t) => comparison(t, 'bugun')); expect(c.cur.revenue).toBe(147000); expect(c.prev.revenue).toBe(43500);
  });
  it('farklı birimler toplanmaz, gram kilograma çevrilir', () => expect(qtyByUnit([{ unit: 'kg', unit_label: '', qty: 2 }, { unit: 'gram', unit_label: '', qty: 500 }, { unit: 'adet', unit_label: '', qty: 3 }])).toBe('2,5 kg, 3 adet'));
  it('müşteri telefonla tekilleşir; ısı haritası ve birliktelik gerçek siparişten gelir', async () => {
    const c = await T((t) => customerStats(t, d, d)); expect(c).toMatchObject({ total: 1, active: 1, repeat: 1, orders: 2 }); expect((await T((t) => heatmap(t, d, d))).flat().reduce((a, b) => a + b, 0)).toBe(2); expect(await T((t) => pairs(t, d, d))).toEqual([]);
  });
  it('veri azken tahmin ve öneri üretilmez; yeterliyse aralıklı ve dayanaklı üretilir', async () => {
    const mk = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ key: addDays(d, i - n), label: '', full: '', revenue: f(i), orders: f(i) ? 4 : 0 }));
    const few = forecast(mk(20, () => 1000)); expect(few.ok).toBe(false); expect(few.reason).toContain('20 gün'); expect(few.next7.total).toBe(0); expect(forecast([]).ok).toBe(false);
    const f = forecast(mk(84, () => 1000)); expect(f.ok).toBe(true); expect(f.next7.total).toBeCloseTo(7000); expect(f.next30.total).toBeCloseTo(30000); expect(f.next7.low).toBeLessThan(7000); expect(f.basisOrders).toBe(336); expect(f.quality).toBe('iyi');
    const E = await shop('Bos'); expect(await withTenant(E.id, (t) => tips(t))).toEqual([]); expect(await withTenant(E.id, (t) => briefing(t))).toEqual(['Bugün henüz sipariş gelmedi.']);
  });
  it('yönetici özeti ve rapor gerçek sayıları yazar; aynı dönem raporu bir kez üretilir', async () => {
    const b = await T((t) => briefing(t)); expect(b[0]).toContain('2 sipariş'); expect(b[0]).toContain('₺1.470,00'); const r = await T((t) => buildReport(t, 'gunluk', d)); expect(r.top[0].name).toBe('Peynir'); expect(r.cur.cancelled).toBe(1);
    const y = addDays(d, -1); expect((await T((t) => storedReport(t, S.id, 'gunluk', y))).created).toBe(true); expect((await T((t) => storedReport(t, S.id, 'gunluk', y))).created).toBe(false);
  });
  it('stok tahmini satış hızından gelir; sıralamalar doğru', async () => { const s = (await T((t) => stockStats(t))).find((x) => x.id === zeytin)!; expect(s.daysLeft).toBeNull(); const p = await T((t) => productStats(t, d, d)); expect(sortProducts(p, 'ciro')[0].id).toBe(peynir); expect(sortProducts(p, 'kar').map((x) => x.id)).toEqual([peynir]); });
  it('CSV: Türkçe Excel biçimi ve formül koruması', () => expect(csv(['Ad', 'Tutar'], [['=1+1', 12.5], ['a;b', 3]])).toBe('﻿Ad;Tutar\r\n\'=1+1;12,5\r\n"a;b";3'));
});

describe('Bildirim sistemi', () => {
  let S: Shop, B: Shop, p: string; const T = <R,>(f: (t: import('@/server/db').Tx) => Promise<R>) => withTenant(S.id, f);
  const sent: { to: string; title: string; text: string; url: string }[] = [];
  beforeAll(async () => { registerProvider('email', { name: 'deneme', async send(m) { sent.push(m); return 'ref-1'; } }); S = await shop('Bildirim'); B = await shop('Baska'); p = await product(S, { stock: 90 }); });
  const mails = (id: string) => T((t) => t.q(`select d.*, n.type, n.event_key from notification_deliveries d join notifications n on n.id=d.notification_id where n.order_id=$1 order by d.created_at`, [id]));

  it('1-2: sipariş iki tarafa, onay müşteriye bildirilir; dış gönderim siparişi bekletmez', async () => {
    const o = await order(S, [[p, 1]], { email: 'musteri@x.com' }); expect((await mails(o.orderId)).every((m) => m.status === 'kuyrukta')).toBe(true);
    const n = await notes(S.id, 'order_id=$1', [o.orderId]); expect(n.map((x) => x.audience).sort()).toEqual(['isletme', 'musteri']); const biz = n.find((x) => x.audience === 'isletme')!; expect(biz.title).toContain(`#${o.orderNo}`); expect(biz.body).toContain('Deneme Müşteri'); expect(biz.link).toBe(`/panel/siparisler/${o.orderId}`);
    await T((t) => setStatus(t, S.id, o.orderId, 'onaylandi', me)); await dispatch(); const m = sent.filter((x) => x.to === 'musteri@x.com'); expect(m.map((x) => x.title)).toEqual([expect.stringContaining('aldık'), expect.stringContaining('onaylandı')]); expect(m[0].text).toContain(`#${o.orderNo}`); expect(m[0].text).toContain('₺435,00');
    expect(sent.find((x) => x.to === S.email)!.text).not.toContain('Deneme Müşteri'); // e-postada müşteri adı yer almaz
  });
  it('3: iptal iki tarafa gider (müşteri iptali)', async () => { const o = await order(S, [[p, 1]], { email: 'i@x.com', dayIndex: 3 }); const { customerCancel } = await import('@/server/orders'); await T((t) => customerCancel(t, S.id, o.token)); const n = await notes(S.id, `order_id=$1 and type in ('iptal','siparis_iptal')`, [o.orderId]); expect(n.map((x) => x.audience).sort()).toEqual(['isletme', 'musteri']); });
  it('4: hatırlatmalar bir gün önce ve işletmenin belirlediği saatte, birer kez', async () => {
    const R = await shop('Hatir'), q = await product(R), o = await order(R, [[q, 1]], { dayIndex: 4 }), row = (await withTenant(R.id, (t) => t.one('select * from orders where id=$1', [o.orderId])))!; await withTenant(R.id, (t) => t.q(`update tenant_settings set notify='{"onceki_gun_saat":"17:00","once_saat":3}'`)); await withTenant(R.id, (t) => t.q(`update orders set created_at=now()-interval '2 days'`));
    const kinds = async () => (await notes(R.id, `event_key like 'hatirlatma:%' or event_key like 'yarin:%' or event_key like 'once:%'`)).map((x) => x.event_key.split(':').slice(0, 2).join(':')), eve = addDays(row.delivery_date, -1);
    await runTick(new Date(`${eve}T16:50:00+03:00`)); expect(await kinds()).toEqual([]); for (let i = 0; i < 3; i++) await runTick(new Date(`${eve}T17:05:00+03:00`)); expect(await kinds()).toHaveLength(2);
    const st = slotInstant(row.delivery_date, row.slot_start).getTime(); await runTick(new Date(st - 2.9 * 3600e3)); await runTick(new Date(st - 2 * 3600e3)); expect(await kinds()).toHaveLength(4);
    expect((await notes(R.id, `event_key like 'yarin:%'`))[0].body).toContain('1 siparişiniz');
  });
  it('5, 7, 9: stok uyarısı yalnızca doğru işletmenin yetkili personeline gider; şube sınırı korunur', async () => {
    const b2 = (await T((t) => t.one(`insert into branches(tenant_id,name) values ($1,'İkinci') returning id`, [S.id])))!.id; const sip = await staff(S, 'siparis_personeli'), urun = await staff(S, 'urun_yoneticisi'), sube = await staff(S, 'sube_yoneticisi', b2);
    const q = await product(S, { name: 'Uyarılı', stock: 6, min: 5.5 }), o = await order(S, [[q, 1]]); await T((t) => setStatus(t, S.id, o.orderId, 'onaylandi', me));
    const who = async (type: string, a: string) => (await notes(S.id, `type=$1 and (title like '%Uyarılı%' or order_id=$2)`, [type, a])).map((x) => x.user_id); const st = await who('stok', o.orderId); expect(st).toContain(S.owner); expect(st).toContain(urun); expect(st).not.toContain(sip); expect(st).not.toContain(sube);
    const ns = await who('yeni_siparis', o.orderId); expect(ns).toContain(sip); expect(ns).not.toContain(urun); expect(ns).not.toContain(sube); expect(await notes(B.id)).toEqual([]);
    await T((t) => emitBusiness(t, S.id, { type: 'gunluk_rapor', key: 'r1', title: 'Rapor', body: 'x', link: '/panel' })); expect((await notes(S.id, `event_key='r1'`)).map((x) => x.user_id)).toEqual([S.owner]);
    await expect(T((t) => emitBusiness(t, B.id, { type: 'stok', key: 'x', title: 'x', body: 'x', link: '/panel' }))).resolves.toBe(0); // başka işletmeye yazılamaz
  });
  it('6: günün özeti kayıtlarla aynıdır ve günde bir kez gider', async () => {
    const R = await shop('Ozet'), q = await product(R), a = await order(R, [[q, 1]]); await order(R, [[q, 1]]); await done(R, a.orderId); const g = await withTenant(R.id, (t) => dailyDigest(t, today())); expect(g).toMatchObject({ fresh: 2, done: 43500, pending: 1, critical: 0 });
    await withTenant(R.id, (t) => t.q(`update tenant_settings set notify='{"ozet_saat":"00:00"}'`)); const now = new Date(`${today()}T23:00:00+03:00`); await runTick(now); await runTick(now); const n = await notes(R.id, `type='gunluk_rapor'`); expect(n).toHaveLength(1); expect(n[0].body).toContain('2 yeni sipariş'); expect(n[0].body).toContain('₺435,00');
  });
  it('8: pazarlama yalnızca izinliye gider; kuyruktayken izin geri alınırsa gönderilmez; izin geçmişi tutulur', async () => {
    const mk = async (m: boolean) => (await T(async (t) => customerByToken(t, await registerCustomer(t, S.id, { name: 'İzin Deneme', email: `${uid()}@x.com`, phone: '05321112233', password: 'uzun-bir-sifre-1', marketing: m }))))!; const yes = await mk(true), no = await mk(false), e = (k: string) => ({ kind: 'kampanya', key: k, title: 'Kampanya', body: 'Metin', link: '/' });
    expect(await T((t) => emitCustomer(t, S.id, no.id, e('k1')))).toBeNull(); const id = await T((t) => emitCustomer(t, S.id, yes.id, e('k1'))); expect(id).toBeTruthy();
    await T((t) => setMarketing(t, S.id, yes.id, false, 'hesap sayfası')); await dispatch(); expect((await T((t) => t.one('select status, error, body from notification_deliveries where notification_id=$1', [id])))!).toMatchObject({ status: 'atlandi', error: 'Pazarlama izni geri alındı', body: expect.stringContaining('izin-iptal') });
    expect(await T((t) => emitCustomer(t, S.id, yes.id, e('k2')))).toBeNull(); expect((await T((t) => t.q('select granted from consent_logs where customer_id=$1 order by id', [yes.id]))).map((x) => x.granted)).toEqual([true, false]);
    const k = unsubscribeKey(S.id, yes.id); expect(unsubscribeValid(S.id, yes.id, k)).toBe(true); expect(unsubscribeValid(B.id, yes.id, k)).toBe(false); expect(unsubscribeValid(S.id, no.id, k)).toBe(false);
  });
  it('10: aynı olay ikinci kez bildirilmez (eşzamanlı da olsa)', async () => { const ev = { type: 'stok' as const, key: 'tek', title: 'a', body: 'b', link: '/panel' }; await Promise.all([1, 2, 3].map(() => T((t) => emitBusiness(t, S.id, ev)))); expect(await notes(S.id, `event_key='tek' and user_id=$1`, [S.owner])).toHaveLength(1); });
  it('11: hata kaydedilir, artan aralıklarla yeniden denenir, kalıcı hata durur, ölü cihaz silinir', async () => {
    let boom: () => never = () => { throw new SendError('sunucu kapalı'); }; registerProvider('email', { name: 'x', async send() { boom(); } }); registerProvider('web_push', { name: 'x', async send() { throw new SendError('410 Gone', true); } });
    const o = await order(S, [[p, 1]], { email: 'hata@x.com' }); const row = () => T((t) => t.one(`select d.* from notification_deliveries d join notifications n on n.id=d.notification_id where n.order_id=$1 and n.audience='musteri' and channel='email'`, [o.orderId]));
    await dispatch(200); let r = (await row())!; expect(r).toMatchObject({ status: 'kuyrukta', attempts: 1, error: 'sunucu kapalı' }); expect(new Date(r.scheduled_at).getTime()).toBeGreaterThan(Date.now() + 30e3); await dispatch(200); expect((await row())!.attempts).toBe(1);
    boom = () => { throw new SendError('adres yok', false, true); }; await dispatch(200, new Date(Date.now() + 2 * 60e3)); r = (await row())!; expect(r).toMatchObject({ status: 'hata', error: 'adres yok', attempts: 2 });
    await T((t) => t.q(`insert into push_subscriptions(tenant_id,kind,audience,user_id,endpoint) values ($1,'web','isletme',$2,'https://push.example/1')`, [S.id, S.owner])); await T((t) => emitBusiness(t, S.id, { type: 'stok', key: `push-${uid()}`, title: 'a', body: 'b', link: '/panel' })); await dispatch(200); expect(await T((t) => t.q('select 1 from push_subscriptions'))).toHaveLength(0);
    const s = await T((t) => notificationStats(t)); expect(s.channels.some((c) => c.channel === 'web_push' && c.status === 'hata')).toBe(true); registerProvider('web_push', null); registerProvider('email', { name: 'd', async send() {} });
  });
  it('sağlayıcı ayarlı değilse gönderildi denmez', async () => { registerProvider('email', null); const o = await order(S, [[p, 1]], { email: 'q@x.com' }); expect((await mails(o.orderId)).every((m) => m.status === 'atlandi' && /ayarlanmamış/.test(m.error))).toBe(true); });
  it('şablonda tutar, tarih, sipariş no elle yazılamaz; bilinmeyen alan reddedilir', () => { checkTemplate('onaylandi', 'Onaylandı', '{{ad}}, siparişiniz onaylandı.'); for (const b of ['Toplam 50 TL', 'Sipariş #1025', 'Teslim 14.30', '{{tutar}} ödeyin']) expect(() => checkTemplate('onaylandi', 'Başlık', b), b).toThrow(); });
  it('platform bildirimi işletmeden ayrıdır; ödeme olayı bildirilir', async () => {
    const a = (await withPlatform((t) => t.one(`insert into users(email,name,password_hash,is_platform_admin) values ($1,'A','x',true) returning id`, [`${uid()}@t.local`])))!.id; await withPlatform((t) => emitPlatform(t, { type: 'destek', key: `d-${uid()}`, title: 'Destek', body: 'x', link: '/yonetim' }));
    expect(await withPlatform((t) => t.q(`select 1 from notifications where user_id=$1`, [a]))).toHaveLength(1); expect(await notes(S.id, `audience='platform'`)).toHaveLength(0);
    const o = await order(S, [[p, 1]], { payMethod: 'kapida_kart' }); await T((t) => markPaid(t, S.id, o.orderId, me)); expect((await notes(S.id, `type='odeme' and order_id=$1`, [o.orderId])).length).toBeGreaterThan(0);
  });
});
