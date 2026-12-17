import Link from 'next/link';
import { panel } from '@/server/web';
import { stageName, tickets } from '@/server/kitchen';
import { KitchenBoard, type T } from '@/components/kitchen-board';
import { PageHead } from '@/components/ui';
import { kitchenAct, kitchenLine } from '../yemek-actions';
import { hhmm } from '@/server/delivery';
import { fmtDay, slotInstant, today } from '@/lib/domain';
export const metadata = { title: 'Mutfak' };
export default async function Page({ searchParams }: { searchParams: Promise<{ istasyon?: string }> }) {
  const c = await panel('mutfak'), q = await searchParams, d = await c.tx(async (t) => {
    const ss = await t.q('select id, name from preparation_stations where active order by position, name'), own = c.perms.has('siparis') ? null : (await t.one('select station_id from tenant_memberships where user_id=$1', [c.user.id]))?.station_id ?? null, st = own ?? (ss.some((s) => s.id === q.istasyon) ? q.istasyon! : null);
    return { ss, own, st, list: await tickets(t, { branchId: c.branchId, station: st }) }; });
  const now = Date.now(), day = today(), rows: T[] = d.list.map((o) => ({ id: o.id, no: o.order_no, status: o.status, stage: stageName(o), method: o.method, table: o.method === 'masa' ? o.table : null, when: o.method === 'masa' ? 'Masada' : o.asap ? `${o.slot_start} hedef` : o.delivery_date < day ? `${fmtDay(o.delivery_date, { day: 'numeric', month: 'short' })} ${o.slot_label}` : o.slot_label, since: hhmm(new Date(o.created_at)), late: !o.ready_at && o.method !== 'masa' && slotInstant(o.delivery_date, o.slot_start).getTime() < now, note: o.note, allergy: o.allergy_note, packaging: o.packaging ?? [], who: o.contact_name, courier: o.courier, ready: !!o.ready_at, items: o.items.map((i) => ({ id: i.id, name: i.name, detail: i.detail, note: i.note, prep: i.prep_note, qty: i.qty, unit: i.unit, label: i.unit_label, done: i.status === 'hazir', station: i.station })) }));
  return <><PageHead title="Mutfak" sub={d.st ? `${d.ss.find((s) => s.id === d.st)?.name ?? ''} istasyonu` : 'Bugünün siparişleri'}>{c.perms.has('ayar') && <Link className="btn btn-2" href="/panel/mutfak/ayar">İstasyon ve sipariş ayarları</Link>}</PageHead>
    {!d.own && d.ss.length > 0 && <nav className="flex gap-2 scroll-x no-bar mb-4" aria-label="İstasyon">{[{ id: '', name: 'Bütün mutfak' }, ...d.ss].map((s) => <Link key={s.id} href={`/panel/mutfak${s.id ? `?istasyon=${s.id}` : ''}`} aria-current={(d.st ?? '') === s.id ? 'page' : undefined} className={`flex-none rounded-full px-4 py-2 font-semibold ${(d.st ?? '') === s.id ? 'bg-navy text-white' : 'bg-white'}`}>{s.name}</Link>)}</nav>}
    <KitchenBoard tickets={rows} step={kitchenAct} line={kitchenLine} station={d.st ?? ''} /></>;
}
