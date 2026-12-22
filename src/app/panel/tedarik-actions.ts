'use server';
// Tedarik, fatura, cari hesap, ödeme ve QR işlemleri. Yetki ve paket her çağrıda sunucuda denetlenir.
import { revalidatePath } from 'next/cache';
import { AppError, isUuid } from '@/server/db';
import { f, panelAct, type Ctx } from '@/server/web';
import { log, needFeature } from '@/server/tenants';
import { saveDocument } from '@/server/media';
import { readInvoice } from '@/server/invoice-read';
import * as P from '@/server/procurement';
import * as W from '@/server/warehouse';
import * as Q from '@/server/qr';
import { parseMoney, parseQty } from '@/lib/domain';

const ok = (message = 'Kaydedildi.', redirect?: string) => { revalidatePath('/panel/tedarik', 'layout'); revalidatePath('/magaza', 'layout'); return { message, redirect }; };
const L = (c: Ctx, t: any, a: string, d: object = {}) => log(t, c.tenantId, { id: c.user.id, name: c.user.name }, a, d);
const can = (c: Ctx, ...ps: string[]) => ps.some((p) => c.perms.has(p));
const need = (c: Ctx, ...ps: string[]) => { if (!can(c, ...ps)) throw new AppError('Bu işlem için yetkiniz yok.'); };
const approver = (c: Ctx) => can(c, 'satinalma_onay', 'depo_onay');
const kurus = (v: unknown, label: string, optional = true) => { const s = String(v ?? '').trim(); if (!s) { if (optional) return 0; throw new AppError(`${label} yazın.`); } const n = parseMoney(s); if (n == null) throw new AppError(`${label} için geçerli bir tutar yazın. Örnek: 1.250,50`); return n; };
const miktar = (v: unknown, label: string) => { const n = parseQty(String(v ?? '')); if (n == null || n < 0) throw new AppError(`${label} için geçerli bir miktar yazın. Örnek: 12,5`); return n; };
const oran = (v: unknown) => { const s = String(v ?? '').trim().replace(',', '.'); if (!s) return 0; const n = Number(s); if (!Number.isFinite(n) || n < 0 || n > 100) throw new AppError('Vergi oranı 0 ile 100 arasında olmalı.'); return n; };
async function attach(c: Ctx, t: any, fd: FormData, key: string, link: { invoiceId?: string | null; receiptId?: string | null }, kind: string) {
  const files = fd.getAll(key).filter((x): x is File => x instanceof File && x.size > 0).slice(0, 5), ids: string[] = [];
  for (const x of files) { const m = await saveDocument(t, c.tenantId, c.ent, x); await t.q('insert into invoice_documents(tenant_id,invoice_id,receipt_id,media_id,kind,actor) values ($1,$2,$3,$4,$5,$6)', [c.tenantId, link.invoiceId ?? null, link.receiptId ?? null, m, kind, c.user.name]); ids.push(m); }
  return ids;
}

