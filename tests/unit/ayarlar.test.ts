// İşletme ayarları: telefon ve WhatsApp biçimlendirme, e-posta, sosyal medya alan kontrolü, vergi/TCKN doğrulama, değişen alanların kaydı, eksik bilgi listesi, alan adı barındırma durumu.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import * as S from '@/server/settings';
import { shop, type Shop } from './helpers';

let A: Shop;
const base: S.SettingsInput = { phone: '', whatsapp: '', email: '', address: '', social: {}, unvan: '', vergi_dairesi: '', vergi_no: '', mersis: '', etbis: '', kep: '', guest: true };
const save = (i: Partial<S.SettingsInput>) => withTenant(A.id, (t) => S.saveSettings(t, A.id, { id: A.owner, name: 'Sahip' }, { ...base, ...i }));
beforeAll(async () => { A = await shop('Ayar A', 'kurumsal'); });
afterAll(async () => { await closeDb(); });

describe('İşletme ayarları', () => {
  it('telefon ve WhatsApp tek biçimde saklanır; geçersiz numara reddedilir', () => {
    expect(S.phoneNorm('05321234567')).toBe('0532 123 45 67'); expect(S.phoneNorm('+90 (414) 111 22 33')).toBe('0414 111 22 33'); expect(S.phoneNorm('4141112233')).toBe('0414 111 22 33'); expect(S.phoneNorm('+49 30 1234567')).toBe('+49301234567');
    expect(() => S.phoneNorm('0532')).toThrow(/rakamlarla/); expect(() => S.phoneNorm('01234567890')).toThrow(/geçersiz/);
    expect(S.waNorm('0532 123 45 67')).toBe('905321234567'); expect(() => S.waNorm('0414 111 22 33')).toThrow(/cep/);
  });
  it('vergi numarası ve T.C. kimlik numarası denetim hanesiyle doğrulanır', () => {
    expect(S.vknOk('1234567890')).toBe(true); expect(S.vknOk('1234567891')).toBe(false); expect(S.vknOk('0123456789')).toBe(true);
    expect(S.tcknOk('10000000146')).toBe(true); expect(S.tcknOk('10000000147')).toBe(false); expect(S.tcknOk('01234567890')).toBe(false);
  });
  it('bütün hatalar birlikte söylenir ve hiçbir şey kaydedilmez', async () => {
    await expect(save({ phone: '12', email: 'yanlis', address: 'kısa', vergi_no: '1234567891', mersis: '12', social: { Instagram: 'https://facebook.com/x' }, kep: 'a@gmail.com' })).rejects.toThrow(/Telefon.*E-posta.*Adresi.*Instagram.*Vergi.*MERSİS.*KEP/s);
    expect((await withTenant(A.id, (t) => t.one('select email from tenant_settings')))!.email).not.toBe('yanlis');
  });
  it('geçerli bilgiler biçimlendirilip kaydedilir; yalnızca değişen alan adları işlem geçmişine yazılır, değerler yazılmaz', async () => {
    const r = await save({ phone: '0414 111 22 33', whatsapp: '0532 123 45 67', email: 'Iletisim@Ornek.com', address: 'Çarşı Mahallesi  Cumhuriyet Cad. No 5', social: { Instagram: 'instagram.com/ornek', X: 'https://twitter.com/ornek/' }, unvan: 'Örnek Gıda Ltd', vergi_no: '1234567890', kep: 'ornek@hs01.kep.tr' });
    expect(r.changed).toEqual(expect.arrayContaining(['phone', 'whatsapp', 'email', 'address', 'social', 'unvan', 'vergi_no', 'kep']));
    const s = (await withTenant(A.id, (t) => t.one('select * from tenant_settings')))!; expect(s).toMatchObject({ phone: '0414 111 22 33', whatsapp: '905321234567', email: 'iletisim@ornek.com', address: 'Çarşı Mahallesi Cumhuriyet Cad. No 5', kep: 'ornek@hs01.kep.tr' });
    expect(s.social).toEqual({ Instagram: 'https://instagram.com/ornek', X: 'https://twitter.com/ornek' }); expect(S.missing(s)).toEqual([]);
    const lg = (await withTenant(A.id, (t) => t.one(`select detail from activity_logs where action='ayar.guncellendi' order by id desc limit 1`)))!.detail; expect(lg.alanlar).toContain('Telefon'); expect(JSON.stringify(lg)).not.toContain('0414');
    const again = await save({ phone: '04141112233', whatsapp: '905321234567', email: 'iletisim@ornek.com', address: 'Çarşı Mahallesi Cumhuriyet Cad. No 5', social: { Instagram: 'https://instagram.com/ornek', X: 'https://twitter.com/ornek' }, unvan: 'Örnek Gıda Ltd', vergi_no: '1234567890', kep: 'ornek@hs01.kep.tr' });
    expect(again.changed).toEqual([]);
  });
  it('eksik bilgi listesi yayın denetimiyle aynı alanları gösterir', () => {
    expect(S.missing({ phone: '', address: '', legal: {} }).map(([k]) => k)).toEqual(['phone', 'address', 'unvan', 'vergi_no']);
  });
  it('barındırma erişim bilgisi yoksa alan adı bağlanmış gösterilmez', async () => {
    const old = process.env.VERCEL_API_TOKEN; delete process.env.VERCEL_API_TOKEN;
    expect(await S.attachHosting('www.ornek.com')).toEqual({ status: 'bekliyor', note: expect.stringContaining('platform ekibi') });
    if (old) process.env.VERCEL_API_TOKEN = old;
  });
});
