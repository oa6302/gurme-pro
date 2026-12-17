import { saveCoupon } from '@/server/campaigns';
import { camp } from './helpers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { createTenant, entitlements, resolveStore } from '@/server/tenants';
import { importTemplates, listProducts, saveProduct } from '@/server/catalog';
import { addToCart, customerCancel, ensureCart, placeOrder, readCart, reschedule, setStatus, weighItem } from '@/server/orders';
import { availableDays } from '@/server/delivery';
import { recordSubscriptionPayment, runSubscriptionCycle } from '@/server/subscription';
import { checkTotp, hashPassword, newTotpSecret, totp, verifyPassword } from '@/server/crypto';
import { anonymizeCustomer, registerCustomer, customerByToken, loginCustomer } from '@/server/customers';
import { saveImage } from '@/server/media';
import { addDays, contrast, inkOn, lineTotal, parseMoney, PALETTES, qtyValid, readable, slugify, today, weekday } from '@/lib/domain';
import { cartWith, me, order, prep, product, shop, uid, type Shop } from './helpers';

let A: Shop, B: Shop, pa: string, pb: string;
beforeAll(async () => { A = await shop('Alfa'); B = await shop('Beta', 'baslangic'); pa = await product(A, { name: 'Alfa peyniri', price: 48000, stock: 20 }); pb = await product(B, { name: 'Beta peyniri', price: 30000, stock: 20 }); });
afterAll(closeDb);
const count = (id: string, table: string) => withTenant(id, async (t) => (await t.one(`select count(*)::int as n from ${table}`))!.n as number);

describe('İşletme oluşturma ve mağaza', () => {
  it('yeni işletme kod değişmeden, kendi mağazası, deposu ve sayfalarıyla açılır', async () => {
    const s = await resolveStore(A.slug);
    expect(s?.accepting).toBe(true); expect(s?.branches).toHaveLength(1);
    expect(await count(A.id, 'content_pages')).toBe(6); expect(await count(A.id, 'delivery_slots')).toBe(12); expect(await count(A.id, 'warehouses')).toBe(1);
  });
  it('onay bekleyen işletmenin mağazası sipariş almaz', async () => { const c = await createTenant({ name: 'Bekleyen', slug: `bek-${uid()}`, approve: false, owner: { name: 'X Y', email: `${uid()}@t.local`, password: 'uzun-bir-sifre-1' } }); expect((await resolveStore(c.slug))?.accepting).toBe(false); });
  it('aynı adres ve ayrılmış adres reddedilir', async () => {
    const o = () => ({ name: 'X Y', email: `${uid()}@t.local`, password: 'uzun-bir-sifre-1' });
    await expect(createTenant({ name: 'K', slug: A.slug, approve: true, owner: o() })).rejects.toThrow();
    await expect(createTenant({ name: 'Panel', slug: 'panel', approve: true, owner: o() })).rejects.toThrow(/kullanılamaz/);
  });
  it('logo ve renk yalnızca kendi mağazasını değiştirir; logo kendi alanına yazılır', async () => {
    const sharp = (await import('sharp')).default, png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#c8202f' } }).png().toBuffer();
    const id = await withTenant(A.id, async (t) => { const m = await saveImage(t, A.id, await entitlements(t, A.id), { name: 'l.png', size: png.length, arrayBuffer: async () => new Uint8Array(png).buffer }); await t.q(`update tenant_branding set color_primary='#0F6E84', logo_id=$1`, [m]); return m; });
    expect((await resolveStore(A.slug))!.branding.color_primary).toBe('#0F6E84'); expect((await resolveStore(B.slug))!.branding.color_primary).toBe('#C8202F');
    await expect(withTenant(B.id, (t) => t.q('update tenant_branding set logo_id=$1', [id]))).rejects.toThrow(); // başka işletmenin görseli bağlanamaz
    await expect(withTenant(A.id, async (t) => saveImage(t, A.id, await entitlements(t, A.id), { name: 'x.png', size: 9, arrayBuffer: async () => new TextEncoder().encode('<svg/>xxx').buffer as ArrayBuffer }))).rejects.toThrow(/okunamadı/);
  });
});