// ───────── Tedarikçi ─────────
const supplierInput = (fd: FormData): P.SupplierInput => ({ id: f.id(fd, 'id'), name: f.s(fd, 'name', 200), kind: f.s(fd, 'kind', 20) || 'diger', contact: f.s(fd, 'contact', 120), phone: f.s(fd, 'phone', 40), email: f.s(fd, 'email', 120), address: f.s(fd, 'address', 300), taxOffice: f.s(fd, 'tax_office', 80), taxNo: f.s(fd, 'tax_no', 20), bank: f.s(fd, 'bank', 80), iban: f.s(fd, 'iban', 40), groups: f.s(fd, 'groups', 300), payMethod: f.s(fd, 'pay_method', 20), termsDays: f.s(fd, 'terms') ? f.int(fd, 'terms', 'Ödeme vadesi', 0, 365) : null, leadDays: f.s(fd, 'lead') ? f.int(fd, 'lead', 'Teslim süresi', 0, 180) : null, rating: f.s(fd, 'rating') ? f.int(fd, 'rating', 'Değerlendirme', 1, 5) : null, note: f.s(fd, 'note', 500), active: fd.has('id') ? f.b(fd, 'active') : undefined });
export const supplierSave = panelAct('satinalma', (c, fd) => c.tx(async (t) => { needFeature(c.ent, 'tedarik', 'Tedarikçi yönetimi'); const i = supplierInput(fd), id = await P.saveSupplier(t, c.tenantId, i); await L(c, t, i.id ? 'tedarikci.duzenlendi' : 'tedarikci.eklendi', { id }); return ok('Tedarikçi kaydedildi.', i.id ? undefined : `/panel/tedarik/tedarikciler/${id}`); }));
export const supplierActive = panelAct('satinalma', (c, fd) => c.tx(async (t) => { const on = f.b(fd, 'on'); await P.setSupplierActive(t, f.s(fd, 'id'), on); await L(c, t, on ? 'tedarikci.etkin' : 'tedarikci.pasif', { id: f.s(fd, 'id') }); return ok(on ? 'Tedarikçi yeniden etkin.' : 'Tedarikçi pasifleştirildi; geçmiş kayıtları duruyor.'); }));
export const contactAdd = panelAct('satinalma', (c, fd) => c.tx(async (t) => { await P.addContact(t, c.tenantId, f.s(fd, 'id'), { name: f.s(fd, 'name', 80), role: f.s(fd, 'role', 60), phone: f.s(fd, 'phone', 30), email: f.s(fd, 'email', 120) }); return ok('Kişi eklendi.'); }));
export const contactRemove = panelAct('satinalma', (c, fd) => c.tx(async (t) => { await P.removeContact(t, f.s(fd, 'id')); return ok('Kişi kaldırıldı.'); }));
export const supplierLink = panelAct('satinalma', (c, fd) => c.tx(async (t) => { const pr = f.s(fd, 'price') ? kurus(fd.get('price'), 'Anlaşılan fiyat') : null; await P.linkProduct(t, c.tenantId, f.s(fd, 'id'), f.s(fd, 'product'), { code: f.s(fd, 'code', 40), price: pr, leadDays: f.s(fd, 'lead') ? f.int(fd, 'lead', 'Teslim süresi', 0, 180) : null }); return ok('Ürün tedarikçiye bağlandı.'); }));
export const supplierUnlink = panelAct('satinalma', (c, fd) => c.tx(async (t) => { await P.unlinkProduct(t, f.s(fd, 'id'), f.s(fd, 'product')); return ok('Ürün bağı kaldırıldı; alış geçmişi duruyor.'); }));

