import type { Metadata } from 'next';
import Link from 'next/link';
import { withTenant } from '@/server/db';
import { branchOf, cartToken, customer, store } from '@/server/web';
import { quote, readCart } from '@/server/orders';
import { Empty, Thumb } from '@/components/ui';
import { CartQty } from '@/components/store';
import { ActionForm } from '@/components/client';
import { applyCoupon, setNote, setQty } from '../actions';
import { money, unitLabel } from '@/lib/domain';
export const metadata: Metadata = { title: 'Sepet' };
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const s = await store((await params).slug), br = await branchOf(s), tk = await cartToken(s), me = await customer(s);
  const { c, q } = await withTenant(s.id, async (t) => { const c = await readCart(t, tk, br.id); return { c, q: await quote(t, c, 'pickup', null, { customerId: me?.id }) }; });
  if (!c.lines.length) return <div className="max-w-[1200px] mx-auto px-4"><Empty title="Sepetiniz boş" text="Beğendiğiniz ürünleri ekleyin, gününüzü seçin."><Link className="btn" href={`${s.base}/urunler`}>Ürünlere bak</Link></Empty></div>;
  return <div className="max-w-[1200px] mx-auto px-4 pt-8"><h1 className="mb-6">Sepetiniz</h1><div className="grid lg:grid-cols-[1fr_340px] gap-8 items-start">
    <ul className="divide-y-2 border-y-2">{c.lines.map((l) => <li key={l.id} className="py-4 flex gap-4"><Thumb tenantId={s.id} image={l.product.image} art={l.product.art} size="size-20" /><div className="flex-1 min-w-0"><div className="flex justify-between gap-3"><Link href={`${s.base}/urun/${l.product.slug}`} className="font-bold text-lg leading-snug hover:underline">{l.product.name}{l.variantName && `, ${l.variantName}`}</Link><span className="text-right whitespace-nowrap">{q.pricing.perLine[l.id] > 0 && <s className="block text-mute">{money(l.total)}</s>}<b className="text-lg">{money(l.total - (q.pricing.perLine[l.id] ?? 0))}</b></span></div><p className="text-mute">{money(l.unitPrice)} / {unitLabel(l.product.unit, l.product.unit_label)}</p>{l.problem && <p className="text-red font-semibold mt-1" role="alert">{l.problem}</p>}
      <div className="flex flex-wrap items-center gap-3 mt-2"><CartQty m={s.key} set={setQty} line={{ id: l.id, name: l.product.name, qty: l.qty, min: l.product.min_qty, step: l.product.step, max: (l.variantId ? l.product.variants.find((v) => v.id === l.variantId)?.stock : l.product.stock) ?? 99999, unit: l.product.unit, label: l.product.unit_label }} /><details className="flex-1 min-w-[180px]"><summary className="link !text-[var(--heading)] list-none">{l.note ? `Not: ${l.note}` : 'Kesim veya dilim notu ekle'}</summary><ActionForm action={setNote} hidden={{ _m: s.key, line: l.id }} submit="Kaydet" submitClass="btn btn-sm btn-2" className="flex gap-2 mt-2"><input className="in !min-h-[40px]" name="note" maxLength={200} defaultValue={l.note} placeholder="Örnek: ince dilim" aria-label="Ürün notu" /></ActionForm></details></div></div></li>)}</ul>
    <aside className="rounded-lg bg-ground p-5 space-y-4"><div className="flex justify-between"><span>Ara toplam</span><b>{money(c.subtotal)}</b></div>{q.pricing.applied.map((a) => <div key={a.id} className="flex justify-between gap-3"><span>{a.name}</span><b className="text-good whitespace-nowrap">−{money(a.amount)}</b></div>)}{q.pricing.freeDelivery && <p className="text-good font-semibold">{q.pricing.freeDelivery.name}: teslimat ücretsiz</p>}{q.pricing.hints.map((h) => <p key={h.ruleId} className="rounded-md bg-white px-3 py-2">{h.text}</p>)}
      <ActionForm action={applyCoupon} hidden={{ _m: s.key }} className="flex flex-wrap gap-2 [&>p]:w-full [&>p]:my-0"><input className="in flex-1 uppercase min-w-0" name="code" defaultValue={c.couponCode} placeholder="Kupon kodu" aria-label="Kupon kodu" /><button className="btn btn-2">Uygula</button></ActionForm>{q.couponError && <p className="text-red font-semibold">{q.couponError}</p>}
      <div className="flex justify-between items-end border-t-2 pt-3"><span className="font-bold">Teslimat hariç</span><span className="font-display font-extrabold text-4xl leading-none">{money(q.total)}</span></div>
      {c.ok && s.accepting ? <Link className="btn w-full !min-h-[54px] text-lg" href={`${s.base}/odeme`}>Gün ve saat seç</Link> : <p className="rounded-md bg-warn-bg px-3 py-2">{s.accepting ? 'Devam etmek için işaretli ürünleri düzeltin.' : 'Mağaza şu an sipariş almıyor.'}</p>}</aside></div></div>;
}