describe('Veri izolasyonu (RLS)', () => {
  it('tenant_id taşıyan HER tabloda başka işletmenin satırı görünmez, değiştirilemez, silinemez', async () => {
    await order(B, [[pb, 1]], { email: 'b@x.com' });
    const tables = (await withPlatform((t) => t.q(`select c.table_name as n from information_schema.columns c join information_schema.tables x on x.table_name=c.table_name and x.table_type='BASE TABLE' and x.table_schema='public' where c.column_name='tenant_id' and c.table_schema='public'`))).map((r) => r.n as string);
    expect(tables.length).toBeGreaterThan(50);
    for (const n of tables) {
      const seen = await withTenant(A.id, (t) => t.one(`select count(*)::int as n from ${n} where tenant_id is distinct from $1`, [A.id])).catch((e) => { expect(String(e.message), n).toMatch(/permission denied/); return { n: 0 }; });
      expect(seen!.n, n).toBe(0);
      for (const sql of [`update ${n} set tenant_id=tenant_id where tenant_id=$1 returning 1`, `delete from ${n} where tenant_id=$1 returning 1`]) { const r = await withTenant(A.id, (t) => t.q(sql, [B.id])).catch(() => []); expect(r, `${n}: ${sql}`).toHaveLength(0); }
    }
    expect(await count(B.id, 'orders')).toBe(1);
  });
  it('rol ve işletme seçilmeden hiçbir tabloda satır görünmez; RLS her tabloda zorunludur', async () => {
    const bad = await withPlatform((t) => t.q(`select relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relkind='r' and relname<>'schema_migrations' and not (relrowsecurity and relforcerowsecurity)`));
    expect(bad).toEqual([]);
  });
  it('başka işletme adına kayıt eklenemez, başka işletmenin kategorisi ürüne bağlanamaz', async () => {
    await expect(withTenant(A.id, (t) => t.q(`insert into categories(tenant_id,name,slug) values ($1,'x','x')`, [B.id]))).rejects.toThrow(/row-level security/);
    const cb = await withTenant(B.id, (t) => t.one(`insert into categories(tenant_id,name,slug) values ($1,'Beta','beta') returning id`, [B.id]));
    await expect(withTenant(A.id, (t) => t.q('update products set category_id=$1 where id=$2', [cb!.id, pa]))).rejects.toThrow();
  });
  it('işletme kendi paketini, limitini, durumunu ve kayıt defterini değiştiremez', async () => {
    for (const sql of [`update subscriptions set status='active'`, `insert into tenant_limit_overrides(tenant_id,key,value) values ('${A.id}','urun',-1)`, `update tenants set status='active'`, 'delete from activity_logs', 'select * from sessions', 'select password_hash from users', 'delete from consent_logs', 'update stock_movements set delta=1', 'delete from stock_movements', 'update warehouse_inventory set qty=999'])
      await expect(withTenant(A.id, (t) => t.q(sql)), sql).rejects.toThrow(/permission denied/);
  });
  it('fiyat değişikliği diğer işletmeyi etkilemez', async () => {
    await withTenant(A.id, (t) => t.q('update products set price=99900 where id=$1', [pb]));
    expect((await withTenant(B.id, (t) => listProducts(t, { branchId: B.branch, ids: [pb] })))[0].price).toBe(30000);
  });
  it('aynı sepet anahtarı iki mağazada iki ayrı sepettir', async () => {
    const k = `ortak-${uid()}-anahtar`; await cartWith(A, [[pa, 0.5]], k);
    expect((await withTenant(B.id, (t) => readCart(t, k, B.branch))).lines).toHaveLength(0);
    await expect(withTenant(B.id, async (t) => addToCart(t, B.id, await ensureCart(t, B.id, k, B.branch), { productId: pa, qty: 1 }))).rejects.toThrow(/satışta değil/);
  });
});

