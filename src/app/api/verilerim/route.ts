import { withTenant } from '@/server/db';
import { resolveStore } from '@/server/tenants';
import { customer } from '@/server/web';
import { exportCustomer } from '@/server/customers';
export async function GET(req: Request) { const s = await resolveStore(new URL(req.url).searchParams.get('m') ?? ''), c = s && (await customer(s)); if (!s || !c) return new Response('Giriş yapın.', { status: 401 }); return new Response(JSON.stringify(await withTenant(s.id, (t) => exportCustomer(t, c.id)), null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="verilerim.json"', 'cache-control': 'no-store' } }); }
