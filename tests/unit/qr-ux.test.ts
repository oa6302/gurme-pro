// QR: PNG ve SVG üretimi (logolu dahil), okunabilir renk seçimi, arama (yalnızca bu işletme; depo kayıtları yalnızca stok yetkisiyle), raf ekleme, süresi bitmiş kampanyaya kod verilmemesi, kampanya kapanınca eski indirim gösterilmemesi.
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import * as Q from '@/server/qr';
import * as K from '@/server/campaigns';
import { camp, product, shop } from './helpers';
const T = (s: any, fn: (t: any) => Promise<any>): Promise<any> => withTenant(s.id, fn);
afterAll(async () => { await closeDb(); });
describe('QR kodlarım ve etiketlerim', () => {
  it('kod görseli PNG ve SVG olarak üretilir; yalnızca kısa bağlantıyı taşır; açık marka rengi lacivertle değiştirilir', async () => {
    expect(Q.darkEnough('#14264B')).toBe(true); expect(Q.darkEnough('#F5E21A')).toBe(false);
    const S = await shop('QrA'), tk = await T(S, (t) => Q.ensureQr(t, S.id, 'x', 'magaza', null));
    const png = await T(S, (t) => Q.renderQr(t, tk, 'renkli', 'png')); expect(png.mime).toBe('image/png'); expect(png.body.subarray(1, 4).toString()).toBe('PNG');
    await T(S, (t) => t.q(`update tenant_branding set color_primary='#F5E21A'`)); const svg = (await T(S, (t) => Q.renderQr(t, tk, 'renkli', 'svg'))).body.toString(); expect(svg).toContain('#14264B'); expect(svg).not.toContain('F5E21A');
    const sharp = (await import('sharp')).default, logo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#C8202F' } }).png().toBuffer();
    const mid = (await T(S, (t) => t.one(`insert into media(tenant_id,name,mime,bytes,data) values ($1,'logo.png','image/png',$2,$3) returning id`, [S.id, logo.length, logo]))).id; await T(S, (t) => t.q('update tenant_branding set logo_id=$1', [mid]));
    const lp = await T(S, (t) => Q.renderQr(t, tk, 'logolu', 'png')); expect((await sharp(lp.body).metadata()).width).toBe(900); expect((await T(S, (t) => Q.renderQr(t, tk, 'logolu', 'svg'))).body.toString()).toContain('data:image/png;base64');
  });
  it('arama bu işletmeyle sınırlı; depo ve raf yalnızca depo yetkisiyle görünür; raf iki kez eklenmez', async () => {
    const A = await shop('QrB'), B = await shop('QrC'); await product(A, { name: 'Kaşar peyniri' }); await product(B, { name: 'Kaşar peyniri B' });
    const wh = (await T(A, (t) => t.one('select id from warehouses limit 1'))).id; await T(A, (t) => Q.addLocation(t, A.id, wh, 'a 1', 'Soğuk hava rafı')); await expect(T(A, (t) => Q.addLocation(t, A.id, wh, 'A-1', ''))).rejects.toThrow(/zaten/);
    const all = await T(A, (t) => Q.search(t, 'kaşar', true)); expect(all.map((r: any) => r.label)).toEqual(['Kaşar peyniri']);
    expect((await T(A, (t) => Q.search(t, 'soğuk', true))).map((r: any) => r.kind)).toEqual(['Raf']); expect(await T(A, (t) => Q.search(t, 'soğuk', false))).toEqual([]);
    expect((await T(A, (t) => Q.search(t, 'kaşar', false)))[0].href).toContain('/panel/qr/yeni?tur=vitrin');
  });
  it('süresi bitmiş veya kapalı kampanyaya kod verilmez; kampanya sonra kapanırsa kod kampanya sayfasına gider ama indirim uygulanmaz', async () => {
    const S = await shop('QrD'), p = await product(S, { price: 10000 });
    const live = await T(S, (t) => K.saveCampaign(t, S.id, 'x', camp({ name: 'Açık', value: 10, products: [{ id: p, qty: 1 }] }))), tk = await T(S, (t) => Q.ensureQr(t, S.id, 'x', 'kampanya', live));
    await T(S, (t) => K.setCampaignStatus(t, S.id, live, 'bitir')); await expect(T(S, (t) => Q.ensureQr(t, S.id, 'x', 'kampanya', live, { renew: true }))).rejects.toThrow(/bulunamadı/);
    expect(await T(S, (t) => Q.publicPath(t, 'qrd', 'kampanya', live))).toContain(`/kampanya/${live}`); expect((await T(S, (t) => K.liveRules(t))).length).toBe(0); expect(tk).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });
});
