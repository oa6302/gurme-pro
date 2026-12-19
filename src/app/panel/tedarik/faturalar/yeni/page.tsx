import Link from 'next/link';
import { PackLock } from '@/components/pack-lock';
import { panel } from '@/server/web';
import { INVOICE_KINDS, PAY_METHODS } from '@/server/procurement';
import type { ReadResult } from '@/server/invoice-read';
import { pickItems } from '../../../depo/common';
import { ActionForm } from '@/components/client';
import { MoneyLines } from '@/components/tedarik-client';
import { Card, Field, Input, Note, PageHead, Select } from '@/components/ui';
import { invoiceRead, invoiceSave } from '../../../tedarik-actions';
import { can, TedTabs } from '../../common';
import { moneyInput, today } from '@/lib/domain';
export const metadata = { title: 'Fatura gir' };
const U = /^[0-9a-f-]{36}$/;
const lira = (n: number | null | undefined) => (n == null ? '' : n.toFixed(2).replace('.', ','));
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string; satinalma?: string; tedarikci?: string; belge?: string; okuma?: string }> }) {
  const c = await panel('satinalma|cari'); if (!c.ent.tedarik) return <PackLock title="Fatura gir" text="Alış faturası arşivi bu bölümdedir." />;
  const q = await searchParams, items = await pickItems(c);
  const d = await c.tx(async (t) => {
    const sup = await t.q('select id, name, tax_no from suppliers where active order by name'), pos = await t.q(`select p.id, p.no, s.name from purchase_orders p join suppliers s on s.id=p.supplier_id where p.status not in ('taslak','onay_bekliyor','iptal','tamamlandi') order by p.no desc limit 100`);
    const inv = q.id && U.test(q.id) ? await t.one(`select * from purchase_invoices where id=$1 and status='taslak'`, [q.id]) : null, lines = inv ? await t.q('select i.*, i.qty::float8 as qty, i.tax_rate::float8 as tax_rate from purchase_invoice_items i where i.invoice_id=$1 order by position', [inv.id]) : [];
    const po = q.satinalma && U.test(q.satinalma) ? await t.one('select id, supplier_id from purchase_orders where id=$1', [q.satinalma]) : null, poLines = po ? await t.q('select i.product_id, i.variant_id, greatest(i.received, 0)::float8 as received, i.qty::float8 as qty, i.unit_price, i.discount, i.tax_rate::float8 as tax_rate from purchase_order_items i where i.purchase_id=$1', [po.id]) : [];
    const read = q.okuma && /^\d+$/.test(q.okuma) ? await t.one<{ result: ReadResult }>(`select result from document_processing_logs where id=$1 and status='okundu'`, [q.okuma]) : null;
    const names = new Map((await t.q(`select id, lower(name) as n from products where status<>'archived'`)).map((p) => [p.n, p.id]));
    return { sup, pos, inv, lines, po, poLines, read: read?.result ?? null, names, media: q.belge && U.test(q.belge) && (await t.one('select 1 from media where id=$1 and private', [q.belge])) ? q.belge : null };
  });
  const r = d.read, supId = d.inv?.supplier_id ?? d.po?.supplier_id ?? (q.tedarikci && U.test(q.tedarikci) ? q.tedarikci : null) ?? (r ? d.sup.find((s) => (r.taxNo && s.tax_no === r.taxNo) || s.name.toLocaleLowerCase('tr') === r.supplier.toLocaleLowerCase('tr'))?.id : undefined);
  const initial = d.lines.length ? d.lines.map((l) => ({ productId: l.product_id ?? '', variantId: l.variant_id ?? '', description: l.product_id ? '' : l.description, qty: String(l.qty).replace('.', ','), price: moneyInput(l.unit_price), discount: l.discount ? moneyInput(l.discount) : '', tax: String(l.tax_rate) }))
    : d.poLines.length ? d.poLines.map((l) => ({ productId: l.product_id, variantId: l.variant_id ?? '', qty: String(l.received || l.qty).replace('.', ','), price: moneyInput(l.unit_price), discount: l.discount ? moneyInput(l.discount) : '', tax: String(l.tax_rate) }))
    : r ? r.lines.map((l) => { const pid = d.names.get(l.description.toLocaleLowerCase('tr')); return { productId: pid ?? '', description: pid ? '' : l.description, qty: String(l.qty).replace('.', ','), price: lira(l.unitPrice), tax: String(l.taxRate) }; }) : undefined;
  const sel = d.sup.map((s) => [s.id, s.name] as [string, string]);
  return <><PageHead title={d.inv ? `Fatura ${d.inv.invoice_no} (taslak)` : 'Fatura gir'} sub="Bilgileri faturadan kontrol ederek girin. Kayıt taslak olarak açılır; onaylanmadan borç oluşmaz." /><TedTabs c={c} active="/faturalar" />
    {!d.inv && <Card title="Faturayı belgeden oku" className="mb-6">{c.ent.fatura_okuma ? <ActionForm action={invoiceRead} submit="Belgeyi yükle ve oku" submitClass="btn mt-3" className="space-y-3"><p>Fatura fotoğrafı veya PDF'ini yükleyin; firma, numara, tarih, kalemler ve toplamlar okunmaya çalışılır. Yalnızca bu belge okuma hizmetine gönderilir. Okunan değerler kesin değildir, aşağıdaki formda kontrol edersiniz.</p><input type="file" name="file" accept="application/pdf,image/*" required className="in" /></ActionForm> : <p className="text-mute">Fotoğraftan okuma paketinizde yok. Bilgileri elle girin; belgeyi aşağıdan ekleyebilirsiniz.</p>}</Card>}
    {r && <div className="mb-5"><Note tone="amber"><b>Belgeden okunan değerler forma yerleştirildi.</b> Her alanı faturayla karşılaştırın.{r.supplier && ` Okunan firma: ${r.supplier}${r.taxNo ? ` (VKN ${r.taxNo})` : ''}.`}{!supId && ' Bu firma tedarikçilerinizde bulunamadı; listeden seçin ya da önce ekleyin.'}{r.total != null && ` Belgedeki genel toplam ${lira(r.total)} ₺.`}{r.warnings.length > 0 && ` Uyarılar: ${r.warnings.join('; ')}.`}</Note></div>}
    {d.media && <div className="mb-5"><Note tone="navy">Yüklediğiniz belge kaydedildi ve bu faturaya eklenecek. <a className="link" href={`/api/ozel/${d.media}`} target="_blank">Belgeyi aç</a></Note></div>}
    {sel.length ? <Card><ActionForm action={invoiceSave} hidden={{ id: d.inv?.id, media: d.media, source: r ? 'okuma' : d.inv?.source }} submit="Taslağı kaydet ve karşılaştır" submitClass="btn mt-4" className="space-y-5">
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"><Field label="Tedarikçi" className="lg:col-span-2"><Select name="supplier" defaultValue={supId ?? undefined} options={sel} /></Field><Field label="Satın alma (varsa)" hint="Seçilirse sipariş ve teslimatla karşılaştırılır" className="lg:col-span-2"><Select name="purchase" defaultValue={d.inv?.purchase_id ?? d.po?.id ?? ''} options={[['', 'Siparişsiz fatura'], ...d.pos.map((p) => [p.id, `#${p.no} ${p.name}`] as [string, string])]} /></Field>
        <Field label="Fatura numarası"><Input name="no" required maxLength={40} defaultValue={d.inv?.invoice_no ?? r?.invoiceNo} /></Field><Field label="Fatura tarihi"><Input type="date" name="date" required max={today()} defaultValue={d.inv?.invoice_date ?? (r?.date || today())} /></Field><Field label="Son ödeme tarihi" hint="Boşsa tedarikçinin vadesi kullanılır"><Input type="date" name="due" defaultValue={d.inv?.due_date ?? r?.dueDate} /></Field><Field label="Fatura türü"><Select name="kind" defaultValue={d.inv?.kind ?? 'alis'} options={Object.entries(INVOICE_KINDS)} /></Field>
        <Field label="Ödeme şekli"><Select name="method" defaultValue={d.inv?.method ?? ''} options={[['', 'Belirtilmedi'], ...Object.entries(PAY_METHODS)]} /></Field><Field label="Fatura altı indirim (₺)"><Input name="discount" inputMode="decimal" defaultValue={d.inv?.discount ? moneyInput(d.inv.discount) : ''} /></Field><Field label="Faturada yazan genel toplam (₺)" hint="Kalemlerden hesaplananla karşılaştırılır"><Input name="stated" inputMode="decimal" defaultValue={d.inv?.stated_total != null ? moneyInput(d.inv.stated_total) : lira(r?.total)} /></Field><Field label="Açıklama"><Input name="note" maxLength={500} defaultValue={d.inv?.note} /></Field></div>
      <MoneyLines items={items} free initial={initial} />
      <label className="block"><span className="lbl">Fatura belgesi (PDF, JPG, PNG; birden çok seçilebilir)</span><input type="file" name="files" accept="application/pdf,image/*" multiple className="in" /></label>
      <p className="text-mute text-[.95rem]">PDF yüklemek resmî e-fatura doğrulaması değildir; belge arşivlenir.</p></ActionForm></Card> : <div className="panel"><p>Önce <Link className="link" href="/panel/tedarik/tedarikciler">tedarikçi ekleyin</Link>.</p></div>}
    {!can(c, 'satinalma_onay') && <p className="text-mute mt-4">Kaydettiğiniz fatura, onay yetkisi olan kişi onaylayınca kesinleşir.</p>}</>;
}
