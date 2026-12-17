import Link from 'next/link';
import { Check, Circle } from 'lucide-react';
import { panel } from '@/server/web';
import { onboarding, storeUrl } from '@/server/tenants';
import { ActionButton, CopyButton } from '@/components/client';
import { Badge, Card, Note, PageHead } from '@/components/ui';
import { storePublish } from '../odeme-actions';
export const metadata = { title: 'Mağaza yayını' };
export default async function Page() {
  const c = await panel('ayar'), o = await c.tx(onboarding), url = storeUrl(c.tenant.slug), miss = o.steps.filter((x) => x.need && !x.done), open = o.live && o.status === 'active';
  return <><PageHead title="Mağaza yayını" sub={open ? 'Mağazanız yayında, müşteriler sipariş verebilir.' : 'Mağazanız taslak. Adresi bilen biri açsa bile ürünlerinizi göremez.'}><Link className="btn btn-2" href={`/magaza/${c.tenant.slug}`} target="_blank">{open ? 'Mağazamı görüntüle' : 'Mağazamı önizle'}</Link>{open ? <ActionButton className="btn btn-2" action={storePublish} hidden={{ on: '' }} confirm="Mağaza yayından kalksın mı? Müşteriler yeni sipariş veremez.">Yayından kaldır</ActionButton> : <ActionButton className="btn" action={storePublish} hidden={{ on: 1 }}>Mağazamı yayınla</ActionButton>}</PageHead>
    {o.status === 'pending' && <div className="mb-5"><Note tone="amber">Başvurunuz inceleniyor. Onaylandıktan sonra yayınlayabilirsiniz; şimdiden hazırlayıp önizleyebilirsiniz.</Note></div>}
    <div className="grid xl:grid-cols-[1.4fr_1fr] gap-6 items-start"><Card title="Yayın hazırlığı" aside={<span className="text-mute">{miss.length ? `${miss.length} zorunlu adım kaldı` : 'Zorunlu adımlar tamam'}</span>}><ul className="divide-y">{o.steps.map((x) => <li key={x.key} className="flex items-center gap-3 py-3">{x.done ? <Check size={20} className="text-good flex-none" aria-label="tamam" /> : <Circle size={20} className="text-mute flex-none" aria-label="eksik" />}<Link className={x.done ? 'flex-1 hover:underline' : 'link flex-1'} href={x.href}>{x.text}</Link>{!x.done && (x.need ? <Badge tone="red">Zorunlu</Badge> : <Badge>İsteğe bağlı</Badge>)}</li>)}</ul></Card>
      <Card title="Mağaza adresiniz"><p className="text-lg font-bold break-all">{url.replace(/^https?:\/\//, '')}</p><div className="mt-3"><CopyButton text={url}>Adresi kopyala</CopyButton></div><p className="text-mute mt-4">{c.ent.alan_adi ? <>Kendi alan adınızı <Link className="link" href="/panel/ayarlar">Ayarlar</Link> sayfasından bağlayabilirsiniz.</> : <>www.isletmeniz.com gibi kendi adresiniz için <Link className="link" href="/panel/abonelik">Abonelik</Link> sayfasındaki hizmetlere bakın.</>}</p></Card></div></>;
}
