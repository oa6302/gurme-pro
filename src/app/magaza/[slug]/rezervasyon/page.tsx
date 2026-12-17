import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { withTenant } from '@/server/db';
import { customer, store } from '@/server/web';
import { RES } from '@/server/kitchen';
import { Live } from '@/components/store';
import { ActionForm } from '@/components/client';
import { Badge, Field, Input, Select } from '@/components/ui';
import { bookTable } from '../actions';
import { addDays, fmtDay, today } from '@/lib/domain';
export const metadata: Metadata = { title: 'Masa ayırt', referrer: 'no-referrer' };
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ r?: string }> }) {
  const s = await store((await params).slug), k = (await searchParams).r, me = await customer(s), bs = s.branches.filter((b) => b.dine_in);
  if (k) { const r = await withTenant(s.id, (t) => t.one('select r.*, b.name as branch, b.phone as bphone, d.name as table from table_reservations r join branches b on b.id=r.branch_id left join dining_tables d on d.id=r.table_id where r.token=$1', [k])); if (!r) notFound(); const tel = r.bphone || s.settings.phone;
    return <div className="max-w-[640px] mx-auto px-4 pt-10"><Live seconds={30} /><h1>Rezervasyonunuz</h1><p className="mt-3"><Badge tone={RES[r.status].tone}>{RES[r.status].name}</Badge></p><p className="text-2xl font-bold mt-4">{fmtDay(r.day)}, {r.time}</p><p className="text-lg">{r.people} kişi, {r.branch}{r.table && `, ${r.table}`}</p>{r.status === 'bekliyor' && <p className="mt-4 rounded-md bg-ground px-4 py-3">İsteğiniz işletmeye iletildi. Onaylanana kadar kesin değildir; sonucu bu sayfadan takip edin.</p>}{tel && <p className="mt-4">Değişiklik için: <a className="link" href={`tel:${tel.replace(/\s/g, '')}`}>{tel}</a></p>}<Link className="btn btn-2 mt-6" href={`${s.base}/urunler`}>Menüye bak</Link></div>; }
  if (!s.booking) notFound();
  return <div className="max-w-[640px] mx-auto px-4 pt-10"><h1>Masa ayırt</h1><p className="text-lg mt-2 mb-6">İsteğinizi gönderin, işletme onaylayınca masanız ayrılır.</p><ActionForm action={bookTable} hidden={{ _m: s.key, ...(bs.length === 1 ? { branch: bs[0].id } : {}) }} submit="Rezervasyon iste" submitClass="btn w-full !min-h-[54px] text-lg mt-5" className="space-y-4">{bs.length > 1 && <Field label="Şube"><Select name="branch" options={bs.map((b) => [b.id, b.name] as [string, string])} /></Field>}<div className="grid grid-cols-3 gap-3"><Field label="Gün"><Input type="date" name="day" required min={today()} max={addDays(today(), 90)} defaultValue={today()} /></Field><Field label="Saat"><Input type="time" name="time" required step={900} defaultValue="19:00" /></Field><Field label="Kişi"><Input type="number" name="people" required min={1} max={200} defaultValue={2} /></Field></div><div className="grid sm:grid-cols-2 gap-3"><Field label="Ad soyad"><Input name="name" required autoComplete="name" defaultValue={me?.name} /></Field><Field label="Telefon"><Input name="phone" type="tel" required autoComplete="tel" defaultValue={me?.phone} /></Field></div><Field label="Not (isteğe bağlı)"><Input name="note" maxLength={300} placeholder="Bebek sandalyesi, pencere kenarı" /></Field><p className="text-mute">Bilgileriniz <Link className="link" target="_blank" href={`${s.base}/sayfa/kvkk`}>aydınlatma metnine</Link> göre işlenir.</p></ActionForm></div>;
}
