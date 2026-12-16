import { panel } from '@/server/web';
import { ActionForm, ImageInput } from '@/components/client';
import { Lines } from '@/components/panel-client';
import { Card, Check, Empty, Field, Input, PageHead, Select } from '@/components/ui';
import { houses, pickItems } from '../common';
import { stockIn } from '../../actions';
import { today } from '@/lib/domain';
export const metadata = { title: 'Ürün girişi' };
export default async function Page({ searchParams }: { searchParams: Promise<{ urun?: string; depo?: string }> }) {
  const c = await panel('stok'), s = await searchParams, ws = (await houses(c)).filter((w) => w.active), items = await pickItems(c), sup = await c.tx((t) => t.q('select id, name from suppliers where active order by name')), cost = c.perms.has('maliyet');
  if (!ws.length) return <Empty title="İşlem yapabileceğiniz depo yok" text="İşletme yöneticisinden depo yetkisi isteyin." />;
  return <div className="max-w-4xl"><PageHead title="Ürün girişi" /><ActionForm action={stockIn} submit="Girişi kaydet" submitClass="btn w-full sm:w-auto !min-h-[50px] !px-8" className="space-y-6"><Card><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4"><Field label="Depo"><Select name="warehouse" defaultValue={s.depo ?? ws[0].id} options={ws.map((w) => [w.id, w.name] as [string, string])} /></Field><Field label="Tedarikçi"><Select name="supplier" options={[['', 'Seçilmedi'], ...sup.map((x) => [x.id, x.name] as [string, string])]} /></Field><Field label="Fatura veya irsaliye no"><Input name="doc" /></Field><Field label="Giriş tarihi"><Input type="date" name="day" defaultValue={today()} max={today()} /></Field></div></Card>
    <Card><Lines items={items} price={cost ? 'Alış' : undefined} batch start={s.urun} />{cost && <div className="mt-4"><Check name="updateCost" defaultChecked label="Ürünlerin alış fiyatını bu girişle güncelle" /></div>}</Card><Card title="Belge ve açıklama"><ImageInput name="photo" label="Fatura veya irsaliye fotoğrafı" /><Field label="Açıklama" className="mt-4"><Input name="note" /></Field></Card></ActionForm></div>;
}
