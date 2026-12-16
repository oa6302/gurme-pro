import Link from 'next/link';
import { panel } from '@/server/web';
import { OUT_REASONS, WASTE } from '@/server/warehouse';
import { ActionForm } from '@/components/client';
import { Lines } from '@/components/panel-client';
import { Card, Empty, Field, Input, PageHead, Select } from '@/components/ui';
import { houses, pickItems } from '../common';
import { stockOut } from '../../actions';
export const metadata = { title: 'Ürün çıkışı' };
export default async function Page({ searchParams }: { searchParams: Promise<{ tur?: string; urun?: string }> }) {
  const c = await panel('stok'), s = await searchParams, fire = s.tur === 'fire', ws = (await houses(c)).filter((w) => w.active), items = await pickItems(c); if (!ws.length) return <Empty title="İşlem yapabileceğiniz depo yok" />;
  const tab = (on: boolean) => `flex-1 text-center rounded-md py-2.5 font-bold ${on ? 'bg-navy text-white' : 'bg-white'}`;
  return <div className="max-w-4xl"><PageHead title={fire ? 'Fire ve zayiat' : 'Ürün çıkışı'} sub="Online siparişler stoktan kendiliğinden düşer; burada yalnızca diğer çıkışları kaydedin." /><nav className="flex gap-2 mb-5"><Link className={tab(!fire)} href="?">Çıkış</Link><Link className={tab(fire)} href="?tur=fire">Fire ve zayiat</Link></nav>
    <ActionForm key={String(fire)} action={stockOut} hidden={{ mode: fire ? 'fire' : 'cikis' }} submit={fire ? 'Fireyi kaydet' : 'Çıkışı kaydet'} submitClass="btn w-full sm:w-auto !min-h-[50px] !px-8" className="space-y-6"><Card><div className="grid sm:grid-cols-3 gap-4"><Field label="Depo"><Select name="warehouse" options={ws.map((w) => [w.id, w.name] as [string, string])} /></Field><Field label="Neden"><Select name="how" options={Object.entries(fire ? WASTE : OUT_REASONS)} /></Field><Field label="Açıklama"><Input name="note" /></Field></div><p className="hint">Son kullanma tarihi en yakın partiden başlanarak düşülür. Depolar arası gönderim için Transfer bölümünü kullanın.</p></Card><Card><Lines items={items} start={s.urun} /></Card></ActionForm></div>;
}