// ───────── Satın alma ─────────
interface MLine { productId?: string; variantId?: string; description?: string; qty: string; unit?: string; price: string; discount?: string; tax?: string }
const mlines = (fd: FormData) => f.json<MLine[]>(fd, 'lines').filter((l) => l.productId || l.description?.trim()).slice(0, 120);
export const poCreate = panelAct('satinalma', (c, fd) => c.tx(async (t) => {
  needFeature(c.ent, 'depo', 'Satın alma yönetimi');
  const ls = mlines(fd).map((l) => { if (!l.productId) throw new AppError('Satın almada her satır için ürün seçin.'); return { productId: l.productId, variantId: l.variantId || null, qty: miktar(l.qty, 'Miktar'), unit: l.unit, unitPrice: kurus(l.price, 'Birim alış fiyatı'), discount: kurus(l.discount, 'İndirim'), taxRate: oran(l.tax) }; });
  const id = await P.createPurchase(t, c.tenantId, c.who, { supplierId: f.s(fd, 'supplier'), warehouseId: f.s(fd, 'warehouse'), expectedOn: f.date(fd, 'expected'), note: f.s(fd, 'note', 300), lines: ls });
  let msg = 'Satın alma taslağı oluşturuldu.'; if (f.b(fd, 'submit')) { const st = await P.submitPurchase(t, c.tenantId, c.who, id, approver(c)); msg = st === 'onaylandi' ? 'Satın alma oluşturuldu ve onaylandı.' : 'Satın alma oluşturuldu, yönetici onayına gönderildi.'; }
  await L(c, t, 'satinalma.olusturuldu', { id }); return ok(msg, `/panel/tedarik/satinalma/${id}`);
}));
export const poStep = panelAct('satinalma', (c, fd) => c.tx(async (t) => {
  const id = f.s(fd, 'id'), to = f.s(fd, 'to'); let msg = 'Satın alma güncellendi.';
  if (to === 'gonder') msg = (await P.submitPurchase(t, c.tenantId, c.who, id, approver(c))) === 'onaylandi' ? 'Satın alma onaylandı. Tedarikçiye iletebilirsiniz.' : 'Satın alma yönetici onayına gönderildi.';
  else if (['onaylandi', 'siparis_verildi', 'hazirlaniyor', 'taslak', 'iptal'].includes(to)) { await W.advancePurchase(t, c.who, id, to as any, approver(c), f.s(fd, 'note', 300)); msg = to === 'siparis_verildi' ? 'Tedarikçiye iletildi olarak işaretlendi. Sipariş kendiliğinden gönderilmez; tedarikçiye siz iletin.' : to === 'iptal' ? 'Satın alma iptal edildi.' : 'Satın alma güncellendi.'; }
  else throw new AppError('Geçersiz işlem.');
  await L(c, t, 'satinalma.durum', { id, to }); return ok(msg);
}));
export const poReceive = panelAct(null, (c, fd) => c.tx(async (t) => {
  need(c, 'stok', 'satinalma'); const id = f.s(fd, 'id'), items = await t.q('select id from purchase_order_items where purchase_id=$1', [isUuid(id) ? id : null]);
  const lines: W.CountLine[] = items.map((i) => ({ itemId: i.id, received: fd.get('r_' + i.id) ? miktar(fd.get('r_' + i.id), 'Gelen miktar') : 0, damaged: fd.get('d_' + i.id) ? miktar(fd.get('d_' + i.id), 'Hasarlı miktar') : 0, lot: f.s(fd, 'l_' + i.id, 60), expiresOn: f.date(fd, 'e_' + i.id), unitCost: f.s(fd, 'c_' + i.id) ? kurus(fd.get('c_' + i.id), 'Birim alış fiyatı') : null, note: f.s(fd, 'n_' + i.id, 200) }));
  const r = await P.receive(t, c.tenantId, c.who, id, { docNo: f.s(fd, 'doc', 60), note: f.s(fd, 'note', 300), day: f.date(fd, 'day') ?? undefined, lines }, { approveNow: f.b(fd, 'approve'), canApprove: approver(c) });
  await attach(c, t, fd, 'files', { receiptId: r.id }, 'irsaliye'); await L(c, t, 'malkabul.sayildi', { id: r.id });
  const now = f.b(fd, 'approve') && approver(c); return ok(`${now ? 'Ürünler depoya girdi.' : 'Mal kabul kaydedildi; yetkili onayından sonra stoğa girer.'}${r.issues.length ? ' Farklar: ' + r.issues.join('; ') + '.' : ''}`, `/panel/tedarik/mal-kabul/${r.id}`);
}));
export const receiptDecide = panelAct(null, (c, fd) => c.tx(async (t) => { if (!approver(c)) throw new AppError('Mal kabul onayı için yetkiniz yok.'); const yes = f.s(fd, 'ok') === '1'; await P.approveReceipt(t, c.tenantId, c.who, f.s(fd, 'id'), yes, f.s(fd, 'note', 200)); await L(c, t, yes ? 'malkabul.onaylandi' : 'malkabul.reddedildi', { id: f.s(fd, 'id') }); return ok(yes ? 'Mal kabul onaylandı; ürünler depoya girdi ve mağazadaki stok güncellendi.' : 'Mal kabul reddedildi; stok değişmedi.'); }));
export const settingsSave = panelAct('satinalma_onay', (c, fd) => c.tx(async (t) => { await P.saveSettings(t, c.tenantId, { approvalLimit: f.s(fd, 'limit') ? kurus(fd.get('limit'), 'Onay sınırı') : null, remindDays: f.int(fd, 'remind', 'Hatırlatma günü', 0, 30), soonDays: f.int(fd, 'soon', 'Yaklaşıyor uyarısı', 1, 30) }); await L(c, t, 'tedarik.ayar'); return ok('Ayarlar kaydedildi.'); }));
export const suggestionDraft = panelAct('satinalma', (c, fd) => c.tx(async (t) => {
  needFeature(c.ent, 'depo', 'Satın alma yönetimi'); const ids = fd.getAll('pick').map(String).filter(isUuid), all = await P.suggestions(t), pick = all.filter((s) => ids.includes(s.id) && s.supplierId);
  if (!pick.length) throw new AppError('Tedarikçisi belli en az bir öneri seçin.'); const wh = f.s(fd, 'warehouse'), made: string[] = [];
  for (const sid of [...new Set(pick.map((p) => p.supplierId!))]) made.push(await P.createPurchase(t, c.tenantId, c.who, { supplierId: sid, warehouseId: wh, note: 'Satın alma önerisinden', lines: pick.filter((p) => p.supplierId === sid).map((p) => ({ productId: p.id, qty: p.need, unitPrice: p.price ?? 0 })) }));
  await L(c, t, 'satinalma.oneri', { n: made.length }); return ok(`${made.length} taslak satın alma hazırlandı. Kontrol edip onaya gönderin; sipariş kendiliğinden verilmez.`, made.length === 1 ? `/panel/tedarik/satinalma/${made[0]}` : '/panel/tedarik/satinalma');
}));

