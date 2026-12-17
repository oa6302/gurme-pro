import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { withTenant } from '@/server/db';
import { tableOf, branchOf, cartToken, customer, store } from '@/server/web';
import { quote, readCart } from '@/server/orders';
import { asapSlot, availableDays, type Method } from '@/server/delivery';
import { Checkout, TableCheckout } from '@/components/store';
import { checkout } from '../actions';
import { banks, onlineReady } from '@/server/payments';
import { UNITS } from '@/lib/domain';
export const metadata: Metadata = { title: 'Teslimat ve ödeme' };
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const s = await store((await params).slug), br = await branchOf(s), tk = await cartToken(s), c = await customer(s);
  const masa = await tableOf(s); if (masa) { const x = await withTenant(s.id, async (t) => { const cart = await readCart(t, tk, masa.branch_id); return cart.ok ? { q: await quote(t, cart, 'masa', null, { customerId: c?.id }), tab: await t.one(`select people from table_orders where table_id=$1 and status='acik'`, [masa.id]) } : null; }); if (!x || !s.accepting) redirect(`${s.base}/sepet`); return <div className="max-w-[560px] mx-auto px-4 pt-8"><h1 className="mb-6">{masa.name}</h1><TableCheckout m={s.key} act={checkout} total={x.q.total} applied={x.q.pricing.applied} askPeople={!x.tab?.people} name={c?.name ?? ''} /></div>; }
  if (!c && !s.settings.guest_checkout) redirect(`${s.base}/hesap?sonra=/odeme`);
  const d = await withTenant(s.id, async (t) => {
    const cart = await readCart(t, tk, br.id); if (!cart.ok) return null;
    const b = s.branches.find((x) => x.id === cart.branchId) ?? br, zs = await t.q('select * from delivery_zones where active and branch_id=$1 order by name', [b.id]), zones = [];
    for (const z of zs) { const q = await quote(t, cart, 'delivery', z.id, { customerId: c?.id }); zones.push({ id: z.id as string, name: z.name as string, areas: z.areas as string, fee: q.fee, min: z.min_order as number, left: q.toFree }); }
    const methods = ([b.delivery && zones.length ? 'delivery' : '', b.pickup ? 'pickup' : ''] as Method[]).filter(Boolean), days: Record<string, Awaited<ReturnType<typeof availableDays>>> = {}; const asap: Record<string, { eta: string; minutes: number } | null> = {}; for (const m of methods) { days[m] = await availableDays(t, b.id, m); asap[m] = await asapSlot(t, b.id, m, cart.lines.map((l) => l.product.prep_minutes ?? 0)); }
    const q = await quote(t, cart, 'pickup', null, { customerId: c?.id });
    const ready = await onlineReady(t, s.ent), bank = await banks(t), pays = (s.settings.pay_methods as string[]).filter((k) => (k !== 'online' || ready) && (k !== 'havale' || bank.length));
    return { asap, bank, pays, packs: await t.q<{ id: string; name: string }>('select id, name from packaging_options where active order by position, name'), food: s.food, vat: q.vat, applied: q.pricing.applied, methods, days, zones, net: q.total, discount: q.discount, subtotal: q.subtotal, branch: [b.name, b.address].filter(Boolean).join(', '), weighed: cart.lines.some((l) => UNITS[l.product.unit].weighed), addresses: c ? await t.q('select id, title, line, note from customer_addresses where customer_id=$1', [c.id]) : [] };
  });
  if (!d || !s.accepting) redirect(`${s.base}/sepet`);
  return <div className="max-w-[1200px] mx-auto px-4 pt-8"><h1 className="mb-7">Teslimat ve ödeme</h1><Checkout m={s.key} base={s.base} act={checkout} {...d} addresses={d.addresses as any} me={c ? { name: c.name, phone: c.phone, email: c.email } : null} guest={s.settings.guest_checkout} wa={s.whatsapp} /></div>;
}
