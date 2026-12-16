import { panel } from '@/server/web';
import QR from 'qrcode';
import { ActionForm, ImageInput, PrintButton } from '@/components/client';
import { BrandPicker } from '@/components/panel-client';
import { Card, Check, Field, Input, PageHead } from '@/components/ui';
import { brandSave } from '../actions';
import { PALETTES } from '@/lib/domain';
export const metadata = { title: 'Marka ve tasarım' };
export default async function Page() {
  const c = await panel('marka'), b = (await c.tx((t) => t.one('select * from tenant_branding')))!, m = (id: string | null) => (id ? `/medya/${c.tenantId}/${id}` : null), url = `${process.env.APP_URL ?? 'http://localhost:3000'}/magaza/${c.tenant.slug}`, qr = await QR.toString(url, { type: 'svg', margin: 1, color: { dark: '#14264B' } }), own = !!c.ent.ozel_tasarim;
  return <><PageHead title="Marka ve tasarım"><a className="btn btn-2" href={url} target="_blank">Mağazayı gör</a></PageHead><ActionForm action={brandSave} submit="Görünümü kaydet" submitClass="btn !min-h-[50px] !px-8" className="space-y-6"><Card title="Kimlik"><div className="grid sm:grid-cols-2 gap-5"><Field label="İşletme adı"><Input name="name" required defaultValue={c.tenant.name} /></Field><Field label="Slogan"><Input name="slogan" maxLength={100} defaultValue={b.slogan} /></Field><div><span className="lbl">Logo</span><ImageInput name="logo" current={m(b.logo_id)} label="Logo seç" />{b.logo_id && <Check name="logoSil" label="Logoyu kaldır" />}</div><div><span className="lbl">Tarayıcı simgesi (favicon)</span><ImageInput name="favicon" current={m(b.favicon_id)} label="Simge seç" /></div></div></Card>
    <Card title="Renkler"><BrandPicker palettes={PALETTES} initial={{ p: b.color_primary, s: b.color_secondary, h: b.color_heading, b: b.color_button }} custom={own} name={c.tenant.name} /><p className="hint">Seçtiğiniz renk yazıda zor okunuyorsa mağaza onu kendiliğinden koyulaştırır.</p></Card>
    <Card title="Kapak görseli">{own ? <><ImageInput name="cover" current={m(b.cover_id)} label="Kapak seç" />{b.cover_id && <Check name="kapakSil" label="Kapağı kaldır" />}</> : <p className="text-mute">Kapak görseli Profesyonel paketten itibaren kullanılabilir.</p>}<div className="mt-4">{c.ent.marka_gizleme ? <Check name="hide" label="Mağazada platform adını gösterme" defaultChecked={b.hide_platform_brand} /> : <p className="text-mute">Mağazanın altındaki platform adını gizlemek Kurumsal pakette mümkündür.</p>}</div></Card></ActionForm>
    <Card title="Mağaza karekodu" className="mt-6"><div className="flex flex-wrap gap-6 items-center"><div className="w-40" role="img" aria-label="Mağaza adresinin karekodu" dangerouslySetInnerHTML={{ __html: qr }} /><div className="flex-1 min-w-[220px]"><p>Tezgâhınıza, poşetinize veya kartınıza ekleyin. Okutan müşteri doğrudan mağazanıza gelir.</p><p className="font-semibold my-2 break-all">{url}</p><PrintButton>Yazdır</PrintButton></div></div></Card></>;
}
