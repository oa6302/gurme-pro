import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenant } from '@/server/db';
import { branchOf, customer, store } from '@/server/web';
import { listProducts } from '@/server/catalog';
import { dressProducts } from '@/server/campaigns';
import { Art } from '@/components/Art';
import { Price } from '@/components/ui';
import { Stars } from '@/components/stars';
import { ShareButton } from '@/components/share-button';
import { productReviews } from '@/server/reviews';
import { Buy } from '@/components/store';
import { ActionButton } from '@/components/client';
import { addItem, notifyWhenBack } from '../../actions';
import { ends, Grid, pct } from '../../card';
import { fmtDate, fmtQty, money, unitLabel } from '@/lib/domain';
type P = { params: Promise<{ slug: string; p: string }> };
const load = async (x: P['params']) => { const q = await x, s = await store(q.slug), br = await branchOf(s); return withTenant(s.id, async (t) => { const me = await customer(s), [p] = await dressProducts(t, await listProducts(t, { branchId: br.id, slug: decodeURIComponent(q.p) }), { customerId: me?.id }); if (!p) notFound(); return { s, p, br, rev: await productReviews(t, p.id), more: p.category_id ? (await dressProducts(t, await listProducts(t, { branchId: br.id, categoryId: p.category_id, limit: 5 }))).filter((x) => x.id !== p.id).slice(0, 4) : [] }; }); };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { p, s } = await load(params); return { title: p.name, description: p.description || `${p.name}, ${s.name}`, openGraph: { title: `${p.name}, ${s.name}`, description: `${money(p.price)} / ${unitLabel(p.unit, p.unit_label)}`, images: p.image ? [`${s.origin}/medya/${s.id}/${p.image}?b=jpg`] : [`${s.origin}${s.base}/icon/512`] } }; }
export default async function Page({ params }: P) {
  const { s, p, more, rev } = await load(params), c = await customer(s);
  const ld = { '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description || undefined, image: p.image ? `${s.origin}/medya/${s.id}/${p.image}` : undefined, aggregateRating: p.rating ? { '@type': 'AggregateRating', ratingValue: p.rating.avg.toFixed(1), reviewCount: p.rating.n } : undefined, offers: { '@type': 'Offer', priceCurrency: 'TRY', price: (p.price / 100).toFixed(2), availability: `https://schema.org/${p.ok ? 'InStock' : 'OutOfStock'}` } };
  return <div className="max-w-[1200px] mx-auto px-4 pt-6"><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
    <nav className="text-mute mb-4" aria-label="Konum"><Link className="hover:underline" href={`${s.base}/urunler`}>Ürünler</Link>{p.category_name && <> / {p.category_name}</>}</nav>
    <div className="grid md:grid-cols-2 gap-8 lg:gap-14"><div><div className="rounded-lg bg-ground aspect-square overflow-hidden grid place-items-center">{p.image ? <img src={`/medya/${s.id}/${p.image}`} alt={p.name} className="size-full object-cover" /> : <Art name={p.art} className="size-[70%]" />}</div>{p.images.length > 1 && <div className="grid grid-cols-4 gap-2 mt-2">{p.images.slice(1).map((i) => <a key={i} href={`/medya/${s.id}/${i}`}><img src={`/medya/${s.id}/${i}`} alt={`${p.name}, diğer görsel`} loading="lazy" className="rounded-md aspect-square object-cover" /></a>)}</div>}</div>
      <div><h1>{p.name}</h1>{p.rating && <a href="#yorumlar" className="inline-block mt-2"><Stars n={p.rating.avg} /> <span className="text-mute">{p.rating.n} yorum</span></a>}<div className="my-4 flex items-center gap-4 flex-wrap text-[1.5rem]"><Price value={p.price} unit={unitLabel(p.unit, p.unit_label)} sale={!!p.was || !!p.campaign} />{p.was && <span className="text-[1rem] leading-tight">İndirimden önce<br /><s className="text-mute">{money(p.was)}</s> <b>%{pct(p.was, p.price)} indirim</b></span>}</div>{p.campaign && <p className="mb-4 rounded-md bg-[var(--brand2)] text-[var(--brand2-ink)] px-3 py-2 font-semibold">{p.campaign.name}{p.campaign.endsAt && `, ${ends(p.campaign.endsAt)}`}{p.campaign.left != null && `. Bu fiyattan ${fmtQty(Math.round(p.campaign.left * 100) / 100, p.unit, p.unit_label)} kaldı`}</p>}
        {p.description && <p className="text-lg mb-5 max-w-[55ch] whitespace-pre-line">{p.description}</p>}
        <Buy m={s.key} add={addItem} disabled={!s.accepting ? 'Mağaza şu an sipariş almıyor' : !p.ok ? 'Tükendi' : undefined} p={{ id: p.id, unit: p.unit, unit_label: p.unit_label, price: p.price, min_qty: p.min_qty, step: p.step, stock: p.stock, variants: p.variants.map(({ id, name, price, ok, stock }) => ({ id, name, price, ok, stock })) }} />
        {!p.ok && <div className="mt-3">{c ? <ActionButton className="btn btn-2 w-full" action={notifyWhenBack} hidden={{ _m: s.key, product: p.id }}>Stoğa girince haber ver</ActionButton> : <p className="text-mute"><Link className="link" href={`${s.base}/hesap?sonra=/urun/${p.slug}`}>Giriş yapın</Link>, ürün gelince haber verelim.</p>}</div>}
        <div className="mt-4"><ShareButton url={`${s.origin}${s.base}/urun/${p.slug}`} title={p.name} text={`${p.name}, ${money(p.price)} / ${unitLabel(p.unit, p.unit_label)}, ${s.name}`} /></div>
        {p.attributes.length > 0 && <dl className="mt-7 border-t-2">{p.attributes.map((a, i) => <div key={i} className="flex justify-between gap-4 py-2 border-b"><dt className="text-mute">{a.k}</dt><dd className="text-right font-semibold">{a.v}</dd></div>)}</dl>}</div></div>
    {rev.length > 0 && <section id="yorumlar" className="mt-14"><h2 className="!text-3xl">Müşteri yorumları</h2><p className="mt-1 mb-4"><Stars n={p.rating!.avg} /> <b>{p.rating!.avg.toFixed(1).replace('.', ',')}</b> <span className="text-mute">{p.rating!.n} doğrulanmış alışveriş</span></p><ul className="grid md:grid-cols-2 gap-x-10 divide-y md:divide-y-0">{rev.map((r) => <li key={r.id} className="py-4 md:border-t"><Stars n={r.rating} size={17} /> <b>{r.author}</b> <span className="text-mute text-[.95rem]">{fmtDate(r.created_at)}</span>{r.body && <p className="mt-1">{r.body}</p>}{r.media_id && <img src={`/medya/${s.id}/${r.media_id}`} alt="Müşterinin fotoğrafı" loading="lazy" className="h-28 rounded-md mt-2" />}{r.reply && <p className="mt-2 border-l-4 border-[var(--brand2)] pl-3 text-mute"><b>{s.name}:</b> {r.reply}</p>}</li>)}</ul></section>}
    {more.length > 0 && <section className="mt-14"><h2 className="!text-3xl mb-5">Yanına yakışanlar</h2><Grid s={s} items={more} /></section>}</div>;
}
