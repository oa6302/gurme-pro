import { ActionForm } from '@/components/client';
import { Check, Field, Input, Select } from '@/components/ui';
import { PAY_METHODS, SUPPLIER_KINDS } from '@/server/procurement';
import { supplierSave } from '../../tedarik-actions';
import { fmtIban } from '@/lib/domain';
export function SupplierForm({ r }: { r?: any }) {
  return <ActionForm action={supplierSave} hidden={{ id: r?.id }} submit="Tedarikçiyi kaydet" submitClass="btn mt-4" className="space-y-4"><div className="grid sm:grid-cols-2 gap-4">
    <Field label="Firma veya kişi adı" className="sm:col-span-2"><Input name="name" required defaultValue={r?.name} /></Field><Field label="Tedarikçi türü"><Select name="kind" defaultValue={r?.kind ?? 'toptanci'} options={Object.entries(SUPPLIER_KINDS)} /></Field><Field label="Yetkili kişi"><Input name="contact" defaultValue={r?.contact} /></Field>
    <Field label="Telefon"><Input name="phone" type="tel" defaultValue={r?.phone} /></Field><Field label="E-posta"><Input name="email" type="email" defaultValue={r?.email} /></Field><Field label="Adres" className="sm:col-span-2"><Input name="address" defaultValue={r?.address} /></Field>
    <Field label="Vergi dairesi"><Input name="tax_office" defaultValue={r?.tax_office} /></Field><Field label="Vergi no veya TC kimlik no" hint="Gerekiyorsa"><Input name="tax_no" inputMode="numeric" maxLength={11} defaultValue={r?.tax_no} /></Field>
    <Field label="Banka"><Input name="bank" defaultValue={r?.bank} /></Field><Field label="IBAN" hint="İsteğe bağlı"><Input name="iban" defaultValue={r?.iban ? fmtIban(r.iban) : ''} placeholder="TR00 0000 0000 0000 0000 0000 00" /></Field>
    <Field label="Sattığı ürün grupları" className="sm:col-span-2"><Input name="groups" defaultValue={r?.groups} placeholder="Tavuk, lavaş, ambalaj..." /></Field><Field label="Ödeme yöntemi"><Select name="pay_method" defaultValue={r?.pay_method ?? ''} options={[['', 'Belirtilmedi'], ...Object.entries(PAY_METHODS)]} /></Field>
    <Field label="Ödeme vadesi (gün)" hint="Faturada son ödeme tarihi yoksa bu kullanılır"><Input name="terms" type="number" min={0} max={365} defaultValue={r?.terms_days ?? ''} /></Field><Field label="Teslim süresi (gün)" hint="Alım önerisi bu süreye göre hesaplanır"><Input name="lead" type="number" min={0} max={180} defaultValue={r?.lead_days ?? ''} /></Field>
    <Field label="Sizin değerlendirmeniz (1-5)" hint="Kalite ve güvenilirlik; fiyat karşılaştırmasında kullanılır"><Select name="rating" defaultValue={String(r?.rating ?? '')} options={[['', 'Değerlendirilmedi'], ['5', '5 – Çok iyi'], ['4', '4 – İyi'], ['3', '3 – Orta'], ['2', '2 – Zayıf'], ['1', '1 – Kötü']]} /></Field>
    <Field label="Açıklama" className="sm:col-span-2"><Input name="note" defaultValue={r?.note} /></Field></div>{r && <Check name="active" label="Etkin (pasif tedarikçiden yeni satın alma yapılmaz, geçmişi durur)" defaultChecked={r.active} />}</ActionForm>;
}
