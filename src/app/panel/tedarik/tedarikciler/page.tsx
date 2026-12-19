import Link from 'next/link';
import { PackLock } from '@/components/pack-lock';
import { panel } from '@/server/web';
import { SUPPLIER_KINDS, suppliers } from '@/server/procurement';
import { Dialog } from '@/components/client';
import { Badge, Empty, PageHead } from '@/components/ui';
import { bal, can, short, TedTabs } from '../common';
import { SupplierForm } from './form';
import { money } from '@/lib/domain';
export const metadata = { title: 'Tedarikçilerim' };
export default async function Page({ searchParams }: { searchParams: Promise<{ sira?: string; ara?: string; tum?: string }> }) {
  const c = await panel('satinalma|cari'); if (!c.ent.tedarik) return <PackLock title="Tedarikçilerim" text="Tedarikçi rehberi, cari hesap ve ödeme takibi bu bölümdedir." />;
  const q = await searchParams, sort = (['borc', 'son', 'vade', 'ad'].includes(q.sira ?? '') ? q.sira : 'ad') as 'ad', all = q.tum === '1', rows = await c.tx((t) => suppliers(t, sort, q.ara ?? '', all)), m = can(c, 'cari');
  const S = (k: string, l: string) => <Link className={sort === k ? 'font-semibold underline' : 'link'} href={`?sira=${k}${q.ara ? `&ara=${encodeURIComponent(q.ara)}` : ''}${all ? '&tum=1' : ''}`}>{l}</Link>;
  return <><PageHead title="Tedarikçilerim" sub="Ürün ve malzeme aldığınız firma ve kişiler. Tedarikçi silinmez; pasifleşir, geçmiş alış ve ödemeleri korunur.">{can(c, 'satinalma') && <Dialog label="Tedarikçi ekle" title="Yeni tedarikçi" wide><SupplierForm /></Dialog>}</PageHead><TedTabs c={c} active="/tedarikciler" />
    <form className="flex flex-wrap gap-2 mb-3"><input className="in flex-1 min-w-[220px]" name="ara" defaultValue={q.ara} placeholder="Ad, yetkili veya ürün grubu" aria-label="Tedarikçi ara" /><input type="hidden" name="sira" value={sort} /><button className="btn btn-2">Ara</button></form>
    <p className="flex flex-wrap gap-4 mb-4 text-[.95rem]"><span className="text-mute">Sırala:</span>{S('ad', 'Ada göre')}{m && S('borc', 'Borca göre')}{S('son', 'Son alışa göre')}{m && S('vade', 'Ödeme vadesine göre')}<Link className="link ms-auto" href={`?sira=${sort}${all ? '' : '&tum=1'}`}>{all ? 'Pasifleri gizle' : 'Pasifleri de göster'}</Link></p>
    {rows.length ? <ul className="space-y-3">{rows.map((r) => <li key={r.id}><Link href={`/panel/tedarik/tedarikciler/${r.id}`} className="panel flex flex-wrap gap-4 items-center hover:border-navy"><span className="flex-1 min-w-[220px]"><b className="text-lg">{r.name}</b> {!r.active && <Badge>Pasif</Badge>}<span className="block text-mute text-[.95rem]">{SUPPLIER_KINDS[r.kind] ?? 'Tedarikçi'}{r.contact && `, ${r.contact}`}{r.phone && `, ${r.phone}`}</span><span className="block text-mute text-[.95rem]">{r.products} ürün, {r.n} teslimat{r.last && `, son alış ${short(r.last)}`}</span></span>
      {m && <span className="text-right"><b className={`text-lg ${r.balance > 0 ? 'text-red' : ''}`}>{bal(r.balance)}</b>{r.overdue > 0 ? <span className="block text-red text-[.95rem]">{money(Math.round(r.overdue))} vadesi geçti</span> : r.next_due ? <span className="block text-mute text-[.95rem]">Sonraki ödeme {short(r.next_due)}: {money(Math.round(r.next_amount))}</span> : null}</span>}</Link></li>)}</ul>
      : <div className="panel"><Empty title={q.ara ? 'Eşleşen tedarikçi yok' : 'Henüz tedarikçi yok'} text="Ürün aldığınız firmaları ve kişileri ekleyin; alış, fatura ve ödeme geçmişi kendiliğinden oluşur." /></div>}</>;
}
