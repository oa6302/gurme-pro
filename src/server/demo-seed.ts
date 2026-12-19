// DENEME VERİSİ. Buradaki işletmeler, fiyatlar ve siparişler uydurmadır; yalnızca `npm run demo` ile yüklenir.
import { withPlatform, withTenant } from './db';
import { hashPassword } from './crypto';
import { createTenant, entitlements, log } from './tenants';
import { defaultMin, listProducts, saveProduct } from './catalog';
import { advancePurchase, receiveGoods, recordWaste, requestTransfer, advanceTransfer, savePurchase, scanAlerts } from './warehouse';
import { addDays, slugify, today } from '@/lib/domain';
import { refresh } from './analytics';
import { saveCampaign, saveCoupon } from './campaigns';
import { addToCart, ensureCart, placeOrder, quote, readCart, setStatus } from './orders';
import { availableDays } from './delivery';
import { foodProducts } from './food-sample';
import { registerCustomer, customerByToken } from './customers';
import { UNITS, type Unit } from '@/lib/domain';

export const DEMO_PW = 'GurmeDeneme2026';
type P = [string, Unit, number, string, string, number?, boolean?, [string, string][]?];
export const SHOPS: { name: string; slug: string; plan: string; sector: string; slogan: string; title: string; intro: string; colors: string[]; owner: string; cats: Record<string, P[]> }[] = [
  { name: 'Anadolu Sofrası', slug: 'gurme-a', plan: 'kurumsal', sector: 'Gurme market', slogan: 'Kahvaltıdan akşam yemeğine', title: 'Pazar kahvaltısının yarısı bizden, yarısı sizden',
    intro: 'Peyniri kestirin, zeytini tarttırın, yumurtayı ekleyin. Hangi gün isterseniz o gün kapınızda.', colors: ['#C8202F', '#F5A11A', '#14264B', '#C8202F'], owner: 'a@deneme.local',
    cats: {
      Peynir: [['Ezine tipi beyaz peynir', 'kg', 48000, 'peynir', 'Salamurada dinlenmiş, yarım yağlı.', undefined, true, [['Süt', 'Koyun, keçi, inek'], ['Saklama', '+4 °C']]], ['Eski kaşar', 'kg', 72000, 'peynir', 'Sert, kesilirken ufalanan kaşar.', 64900, true], ['Tulum peyniri', 'kg', 65000, 'peynir', 'Deri tulumda olgunlaşmış.']],
      Zeytin: [['Gemlik tipi siyah zeytin', 'kg', 32000, 'zeytin', 'Az tuzlu, etli taneler.', undefined, true], ['Kırma yeşil zeytin', 'kg', 26000, 'zeytin', 'Limon ve kekikle.']],
      'Bal ve reçel': [['Çiçek balı', 'adet', 42000, 'bal', 'Cam kavanozda.', undefined, true], ['Vişne reçeli', 'adet', 16500, 'recel', 'Taneli, az şekerli.'], ['Kayısı reçeli', 'adet', 15500, 'recel', 'Güneşte pişmiş.']],
      Kahvaltılık: [['Tereyağı', 'kg', 56000, 'tereyag', 'Yayıkta çalkalanmış.', 49900], ['Köy yumurtası', 'adet', 900, 'yumurta', 'Tane ile satılır.', undefined, true], ['Günlük süt', 'litre', 5200, 'sut', 'Cam şişede.']],
      Şarküteri: [['Kangal sucuk', 'kg', 89000, 'sucuk', 'Fermente, baharatlı.', undefined, true], ['Pastırma', 'gram', 19500, 'et', 'İnce dilim, çemenli.']],
      'Yağ ve salça': [['Erken hasat zeytinyağı', 'litre', 48000, 'zeytinyagi', 'Soğuk sıkım, koyu cam şişe.', undefined, true], ['Biber salçası', 'adet', 21000, 'salca', 'Güneşte kurutulmuş.']],
      Fırın: [['Ekşi mayalı ekmek', 'adet', 9500, 'ekmek', 'Taş fırında, 900 gram.']],
    } },
  { name: 'Ege Zeytin Evi', slug: 'gurme-b', plan: 'profesyonel', sector: 'Yöresel ürün', slogan: 'Ayvalık’tan sofranıza', title: 'Zeytin ağacından ne çıkarsa', intro: 'Sıkım, salamura ve kurutma kendi atölyemizde.', colors: ['#4C5B23', '#E0A526', '#2B3514', '#4C5B23'], owner: 'b@deneme.local',
    cats: { Zeytinyağı: [['Natürel sızma zeytinyağı', 'litre', 52000, 'zeytinyagi', 'Düşük asitli.', undefined, true], ['Riviera zeytinyağı', 'litre', 34000, 'zeytinyagi', 'Yemeklik.']], Zeytin: [['Sele zeytini', 'kg', 29500, 'zeytin', 'Kuru tuzlama.', undefined, true], ['Çizik yeşil zeytin', 'kg', 24000, 'zeytin', 'Ev usulü.']], Yöresel: [['Domates salçası', 'adet', 18500, 'salca', 'Odun ateşinde.'], ['Ceviz içi', 'gram', 5200, 'ceviz', 'Yeni mahsul.', undefined, true]] } },
  { name: 'Usta Kasap Şarküteri', slug: 'sarkuteri-c', plan: 'baslangic', sector: 'Kasap', slogan: 'Tartıya güvenin', title: 'Etiniz istediğiniz gibi kesilsin', intro: 'Siparişinize kesim notu ekleyin, hazırlarken uygulayalım.', colors: ['#C8202F', '#F5A11A', '#14264B', '#C8202F'], owner: 'c@deneme.local',
    cats: { Et: [['Dana kuşbaşı', 'kg', 74000, 'et', 'Yağsız, 2 santim küp.', undefined, true], ['Dana kıyma', 'kg', 68000, 'et', 'Tek çekim.', undefined, true]], Şarküteri: [['Kasap sucuk', 'kg', 82000, 'sucuk', 'Kendi imalatımız.', undefined, true]] } },
];
const PEOPLE = [['Elif Yıldız', '05320000001'], ['Murat Kaya', '05320000002'], ['Zeynep Arslan', '05320000003'], ['Hasan Çetin', '05320000004'], ['Ayşe Demir', '05320000005'], ['Kerem Şahin', '05320000006']];

