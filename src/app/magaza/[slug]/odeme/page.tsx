import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { withTenant } from '@/server/db';
import { branchOf, cartToken, customer, store } from '@/server/web';
import { quote, readCart } from '@/server/orders';
import { availableDays, type Method } from '@/server/delivery';
import { Checkout } from '@/components/store';
import { checkout } from '../actions';
import { PAY, UNITS } from '@/lib/domain';
export const metadata: Metadata = { title: 'Teslimat ve ödeme' };
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const s = await store((await params).slug), br = await branchOf(s), tk = await cartToken(s), c = await customer(s);
  if (!c && !s.settings.guest_checkout) redirect(`${s.base}/hesap?sonra=/odeme`);
  const d = await withTenant(s.id, async (t) => {
    const cart = await readCart(t, tk, br.id); if (!cart.ok) return null;
    const b = s.branches.find((x) => x.id === cart.branchId) ?? br, zs = await t.q('select * from delivery_zones where active and branch_id=$1 order by name', [b.id]), zones = [];
    for (const z of zs) { const q = await quote(t, cart, 'delivery', z.id, { customerId: c?.id }); zones.push({ id: z.id as string, name: z.name as string, areas: z.areas as string, fee: q.fee, min: z.min_order as number, left: q.toFree }); }
    const methods = ([b.delivery && zones.length ? 'delivery' : '', b.pickup ? 'pickup' : ''] as Method[]).filter(Boolean), days: Record<string, Awaited<ReturnType<typeof availableDays>>> = {}; for (const m of methods) days[m] = await availableDays(t, b.id, m);
    const q = await quote(t, cart, 'pickup', null, { customerId: c?.id });
    return { applied: q.pricing.applied, methods, days, zones, net: q.total, discount: q.discount, subtotal: q.subtotal, branch: [b.name, b.address].filter(Boolean).join(', '), weighed: cart.lines.some((l) => UNITS[l.product.unit].weighed), addresses: c ? await t.q('select id, title, line, note from customer_addresses where customer_id=$1', [c.id]) : [] };
  });
  if (!d || !s.accepting) redirect(`${s.base}/sepet`);
  return <div className="max-w-[1200px] mx-auto px-4 pt-8"><h1 className="mb-7">Teslimat ve ödeme</h1><Checkout m={s.key} base={s.base} act={checkout} {...d} addresses={d.addresses as any} me={c ? { name: c.name, phone: c.phone, email: c.email } : null} pays={(s.settings.pay_methods as string[]).map((k) => [k, PAY[k]])} guest={s.settings.guest_checkout} iban={s.settings.iban} wa={s.whatsapp} /></div>;
}
