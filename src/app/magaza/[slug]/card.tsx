import Link from 'next/link';
import { Art } from '@/components/Art';
import { Price } from '@/components/ui';
import { QuickAdd, Seen } from '@/components/store';
import type { StoreProduct } from '@/server/catalog';
import type { Store } from '@/server/tenants';
import { fmtDay, fmtQty, money, today, unitLabel } from '@/lib/domain';
import { addItem } from './actions';

export const pct = (was: number, now: number) => String(Math.round(((was - now) / was) * 1000) / 10).replace('.', ',');
export const ends = (iso: string) => { const d = today(new Date(iso)); return d === today() ? `Bugün ${new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' }).format(new Date(iso))} saatine kadar` : `${fmtDay(d, { day: 'numeric', month: 'long' })} gününe kadar`; };
export function ProductCard({ s, p }: { s: Store; p: StoreProduct }) {
  const href = `${s.base}/urun/${p.slug}`, from = p.variants.length ? Math.min(...p.variants.map((v) => v.price)) : p.price;
  return <article className="flex flex-col min-w-0">
    <Link href={href} className="block relative rounded-lg bg-ground aspect-square overflow-hidden group">{p.image ? <img src={`/medya/${s.id}/${p.image}`} alt={p.name} loading="lazy" className="size-full object-cover" /> : <Art name={p.art} className="absolute inset-[13%] size-[74%] transition-transform group-hover:-rotate-3" />}
      <span className="absolute left-2 bottom-2 drop-shadow-sm text-[1rem] sm:text-[1.1rem]"><Price value={from} unit={unitLabel(p.unit, p.unit_label)} sale={!!p.was || !!p.campaign} /></span>{p.was && p.ok && <span className="absolute right-2 top-2 bg-[var(--brand2)] text-[var(--brand2-ink)] font-display font-extrabold text-2xl leading-none rounded px-2 py-1"><span className="sr-only">indirim </span>%{pct(p.was, p.price)}</span>}{!p.ok && <span className="absolute inset-0 bg-white/65 grid place-items-center"><span className="bg-[var(--heading)] text-white font-bold rounded px-3 py-1">Tükendi</span></span>}</Link>
    <h3 className="mt-2.5 !font-sans !text-[1.07rem] !font-bold !leading-snug !tracking-normal"><Link href={href} className="hover:underline">{p.name}</Link></h3>{p.kind === 'menu' && p.menu.length > 0 && <p className="text-[.95rem] leading-snug">{p.menu.map((m) => (m.qty > 1 ? `${fmtQty(m.qty, m.unit, m.unitLabel).replace(/ (adet|menü)$/, '')} ` : '') + m.name).join(' + ')}</p>}
    <p className="text-mute text-[.95rem] mb-2">{p.was ? <>Önceki fiyat <s>{money(p.was)}</s></> : p.campaign?.name ?? p.category_name}{p.campaign?.endsAt && <span className="block text-[var(--brand-text)] font-semibold">{ends(p.campaign.endsAt)}</span>}</p>
    <div className="mt-auto">{p.ok && s.accepting && !p.variants.length && !p.options.length ? <QuickAdd m={s.key} id={p.id} qty={p.min_qty} name={p.name} add={addItem} text={fmtQty(p.min_qty, p.unit, p.unit_label)} /> : <Link href={href} className="btn btn-2 btn-sm w-full">{(p.variants.length || p.options.length) && p.ok && s.accepting ? 'Seç ve ekle' : 'İncele'}</Link>}</div>
  </article>;
}
export const Grid = ({ s, items }: { s: Store; items: StoreProduct[] }) => <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-8">{items.some((p) => p.campaign) && <Seen m={s.key} ids={[...new Set(items.flatMap((p) => (p.campaign ? [p.campaign.id] : [])))]} />}{items.map((p) => <ProductCard key={p.id} s={s} p={p} />)}</div>;