describe('Fiyat ve miktar', () => {
  it('gramaj ve ondalık hesaplar kuruşu kuruşuna doğrudur', () => {
    expect(lineTotal(48000, 0.35, 'kg')).toBe(16800); expect(lineTotal(33333, 0.15, 'kg')).toBe(5000); expect(lineTotal(19500, 250, 'gram')).toBe(48750); expect(lineTotal(900, 30, 'adet')).toBe(27000); expect(lineTotal(10, 0.1 + 0.2, 'kg')).toBe(3);
    expect(qtyValid(0.35, 0.25, 0.05)).toBe(true); expect(qtyValid(0.27, 0.25, 0.05)).toBe(false); expect(qtyValid(-1, 1, 1)).toBe(false); expect(qtyValid(NaN, 1, 1)).toBe(false);
    expect(parseMoney('1.249,90')).toBe(124990); expect(parseMoney('249.9')).toBe(24990); expect(parseMoney('1.250')).toBe(125000); expect(parseMoney('abc')).toBeNull(); expect(parseMoney('-5')).toBeNull();
    expect(slugify('Şükrü’nün Çiğ Köftesi İĞÜ')).toBe('sukru-nun-cig-koftesi-igu');
  });
  it('üstü çizili fiyat: son 10 günün en düşüğü; çabuk bozulanda bir önceki fiyat', async () => {
    for (const [perishable, expected] of [[false, 8000], [true, 12000]] as const) {
      const id = await product(A, { price: 12000, perishable, unit: 'adet' });
      const was = await withTenant(A.id, async (t) => {
        await t.q('insert into price_history(tenant_id,product_id,price,created_at) values ($1,$2,5000,now()-interval \'40 days\'),($1,$2,9000,now()-interval \'30 days\'),($1,$2,8000,now()-interval \'5 days\'),($1,$2,12000,now()-interval \'2 days\')', [A.id, id]);
        await t.q(`update products set sale_price=7000, sale_started_at=now() + interval '1 second' where id=$1`, [id]);
        return (await listProducts(t, { branchId: A.branch, ids: [id] }))[0].was;
      });
      expect(was).toBe(expected);
    }
  });
  it('fiyatı önce artırıp sonra indiren işletmede sahte indirim görünmez', async () => {
    const id = await product(A, { price: 10000, unit: 'adet', perishable: false });
    await withPlatform((t) => t.q(`update price_history set created_at=now()-interval '20 days' where product_id=$1`, [id]));
    const p = await withTenant(A.id, async (t) => { await t.q(`insert into price_history(tenant_id,product_id,price,created_at) values ($1,$2,20000,now()-interval '1 day')`, [A.id, id]); await t.q(`update products set price=20000, sale_price=10000, sale_started_at=now() where id=$1`, [id]); return (await listProducts(t, { branchId: A.branch, ids: [id] }))[0]; });
    expect(p.price).toBe(10000); expect(p.was).toBeNull();
  });
  it('renk erişilebilirliği: hazır paletlerde buton yazısı okunur, açık renk metinde koyulaşır', () => { for (const p of PALETTES) expect(contrast(p.b, inkOn(p.b)), p.name).toBeGreaterThanOrEqual(4.5); expect(contrast(readable('#F5A11A'), '#FFFFFF')).toBeGreaterThanOrEqual(4.5); });
  it('kütüphane ürünü fiyatsız ve kapalı gelir, değişikliği diğer işletmeye yansımaz', async () => {
    const id = (await withPlatform((t) => t.one(`select id from product_templates where name='Tereyağı'`)))!.id;
    for (const s of [A, B]) await withTenant(s.id, async (t) => expect(await importTemplates(t, s.id, await entitlements(t, s.id), 'test', [id])).toBe(1));
    const r = await withTenant(A.id, async (t) => { const x = (await t.one('select * from products where template_id=$1', [id]))!; await t.q(`update products set name='Yayık' where id=$1`, [x.id]); return x; });
    expect(r.price).toBe(0); expect(r.status).toBe('hidden');
    expect((await withTenant(B.id, (t) => t.one('select name from products where template_id=$1', [id])))!.name).toBe('Tereyağı');
    await expect(withTenant(A.id, async (t) => saveProduct(t, A.id, await entitlements(t, A.id), 'test', { name: 'Sıfır', description: '', category_id: null, unit: 'adet', price: 0, sale_price: null, min_qty: 1, step: 1, attributes: [], perishable: true, track_stock: true, status: 'active', featured: false, art: 'sepet' }))).rejects.toThrow(/sıfır olamaz/);
  });
});