// ───────── Fatura ─────────
export const invoiceSave = panelAct(null, (c, fd) => c.tx(async (t) => {
  need(c, 'satinalma', 'cari'); needFeature(c.ent, 'tedarik', 'Fatura arşivi');
  const ls = mlines(fd).map((l) => ({ productId: l.productId || null, variantId: l.variantId || null, description: l.description ?? '', qty: miktar(l.qty, 'Miktar') || 0, unitPrice: kurus(l.price, 'Birim fiyat', false), discount: kurus(l.discount, 'İndirim'), taxRate: oran(l.tax) }));
  const id = await P.saveInvoice(t, c.tenantId, c.who, { id: f.id(fd, 'id'), supplierId: f.s(fd, 'supplier'), purchaseId: f.id(fd, 'purchase'), invoiceNo: f.s(fd, 'no', 40), invoiceDate: f.date(fd, 'date') ?? '', dueDate: f.date(fd, 'due'), kind: f.s(fd, 'kind', 10) || 'alis', discount: kurus(fd.get('discount'), 'Fatura altı indirim'), statedTotal: f.s(fd, 'stated') ? kurus(fd.get('stated'), 'Faturadaki genel toplam') : null, method: f.s(fd, 'method', 20), note: f.s(fd, 'note', 500), source: f.s(fd, 'source') === 'okuma' ? 'okuma' : 'elle', lines: ls });
  for (const m of fd.getAll('media').map(String).filter(isUuid)) if (await t.one(`select 1 from media where id=$1 and private and not exists (select 1 from invoice_documents d where d.media_id=$1)`, [m])) await t.q('insert into invoice_documents(tenant_id,invoice_id,media_id,kind,actor) values ($1,$2,$3,$4,$5)', [c.tenantId, id, m, 'fatura', c.user.name]);
  await attach(c, t, fd, 'files', { invoiceId: id }, 'fatura'); await L(c, t, 'fatura.kaydedildi', { id });
  const m = (await t.one('select match_status, match_note from purchase_invoices where id=$1', [id]))!;
  return ok(`Fatura taslak olarak kaydedildi. ${m.match_status === 'fark_var' ? 'Sipariş veya teslimatla fark var; onaydan önce inceleyin.' : 'Kontrol edip onaylayınca borç kaydı oluşur.'}`, `/panel/tedarik/faturalar/${id}`);
}));
export const invoiceRead = panelAct(null, (c, fd) => c.tx(async (t) => {
  need(c, 'satinalma', 'cari'); needFeature(c.ent, 'fatura_okuma', 'Fatura okuma'); const x = f.file(fd, 'file'); if (!x) throw new AppError('Fatura fotoğrafı veya PDF seçin.');
  const m = await saveDocument(t, c.tenantId, c.ent, x), r = await readInvoice(t, c.tenantId, m, c.user.name);
  return ok(r.ok ? 'Belge okundu. Değerleri faturayla karşılaştırıp düzeltin; onaylanmadan kayıt kesinleşmez.' : r.why, `/panel/tedarik/faturalar/yeni?belge=${m}${r.ok ? `&okuma=${r.logId}` : ''}`);
}));
export const invoiceApprove = panelAct('satinalma_onay', (c, fd) => c.tx(async (t) => { const id = f.s(fd, 'id'), m = await P.approveInvoice(t, c.tenantId, c.who, id, { acceptDiff: f.b(fd, 'accept'), diffNote: f.s(fd, 'diff', 300) }); await L(c, t, 'fatura.onaylandi', { id, fark: m.status === 'fark_var' }); return ok('Fatura onaylandı; cari hesaba işlendi ve ödeme planı hazır.'); }));
export const invoiceVoid = panelAct('satinalma_onay', (c, fd) => c.tx(async (t) => { await P.voidInvoice(t, c.tenantId, c.who, f.s(fd, 'id'), f.s(fd, 'note', 300)); await L(c, t, 'fatura.iptal', { id: f.s(fd, 'id') }); return ok('Fatura iptal edildi. Cari hesaba ters kayıt düştü; eski kayıt duruyor.'); }), { sudo: true });
export const invoiceDoc = panelAct(null, (c, fd) => c.tx(async (t) => { need(c, 'satinalma', 'cari'); const id = f.s(fd, 'id'); if (!isUuid(id) || !(await t.one('select 1 from purchase_invoices where id=$1', [id]))) throw new AppError('Fatura bulunamadı.'); const n = await attach(c, t, fd, 'files', { invoiceId: id }, f.s(fd, 'kind') === 'irsaliye' ? 'irsaliye' : 'fatura'); if (!n.length) throw new AppError('Belge seçin.'); return ok('Belge eklendi.'); }));

