'use server';
import { revalidatePath } from 'next/cache';
import { AppError } from '@/server/db';
import { f, panelAct, type Ctx } from '@/server/web';
import { log } from '@/server/tenants';
import * as F from '@/server/finance';
import { money } from '@/lib/domain';

const L = (c: Ctx, t: any, a: string, d: object = {}) => log(t, c.tenantId, { id: c.user.id, name: c.user.name }, a, d);
const done = (message: string) => { revalidatePath('/panel/finans'); return { message }; };
async function photo(c: Ctx, t: any, fd: FormData) { const x = f.file(fd, 'photo'); if (!x) return null; const { saveDocument } = await import('@/server/media'); return saveDocument(t, c.tenantId, c.ent, x); }

/** Gerçekleşmiş gelir, gider veya finansman. Ödenmemiş gider "Ödenecek" olarak ayrı kaydedilir; gerçekleşmiş sayılmaz. */
export const financeAdd = panelAct('finans', (c, fd) => c.tx(async (t) => {
  const cat0 = f.s(fd, 'category', 60), kind = (f.s(fd, 'kind') === 'gelir' && F.FINANCING.includes(cat0) ? 'finansman' : f.s(fd, 'kind')) as F.Entry['kind'], amount = f.money(fd, 'amount', 'Tutar')!, cat = f.s(fd, 'category', 60);
  if (kind === 'gider' && f.s(fd, 'status') === 'odenecek') { await F.addDue(t, c.tenantId, { title: f.s(fd, 'title', 80) || cat, category: cat, amount, dueOn: f.date(fd, 'due') ?? '', payee: f.s(fd, 'payee', 120), note: f.s(fd, 'note', 200) }, c.user.name); await L(c, t, 'finans.odenecek', { kategori: cat, tutar: amount }); return done('Ödenecek olarak kaydedildi. Ödediğinizde "Yaklaşan ödemelerim" bölümünden işaretleyin; o zamana kadar harcama sayılmaz.'); }
  if (kind === 'gider' && F.MATERIAL.has(cat) && !f.b(fd, 'force') && (await t.one('select 1 from suppliers where active limit 1'))) throw new AppError('Tedarikçiden faturayla aldığınız malzemeyi burada gider girmeyin; borç zaten cari hesapta. Ödemeyi "Tedarikçiye öde" ile yapın. Faturasız, ayrı bir alışsa "Bu ayrı bir kayıt" kutusunu işaretleyin.');
  const title = f.s(fd, 'title', 120);
  await F.addEntry(t, c.tenantId, { kind, category: cat, amount, method: 'banka', accountId: f.id(fd, 'account'), day: f.date(fd, 'day') ?? '9999-12-31', note: [title, f.s(fd, 'note', 200)].filter(Boolean).join(' – '), payee: f.s(fd, 'payee', 120), branchId: c.branchId, mediaId: await photo(c, t, fd), idem: f.s(fd, 'idem', 80) || null, force: f.b(fd, 'force') }, c.user.name);
  await L(c, t, `finans.${kind}`, { kategori: cat, tutar: amount }); return done(kind === 'finansman' ? 'Finansman hareketi kaydedildi. Gelir olarak sayılmaz.' : 'Kayıt eklendi.');
}));
export const financeVoid = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.voidEntry(t, f.s(fd, 'id'), f.s(fd, 'note', 200), c.user.name); await L(c, t, 'finans.iptal', { kayit: f.s(fd, 'id') }); return done('Kayıt iptal edildi; silinmeden iptal olarak saklanır.'); }), { sudo: true });
export const cashCount = panelAct('finans', (c, fd) => c.tx(async (t) => { const d = await F.countCash(t, c.tenantId, c.branchId, f.money(fd, 'counted', 'Sayılan nakit')!, f.s(fd, 'note', 200), c.user.name, f.id(fd, 'account')); await L(c, t, 'finans.sayim', { fark: d }); return done(d ? `Sayım kaydedildi. Sayılan, sistemde görünenden ${money(Math.abs(d))} ${d > 0 ? 'fazla' : 'eksik'}; kasa bakiyesi sayılan tutara göre düzeltildi.` : 'Sayım kaydedildi. Fark yok.'); }));
export const accountSave = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.saveAccount(t, c.tenantId, { id: f.id(fd, 'id'), kind: f.s(fd, 'kind', 10), name: f.s(fd, 'name', 60), bankAccountId: f.id(fd, 'bank') }); await L(c, t, 'finans.hesap', { ad: f.s(fd, 'name', 60) }); return done('Hesap kaydedildi.'); }));
export const accountOpening = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.setOpening(t, f.id(fd, 'id') ?? '', f.money(fd, 'amount', 'Başlangıç bakiyesi')!, f.date(fd, 'day') ?? '', c.user.name); await L(c, t, 'finans.acilis', { hesap: f.id(fd, 'id') }); return done('Başlangıç bakiyesi kaydedildi. Sonraki hareketler bu tutara eklenir.'); }), { sudo: true });
export const accountClose = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.closeAccount(t, f.id(fd, 'id') ?? '', f.b(fd, 'on')); return done(f.b(fd, 'on') ? 'Hesap yeniden açıldı.' : 'Hesap kapatıldı; geçmiş hareketleri saklanır.'); }));
export const transferAdd = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.transfer(t, c.tenantId, { from: f.s(fd, 'from'), to: f.s(fd, 'to'), amount: f.money(fd, 'amount', 'Tutar')!, fee: f.money(fd, 'fee', 'Komisyon', true) ?? 0, day: f.date(fd, 'day') ?? '', note: f.s(fd, 'note', 200), idem: f.s(fd, 'idem', 80) }, c.user.name); await L(c, t, 'finans.aktarim'); return done('Aktarım kaydedildi. Gelir veya gider sayılmaz; varsa komisyon gider sayılır.'); }));
export const transferVoid = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.voidTransfer(t, f.s(fd, 'id'), f.s(fd, 'note', 200), c.user.name); await L(c, t, 'finans.aktarim_iptal'); return done('Aktarım iptal edildi.'); }), { sudo: true });
export const duePay = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.payDue(t, c.tenantId, f.s(fd, 'id'), { accountId: f.s(fd, 'account'), day: f.date(fd, 'day') ?? '9999-12-31', amount: f.money(fd, 'amount', 'Ödenen tutar', true), note: f.s(fd, 'note', 200), mediaId: await photo(c, t, fd) }, c.user.name); await L(c, t, 'finans.odendi'); return done('Ödeme kaydedildi ve harcamalara eklendi.'); }));
export const dueCancel = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.cancelDue(t, f.s(fd, 'id'), f.s(fd, 'note', 200)); return done('Ödeme planından çıkarıldı.'); }));
export const recurringAdd = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.addRecurring(t, c.tenantId, { title: f.s(fd, 'title', 80), category: f.s(fd, 'category', 60), amount: f.money(fd, 'amount', 'Tutar')!, payee: f.s(fd, 'payee', 120), every: f.s(fd, 'every', 10), step: Number(f.s(fd, 'step', 4)) || 1, startOn: f.date(fd, 'start') ?? '', endOn: f.date(fd, 'end') }, c.user.name); await L(c, t, 'finans.tekrar'); return done('Tekrarlayan gider tanımlandı. Ödeme günlerinde hatırlatılır; ödediğinizde işaretlemeniz gerekir.'); }));
export const recurringStop = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.stopRecurring(t, f.s(fd, 'id')); return done('Tekrarlayan gider durduruldu; ileri tarihli ödenecekler kaldırıldı.'); }));
export const categoryAdd = panelAct('finans', (c, fd) => c.tx(async (t) => { await F.addCategory(t, c.tenantId, f.s(fd, 'kind', 10), f.s(fd, 'name', 60)); return done('Kategori eklendi.'); }));
/** Tedarikçi ödemesi yalnızca cari hesap üzerinden: borç düşer, taksite dağıtılır, harcamalara bir kez yazılır. */
export const supplierPay = panelAct('cari', (c, fd) => c.tx(async (t) => {
  const { recordPayment, PAY_METHODS } = await import('@/server/procurement'); void PAY_METHODS;
  const acc = await t.one('select kind from money_accounts where id=$1 and active', [f.id(fd, 'account')]); if (!acc) throw new AppError('Ödemenin çıktığı hesabı seçin.');
  const r = await recordPayment(t, c.tenantId, c.who, { supplierId: f.s(fd, 'supplier'), amount: f.money(fd, 'amount', 'Ödeme tutarı')!, method: acc.kind === 'nakit' ? 'nakit' : acc.kind === 'diger' ? 'diger' : 'banka', day: f.date(fd, 'day') ?? '', note: f.s(fd, 'note', 300), idem: f.s(fd, 'idem', 80), mediaId: await photo(c, t, fd), branchId: c.branchId, accountId: f.id(fd, 'account') });
  return done(`Ödeme kaydedildi. Kalan borç ${money(Math.max(0, Math.round(r.balance)))}${r.advance > 0 ? `; ${money(r.advance)} avans olarak kaldı` : ''}.`);
}));