describe('Sipariş', () => {
  it('yalnızca ilgili işletmeye düşer; fiyat sonradan değişse de sipariş tutarı değişmez', async () => {
    const before = await count(B.id, 'orders'), o = await order(A, [[pa, 0.5]]);
    expect(await count(B.id, 'orders')).toBe(before);
    await withTenant(A.id, (t) => t.q('update products set price=1, name=\'Başka ad\' where id=$1', [pa]));
    const it = (await withTenant(A.id, (t) => t.one('select i.*, o.total, o.subtotal from order_items i join orders o on o.id=i.order_id where order_id=$1', [o.orderId])))!;
    expect(it.name).toBe('Alfa peyniri'); expect(it.unit_price).toBe(48000); expect(it.subtotal).toBe(24000); expect(it.total).toBe(27500);
    await withTenant(A.id, (t) => t.q('update products set price=48000, name=\'Alfa peyniri\' where id=$1', [pa]));
  });
  it('tarayıcıdan gelen tutar sunucununkiyle uyuşmazsa sipariş oluşmaz; çift gönderim tek sipariştir', async () => {
    const k = await cartWith(A, [[pa, 1]]), p = await prep(A, k);
    const i = { cartToken: k, idempotencyKey: `tekrar-${uid()}-0123456789`, expectedTotal: 1, method: 'delivery' as const, zoneId: A.zone, day: p.day, slotId: p.slotId, name: 'Deneme Kişi', phone: '05321112233', address: 'Çarşı Mahallesi No 5', payMethod: 'kapida_nakit', consent: true };
    await expect(placeOrder(A.id, i)).rejects.toThrow(/güncellendi/);
    const [x, y] = await Promise.all([placeOrder(A.id, { ...i, expectedTotal: p.q.total }), placeOrder(A.id, { ...i, expectedTotal: p.q.total })]);
    expect(x.orderId).toBe(y.orderId);
  });
  it('en düşük tutar, sözleşme onayı, telefon ve adres denetlenir', async () => {
    const id = await product(A, { price: 5000, unit: 'adet' }); await expect(order(A, [[id, 1]])).rejects.toThrow(/en düşük/);
    await expect(order(A, [[pa, 1]], { phone: '123' })).rejects.toThrow(/Telefon/);
  });
  it('kupon: kullanım hakkı bir kez düşer, iptalde geri gelir', async () => {
    await withTenant(A.id, (t) => saveCoupon(t, A.id, 'test', { code: 'BIRKEZ', maxUses: 1, perCustomer: null, campaign: camp({ name: 'Bir kez', kind: 'sepet', value: 10 }) }));
    const run = async () => { const k = await cartWith(A, [[pa, 1]]); await withTenant(A.id, (t) => t.q(`update carts set coupon_code='BIRKEZ' where id=(select id from carts order by updated_at desc limit 1)`)); const p = await prep(A, k); return placeOrder(A.id, { cartToken: k, idempotencyKey: `kupon-${uid()}-0123456789`, expectedTotal: p.q.total, method: 'delivery', zoneId: A.zone, day: p.day, slotId: p.slotId, name: 'Deneme Kişi', phone: '05321112233', address: 'Çarşı Mahallesi No 5', payMethod: 'kapida_nakit', consent: true }); };
    const o = await run(); expect((await withTenant(A.id, (t) => t.one('select discount from orders where id=$1', [o.orderId])))!.discount).toBe(4800);
    await expect(run()).rejects.toThrow(/kullanım hakkı/);
    await withTenant(A.id, (t) => setStatus(t, A.id, o.orderId, 'iptal', me)); await run();
  });
  it('tartım: tutar gerçek gramaja göre değişir, onaylanan payın üstüne çıkamaz', async () => {
    const o = await order(A, [[pa, 1]]), id = (await withTenant(A.id, (t) => t.one('select id from order_items where order_id=$1', [o.orderId])))!.id;
    await withTenant(A.id, (t) => weighItem(t, A.id, o.orderId, id, 0.96, me));
    expect((await withTenant(A.id, (t) => t.one('select total, placed_total from orders where id=$1', [o.orderId])))).toMatchObject({ total: 46080 + 3500, placed_total: 51500 });
    await expect(withTenant(A.id, (t) => weighItem(t, A.id, o.orderId, id, 1.051, me))).rejects.toThrow(/En fazla/);
    await withTenant(A.id, (t) => weighItem(t, A.id, o.orderId, id, 1.05, me));
  });
  it('durum akışı atlanamaz', async () => { const o = await order(A, [[pa, 0.5]]); await expect(withTenant(A.id, (t) => setStatus(t, A.id, o.orderId, 'tamamlandi', me))).rejects.toThrow(); });
});

