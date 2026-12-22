// Finans merkezi: para hesapları, finansman ayrımı, ödenecek gider, tekrarlayan gider, aktarım ve komisyon, online tahsilatın bankadan ayrı tutulması, mükerrer kayıt, tedarikçi ödemesinin bir kez sayılması.
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, withTenant } from '@/server/db';
import * as F from '@/server/finance';
import { collect, refundByHand } from '@/server/payments';
import { addDays, today } from '@/lib/domain';
import { me, order, product, shop, type Shop } from './helpers';
const T = (s: Shop, fn: (t: any) => Promise<any>): Promise<any> => withTenant(s.id, fn), d = today(), id = () => `test-${Math.random().toString(36).slice(2)}-${Date.now()}`;
const acc = async (s: Shop, kind: string) => (await T(s, (t) => F.accounts(t, s.id))).find((a: any) => a.kind === kind);
afterAll(async () => { await closeDb(); });

describe('Finans merkezi', () => {
  it('varsayılan hesaplar açılır; açılış bakiyesi bir kez girilir; bakiye hareketlerle değişir', async () => {
    const S = await shop('FinM1'); const accs = await T(S, (t) => F.accounts(t, S.id)); expect(accs.map((a: any) => a.kind)).toEqual(['nakit', 'banka', 'pos', 'online']); expect(accs.every((a: any) => a.balance === null)).toBe(true);
    const bank = await acc(S, 'banka'); await T(S, (t) => F.setOpening(t, bank.id, 1000000, addDays(d, -2), 'x')); await expect(T(S, (t) => F.setOpening(t, bank.id, 5, d, 'x'))).rejects.toThrow(/zaten/);
    await T(S, (t) => F.addEntry(t, S.id, { kind: 'gider', category: 'Kira', amount: 300000, method: 'banka', accountId: bank.id, day: d, note: '' }, 'x'));
    expect((await acc(S, 'banka')).balance).toBe(700000);
    await expect(T(S, (t) => t.q(`update money_accounts set opening=1 where id=$1`, [bank.id]))).rejects.toThrow(/değiştirilemez/);
    await expect(T(S, (t) => t.q('delete from money_accounts'))).rejects.toThrow(/permission/);
  });
  it('sermaye ve borç alma gelir sayılmaz; gelir ve gider kategorileri denetlenir; aynı kayıt iki kez girilmez', async () => {
    const S = await shop('FinM2'), cash = await acc(S, 'nakit'); await T(S, (t) => F.setOpening(t, cash.id, 0, d, 'x'));
    await T(S, (t) => F.addEntry(t, S.id, { kind: 'finansman', category: 'Sermaye girişi', amount: 500000, method: 'nakit', accountId: cash.id, day: d, note: '' }, 'x'));
    await T(S, (t) => F.addEntry(t, S.id, { kind: 'gelir', category: 'Hizmet geliri', amount: 20000, method: 'nakit', accountId: cash.id, day: d, note: '' }, 'x'));
    const s = await T(S, (t) => F.summary(t, d, d, null)); expect([s.other, s.financing, s.net]).toEqual([20000, 500000, 20000]); expect((await acc(S, 'nakit')).balance).toBe(520000);
    await expect(T(S, (t) => F.addEntry(t, S.id, { kind: 'gelir', category: 'Uydurma', amount: 1, method: 'nakit', day: d, note: '' }, 'x'))).rejects.toThrow(/Kategori/);
    await expect(T(S, (t) => F.addEntry(t, S.id, { kind: 'gelir', category: 'Hizmet geliri', amount: 20000, method: 'nakit', accountId: cash.id, day: d, note: '' }, 'x'))).rejects.toThrow(/Aynı gün/);
    await T(S, (t) => F.addEntry(t, S.id, { kind: 'gelir', category: 'Hizmet geliri', amount: 20000, method: 'nakit', accountId: cash.id, day: d, note: '', force: true }, 'x'));
    const k = id(); await T(S, (t) => F.addEntry(t, S.id, { kind: 'gider', category: 'Yakıt', amount: 900, method: 'nakit', day: d, note: '', idem: k }, 'x')); await expect(T(S, (t) => F.addEntry(t, S.id, { kind: 'gider', category: 'Yakıt', amount: 900, method: 'nakit', day: d, note: '', idem: k, force: true }, 'x'))).rejects.toThrow(/zaten/);
    await T(S, (t) => F.addCategory(t, S.id, 'gider', 'Kuru temizleme')); await expect(T(S, (t) => F.addCategory(t, S.id, 'gider', 'KURU TEMİZLEME'))).rejects.toThrow(/zaten/); await expect(T(S, (t) => F.addCategory(t, S.id, 'gider', 'kira'))).rejects.toThrow(/zaten/);
    await T(S, (t) => F.addEntry(t, S.id, { kind: 'gider', category: 'Kuru temizleme', amount: 1500, method: 'nakit', day: d, note: '' }, 'x'));
  });
  it('ödenecek gider harcama sayılmaz; ödendi işaretlenince bir kez kaydedilir; iptalde plan geri açılır', async () => {
    const S = await shop('FinM3'), bank = await acc(S, 'banka'); const due = await T(S, (t) => F.addDue(t, S.id, { title: 'Elektrik faturası', category: 'Elektrik', amount: 250000, dueOn: addDays(d, 3), payee: 'Elektrik dağıtım', note: '' }, 'x'));
    expect((await T(S, (t) => F.summary(t, d, addDays(d, 5) > d ? d : d, null))).out).toBe(0); expect((await T(S, (t) => F.upcoming(t, 7))).map((u: any) => u.id)).toContain(due);
    const e = await T(S, (t) => F.payDue(t, S.id, due, { accountId: bank.id, day: d }, 'x')); await expect(T(S, (t) => F.payDue(t, S.id, due, { accountId: bank.id, day: d }, 'x'))).rejects.toThrow(/zaten/);
    expect((await T(S, (t) => F.summary(t, d, d, null))).out).toBe(250000); expect((await T(S, (t) => F.upcoming(t, 7))).map((u: any) => u.id)).not.toContain(due);
    await T(S, (t) => F.voidEntry(t, e, 'yanlış hesap', 'x')); expect((await T(S, (t) => F.upcoming(t, 7))).map((u: any) => u.id)).toContain(due);
    await expect(T(S, (t) => F.addEntry(t, S.id, { kind: 'gider', category: 'Kira', amount: 1, method: 'banka', day: addDays(d, 1), note: '' }, 'x'))).rejects.toThrow(/İleri/);
  });
  it('tekrarlayan gider: ay sonu günü korunur, aynı gün iki kez oluşmaz, plan ödeme sayılmaz, hatırlatma bir kez gider, durdurulunca ileri tarihliler kalkar', async () => {
    expect(F.nextDate('2027-01-31', 'ay', 1, 31)).toBe('2027-02-28'); expect(F.nextDate('2027-02-28', 'ay', 1, 31)).toBe('2027-03-31'); expect(F.nextDate('2027-01-10', 'ozel', 14)).toBe('2027-01-24'); expect(F.nextDate('2027-03-01', 'yil', 1)).toBe('2028-03-01');
    const S = await shop('FinM4'); const r = await T(S, (t) => F.addRecurring(t, S.id, { title: 'Dükkân kirası', category: 'Kira', amount: 1500000, payee: 'Ev sahibi', every: 'hafta', step: 1, startOn: d }, 'x'));
    const n1 = (await T(S, (t) => t.q('select due_on from cash_plan_items where recurring_id=$1', [r]))).length; expect(n1).toBeGreaterThanOrEqual(5); await T(S, (t) => F.planRecurring(t, S.id)); expect((await T(S, (t) => t.q('select 1 from cash_plan_items where recurring_id=$1', [r]))).length).toBe(n1);
    expect((await T(S, (t) => F.summary(t, d, d, null))).out).toBe(0);
    expect(await T(S, (t) => F.remindDues(t, S.id))).toBe(1); expect(await T(S, (t) => F.remindDues(t, S.id))).toBe(0);
    await T(S, (t) => F.stopRecurring(t, r)); expect((await T(S, (t) => t.q('select 1 from cash_plan_items where recurring_id=$1 and not cancelled', [r]))).length).toBe(1);
    await expect(T(S, (t) => F.addRecurring(t, S.id, { title: 'X', category: 'Kira', amount: 1, payee: '', every: 'ozel', step: 1, startOn: d }, 'x'))).rejects.toThrow(/günde/);
  });
  it('aktarım gelir/gider sayılmaz, yalnızca komisyon harcamadır; aynı aktarım iki kez kaydedilmez; kendine aktarım yok', async () => {
    const S = await shop('FinM5'), cash = await acc(S, 'nakit'), bank = await acc(S, 'banka'); await T(S, (t) => F.setOpening(t, cash.id, 1000000, d, 'x')); await T(S, (t) => F.setOpening(t, bank.id, 0, d, 'x'));
    const k = id(); await T(S, (t) => F.transfer(t, S.id, { from: cash.id, to: bank.id, amount: 400000, fee: 500, day: d, note: 'Bankaya yatırıldı', idem: k }, 'x'));
    await expect(T(S, (t) => F.transfer(t, S.id, { from: cash.id, to: bank.id, amount: 400000, fee: 500, day: d, note: '', idem: k }, 'x'))).rejects.toThrow(/zaten/);
    await expect(T(S, (t) => F.transfer(t, S.id, { from: cash.id, to: cash.id, amount: 1, fee: 0, day: d, note: '', idem: id() }, 'x'))).rejects.toThrow(/Aynı/);
    expect([(await acc(S, 'nakit')).balance, (await acc(S, 'banka')).balance]).toEqual([600000, 399500]);
    const s = await T(S, (t) => F.summary(t, d, d, null)); expect([s.sales, s.other, s.out, s.fees]).toEqual([0, 0, 500, 500]);
    expect(await T(S, (t) => F.countCash(t, S.id, null, 585000, 'kasa eksik', 'x'))).toBe(-15000); expect((await acc(S, 'nakit')).balance).toBe(585000);
    await expect(T(S, (t) => F.countCash(t, S.id, null, 580000, '', 'x'))).rejects.toThrow(/fark var/);
  });
  it('online kart tahsilatı bankaya değil ödeme kuruluşu hesabına yazılır; aktarılınca komisyonuyla bankaya geçer; iade düşer', async () => {
    const S = await shop('FinM6'), p = await product(S, { price: 100000 }), o = await order(S, [[p, 1]], { payMethod: 'kapida_kart' }), bank = await acc(S, 'banka'), pos = await acc(S, 'pos');
    await T(S, (t) => F.setOpening(t, bank.id, 0, d, 'x')); await T(S, (t) => F.setOpening(t, pos.id, 0, d, 'x'));
    await T(S, (t) => collect(t, S.id, o.orderId, me)); const paid = (await T(S, (t) => t.one('select paid_amount from orders where id=$1', [o.orderId]))).paid_amount;
    expect([(await acc(S, 'pos')).balance, (await acc(S, 'banka')).balance]).toEqual([paid, 0]);
    await T(S, (t) => F.transfer(t, S.id, { from: pos.id, to: bank.id, amount: paid, fee: 2000, day: d, note: 'POS bankaya geçti', idem: id() }, 'x'));
    expect([(await acc(S, 'pos')).balance, (await acc(S, 'banka')).balance]).toEqual([0, paid - 2000]);
    const s = await T(S, (t) => F.summary(t, d, d, null)); expect([s.sales, s.out]).toEqual([paid, 2000]); expect(s.salesBy[0]).toEqual(['kapida_kart', paid]);
    await T(S, (t) => refundByHand(t, S.id, o.orderId, me, { amount: 30000, method: 'nakit', reference: 'Fiş 123' }));
    const rc = await T(S, (t) => F.recent(t, d, d)); expect(rc.map((r: any) => r.src).sort()).toEqual(['aktarim', 'tahsilat', 'tahsilat']); expect(rc.find((r: any) => r.kind === 'iade').amount).toBe(30000);
    const s2 = await T(S, (t) => F.summary(t, d, d, null)); expect([s2.sales, s2.refunds, s2.net]).toEqual([paid, 30000, paid - 30000 - 2000]);
  });
  it('tedarikçi ödemesi seçilen hesaptan düşer, borcu azaltır, harcamaya bir kez yazılır; finans kaydı olarak ayrıca iptal edilemez', async () => {
    const S = await shop('FinM7'), p = await product(S), bank = await acc(S, 'banka'); await T(S, (t) => F.setOpening(t, bank.id, 1000000, d, 'x'));
    const sup = (await T(S, (t) => t.one(`insert into suppliers(tenant_id,name) values ($1,'A Gıda') returning id`, [S.id]))).id, P = await import('@/server/procurement');
    const v = await T(S, (t) => P.saveInvoice(t, S.id, me, { supplierId: sup, invoiceNo: 'A-1', invoiceDate: d, kind: 'alis', lines: [{ productId: p, qty: 10, unitPrice: 20000 }] })); await T(S, (t) => P.approveInvoice(t, S.id, me, v));
    await T(S, (t) => P.recordPayment(t, S.id, me, { supplierId: sup, amount: 50000, method: 'banka', day: d, idem: id(), accountId: bank.id })); expect((await T(S, F.debts))[0].debt).toBe(150000);
    await T(S, (t) => P.recordPayment(t, S.id, me, { supplierId: sup, amount: 150000, method: 'banka', day: d, idem: id(), accountId: bank.id })); expect((await T(S, F.debts))[0].debt).toBe(0);
    expect((await acc(S, 'banka')).balance).toBe(800000); const s = await T(S, (t) => F.summary(t, d, d, null)); expect([s.out, s.supplier]).toEqual([200000, 200000]);
    const fe = (await T(S, (t) => t.one(`select id from finance_entries where kind='tedarikci' limit 1`))).id; await expect(T(S, (t) => F.voidEntry(t, fe, 'deneme iptal', 'x'))).rejects.toThrow(/tedarikçi ödemesine bağlı/);
  });
  it('işletmeler birbirinin hesabını ve aktarımını göremez, başka işletmenin hesabına kayıt yazamaz', async () => {
    const A = await shop('FinM8a'), B = await shop('FinM8b'), a = await acc(A, 'nakit');
    await expect(T(B, (t) => F.addEntry(t, B.id, { kind: 'gider', category: 'Kira', amount: 100, method: 'nakit', accountId: a.id, day: d, note: '' }, 'x'))).rejects.toThrow(/hesabını/);
    expect((await T(B, (t) => t.q('select id from money_accounts'))).map((r: any) => r.id)).not.toContain(a.id);
  });
  it('danışman finans sorularını doğru araca yönlendirir ve yanıtı gerçek kayıttan üretir; satış, gelir ve kâr karıştırılmaz', async () => {
    const Ad = await import('@/server/advisor'), perms = new Set(['finans', 'cari', 'rapor', 'maliyet', '@tedarik_ai', 'satinalma']);
    for (const [q, n] of [['Bu ay toplam ne kadar para girdi?', 'finans_ozet'], ['Bu ay ne kadar harcama yaptım?', 'finans_ozet'], ['Hangi giderim daha yüksek?', 'finans_ozet'], ['Bu hafta hangi ödemelerim var?', 'finans_odemeler'], ['Tedarikçilere toplam ne kadar borcum var?', 'tedarikci_borc'], ['Kasamda ne kadar nakit görünmesi gerekiyor?', 'kasa_bakiye'], ['Kart komisyonları ne kadar tuttu?', 'komisyon'], ['Giderlerimi nasıl azaltabilirim?', 'gider_azaltma']]) expect([q, Ad.pick(q, perms).tools[0]?.name]).toEqual([q, n]);
    const S = await shop('FinM9'), cash = await acc(S, 'nakit'); await T(S, (t) => F.setOpening(t, cash.id, 10000, d, 'x')); await T(S, (t) => F.addEntry(t, S.id, { kind: 'gider', category: 'Kira', amount: 4000, method: 'nakit', accountId: cash.id, day: d, note: '' }, 'x'));
    const tool = (n: string) => Ad.TOOLS.find((x) => x.name === n)!, env = (t: any) => ({ t, branchId: null, perms, now: new Date(), per: 'ay' as const, q: '' });
    const o = await T(S, (t) => tool('finans_ozet').run(env(t))); expect(o.lines.join(' ')).toContain('₺40,00'); expect(o.lines.join(' ')).toMatch(/kesin net kâr değildir/);
    const k = await T(S, (t) => tool('kasa_bakiye').run(env(t))); expect(k.lines[0]).toContain('₺60,00'); expect(k.lines.join(' ')).toMatch(/başlangıç bakiyesi girilmediği/);
  });
});
