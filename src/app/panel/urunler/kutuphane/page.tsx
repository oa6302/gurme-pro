import { panel } from '@/server/web';
import { ActionForm } from '@/components/client';
import { Card, PageHead, Tabs } from '@/components/ui';
import { Art } from '@/components/Art';
import { templatesImport } from '../../actions';
export const metadata = { title: 'Ortak kütüphane' };
export default async function Page() {
  const c = await panel('urun'), rows = await c.tx((t) => t.q(`select x.*, exists(select 1 from products p where p.template_id=x.id and p.status<>'archived') as have from product_templates x order by category_name, name`)), g = Map.groupBy(rows, (r) => r.category_name as string);
  return <><PageHead title="Hazır ürünler" sub="Seçtikleriniz mağazanıza fiyatsız ve satışa kapalı olarak kopyalanır. Fiyatını, açıklamasını ve fotoğrafını siz girersiniz." /><Tabs active="/panel/urunler/kutuphane" items={[['/panel/urunler', 'Ürünler'], ['/panel/urunler/kategoriler', 'Kategoriler'], ['/panel/urunler/fotograflar', 'Fotoğraflar'], ['/panel/urunler/kutuphane', 'Ortak kütüphane']]} />
    <ActionForm action={templatesImport} submit="Seçilenleri mağazama aktar" submitClass="btn sticky bottom-20 lg:bottom-6 shadow-lg" className="space-y-5">{[...g].map(([k, l]) => <Card key={k} title={k}><div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">{l.map((r) => <label key={r.id} className={`flex items-center gap-3 rounded-md border-2 px-3 py-2 ${r.have ? 'opacity-55' : 'has-[:checked]:border-navy'}`}><input type="checkbox" className="chk" name="t" value={r.id} disabled={r.have} /><Art name={r.art} className="size-11" /><span className="font-semibold leading-tight">{r.name}{r.have && <span className="block text-mute font-normal text-[.93rem]">Mağazanızda var</span>}</span></label>)}</div></Card>)}</ActionForm></>;
}
