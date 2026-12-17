// Canlı sitede ziyaretçinin gezebileceği tek örnek mağaza. Ürünler ve fiyatlar deneme amaçlıdır; mağaza sipariş almaz, hesabına kimse giremez.
import { onVercel } from '@/lib/setup';
import { UNITS, slugify } from '@/lib/domain';
import { defaultMin, saveProduct } from './catalog';
import { withPlatform, withTenant } from './db';
import { SHOPS } from './demo-seed';
import { foodProducts } from './food-sample';
import { createTenant, entitlements } from './tenants';
export const SAMPLE = 'ornek-magaza', SAMPLE_FOOD = 'ornek-durumcu', SAMPLES = [SAMPLE, SAMPLE_FOOD];
/** Bir kez kurulur. Yönetici durdurursa durmuş kalır; hiç istenmiyorsa ORNEK_MAGAZA=0 yazılır. */
export async function ensureSample() {
  if (!(process.env.ORNEK_MAGAZA === '1' || (onVercel() && process.env.ORNEK_MAGAZA !== '0'))) return false;
  const a = await market(), b = await durumcu(); return a || b;
}
const NOTICE = 'Burası örnek mağazadır. Ürünler ve fiyatlar gerçek değildir, sipariş alınmaz.';
async function durumcu() {
  const had = await withPlatform((t) => t.one('select id from tenants where slug=$1', [SAMPLE_FOOD])), tid = (had?.id as string | undefined) ?? (await createTenant({ name: 'Örnek Dürümcü', slug: SAMPLE_FOOD, planKey: 'kurumsal', approve: true, publish: true, sectors: ['cig-kofte', 'doner', 'icecek', 'pastane-tatli'].map((key) => ({ key, subs: [] })), owner: { name: 'Örnek mağaza', email: 'ornek-durumcu@ornek.invalid' }, actor: { name: 'sistem' } })).tenantId;
  const done = await withTenant(tid, async (t) => { await t.one('select tenant_id from tenant_branding for update'); if (await t.one('select 1 from products limit 1')) return false; await t.q(`update tenant_branding set slogan='Acısı sizden, dürümü bizden', color_primary='#C8202F', color_secondary='#F5A11A', color_heading='#14264B', color_button='#C8202F'`); await t.q(`update tenant_settings set home_title='Dürümünüz nasıl olsun?', home_intro='Gramajını, acısını ve içindekileri seçin. Menüye içeceğinizi ekleyin.', email='', notice=$1`, [NOTICE]); await foodProducts(t, tid, await entitlements(t, tid), null); return true; });
  if (done) await withPlatform((t) => t.q(`update subscriptions set status='suspended' where tenant_id=$1`, [tid])); return done;
}
async function market() {
  const s = SHOPS[0], had = await withPlatform((t) => t.one('select id from tenants where slug=$1', [SAMPLE])); let id = had?.id as string | undefined;
  if (!id) id = (await createTenant({ name: 'Örnek Gurme Market', slug: SAMPLE, sectors: [{ key: 'sarkuteri-gurme', subs: [] }], planKey: 'kurumsal', approve: true, publish: true, owner: { name: 'Örnek mağaza', email: 'ornek-magaza@ornek.invalid' }, actor: { name: 'sistem' } })).tenantId;
  const tid = id;
  return withTenant(tid, async (t) => {
    // Yarıda kalan kurulum bir sonraki açılışta tamamlanır; aynı anda açılan iki sunucudan yalnız biri doldurur.
    await t.one('select tenant_id from tenant_branding for update'); if (await t.one('select 1 from products limit 1')) return false; await t.q('delete from categories'); // sektörün boş örnek kategorileri yerine örnek ürünlerin kategorileri
    const ent = await entitlements(t, tid);
    await t.q('update tenant_branding set slogan=$1,color_primary=$2,color_secondary=$3,color_heading=$4,color_button=$5', [s.slogan, ...s.colors]);
    await t.q(`update tenant_settings set home_title=$1, home_intro=$2, email='', notice=$3`, [s.title, s.intro, NOTICE]);
    await t.q(`update content_pages set body='Burası GURME PRO ile açılan bir mağazanın nasıl göründüğünü gösteren örnektir.' where slug='hakkimizda'`);
    let pos = 0;
    for (const [cat, list] of Object.entries(s.cats)) {
      const cid = (await t.one('insert into categories(tenant_id,name,slug,art,position) values ($1,$2,$3,$4,$5) returning id', [tid, cat, slugify(cat), list[0][3], pos++]))!.id;
      for (const [name, unit, price, art, description, sale, feat, at] of list) {
        const egg = name === 'Köy yumurtası', pid = await saveProduct(t, tid, ent, 'sistem', { name, unit, price, art, description, category_id: cid, sale_price: null, min_qty: egg ? 10 : defaultMin(unit), step: egg ? 5 : UNITS[unit].step, attributes: (at ?? []).map(([k, v]) => ({ k, v })), perishable: false, track_stock: false, status: 'active', featured: !!feat });
        if (sale) await t.q('update products set sale_price=$2, sale_started_at=now() where id=$1', [pid, sale]);
      }
    }
    return true;
  }).then(async (done) => { if (done) await withPlatform((t) => t.q(`update subscriptions set status='suspended' where tenant_id=$1`, [tid])); return done; });
}
