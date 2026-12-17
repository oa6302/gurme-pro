import type { Metadata } from 'next';
import Link from 'next/link';
import { withTenant } from '@/server/db';
import { branchOf, customer, store } from '@/server/web';
import { listProducts } from '@/server/catalog';
import { dressProducts } from '@/server/campaigns';
import { Empty } from '@/components/ui';
import { AutoSubmit } from '@/components/client';
import { Grid } from '../card';
export const metadata: Metadata = { title: 'Ürünler' };
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ kategori?: string; ara?: string; sirala?: string; s?: string }> }) {
  const s = await store((await params).slug), q = await searchParams, br = await branchOf(s), me = await customer(s), page = Math.max(0, Number(q.s) || 0), N = 24;
  const { cats, cat, items } = await withTenant(s.id, async (t) => { const cats = await t.q(`select c.id, c.name, c.slug, c.parent_id from categories c where c.active and exists (select 1 from products p left join categories k on k.id=p.category_id where p.status='active' and (p.category_id=c.id or k.parent_id=c.id)) order by c.position, c.name`), cat = cats.find((c) => c.slug === q.kategori); return { cats, cat, items: await dressProducts(t, await listProducts(t, { branchId: br.id, categoryId: cat?.id, q: q.ara?.trim(), sort: q.sirala, limit: N + 1, offset: page * N }), { customerId: me?.id }) }; });
  const root = cat?.parent_id ? cats.find((c) => c.id === cat.parent_id) : cat, subs = cats.filter((c) => c.parent_id && c.parent_id === root?.id), pill = (on: boolean) => `flex-none rounded-full px-4 py-2 font-semibold ${on ? 'bg-[var(--heading)] text-white' : 'bg-ground hover:bg-line'}`, U = `${s.base}/urunler`, link = (o: object) => `${U}?${new URLSearchParams(Object.entries({ ...q, s: '', ...o }).filter(([, v]) => v) as [string, string][])}`;
  return <div className="max-w-[1200px] mx-auto px-4 pt-8"><h1>{q.ara ? `“${q.ara}” için sonuçlar` : cat?.name ?? (s.food ? 'Menü' : 'Ürünler')}</h1>
    <form action={U} className="md:hidden mt-4" role="search"><input name="ara" defaultValue={q.ara} className="in" placeholder="Ürün ara" aria-label="Ürün ara" /></form>
    <nav className="flex gap-2 overflow-x-auto no-bar mt-5 -mx-4 px-4" aria-label="Kategoriler"><Link href={U} className={pill(!cat)}>Tümü</Link>{cats.filter((c) => !c.parent_id).map((c) => <Link key={c.id} href={`${U}?kategori=${c.slug}`} className={pill(root?.id === c.id)}>{c.name}</Link>)}</nav>
    {subs.length > 0 && <nav className="flex gap-4 mt-3 flex-wrap" aria-label="Alt kategoriler">{subs.map((c) => <Link key={c.id} href={`${U}?kategori=${c.slug}`} className={cat?.id === c.id ? 'font-bold underline' : 'link'}>{c.name}</Link>)}</nav>}
    <AutoSubmit className="my-5 flex justify-end">{q.kategori && <input type="hidden" name="kategori" value={q.kategori} />}{q.ara && <input type="hidden" name="ara" value={q.ara} />}<select name="sirala" defaultValue={q.sirala ?? ''} className="in !w-auto" aria-label="Sıralama"><option value="">Önerilen sıra</option><option value="ucuz">Önce düşük fiyat</option><option value="pahali">Önce yüksek fiyat</option><option value="yeni">Yeni eklenenler</option></select></AutoSubmit>
    {items.length ? <Grid s={s} items={items.slice(0, N)} /> : <Empty title="Aradığınız ürün tezgâhta yok" text={cats.length || q.ara ? 'Başka bir kelime deneyin ya da tüm ürünlere göz atın.' : 'Çok yakında burada olacak.'}><Link href={U} className="btn">Tüm ürünler</Link></Empty>}
    <div className="flex justify-center gap-3 mt-10">{page > 0 && <Link className="btn btn-2" href={link({ s: String(page - 1) })}>Önceki</Link>}{items.length > N && <Link className="btn btn-2" href={link({ s: String(page + 1) })}>Daha fazla ürün</Link>}</div></div>;
}
