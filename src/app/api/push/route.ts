import { withPlatform, withTenant } from '@/server/db';
import { resolveStore } from '@/server/tenants';
import { customer, panelCtx, staffSession } from '@/server/web';
/** Cihaz kaydı: kimin cihazı olduğu istekten değil, oturumdan belirlenir. Misafir, yalnızca bağlantısını bildiği siparişe cihaz ekler. */
export async function POST(req: Request) {
  if (req.headers.get('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin') return new Response(null, { status: 403 });
  const b = await req.json().catch(() => null), kind = b?.kind === 'android' ? 'android' : 'web', ep = String(b?.endpoint ?? '');
  if (!b || ep.length < 10 || ep.length > 1000 || (kind === 'web' && !/^https:\/\//.test(ep))) return new Response(null, { status: 400 });
  const dev = (req.headers.get('user-agent') ?? '').slice(0, 150), sql = `insert into push_subscriptions(tenant_id,audience,user_id,customer_id,order_id,kind,endpoint,p256dh,auth,device) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`, tail = [kind, ep, String(b.p256dh ?? '').slice(0, 200), String(b.auth ?? '').slice(0, 100), dev];
  if (b.audience === 'musteri') {
    const s = await resolveStore(String(b.m ?? '')); if (!s) return new Response(null, { status: 404 }); const c = await customer(s);
    const ok = await withTenant(s.id, async (t) => { const o = b.order ? await t.one('select o.id, o.customer_id, c.password_hash is not null as member from orders o join customers c on c.id=o.customer_id where track_token=$1', [String(b.order)]) : null; const cid = c?.id ?? (o?.member ? o.customer_id : null); if (!cid && !o) return false; await t.q(sql, [s.id, 'musteri', null, cid, cid ? null : o!.id, ...tail]); return true; });
    return new Response(null, { status: ok ? 204 : 401 });
  }
  if (b.audience === 'isletme') { const c = await panelCtx(); if (!c) return new Response(null, { status: 401 }); await c.tx((t) => t.q(sql, [c.tenantId, 'isletme', c.user.id, null, null, ...tail])); return new Response(null, { status: 204 }); }
  const u = await staffSession(); if (!u?.is_platform_admin) return new Response(null, { status: 401 }); await withPlatform((t) => t.q(sql, [null, 'platform', u.id, null, null, ...tail])); return new Response(null, { status: 204 });
}
