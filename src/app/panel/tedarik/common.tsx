import { randomUUID } from 'node:crypto';
import type { Ctx } from '@/server/web';
import { INST_STATUS, PAY_METHODS } from '@/server/procurement';
import { PO_STATUS } from '@/server/warehouse';
import { ActionForm } from '@/components/client';
import { Badge, Check, Field, Input, Select, Tabs } from '@/components/ui';
import { paySave } from '../tedarik-actions';
import { fmtDay, money, today, UNITS } from '@/lib/domain';
export const qtyUnit = (u: string) => (u === 'gram' ? 'g' : u === 'ml' ? 'ml' : (UNITS as Record<string, { label: string }>)[u]?.label ?? u);

export const can = (c: Ctx, ...p: string[]) => p.some((x) => c.perms.has(x));
export const approver = (c: Ctx) => can(c, 'satinalma_onay', 'depo_onay');
export function TedTabs({ c, active }: { c: Ctx; active: string }) {
  const b = can(c, 'satinalma'), m = can(c, 'cari'), o = approver(c), s = can(c, 'stok');
  return <Tabs active={`/panel/tedarik${active}`} items={([['', 'Özet', true], ['/tedarikciler', 'Tedarikçiler', b || m], ['/satinalma', 'Satın alma', (b || s || o) && !!c.ent.depo], ['/mal-kabul', 'Mal kabul', b || s || o], ['/faturalar', 'Faturalar', b || m || o], ['/takvim', 'Ödeme takvimi', m], ['/nakit', 'Nakit akışı', m], ['/fiyatlar', 'Fiyat karşılaştırma', b], ['/rapor', 'Raporlar', b || m]] as [string, string, boolean][]).filter((x) => x[2]).map(([h, l]) => [`/panel/tedarik${h}`, l])} />;
}
export const PO_TONE: Record<string, string> = { taslak: 'gray', onay_bekliyor: 'amber', onaylandi: 'navy', siparis_verildi: 'navy', hazirlaniyor: 'navy', kismi: 'amber', teslim_alindi: 'amber', fatura_bekleniyor: 'amber', tamamlandi: 'green', iptal: 'gray' };
export const PoBadge = ({ s }: { s: string }) => <Badge tone={PO_TONE[s]}>{PO_STATUS[s]}</Badge>;
export const INST_TONE: Record<string, string> = { bekliyor: 'gray', yaklasiyor: 'amber', kismi: 'amber', odendi: 'green', gecikti: 'red', iptal: 'gray' };
export const InstBadge = ({ s }: { s: string }) => <Badge tone={INST_TONE[s]}>{INST_STATUS[s]}</Badge>;
export const INV_TONE: Record<string, string> = { taslak: 'amber', onaylandi: 'green', iptal: 'gray' };
export const INV_NAME: Record<string, string> = { taslak: 'Taslak, onay bekliyor', onaylandi: 'Onaylandı', iptal: 'İptal edildi' };
export const day = (d: string | null) => (d ? fmtDay(d, { day: 'numeric', month: 'long', year: 'numeric' }) : '–');
export const short = (d: string | null) => (d ? fmtDay(d, { day: 'numeric', month: 'short' }) : '–');
export const bal = (n: number) => (n > 0 ? money(Math.round(n)) : n < 0 ? `${money(Math.round(-n))} alacak` : 'Borç yok');
/** Ödeme formu. Her gösterimde yeni bir anahtar taşır; aynı form iki kez gönderilirse ikinci ödeme kaydedilmez. */
export function PayForm({ supplierId, suppliers, inst, invoiceId, amount }: { supplierId?: string; suppliers?: [string, string][]; inst?: any[]; invoiceId?: string; amount?: number }) {
  return <ActionForm action={paySave} hidden={{ supplier: supplierId, invoice: invoiceId, idem: randomUUID() }} submit="Ödemeyi kaydet" submitClass="btn mt-4" className="space-y-4" reset>
    <div className="grid sm:grid-cols-2 gap-4">{suppliers && <Field label="Tedarikçi" className="sm:col-span-2"><Select name="supplier" options={suppliers} /></Field>}<Field label="Ödenen tutar (₺)"><Input name="amount" inputMode="decimal" required defaultValue={amount ? (amount / 100).toFixed(2).replace('.', ',') : ''} /></Field><Field label="Ödeme günü" hint="Yalnızca yapılmış ödeme girilir"><Input type="date" name="day" max={today()} defaultValue={today()} required /></Field>
      <Field label="Ödeme şekli"><Select name="method" options={Object.entries(PAY_METHODS)} /></Field><Field label="Dekont veya işlem no"><Input name="method_note" maxLength={120} /></Field><Field label="Açıklama" className="sm:col-span-2"><Input name="note" maxLength={300} /></Field></div>
    {inst && inst.length > 0 && <fieldset><legend className="lbl">Hangi taksit için? (seçmezseniz vadesi en eski taksitten başlar)</legend>{inst.map((i) => <Check key={i.id} name="inst" value={i.id} label={<>{short(i.due_on)}, {money(i.amount - i.paid)} <span className="text-mute">(fatura {i.invoice_no})</span></>} />)}</fieldset>}
    <label className="block"><span className="lbl">Dekont (isteğe bağlı, PDF veya fotoğraf)</span><input type="file" name="dekont" accept="application/pdf,image/*" className="in" /></label></ActionForm>;
}
export const RTONE: Record<string, [string, string]> = { bekliyor: ['amber', 'Onay bekliyor'], onaylandi: ['green', 'Depoya girdi'], reddedildi: ['gray', 'Reddedildi'] };