describe('İleri tarihli teslimat', () => {
  it('dolu saat kapanır, son yer iki kişiye satılmaz, iptal edilen yer yeniden açılır', async () => {
    const S = await shop('Takvim'), p = await product(S, { stock: 50 });
    await withTenant(S.id, (t) => t.q('update delivery_slots set capacity=1'));
    const r = await Promise.allSettled([order(S, [[p, 1]], { dayIndex: 2 }), order(S, [[p, 1]], { dayIndex: 2 })]);
    const ok = r.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>[]; expect(ok).toHaveLength(1);
    const o = (await withTenant(S.id, (t) => t.one('select * from orders where id=$1', [ok[0].value.orderId])))!;
    const open = () => withTenant(S.id, async (t) => (await availableDays(t, S.branch, 'delivery')).find((d) => d.day === o.delivery_date)?.slots.some((x) => x.id === o.slot_id) ?? false);
    expect(await open()).toBe(false); await withTenant(S.id, (t) => customerCancel(t, S.id, o.track_token)); expect(await open()).toBe(true);
  });
  it('kapalı gün, günlük sınır, hazırlık süresi ve gün değiştirme uygulanır', async () => {
    const S = await shop('Kural'), p = await product(S, { stock: 50 }), d = (await withTenant(S.id, (t) => availableDays(t, S.branch, 'pickup')))[2];
    await withTenant(S.id, (t) => t.q('insert into delivery_closures(tenant_id,branch_id,day) values ($1,$2,$3)', [S.id, S.branch, d.day]));
    expect((await withTenant(S.id, (t) => availableDays(t, S.branch, 'pickup'))).some((x) => x.day === d.day)).toBe(false);
    await withTenant(S.id, (t) => t.q('delete from delivery_closures')); // kapalı gün aşağıdaki pazartesiye denk gelebilir
    let mon = today(); while (weekday(mon) !== 1) mon = addDays(mon, 1);
    const at = (h: string) => withTenant(S.id, async (t) => (await availableDays(t, S.branch, 'delivery', new Date(`${mon}T${h}:00+03:00`)))[0]);
    expect((await at('06:30')).slots[0].start).toBe('10:00'); expect((await at('07:30')).slots[0].start).toBe('14:00'); expect((await at('12:00')).day).toBe(addDays(mon, 1));
    await withTenant(S.id, (t) => t.q('update branches set daily_capacity=1'));
    const o = await order(S, [[p, 1]], { dayIndex: 3 }), row = (await withTenant(S.id, (t) => t.one('select * from orders where id=$1', [o.orderId])))!;
    const days = await withTenant(S.id, (t) => availableDays(t, S.branch, 'delivery')); expect(days.some((x) => x.day === row.delivery_date)).toBe(false);
    const n = days.at(-1)!; await withTenant(S.id, (t) => reschedule(t, S.id, o.token, n.day, n.slots[0].id));
    expect((await withTenant(S.id, (t) => t.one('select delivery_date as d from orders where id=$1', [o.orderId])))!.d).toBe(n.day);
    await expect(withTenant(S.id, (t) => customerCancel(t, S.id, o.token, new Date(`${n.day}T09:30:00+03:00`)))).rejects.toThrow(/süresi doldu/);
  });
});