export async function seedDemo() {
  if (await withPlatform((t) => t.one(`select 1 from users where email='yonetim@deneme.local'`))) return false;
  const pw = await hashPassword(DEMO_PW);
  await withPlatform(async (t) => {
    await t.q(`insert into users(email,name,password_hash,is_platform_admin) values ('yonetim@deneme.local','Platform Yöneticisi',$1,true)`, [pw]);
    for (const [k, m] of [['baslangic', 99000], ['profesyonel', 199000], ['kurumsal', 449000]] as const) await t.q('update subscription_plans set price_month=$2, price_year=$3 where key=$1', [k, m, m * 10]);
    await t.q(`insert into announcements(title,body) values ('Deneme ortamı','Buradaki ürün, fiyat ve siparişler örnektir.')`);
  });
  let rnd = 7; const R = (n: number) => (rnd = (rnd * 48271) % 2147483647) % n;
  for (const s of SHOPS) {
    const c = await createTenant({ name: s.name, slug: s.slug, sector: s.sector, phone: '0414 000 00 00', planKey: s.plan, approve: true, publish: true, owner: { name: ({ 'gurme-a': 'Selim Aydın', 'gurme-b': 'Nermin Oğuz', 'sarkuteri-c': 'Cemal Usta' } as Record<string, string>)[s.slug] ?? s.name, email: s.owner, password: DEMO_PW } });
    const prods = await withTenant(c.tenantId, async (t) => {
      const ent = await entitlements(t, c.tenantId);
      await t.q('update tenant_branding set slogan=$1,color_primary=$2,color_secondary=$3,color_heading=$4,color_button=$5', [s.slogan, ...s.colors]);
      await t.q(`insert into bank_accounts(tenant_id,bank,holder,iban) values (current_tenant(),'Örnek banka','Deneme hesabı, para göndermeyin','TR330006100519786457841326')`);
      await t.q(`update tenant_settings set home_title=$1, home_intro=$2, address='Örnek Mahallesi, Çarşı Caddesi No: 1', whatsapp='905320000000', legal=$3, lead_hours=2, pay_methods='["kapida_nakit","kapida_kart","isletmede_nakit","isletmede_kart","havale"]'`, [s.title, s.intro, JSON.stringify({ unvan: `${s.name} (deneme)`, vergi_dairesi: 'Örnek', vergi_no: '0123456789' })]);
      await t.q(`update branches set address='Örnek Mahallesi, Çarşı Caddesi No: 1', hours='{"hafta":"08:30–20:00","cumartesi":"08:30–20:00","pazar":"Kapalı"}'`);
      await t.q(`update content_pages set body=$1 where slug='hakkimizda'`, [`Bu bir deneme mağazasıdır.\n\n## ${s.slogan}\n${s.intro}`]);
      await t.q(`insert into delivery_zones(tenant_id,branch_id,name,areas,fee,min_order,free_over) values ($1,$2,'Merkez mahalleler','Çarşı, Yenişehir, Bahçelievler',3500,20000,75000),($1,$2,'Çevre ilçe','Organize sanayi ve köyler',7500,50000,150000)`, [c.tenantId, c.branchId]);
      await t.q(`insert into delivery_slots(tenant_id,branch_id,weekday,start_time,end_time,capacity) values ($1,$2,7,'10:00','13:00',6)`, [c.tenantId, c.branchId]);
      if (s.slug === 'gurme-a') {
        await t.q(`insert into banners(tenant_id,title,body,link) values ($1,'Yılbaşı sofrası siparişleri açıldı','31 Aralık için gününüzü şimdiden ayırın.','/urunler')`, [c.tenantId]);
        const b2 = (await t.one(`insert into branches(tenant_id,name,address,phone) values ($1,'Yenişehir','Yenişehir Mahallesi No: 8','0414 000 00 01') returning id`, [c.tenantId]))!;
        await t.q(`insert into warehouses(tenant_id,branch_id,name,code,kind,priority) values ($1,$2,'Yenişehir mağaza','YNS','sube',1)`, [c.tenantId, b2.id]);
        await t.q(`insert into warehouses(tenant_id,branch_id,name,code,kind,priority,sells) values ($1,$2,'Soğuk hava deposu','SGK','soguk',2,false)`, [c.tenantId, c.branchId]);
        await t.q(`insert into delivery_slots(tenant_id,branch_id,weekday,start_time,end_time,capacity) select $1,$2,d,'11:00','17:00',8 from generate_series(1,6) d`, [c.tenantId, b2.id]);
        await t.q(`insert into delivery_zones(tenant_id,branch_id,name,areas,fee,min_order,free_over) values ($1,$2,'Yenişehir','Yenişehir ve Bahçelievler',2500,15000,60000)`, [c.tenantId, b2.id]);
        await t.q(`insert into app_configs(tenant_id,app_name,application_id) values ($1,'Anadolu Sofrası','com.deneme.anadolusofrasi')`, [c.tenantId]);
      }
      let pos = 0; const ids: string[] = [];
      const houses = await t.q('select id, code from warehouses order by priority, code'), who = { name: 'deneme' }, sup: string[] = [];
      for (const n of ['Örnek Mandıra', 'Örnek Toptan Gıda']) sup.push((await t.one('insert into suppliers(tenant_id,name,contact,phone) values ($1,$2,$3,$4) returning id', [c.tenantId, n, 'Yetkili Kişi', '0414 000 00 10']))!.id);
      for (const [cat, list] of Object.entries(s.cats)) {
        const cid = (await t.one('insert into categories(tenant_id,name,slug,art,position) values ($1,$2,$3,$4,$5) returning id', [c.tenantId, cat, slugify(cat), list[0][3], pos++]))!.id;
        for (const [name, unit, price, art, desc, sale, feat, at] of list) {
          const per = !['bal', 'recel', 'salca', 'zeytinyagi', 'ceviz'].includes(art);
          const id = await saveProduct(t, c.tenantId, ent, 'deneme', { name, unit, price, art, description: desc, category_id: cid, sale_price: null, min_qty: name === 'Köy yumurtası' ? 10 : defaultMin(unit), step: name === 'Köy yumurtası' ? 5 : UNITS[unit].step, attributes: (at ?? []).map(([k, v]) => ({ k, v })), perishable: per, track_stock: true, status: 'active', featured: !!feat });
          if (sale) await t.q(`update products set sale_price=$2, sale_started_at=now()+interval '1 second' where id=$1`, [id, sale]);
          if (art === 'bal') for (const [k, v] of [['450 g', 42000], ['850 g', 74000]] as const) await t.q('insert into product_variants(tenant_id,product_id,name,price) values ($1,$2,$3,$4)', [c.tenantId, id, k, v]);
          const cost = Math.round(price * (0.6 + 0.02 * (ids.length % 8))), big = unit === 'gram' ? 9000 : unit === 'adet' ? (name.includes('yumurta') ? 450 : 30) : 24;
          const vs = (await t.q('select id, price from product_variants where product_id=$1', [id])), exp = per ? addDays(today(), [6, 14, 26, 45][ids.length % 4]) : addDays(today(), 400);
          for (const h of houses) for (const v of vs.length ? vs : [null]) {
            await receiveGoods(t, c.tenantId, who, { warehouseId: h.id, supplierId: sup[per ? 0 : 1], docNo: `IRS-${100 + ids.length}`, day: addDays(today(), -3), lines: [{ productId: id, variantId: v?.id, qty: big, unitCost: name === 'Pastırma' ? null : v ? Math.round(v.price * 0.65) : cost, lot: `L${200 + ids.length}`, expiresOn: exp }] });
            await t.q('insert into warehouse_levels(tenant_id,warehouse_id,product_id,variant_id,min_qty) values ($1,$2,$3,$4,$5)', [c.tenantId, h.id, id, v?.id ?? null, unit === 'gram' ? 1000 : unit === 'adet' ? 8 : 5]);
          }
          ids.push(id);
        }
      }
      return listProducts(t, { branchId: c.branchId, ids });
    });
    const n = { 'gurme-a': 26, 'gurme-b': 9, 'sarkuteri-c': 6 }[s.slug]!;
    for (let k = 0; k < n; k++) {
      const token = `deneme-${s.slug}-${k}-sepet-anahtari`;
      const [name, phone] = PEOPLE[R(PEOPLE.length)], method = R(5) === 0 ? 'pickup' as const : 'delivery' as const;
      const r = await withTenant(c.tenantId, async (t) => {
        const cart = await ensureCart(t, c.tenantId, token, c.branchId);
        for (let j = 0; j < 2 + R(4); j++) { const p = prods[R(prods.length)]; const v = p.variants[0]; await addToCart(t, c.tenantId, cart, { productId: p.id, variantId: v?.id, qty: p.unit === 'kg' ? 0.5 + 0.25 * R(3) : p.unit === 'gram' ? 200 : p.min_qty }).catch(() => {}); }
        const z = await t.one(`select id from delivery_zones where branch_id=$1 order by fee`, [c.branchId]);
        const days = await availableDays(t, c.branchId, method), d = days[k % Math.min(6, days.length)], rc = await readCart(t, token, c.branchId);
        return { z: z!.id, day: d.day, slot: d.slots[R(d.slots.length)].id, q: await quote(t, rc, method, z!.id) };
      });
      if (method === 'delivery' && r.q.subtotal < r.q.minOrder) continue;
      const o = await placeOrder(c.tenantId, { cartToken: token, idempotencyKey: token, expectedTotal: r.q.total, method, zoneId: r.z, day: r.day, slotId: r.slot, name, phone, address: 'Örnek Mahallesi, Deneme Sokak No: 5 Daire: 3', payMethod: R(2) ? 'kapida_kart' : 'kapida_nakit', consent: true });
      // Geçmiş siparişler raporlarda görünsün diye tarihleri geriye alınır.
      const back = k < n - 7 ? 1 + R(27) : 0;
      await withTenant(c.tenantId, async (t) => {
        const flow = back ? (R(9) === 0 ? ['iptal'] : ['onaylandi', 'hazirlaniyor', 'yolda', 'tamamlandi']) : [[], ['onaylandi'], ['onaylandi', 'hazirlaniyor'], []][k % 4];
        for (const st of flow) await setStatus(t, c.tenantId, o.orderId, st, { name: 'deneme' }, st === 'iptal' ? 'Müşteri vazgeçti' : '');
        if (back) await t.q(`update orders set created_at=now()-make_interval(days=>$2::int), delivery_date=current_date-$2::int where id=$1`, [o.orderId, back]);
      });
    }
  }
  const a = (await withPlatform((t) => t.one(`select id from tenants where slug='gurme-a'`)))!.id;
  await seedHistory(a);
  await seedCampaigns(a); await seedModules(a);
  for (const [mail, name, role] of [['siparis@deneme.local', 'Sipariş Personeli', 'siparis_personeli'], ['urun@deneme.local', 'Ürün Yöneticisi', 'urun_yoneticisi']])
    await withPlatform(async (t) => { const u = (await t.one('insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [mail, name, pw]))!; await t.q('insert into tenant_memberships(tenant_id,user_id,role_key) values ($1,$2,$3)', [a, u.id, role]); });
  await withTenant(a, async (t) => {
    const tok = await registerCustomer(t, a, { name: 'Elif Yıldız', email: 'musteri@deneme.local', phone: '05320000001', password: DEMO_PW, marketing: false });
    const c = (await customerByToken(t, tok))!;
    await t.q(`insert into customer_addresses(tenant_id,customer_id,title,line) values ($1,$2,'Ev','Örnek Mahallesi, Deneme Sokak No: 5 Daire: 3')`, [a, c.id]);
    await t.q(`update orders set customer_id=$1 where contact_phone='05320000001'`, [c.id]);
  });
  await createTenant({ name: 'Doğal Çiftlik', slug: 'dogal-ciftlik', sector: 'Organik ürün', approve: false, owner: { name: 'Seda Er', email: 'd@deneme.local', password: DEMO_PW } });
  await withPlatform((t) => log(t, null, { name: 'sistem' }, 'deneme.yuklendi'));
  await seedFood(pw);
  return true;
}

/** Grafiklerin ve tahminin görülebilmesi için geçmiş dönem siparişleri. Yalnızca deneme mağazasında, doğrudan yazılır. */
async function seedHistory(tenantId: string) {
  await withTenant(tenantId, async (t) => {
    const br = (await t.one('select id from branches where is_main'))!.id, day0 = today();
    const ps = (await listProducts(t, { branchId: br })).filter((p) => !p.variants.length), costs = new Map((await t.q('select id, cost from products')).map((x) => [x.id, x.cost]));
    const cust: string[] = []; for (const [n, ph] of PEOPLE) cust.push((await t.one('insert into customers(tenant_id,name,phone) values ($1,$2,$3) returning id', [tenantId, n, ph]))!.id);
    let seed = 11; const R = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const hours = [9, 10, 10, 11, 11, 12, 14, 16, 17, 18, 18, 18, 19, 19, 20, 21], wk = [0.8, 0.75, 0.85, 1, 1.35, 1.6, 0.9];
    const peynir = ps.find((p) => p.name.startsWith('Ezine'))!, zeytin = ps.find((p) => p.name.startsWith('Gemlik'))!, recel = ps.find((p) => p.name.startsWith('Vişne'))!;
    let no = 1; const orders: any[] = [], items: any[] = [];
    for (let d = 130; d >= 1; d--) {
      const day = addDays(day0, -d), w = new Date(day + 'T12:00:00Z').getUTCDay() || 7, n = Math.round((3 + (130 - d) / 45) * wk[w - 1] * (0.7 + R() * 0.6));
      for (let k = 0; k < n; k++) {
        const id = crypto.randomUUID(), st = R() < 0.05 ? 'iptal' : R() < 0.015 ? 'iade' : 'tamamlandi', pick = new Map<string, (typeof ps)[number]>();
        if (R() < 0.45) { pick.set(peynir.id, peynir); if (R() < 0.75) pick.set(zeytin.id, zeytin); }
        while (pick.size < 2 + Math.floor(R() * 3)) { const p = ps[Math.floor(R() * R() * ps.length)]; if (p.id === recel.id && d < 30 && R() < 0.75) continue; if (p.name === 'Tulum peyniri' && d < 35) { if (pick.size) break; continue; } pick.set(p.id, p); }
        let sub = 0;
        for (const p of pick.values()) { const q = p.unit === 'kg' ? 0.5 + 0.25 * Math.floor(R() * 4) : p.unit === 'gram' ? 200 : p.min_qty * (1 + Math.floor(R() * 2)), tot = Math.round(p.price * q / UNITS[p.unit].per); sub += tot; items.push({ id: crypto.randomUUID(), o: id, p: p.id, n: p.name, u: p.unit, q, up: p.price, t: tot, c: costs.get(p.id) ?? null, g: p.category_id, gn: p.category_name }); }
        const fee = sub >= 75000 ? 0 : 3500, pi = Math.floor(R() * R() * PEOPLE.length * 3), known = pi < PEOPLE.length, at = `${day}T${String(hours[Math.floor(R() * hours.length)]).padStart(2, '0')}:${String(Math.floor(R() * 60)).padStart(2, '0')}:00+03:00`;
        orders.push({ id, no: no++, st, at, day, c: cust[known ? pi : 0], nm: known ? PEOPLE[pi][0] : 'Misafir Müşteri', ph: known ? PEOPLE[pi][1] : `0533${String(1000000 + Math.floor(R() * 400))}`, s: sub, f: fee, t: sub + fee });
      }
    }
    await t.q(`insert into orders(id,tenant_id,branch_id,order_no,customer_id,status,method,delivery_date,slot_label,slot_start,contact_name,contact_phone,subtotal,delivery_fee,total,placed_total,pay_method,pay_status,idempotency_key,track_token,created_at,completed_at,cancelled_at)
      select (x->>'id')::uuid,$1,$2,(x->>'no')::int,(x->>'c')::uuid,x->>'st','delivery',(x->>'day')::date,'14:00–18:00','14:00',x->>'nm',x->>'ph',(x->>'s')::int,(x->>'f')::int,(x->>'t')::int,(x->>'t')::int,'kapida_kart',case x->>'st' when 'tamamlandi' then 'odendi' when 'iade' then 'iade' else 'bekliyor' end,'gecmis-'||(x->>'id'),'gecmis-'||(x->>'id'),(x->>'at')::timestamptz,case when x->>'st'='tamamlandi' then (x->>'at')::timestamptz end,case when x->>'st'='iptal' then (x->>'at')::timestamptz end from jsonb_array_elements($3::jsonb) x`, [tenantId, br, JSON.stringify(orders)]);
    await t.q(`insert into order_items(id,tenant_id,order_id,product_id,name,unit,qty,unit_price,line_total,unit_cost,category_id,category_name) select (x->>'id')::uuid,$1,(x->>'o')::uuid,(x->>'p')::uuid,x->>'n',x->>'u',(x->>'q')::numeric,(x->>'up')::int,(x->>'t')::int,(x->>'c')::int,(x->>'g')::uuid,x->>'gn' from jsonb_array_elements($2::jsonb) x`, [tenantId, JSON.stringify(items)]);
    await t.q(`insert into order_events(tenant_id,order_id,kind,actor,created_at) select tenant_id,id,'odendi','deneme',created_at from orders where idempotency_key like 'gecmis-%' and status='tamamlandi'`);
    await t.q(`insert into payment_transactions(tenant_id,order_id,kind,amount,method,actor,created_at) select tenant_id,id,'tahsilat',total,pay_method,'deneme',created_at from orders where idempotency_key like 'gecmis-%' and status in ('tamamlandi','iade') and total>0 union all select tenant_id,id,'iade',total,pay_method,'deneme',updated_at from orders where idempotency_key like 'gecmis-%' and status='iade' and total>0`);
    await t.q(`update orders set paid_amount=total, refunded_amount=case status when 'iade' then total else 0 end where idempotency_key like 'gecmis-%' and status in ('tamamlandi','iade')`);
    await t.q(`update products set created_at=now()-interval '140 days'`);
    await t.q(`insert into finance_entries(tenant_id,day,kind,category,amount,method,actor,supplier_id) values ($1,$2::date - 20,'gider','Kira',1500000,'banka','Selim Aydın',null),($1,$2::date - 12,'gider','Elektrik, su, doğal gaz',320000,'banka','Selim Aydın',null),($1,$2::date - 6,'gider','Yakıt ve ulaşım',145000,'nakit','Selim Aydın',null),($1,$2::date - 2,'tedarikci','Tedarikçi ödemesi',2500000,'banka','Selim Aydın',(select id from suppliers order by name limit 1))`, [tenantId, day0]);
    // Depo tarafı
    const wh = Object.fromEntries((await t.q('select id, code from warehouses')).map((x) => [x.code, x.id])), who = { name: 'deneme' };
    await recordWaste(t, tenantId, who, { warehouseId: wh.MGZ, productId: peynir.id, qty: 0.8, kind: 'bozulma', note: 'Ambalaj yırtılmış' });
    const tr = await requestTransfer(t, tenantId, who, { fromId: wh.SGK, toId: wh.MGZ, lines: [{ productId: peynir.id, qty: 5 }, { productId: zeytin.id, qty: 4 }] }); await advanceTransfer(t, tenantId, who, tr, 'gonder');
    const sup = (await t.one('select id from suppliers order by name limit 1'))!.id;
    const po = await savePurchase(t, tenantId, who, { supplierId: sup, warehouseId: wh.SGK, expectedOn: addDays(day0, 2), lines: [{ productId: peynir.id, qty: 40, unitPrice: 29000 }, { productId: ps[1].id, qty: 20, unitPrice: 43000 }] });
    await advancePurchase(t, who, po, 'onay_bekliyor', true); await advancePurchase(t, who, po, 'siparis_verildi', true);
    await scanAlerts(t, tenantId); await refresh(t, tenantId);
  });
}

async function seedCampaigns(tenantId: string) {
  await withTenant(tenantId, async (t) => {
    const id = async (n: string) => (await t.one('select id from products where name like $1', [n + '%']))!.id as string, cat = async (n: string) => (await t.one('select id from categories where name=$1', [n]))!.id as string, now = new Date(), at = (d: number) => new Date(now.getTime() + d * 864e5);
    const base = { description: '', buy: 0, get: 0, minCart: 0, maxDiscount: null, groupId: null, startsAt: at(-3), endsAt: at(6), priority: 5, stackable: false, withCoupon: false, totalLimit: null, customerLimit: null, stockQty: null, onStockEnd: 'durdur' as const, products: [], categories: [], window: null };
    await saveCampaign(t, tenantId, 'deneme', { ...base, name: 'Zeytin haftası', kind: 'urun', type: 'percent', value: 15, categories: [await cat('Zeytin')] });
    await saveCampaign(t, tenantId, 'deneme', { ...base, name: 'Pazar kahvaltısı paketi', kind: 'birlikte', type: 'percent', value: 12, products: [{ id: await id('Ezine'), qty: 0.5 }, { id: await id('Kırma'), qty: 0.5 }, { id: await id('Köy yumurtası'), qty: 10 }], acceptConflict: true });
    await saveCampaign(t, tenantId, 'deneme', { ...base, name: 'Üç reçel alana biri yarı fiyatına', kind: 'xaly', type: 'percent', value: 50, buy: 2, get: 1, products: [{ id: await id('Vişne'), qty: 1 }, { id: await id('Kayısı'), qty: 1 }] });
    await saveCampaign(t, tenantId, 'deneme', { ...base, name: '1.500 TL üzeri ücretsiz teslimat', kind: 'teslimat', type: 'percent', value: 100, minCart: 150000, endsAt: null });
    await saveCampaign(t, tenantId, 'deneme', { ...base, name: 'Yılbaşı sofrası', kind: 'urun', type: 'percent', value: 10, startsAt: at(10), endsAt: at(16), categories: [await cat('Peynir')] });
    await saveCoupon(t, tenantId, 'deneme', { code: 'SOFRA10', maxUses: 100, perCustomer: 1, campaign: { ...base, name: 'Hoş geldin kuponu', kind: 'sepet', type: 'percent', value: 10, minCart: 50000, maxDiscount: 15000, endsAt: at(45) } });
  });
}

/** Kurye, yorum, talep, düzenli sipariş, hedef marj, geçmiş tahmin ve paylaşım bağlantısı örnekleri. */
async function seedModules(a: string) {
  const { saveCourier, assign, autoAssign } = await import('./couriers'), { saveReviews, reply } = await import('./reviews'), { openClaim } = await import('./claims'), { saveRecurring } = await import('./recurring'), { storeForecast, closeForecasts } = await import('./forecasting'), { trackLink } = await import('./social'), { countCash } = await import('./finance');
  await withTenant(a, async (t) => {
    const br = (await t.one('select id from branches where is_main'))!.id, z = (await t.one('select id from delivery_zones where branch_id=$1 order by fee limit 1', [br]))!.id, now = Date.now();
    await t.q('update branches set lat=37.3587, lng=38.5176 where id=$1', [br]); await t.q('update delivery_zones set eta_min=25 where id=$1', [z]); await t.q('update suppliers set lead_days=2 where id=(select id from suppliers order by name limit 1)');
    const C = { email: '', branchId: br, external: false, state: 'musait', capacity: 12, zones: [], costPer: 3000, active: true }; const k1 = await saveCourier(t, a, { ...C, name: 'Yusuf Aksoy', phone: '05330000001' }); await saveCourier(t, a, { ...C, name: 'Deniz Korkmaz', phone: '05330000002', external: true });
    const op = await t.q(`select id, delivery_date from orders where status in ('onaylandi','hazirlaniyor') and method='delivery' and branch_id=$1 order by delivery_date`, [br]); for (const [i, o] of op.entries()) { await t.q('update orders set lat=$2, lng=$3 where id=$1', [o.id, 37.3587 + (i % 5) * 0.006 - 0.01, 38.5176 + (i % 3) * 0.009 - 0.008]); } if (op[0]) await assign(t, a, op[0].id, k1, { name: 'deneme' }).catch(() => {}); for (const d of new Set(op.map((o) => o.delivery_date as string))) await autoAssign(t, a, d, { name: 'deneme' }).catch(() => {});
    const say: [number, string][] = [[5, 'Peynir çok taze geldi, paketleme özenliydi.'], [5, 'Her hafta alıyorum, tadı hiç değişmiyor.'], [4, 'Lezzetli, biraz tuzlu geldi bana.'], [2, 'Paket ezilmişti, sos dökülmüş.'], [5, ''], [4, 'Teslimat saatinde geldi.'], [3, 'Beklediğimden yumuşaktı.']];
    const os = await t.q(`select o.id, o.track_token, (select json_agg(id) from (select id from order_items i where i.order_id=o.id limit 2) q) as it from orders o where status='tamamlandi' order by created_at desc limit 14`); let n = 0;
    for (const o of os) { const items = (o.it as string[]).map((itemId) => { const [rating, body] = say[n++ % say.length]; return { itemId, rating, body }; }); await t.q('update orders set completed_at=now()-interval \'2 days\' where id=$1', [o.id]); await saveReviews(t, a, { token: o.track_token, items, store: { quality: 4 + (n % 2), packaging: 3 + (n % 3), service: 5, body: '' } }); }
    const low = await t.one(`select id from product_reviews where rating=2 limit 1`); if (low) await reply(t, a, 'urun', low.id, 'Üzgünüz, paketleme yöntemimizi değiştirdik. Yeni siparişinizde telafi etmek isteriz.', 'Selim Aydın');
    const co = await t.one(`select o.track_token, (select id from order_items where order_id=o.id limit 1) as item from orders o where status='tamamlandi' order by created_at desc offset 2 limit 1`); if (co) await openClaim(t, a, { token: co.track_token, kind: 'hasarli', wanted: 'degisim', body: 'Kavanozun kapağı açılmış, yağı pakete sızmış.', items: [{ itemId: co.item, qty: 0.1 }] } as any).catch((e) => console.log('talep örneği:', e.message));
    const cu = (await t.one(`select id from customers where phone='05320000003' limit 1`))!.id, ps = await t.q(`select id, min_qty::float8 as q from products where name like 'Ezine%' or name like 'Gemlik%'`);
    await saveRecurring(t, a, { customerId: cu, branchId: br, name: 'Haftalık kahvaltılık', method: 'delivery', zoneId: z, address: 'Örnek Mahallesi, Deneme Sokak No: 9 Daire: 1', note: '', pay: 'kapida_kart', mode: 'onay', monthly: false, every: 7, nextDay: addDays(today(), 3), slotStart: '', items: ps.map((p) => ({ productId: p.id, variantId: null, qty: Math.max(p.q, 0.5) })), consent: true });
    await t.q('insert into pricing_rules(tenant_id,category_id,target_margin) select $1,id,35 from categories on conflict do nothing', [a]);
    for (const w of [28, 21, 14, 7]) await storeForecast(t, a, new Date(now - w * 864e5), true); await closeForecasts(t); await storeForecast(t, a);
    const camp = (await t.one(`select id from campaigns where name='Zeytin haftası'`))!.id; for (const [pl, c] of [['instagram', 18], ['whatsapp', 7]] as const) { const code = await trackLink(t, a, { platform: pl, campaign: camp }); await t.q(`insert into social_click_events(tenant_id,link_id,kind) select $1,l.id,'tik' from social_campaign_links l, generate_series(1,$3::int) where l.code=$2`, [a, String(code).split('/').pop(), c]); }
    await countCash(t, a, null, 185000, 'Açılış sayımı', 'Selim Aydın');
  });
}

/** Dürümcü: çoklu sektör, seçenek, menü, reçete, mutfak, masa. */
async function seedFood(pw: string) {
  const c = await createTenant({ name: 'Usta Dürüm', slug: 'durumcu-d', planKey: 'kurumsal', approve: true, publish: true, phone: '0414 000 00 04', sectors: ['cig-kofte', 'doner', 'icecek', 'pastane-tatli', 'ev-yemekleri'].map((key) => ({ key, subs: [] })), owner: { name: 'Halil Usta', email: 'usta@deneme.local', password: DEMO_PW } }), tid = c.tenantId;
  const x = await withTenant(tid, async (t) => {
    const ent = await entitlements(t, tid), wh = (await t.one('select id from warehouses'))!.id; await t.q(`update tenant_branding set slogan='Acısı sizden, dürümü bizden'`); await t.q(`update tenant_settings set home_title='Dürümünüz nasıl olsun?', home_intro='Gramajını, acısını ve içindekileri seçin. Menüye içeceğinizi ekleyin.', address='Örnek Mahallesi, Çarşı Caddesi No: 14', reservations=true`); await t.q(`update delivery_slots set start_time='00:00', end_time='23:59' where start_time='10:00'`);
    const p = await foodProducts(t, tid, ent, { warehouseId: wh }); await t.q(`insert into delivery_zones(tenant_id,branch_id,name,areas,fee,min_order,free_over) values ($1,$2,'Merkez','Çarşı, Yenişehir',2000,10000,50000)`, [tid, c.branchId]);
    const { saveTable } = await import('./kitchen'), st = async (n: string, cs: string[]) => { const id = (await t.one('insert into preparation_stations(tenant_id,name) values ($1,$2) returning id', [tid, n]))!.id; await t.q('update categories set station_id=$1 where name=any($2::text[])', [id, cs]); return id; };
    await st('Tezgâh', ['Çiğ köfte dürüm', 'Porsiyon çiğ köfte', 'Kilogramla çiğ köfte', 'Et döner', 'Tavuk döner', 'İskender']); const bar = await st('İçecek ve tatlı', ['İçecekler', 'Şerbetli tatlılar']); const tb: string[] = []; for (let i = 1; i <= 8; i++) tb.push(await saveTable(t, tid, { branchId: c.branchId, name: `Masa ${i}`, area: i < 6 ? 'Salon' : 'Bahçe', seats: i % 3 ? 4 : 2, active: true })); await t.q(`update dining_tables set token='deneme-masa-' || position`);
    return { p, tb, bar }; });
  await withPlatform(async (t) => { for (const [e, n, r, s] of [['mutfak@deneme.local', 'Sevda Ocak', 'mutfak_personeli', null], ['bar@deneme.local', 'Emre Bar', 'mutfak_personeli', x.bar], ['garson@deneme.local', 'Can Servis', 'garson', null]] as const) { const u = (await t.one('insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [e, n, pw]))!.id; await t.q('insert into tenant_memberships(tenant_id,user_id,role_key,station_id) values ($1,$2,$3,$4)', [tid, u, r, s]); } });
  const buy = async (k: number, ls: { p: string; v?: string; o?: string[]; q?: number; n?: string }[], o: { table?: string; note?: string; allergy?: string; pickup?: boolean }) => {
    const token = `deneme-durum-${k}-sepet-anahtari`, q = await withTenant(tid, async (t) => { const cart = await ensureCart(t, tid, token, c.branchId); for (const l of ls) { const [pr] = await listProducts(t, { branchId: c.branchId, ids: [l.p] }), all = pr.options.flatMap((g) => g.options), ids = [...new Set([...all.filter((y) => y.def && !l.o?.some((n) => pr.options.find((g) => g.options.includes(y))!.options.some((z) => z.name === n) && pr.options.find((g) => g.options.includes(y))!.max === 1)).map((y) => y.id), ...(l.o ?? []).map((n) => all.find((y) => y.name === n)!.id)])]; await addToCart(t, tid, cart, { productId: l.p, variantId: l.v ? pr.variants.find((y) => y.name === l.v)!.id : null, qty: l.q ?? 1, options: ids, note: l.n }); } const z = (await t.one('select id from delivery_zones'))!.id; return { z, q: await quote(t, await readCart(t, token, c.branchId), o.table ? 'masa' : o.pickup ? 'pickup' : 'delivery', z) }; });
    return (await placeOrder(tid, { cartToken: token, idempotencyKey: `deneme-durum-${k}-0123456789`, expectedTotal: q.q.total, method: o.table ? 'masa' : o.pickup ? 'pickup' : 'delivery', tableId: o.table, people: o.table ? 3 : null, asap: !o.table, zoneId: q.z, day: '', slotId: '', name: PEOPLE[k % 6][0], phone: o.table ? '' : PEOPLE[k % 6][1], address: 'Örnek Mahallesi, Deneme Sokak No: 5', payMethod: 'kapida_nakit', consent: true, note: o.note, allergyNote: o.allergy })).orderId; };
  const { p, tb } = x, { kitchenStep } = await import('./kitchen'), who = { name: 'Halil Usta' }, step = (id: string, a: 'onayla' | 'basla' | 'hazir') => withTenant(tid, (t) => kitchenStep(t, tid, id, a, who));
  await buy(1, [{ p: p.ck, v: '150 gram', o: ['Çok acılı', 'Ekstra lavaş'], q: 2, n: 'Biri soğansız olsun' }, { p: p.ay, q: 2 }], { note: 'Zile basmayın, bebek uyuyor' }); await buy(2, [{ p: p.m2, o: ['Az acılı', 'Şalgam'] }], { allergy: 'Susama alerjim var', pickup: true });
  await step(await buy(3, [{ p: p.et, v: '150 gram', o: ['Acı sos', 'Ekstra et (50 g)'] }, { p: p.sa }], {}), 'onayla'); const a = await buy(4, [{ p: p.tv, v: '100 gram', o: ['Özel sos', 'Patates'], q: 3 }], {}); await step(a, 'basla');
  const b = await buy(5, [{ p: p.por, o: ['Orta acılı'] }, { p: p.ay }], { table: tb[1] }); await step(b, 'basla'); await step(b, 'hazir'); await buy(6, [{ p: p.ck, v: '100 gram', o: ['Acısız'], q: 2 }], { table: tb[1], note: 'Çocuklar için' }); const d = await buy(7, [{ p: p.m1, o: ['Orta acılı'], q: 2 }], { table: tb[4] }); await step(d, 'basla');
}
