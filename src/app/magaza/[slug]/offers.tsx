import Link from 'next/link';
import { Truck, Percent } from 'lucide-react';
import type { Offer } from '@/server/campaigns';
import type { Store } from '@/server/tenants';
import { ActionButton } from '@/components/client';
import { Thumb } from '@/components/ui';
import { ShareButton } from '@/components/share-button';
import { Seen } from '@/components/store';
import { addBundle } from './actions';
import { ends } from './card';
import { money } from '@/lib/domain';
export function Offers({ s, o }: { s: Store; o: Offer[] }) {
  if (!o.length) return null; const cards = o.filter((x) => x.kind === 'birlikte' || x.kind === 'xaly' || x.kind === 'urun'), strips = o.filter((x) => x.kind === 'teslimat' || x.kind === 'sepet');
  return <><Seen m={s.key} ids={o.map((x) => x.id)} />{strips.length > 0 && <ul className="mt-8 grid sm:grid-cols-2 gap-3">{strips.map((x) => <li key={x.id} className="rounded-lg bg-ground px-5 py-4 flex gap-4 items-center">{x.kind === 'teslimat' ? <Truck size={30} className="text-[var(--brand-text)] flex-none" aria-hidden /> : <Percent size={30} className="text-[var(--brand-text)] flex-none" aria-hidden />}<span><b className="block text-lg leading-tight">{x.name}</b>{x.text}{x.endsAt && <span className="text-mute"> {ends(x.endsAt)}.</span>}</span><span className="ml-auto"><ShareButton small url={`${s.origin}${s.base}/kampanya/${x.id}`} title={x.name} text={`${x.name}. ${x.text} ${s.name}`} /></span></li>)}</ul>}
    {cards.length > 0 && <section className="mt-12"><h2 className="!text-4xl mb-5">Birlikte daha uygun</h2><ul className="grid md:grid-cols-2 gap-4">{cards.map((x) => <li key={x.id} className="rounded-lg border-2 border-[var(--brand2)] p-5 flex flex-col gap-4"><div className="flex -space-x-2">{x.products.slice(0, 5).map((p) => <Link key={p.id} href={`${s.base}/urun/${p.slug}`} className="rounded-md border-2 border-white" title={p.name}><Thumb tenantId={s.id} image={p.image} art={p.art} size="size-20" alt={p.name} /></Link>)}</div><div className="flex-1"><h3 className="!text-2xl"><Link className="hover:underline" href={`${s.base}/kampanya/${x.id}`}>{x.name}</Link></h3><p>{x.text}</p>{x.endsAt && <p className="text-mute">{ends(x.endsAt)}</p>}</div>
      <div className="flex flex-wrap items-end justify-between gap-3">{x.full > x.price && <p><s className="text-mute">{money(x.full)}</s><span className="block font-display font-extrabold text-4xl leading-none">{money(x.price)}</span></p>}{x.kind === 'birlikte' && s.accepting && (x.ready ? <ActionButton className="btn" action={addBundle} hidden={{ _m: s.key, id: x.id }}>Paketi sepete ekle</ActionButton> : <span className="text-mute">Paketin bir ürünü şu an stokta yok</span>)}{x.kind !== 'birlikte' && <Link className="btn btn-2" href={`${s.base}/kampanya/${x.id}`}>Ürünlere bak</Link>}<ShareButton small url={`${s.origin}${s.base}/kampanya/${x.id}`} title={x.name} text={`${x.name}, ${s.name}`} /></div></li>)}</ul></section>}</>;
}
