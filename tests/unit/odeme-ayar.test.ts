// Ödeme yöntemleri ayarı: gereken bilgi olmadan yöntem açılmaz, eşzamanlı kayıtta üzerine yazılmaz, tahsilat özeti yalnızca gerçekleşen ödemeyi sayar ve online komisyonu tahmin olarak ayırır; işletmeler birbirinin ayarını göremez.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import { entitlements } from '@/server/tenants';
import * as S from '@/server/pay-settings';
import { addBank, collect } from '@/server/payments';
import { today, vatIn } from '@/lib/domain';
import { order, product, shop, type Shop } from './helpers';

let A: Shop, B: Shop;
const T = (s: Shop, fn: (t: any) => Promise<any>): Promise<any> => withTenant(s.id, fn);
const save = (s: Shop, pays: string[], extra: Partial<Parameters<typeof S.saveMethods>[2]> = {}) => T(s, async (t) => S.saveMethods(t, await entitlements(t, s.id), { pays, vat: '', version: (await t.one('select pay_version v from tenant_settings')).v, feePct: '', feeFixed: 0, ...extra }));
const me = { id: null, name: 'Kasa', role: 'sahip', branchId: null } as any;
beforeAll(async () => { A = await shop('OdemeAyar A'); B = await shop('OdemeAyar B'); });
afterAll(async () => { await closeDb(); });

describe('Ödeme yöntemleri ayarı', () => {
  it('online kart ödeme kuruluşu bağlanmadan, havale banka hesabı olmadan açılmaz; bilgi eksikliği açıkça söylenir', async () => {
    await expect(save(A, ['online', 'kapida_nakit'])).rejects.toThrow(/Online kart: Ödeme kuruluşu bağlantısı gerekli/);
    await expect(save(A, ['havale'])).rejects.toThrow(/Havale \/ EFT: Geçerli banka hesabı gerekli/);
    await expect(save(A, [])).rejects.toThrow(/En az bir/);
    await T(A, (t) => addBank(t, A.id, { bank: 'Deneme Bankası', holder: 'OdemeAyar A Ltd', iban: 'TR33 0006 1005 1978 6457 8413 26', note: 'Açıklamaya sipariş no yazın' }));
    expect(await save(A, ['havale', 'kapida_nakit', 'isletmede_kart'])).toEqual(['kapida_nakit', 'isletmede_kart', 'havale']);
    await expect(T(A, (t) => addBank(t, A.id, { bank: 'X Bankası', holder: 'Deneme', iban: 'TR33 0006 1005 1978 6457 8413 27' }))).rejects.toThrow(/IBAN/);
  });
  it('gel-al kapalıysa gel-al yöntemi yeni açılamaz; adrese teslim yöntemleri teslimata bağlıdır', async () => {
    await T(A, (t) => t.q('update branches set pickup=false'));
    const r = await T(A, async (t) => S.readiness(t, await entitlements(t, A.id))); expect(r.isletmede_nakit.ok).toBe(false); expect(r.kapida_nakit.ok).toBe(true);
    await expect(save(A, ['kapida_nakit', 'isletmede_nakit'])).rejects.toThrow(/Teslim alırken nakit: Hiçbir şubede gel-al açık değil/);
    await T(A, (t) => t.q('update branches set pickup=true'));
  });
  it('başkası arada kaydettiyse eski sayfadan kayıt üzerine yazmaz; KDV ve komisyon doğrulanır', async () => {
    const v = (await T(A, (t) => t.one('select pay_version v from tenant_settings'))).v; await save(A, ['kapida_nakit']);
    await expect(T(A, async (t) => S.saveMethods(t, await entitlements(t, A.id), { pays: ['kapida_kart'], vat: '', version: v, feePct: '', feeFixed: 0 }))).rejects.toThrow(/başka biri/);
    await expect(save(A, ['kapida_nakit'], { vat: '18,5' })).rejects.toThrow(/KDV/); await expect(save(A, ['kapida_nakit'], { feePct: '25' })).rejects.toThrow(/Komisyon/);
    await save(A, ['kapida_nakit', 'kapida_kart'], { vat: '20', feePct: '2,49', feeFixed: 25 });
    expect(await T(A, (t) => t.one('select vat_rate, online_fee_bp, online_fee_fixed from tenant_settings'))).toEqual({ vat_rate: 20, online_fee_bp: 249, online_fee_fixed: 25 });
    expect(vatIn(12000, 20)).toBe(2000);
  });
  it('online kart durumları: bağlı değil, kuruluyor, doğrulama gerekiyor (deneme), bağlı, hata', () => {
    expect(S.onlineState(null)).toBe('yok'); expect(S.onlineState({ status: 'denenmedi', mode: 'canli' })).toBe('kuruluyor'); expect(S.onlineState({ status: 'bagli', mode: 'test' })).toBe('dogrulama'); expect(S.onlineState({ status: 'bagli', mode: 'canli' })).toBe('bagli'); expect(S.onlineState({ status: 'hata', mode: 'canli' })).toBe('hata');
  });
  it('tahsilat özeti: bekleyen sipariş gelir sayılmaz; tahsil edilince yöntemine yazılır; iki kez tahsil edilemez', async () => {
    const p = await product(A, { price: 50000 }), o1 = await order(A, [[p, 1]]), o2 = await order(A, [[p, 1]], { payMethod: 'kapida_kart' });
    let d = await T(A, (t) => S.collections(t, today(), today(), null)); expect(d.list).toEqual([]); expect(d.pending.n).toBeGreaterThanOrEqual(2);
    await T(A, (t) => collect(t, A.id, o1.orderId, me)); await T(A, (t) => collect(t, A.id, o2.orderId, me));
    await expect(T(A, (t) => collect(t, A.id, o1.orderId, me))).rejects.toThrow(/zaten alınmış/);
    d = await T(A, (t) => S.collections(t, today(), today(), null)); const cash = d.list.find((r: any) => r.method === 'kapida_nakit')!; expect(cash.count).toBe(1); expect(cash.fee).toBe(0); expect(d.list.find((r: any) => r.method === 'kapida_kart')!.gross).toBe(cash.gross); expect(d.total).toBe(cash.gross * 2);
    expect((await T(B, (t) => S.collections(t, today(), today(), null))).list).toEqual([]);
  });
  it('işletmeler birbirinin ödeme ayarını ve banka hesabını göremez', async () => {
    expect(await T(B, (t) => t.q('select iban from bank_accounts'))).toEqual([]);
    expect((await T(B, (t) => t.one('select pay_methods from tenant_settings'))).pay_methods).not.toEqual(['kapida_nakit', 'kapida_kart']);
  });
});
