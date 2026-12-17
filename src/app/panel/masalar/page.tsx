import Link from 'next/link';
import { panel } from '@/server/web';
import { floor } from '@/server/kitchen';
import { hhmm } from '@/server/delivery';
import { Live } from '@/components/store';
import { ActionForm, Dialog } from '@/components/client';
import { Empty, Field, Input, PageHead, Tabs } from '@/components/ui';
import { tabOpen } from '../yemek-actions';
import { MASA_TABS } from './tabs';
import { money } from '@/lib/domain';
export const metadata = { title: 'Masalar' };
export default async function Page() {
  const c = await panel('masa'), rows = await c.tx((t) => floor(t, c.branchId)), zones = [...new Set(rows.map((r) => [r.branch, r.area].filter(Boolean).join(', ')))], multi = new Set(rows.map((r) => r.branch)).size > 1;
  return <><Live seconds={12} /><PageHead title="Masalar" sub={rows.length ? `${rows.filter((r) => r.tab).length} dolu, ${rows.filter((r) => !r.tab).length} boş` : undefined} /><Tabs active="/panel/masalar" items={MASA_TABS.slice(0, c.perms.has('ayar') ? 3 : 2)} />
    {rows.length ? zones.map((z) => <section key={z} className="mb-7">{(zones.length > 1 || z.includes(',')) && <h2 className="mb-3">{multi ? z : z.split(', ').slice(1).join(', ') || 'Diğer'}</h2>}<ul className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3">{rows.filter((r) => [r.branch, r.area].filter(Boolean).join(', ') === z).map((r) => { const box = `rounded-lg p-4 min-h-[132px] w-full text-left flex flex-col justify-between border-2 ${r.tab ? (r.wait ? 'bg-bad-bg border-red' : r.ready ? 'bg-good-bg border-good' : 'bg-info-bg border-navy') : 'bg-white border-line'}`, in1 = <><span><b className="font-display font-extrabold text-3xl leading-none block">{r.name}</b><span className="text-mute">{r.tab ? `${r.people ? `${r.people} kişi, ` : ''}${hhmm(new Date(r.opened_at))}` : `${r.seats} kişilik`}</span></span><span className="leading-tight">{r.tab ? <><b className="text-xl">{money(r.total)}</b>{r.wait > 0 ? <span className="block text-red-2 font-bold">{r.wait} yeni sipariş</span> : r.ready > 0 && <span className="block text-good font-bold">{r.ready} sipariş servise hazır</span>}</> : 'Boş'}</span></>;
      return <li key={r.id}>{r.tab ? <Link href={`/panel/masalar/${r.tab}`} className={box}>{in1}</Link> : <Dialog label={in1} title={r.name} className={box}><ActionForm action={tabOpen} hidden={{ id: r.id }} submit="Masayı aç" submitClass="btn mt-4"><Field label="Kaç kişi?"><Input type="number" name="people" min={1} max={200} defaultValue={2} /></Field></ActionForm></Dialog>}</li>; })}</ul></section>) : <div className="panel"><Empty title="Henüz masa yok" text="Önce şubenizde masa siparişini açın, sonra masalarınızı ekleyip karekodlarını yazdırın.">{c.perms.has('ayar') && <><Link className="btn btn-2" href="/panel/mutfak/ayar">Masa siparişini aç</Link><Link className="btn" href="/panel/masalar/karekod">Masa ekle</Link></>}</Empty></div>}</>;
}
