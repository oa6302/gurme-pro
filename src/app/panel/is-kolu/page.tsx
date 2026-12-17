import Link from 'next/link';
import { panel } from '@/server/web';
import { mySectors, sectors } from '@/server/sectors';
import { ActionForm } from '@/components/client';
import { SectorPicker } from '@/components/sector-picker';
import { Note, PageHead } from '@/components/ui';
import { sectorsSave } from '../yemek-actions';
export const metadata = { title: 'İş kolum' };
export default async function Page() {
  const c = await panel('ayar'), d = await c.tx(async (t) => ({ all: await sectors(t), mine: await mySectors(t, c.tenantId) }));
  return <><PageHead title="İş kolum" /><div className="max-w-4xl space-y-5"><ActionForm action={sectorsSave} submit="Seçimlerimi kaydet" submitClass="btn !min-h-[50px] !px-8 mt-5" className="panel !p-6"><SectorPicker items={d.all} picked={d.mine.map((m) => ({ key: m.type_key, subs: m.subs }))} custom={d.mine.find((m) => m.type_key === 'diger')?.custom} /></ActionForm><Note>Yeni seçtiğiniz iş kolunun kategorileri ve seçenek grupları örnek olarak eklenir; hepsini <Link className="link" href="/panel/urunler/kategoriler">değiştirebilir veya silebilirsiniz</Link>. Bir iş kolunu çıkarmak ürünlerinizi, kategorilerinizi ve siparişlerinizi silmez. Seçiminiz hiçbir özelliği kapatmaz.</Note></div></>;
}