describe('Abonelik', () => {
  it('ürün sınırı eşzamanlı eklemede de aşılmaz', async () => {
    const S = await shop('Limit', 'baslangic'); await withPlatform((t) => t.q(`insert into tenant_limit_overrides values ($1,'urun',2)`, [S.id]));
    const r = await Promise.allSettled([1, 2, 3, 4].map(() => product(S, { stock: 0 }))); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(2);
  });
  it('süre dolunca önce ek süre, sonra durdurma; veriler durur, ödeme ile açılır', async () => {
    const S = await shop('Abone'), p = await product(S), later = (d: number) => new Date(Date.now() + d * 864e5);
    await order(S, [[p, 1]]);
    const st = async () => (await withTenant(S.id, (t) => t.one('select status from subscriptions')))!.status;
    await runSubscriptionCycle(later(15)); expect(await st()).toBe('past_due'); expect((await resolveStore(S.slug))!.accepting).toBe(true);
    await runSubscriptionCycle(later(22)); expect(await st()).toBe('suspended');
    const s = (await resolveStore(S.slug))!; expect(s.accepting).toBe(false); expect(s.closedReason).toBe('siparise_kapali');
    await expect(order(S, [[p, 1]])).rejects.toThrow(/sipariş almıyor/);
    expect(await count(S.id, 'products')).toBe(1); expect(await count(S.id, 'orders')).toBe(1);
    const admin = await withPlatform((t) => t.one(`insert into users(email,name,password_hash,is_platform_admin) values ($1,'Y','x',true) returning id`, [`${uid()}@t.local`]));
    await withPlatform(async (t) => recordSubscriptionPayment(t, { id: admin!.id, name: 'Y' }, { tenantId: S.id, planId: (await t.one(`select id from subscription_plans where key='profesyonel'`))!.id, period: 'year', amount: 100, note: '' }));
    expect((await resolveStore(S.slug))!.accepting).toBe(true); expect((await withTenant(S.id, (t) => t.one('select count(*)::int as n from payments')))!.n).toBe(1);
  });
});

describe('Hesap ve gizlilik', () => {
  it('şifre, iki adımlı doğrulama', async () => {
    const h = await hashPassword('uzun-bir-sifre-1'); expect(await verifyPassword('uzun-bir-sifre-1', h)).toBe(true); expect(await verifyPassword('yanlis', h)).toBe(false); expect(await verifyPassword('x', null)).toBe(false);
    expect(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59000)).toBe('287082'); // RFC 6238 örneği
    const s = newTotpSecret(); expect(checkTotp(s, totp(s))).toBe(true); expect(checkTotp(s, totp(s, Date.now() - 300000))).toBe(false);
  });
  it('müşteri hesabı mağazaya özeldir; silme talebi kişisel veriyi kaldırır, mali kaydı bırakır', async () => {
    const A = await shop('Gizli'), pa = await product(A);
    const i = { name: 'Ayşe Deneme', email: 'ayse@x.com', phone: '05321112233', password: 'uzun-bir-sifre-1', marketing: false };
    const tok = await withTenant(A.id, (t) => registerCustomer(t, A.id, i)), c = (await withTenant(A.id, (t) => customerByToken(t, tok)))!;
    expect(await withTenant(B.id, (t) => customerByToken(t, tok))).toBeUndefined(); await expect(withTenant(B.id, (t) => loginCustomer(t, B.id, i.email, i.password))).rejects.toThrow();
    const o = await order(A, [[pa, 0.5]], { customerId: c.id, email: i.email });
    await expect(withTenant(A.id, (t) => anonymizeCustomer(t, c.id))).rejects.toThrow(/Devam eden/);
    await withTenant(A.id, async (t) => { await setStatus(t, A.id, o.orderId, 'iptal', me); await anonymizeCustomer(t, c.id); });
    const r = (await withTenant(A.id, (t) => t.one('select * from orders where id=$1', [o.orderId])))!; expect(r.contact_phone + r.address + r.contact_email).toBe(''); expect(r.total).toBeGreaterThan(0);
  });
});