// ───────── Ödeme planı ve ödeme ─────────
export const planSave = panelAct('cari', (c, fd) => c.tx(async (t) => {
  const id = f.s(fd, 'id'), v = isUuid(id) ? await t.one('select total, status from purchase_invoices where id=$1', [id]) : null; if (!v) throw new AppError('Fatura bulunamadı.');
  let rows: P.PlanRow[];
  if (f.s(fd, 'mode') === 'esit') { const left = v.total - (await P.invoicePaid(t, id)); rows = P.evenPlan(left, f.int(fd, 'n', 'Taksit sayısı', 1, 60), f.date(fd, 'first') ?? '', f.int(fd, 'every', 'Taksit aralığı', 1, 365)); }
  else rows = f.json<{ due: string; amount: string; remind?: string }[]>(fd, 'rows').filter((r) => r.due || r.amount).map((r) => ({ dueOn: r.due, amount: kurus(r.amount, 'Taksit tutarı', false), remindOn: r.remind || null }));
  if (rows.length > 1) needFeature(c.ent, 'odeme_plani', 'Taksitli ödeme planı');
  await P.setPlan(t, c.tenantId, c.who, id, rows, f.s(fd, 'reason', 300)); await L(c, t, 'odeme_plani.kaydedildi', { fatura: id, n: rows.length }); return ok('Ödeme planı kaydedildi. Eski plan geçmişte duruyor.');
}));
export const paySave = panelAct('cari', (c, fd) => c.tx(async (t) => {
  needFeature(c.ent, 'tedarik', 'Cari hesap'); const x = f.file(fd, 'dekont'), m = x ? await saveDocument(t, c.tenantId, c.ent, x) : null;
  const r = await P.recordPayment(t, c.tenantId, c.who, { supplierId: f.s(fd, 'supplier'), amount: f.money(fd, 'amount', 'Ödeme tutarı')!, method: f.s(fd, 'method', 20), methodNote: f.s(fd, 'method_note', 120), day: f.date(fd, 'day') ?? '', note: f.s(fd, 'note', 300), idem: f.s(fd, 'idem', 80), installmentIds: fd.getAll('inst').map(String), invoiceId: f.id(fd, 'invoice'), mediaId: m, branchId: c.branchId });
  await L(c, t, 'tedarikci.odeme', { id: r.id });
  return ok(`Ödeme kaydedildi (#${r.no}).${r.advance > 0 ? ` ${(r.advance / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺ açık faturaya dağıtılamadı; avans olarak tedarikçi hesabında duruyor.` : ''}`);
}));
export const payVoid = panelAct('cari', (c, fd) => c.tx(async (t) => { await P.voidPayment(t, c.tenantId, c.who, f.s(fd, 'id'), f.s(fd, 'note', 300)); await L(c, t, 'tedarikci.odeme_iptal', { id: f.s(fd, 'id') }); return ok('Ödeme iptal edildi; borç ve taksit yeniden açıldı. Eski kayıt silinmedi.'); }), { sudo: true });
export const correctionSave = panelAct('cari', (c, fd) => c.tx(async (t) => {
  const opening = f.s(fd, 'type') === 'acilis'; if (!opening && !approver(c)) throw new AppError('Cari hesap düzeltmesi için onay yetkisi gerekir.');
  const a = kurus(fd.get('amount'), 'Tutar', false) * (f.s(fd, 'dir') === 'azalt' ? -1 : 1);
  await P.correction(t, c.tenantId, c.who, { supplierId: f.s(fd, 'id'), amount: a, note: f.s(fd, 'note', 300), opening }); await L(c, t, opening ? 'cari.acilis' : 'cari.duzeltme', { id: f.s(fd, 'id'), tutar: a }); return ok(opening ? 'Önceki borç kaydedildi.' : 'Düzeltme kaydı eklendi.');
}), { sudo: true });
export const returnSave = panelAct('satinalma', (c, fd) => c.tx(async (t) => { need(c, 'stok'); await P.supplierReturn(t, c.tenantId, c.who, { supplierId: f.s(fd, 'supplier'), warehouseId: f.s(fd, 'warehouse'), productId: f.s(fd, 'product'), qty: f.qty(fd, 'qty', 'İade miktarı')!, credit: f.s(fd, 'credit') ? kurus(fd.get('credit'), 'Alacak tutarı') : 0, note: f.s(fd, 'note', 300) }); await L(c, t, 'tedarikci.iade', { id: f.s(fd, 'supplier') }); return ok('İade kaydedildi; ürün depodan çıktı.'); }));
export const planItemAdd = panelAct('cari', (c, fd) => c.tx(async (t) => { await P.addPlanItem(t, c.tenantId, c.who, { kind: f.s(fd, 'kind', 10), title: f.s(fd, 'title', 80), amount: f.money(fd, 'amount', 'Tutar')!, dueOn: f.date(fd, 'due') ?? '' }); return ok('Nakit planına eklendi.'); }));
export const planItemDone = panelAct('cari', (c, fd) => c.tx(async (t) => { if (!(await t.one('update cash_plan_items set done=true where id=$1 and not done returning id', [f.id(fd, 'id')]))) throw new AppError('Kayıt bulunamadı.'); return ok('Plandan çıkarıldı.'); }));

// ───────── QR ve barkod ─────────
export const qrMake = panelAct(null, (c, fd) => c.tx(async (t) => {
  const kind = f.s(fd, 'kind', 20); if (Q.isInternal(kind)) need(c, 'qr', 'stok'); else need(c, 'qr', 'ayar'); needFeature(c.ent, 'qr', 'QR kod sistemi');
  const tk = await Q.ensureQr(t, c.tenantId, c.user.name, kind, f.id(fd, 'target'), { label: f.s(fd, 'label', 80), renew: f.b(fd, 'renew') }); await L(c, t, 'qr.olusturuldu', { kind }); return ok(f.b(fd, 'renew') ? 'Yeni kod üretildi; eski etiket artık çalışmaz.' : 'QR kodunuz hazır.', Q.isInternal(kind) || f.b(fd, 'stay') ? undefined : `/panel/qr/kod/${tk}`);
}));
export const locAdd = panelAct('stok', (c, fd) => c.tx(async (t) => { needFeature(c.ent, 'qr', 'QR kod sistemi'); const id = await Q.addLocation(t, c.tenantId, f.s(fd, 'warehouse'), f.s(fd, 'code', 30), f.s(fd, 'name', 60)); const tk = await Q.ensureQr(t, c.tenantId, c.user.name, 'raf', id); void tk; await L(c, t, 'qr.raf', { kod: f.s(fd, 'code', 30) }); return ok('Raf eklendi ve etiketi hazırlandı.', `/panel/qr/etiket?tur=raf&id=${id}`); }));
export const qrRevoke = panelAct('qr', (c, fd) => c.tx(async (t) => { await Q.revokeQr(t, f.s(fd, 'id')); await L(c, t, 'qr.iptal', { id: f.s(fd, 'id') }); return ok('Kod iptal edildi.'); }));
export const qrBulk = panelAct('qr', (c, fd) => c.tx(async (t) => { needFeature(c.ent, 'qr', 'QR kod sistemi'); const kind = f.s(fd, 'kind', 20); if (!Q.isInternal(kind)) throw new AppError('Toplu etiket yalnızca depo kodları içindir.'); const ids = fd.getAll('target').map(String).filter(isUuid).slice(0, 200); if (!ids.length) throw new AppError('En az bir kayıt seçin.'); for (const id of ids) await Q.ensureQr(t, c.tenantId, c.user.name, kind, id); return ok(`${ids.length} etiket hazır.`, `/panel/qr/etiket?tur=${kind}&${ids.map((i) => `id=${i}`).join('&')}`); }));
export const barcodeAdd = panelAct(null, (c, fd) => c.tx(async (t) => { need(c, 'urun', 'stok', 'qr'); await Q.addBarcode(t, c.tenantId, f.s(fd, 'product'), f.s(fd, 'code', 40), f.s(fd, 'note', 80)); return ok('Barkod eklendi.'); }));
/** Okutma: kod bu işletmeye aitse ilgili kayda götürür. */
export const scanLookup = panelAct(null, (c, fd) => c.tx(async (t) => { need(c, 'qr', 'stok'); const r = await Q.lookup(t, f.s(fd, 'code', 300)); if (!r.found) throw new AppError(r.why); return { message: 'Kayıt bulundu.', redirect: r.token ? `/panel/qr/k/${r.token}` : `/panel/qr/urun/${r.id}` }; }));
const qrQty = (fd: FormData) => miktar(fd.get('qty'), 'Miktar');
export const qrIn = panelAct('stok', (c, fd) => c.tx(async (t) => { await W.receiveGoods(t, c.tenantId, c.who, { warehouseId: f.s(fd, 'warehouse'), supplierId: f.id(fd, 'supplier'), docNo: f.s(fd, 'doc', 60), lines: [{ productId: f.s(fd, 'product'), qty: qrQty(fd), unitCost: f.s(fd, 'cost') && can(c, 'maliyet') ? kurus(fd.get('cost'), 'Birim alış fiyatı') : null, lot: f.s(fd, 'lot', 60), expiresOn: f.date(fd, 'expires') }] }); return ok('Ürün girişi yapıldı.'); }));
export const qrOut = panelAct('stok', (c, fd) => c.tx(async (t) => { await W.issueGoods(t, c.tenantId, c.who, { warehouseId: f.s(fd, 'warehouse'), productId: f.s(fd, 'product'), qty: qrQty(fd), reason: f.s(fd, 'reason', 30) || 'diger', note: f.s(fd, 'note', 200) }); return ok('Ürün çıkışı yapıldı.'); }));
export const qrCount = panelAct('stok', (c, fd) => c.tx(async (t) => { await W.adjustTo(t, c.tenantId, c.who, { warehouseId: f.s(fd, 'warehouse'), productId: f.s(fd, 'product'), qty: qrQty(fd), reason: f.s(fd, 'note', 200) || 'QR ile sayım' }); return ok('Sayım kaydedildi; fark stok hareketi olarak işlendi.'); }));
export const qrTransfer = panelAct('stok', (c, fd) => c.tx(async (t) => { needFeature(c.ent, 'depo', 'Depolar arası transfer'); await W.requestTransfer(t, c.tenantId, c.who, { fromId: f.s(fd, 'from'), toId: f.s(fd, 'to'), note: 'QR ile', lines: [{ productId: f.s(fd, 'product'), qty: qrQty(fd) }] }); return ok('Transfer isteği oluşturuldu; Depo > Transfer bölümünden gönderin.'); }));
