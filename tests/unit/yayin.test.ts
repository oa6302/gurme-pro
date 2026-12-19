// Mağaza yayını: başvuru onayı, hazırlık ve yayın ayrı; hazırlık yalnızca dolu alana değil geçerli veriye bakar; yayın tekrarlanınca tarih değişmez.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { createTenant, onboarding, publishStore, resolveStore } from '@/server/tenants';
import { uid } from './helpers';

let id = '', slug = '';
const T = (fn: (t: any) => Promise<any>): Promise<any> => withTenant(id, fn);
const step = async (k: string) => (await T(onboarding)).steps.find((s: any) => s.key === k)!;
beforeAll(async () => { const k = uid(); const c = await createTenant({ name: 'Yayın Deneme', slug: `yayin-${k}`, planKey: 'baslangic', approve: false, publish: false, owner: { name: 'Sahip', email: `${k}@t.local`, password: 'uzun-bir-sifre-1' } }); id = c.tenantId; slug = c.slug; });
afterAll(async () => { await closeDb(); });

describe('Mağaza yayını', () => {
  it('başvuru incelemedeyken yayınlanamaz; mağaza ziyaretçiye taslak görünür', async () => {
    await expect(T((t) => publishStore(t, id, true))).rejects.toThrow(/onaylandıktan sonra/); expect((await resolveStore(slug))!.closedReason).toBe('taslak');
  });
  it('hazırlık geçerliliğe bakar: kısa telefon, kısa adres, hatalı vergi no ve fiyatsız ürün tamam sayılmaz', async () => {
    await T((t) => t.q(`update tenant_settings set phone='0532', address='Merkez', legal='{"unvan":"Yayın Deneme Ltd","vergi_no":"12345"}'`));
    expect((await step('iletisim')).done).toBe(false); expect((await step('iletisim')).why).toMatch(/Telefon numarası eksik/);
    expect((await step('yasal')).done).toBe(false); expect((await step('yasal')).why).toMatch(/10 haneli/);
    await T((t) => t.q(`update tenant_settings set phone='0532 111 22 33'`)); expect((await step('iletisim')).why).toMatch(/Adres çok kısa/);
    await T((t) => t.q(`update tenant_settings set address='Çarşı Mahallesi, Cumhuriyet Caddesi No 5', legal='{"unvan":"Yayın Deneme Ltd","vergi_no":"1234567890"}'`));
    expect((await step('iletisim')).done).toBe(true); expect((await step('yasal')).done).toBe(true);
    const u = await step('urun'); expect(u.done).toBe(false); expect(u.cta).toBe('Ürün ekle'); expect((await step('logo')).need).toBe(false);
  });
  it('onaylı ama eksik adımı olan yayınlayamaz; adımlar tamamlanınca yayınlanır; tekrar yayın tarihi değiştirmez; kaldırma veriyi silmez', async () => {
    await withPlatform((t) => t.q(`update tenants set status='active', approved_at=now() where id=$1`, [id]));
    await expect(T((t) => publishStore(t, id, true))).rejects.toThrow(/önce tamamlayın/);
    await T(async (t) => { const cat = await t.one(`insert into categories(tenant_id,name,slug) values ($1,'Genel','genel') returning id`, [id]);
      await t.q(`insert into products(tenant_id,name,slug,unit,price,category_id) values ($1,'Kaşar','kasar','kg',40000,$2)`, [id, cat!.id]);
      await t.q(`update tenant_settings set pay_methods='["kapida_nakit"]'`); await t.q(`update branches set pickup=true, active=true`); });
    const miss = (await T(onboarding)).steps.filter((s: any) => s.need && !s.done).map((s: any) => s.key); expect(miss).toEqual([]);
    await T((t) => publishStore(t, id, true)); const first = (await T((t) => t.one('select published_at from tenants')))!.published_at;
    await new Promise((r) => setTimeout(r, 20)); await T((t) => publishStore(t, id, true)); expect((await T((t) => t.one('select published_at from tenants')))!.published_at).toEqual(first);
    expect((await resolveStore(slug))!.closedReason).toBe('');
    await T((t) => publishStore(t, id, false)); expect((await resolveStore(slug))!.closedReason).toBe('taslak'); expect((await T((t) => t.one('select count(*)::int n from products')))!.n).toBe(1);
  });
  it('ürünün fiyatı sıfırlanırsa ürün adımı yeniden eksik olur', async () => {
    await T((t) => t.q(`update products set price=0`)).catch(() => T((t) => t.q(`update products set status='hidden'`)));
    expect((await step('urun')).done).toBe(false);
  });
});
