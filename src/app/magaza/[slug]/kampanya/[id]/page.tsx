import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenant } from '@/server/db';
import { branchOf, customer, store } from '@/server/web';
import { dressProducts, getCampaign, phase, promoOn, storeOffers } from '@/server/campaigns';
import { listProducts } from '@/server/catalog';
import { shareData } from '@/server/social';
import { ActionButton } from '@/components/client';
import { ShareButton } from '@/components/share-button';
import { addBundle } from '../../actions';
import { Grid } from '../../card';
import { money } from '@/lib/domain';
type P = { params: Promise<{ slug: string; id: string }> };
const load = async (p: P['params']) => { const q = await p, s = await store(q.slug), br = await branchOf(s), me = await customer(s); return { s, ...(await withTenant(s.id, async (t) => { const c = await getCampaign(t, q.id), d = c && !c.coupon_only ? await shareData(t, s.id, { campaign: q.id }) : null; if (!c || !d) notFound(); const live = phase(c) === 'aktif' && (await promoOn(t)), ids: string[] = c.products.map((x: any) => x.id), cat = c.categories.length ? (await t.q(`select p.id from products p left join categories k on k.id=p.category_id where p.status='active' and (p.category_id=any($1::uuid[]) or k.parent_id=any($1::uuid[]))`, [c.categories])).map((x) => x.id) : [], all = [...new Set([...ids, ...cat])]; return { c, d, live, ps: live ? await dressProducts(t, await listProducts(t, { branchId: br.id, limit: 60, ...(all.length ? { ids: all } : {}) }), { customerId: me?.id }) : [], off: live ? (await storeOffers(t, br.id, { customerId: me?.id })).find((o) => o.id === c.id) : undefined }; })) }; };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { s, d, c } = await load(params), img = c.media_id ?? d.products.find((p) => p.image)?.image; return { title: d.title, description: `${d.text} ${d.dates}`.trim(), openGraph: { title: `${d.title}, ${s.name}`, description: d.text, images: img ? [`${s.origin}/medya/${s.id}/${img}?b=jpg`] : [`${s.origin}${s.base}/icon/512`] } }; }
export default async function Page({ params }: P) {
  const { s, c, d, live, ps, off } = await load(params), url = `${s.origin}${s.base}/kampanya/${c.id}`;
  return <div className="max-w-[1200px] mx-auto px-4 pt-8"><section className="rounded-xl bg-[var(--heading)] text-white overflow-hidden grid md:grid-cols-[1.3fr_1fr]"><div className="p-6 sm:p-9"><h1 className="!text-white">{d.title}</h1>{live ? <><p className="inline-block mt-4 bg-[var(--brand2)] text-[var(--brand2-ink)] rounded-md px-4 py-1.5 font-display font-extrabold text-[2.2rem] leading-tight">{d.badge}</p><p className="mt-4 text-lg max-w-[50ch]">{d.text}</p>{d.dates && <p className="mt-1 opacity-85">{d.dates}</p>}{off && off.full > off.price && <p className="mt-4 text-2xl font-bold">{money(off.price)} <s className="opacity-70 font-normal text-lg">{money(off.full)}</s></p>}</> : <p className="mt-4 text-lg">{phase(c) === 'yaklasan' ? `Bu kampanya henüz başlamadı. ${d.dates}` : 'Bu kampanya sona erdi.'}</p>}<div className="flex flex-wrap gap-3 mt-6">{live && off?.kind === 'birlikte' && off.ready && s.accepting && <ActionButton className="btn" action={addBundle} hidden={{ _m: s.key, id: c.id }}>Paketi sepete ekle</ActionButton>}{live ? <ShareButton url={url} title={d.title} text={`${d.title}: ${d.badge}. ${s.name}`} /> : <Link className="btn" href={`${s.base}/urunler`}>Ürünlere bak</Link>}</div></div>{c.media_id && <img src={`/medya/${s.id}/${c.media_id}`} alt="" className="size-full object-cover min-h-[240px]" />}</section>{ps.length > 0 && <section className="mt-10"><h2 className="!text-3xl mb-5">{c.products.length || c.categories.length ? 'Kampanyadaki ürünler' : 'Ürünler'}</h2><Grid s={s} items={ps} /></section>}</div>;
}
