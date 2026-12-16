import { isUuid, withTenant } from '@/server/db';
import { resolveStore } from '@/server/tenants';
import { clientIp, rateLimit } from '@/server/web';
export async function POST(req: Request) {
  const b = await req.json().catch(() => null), ids = Array.isArray(b?.ids) ? b.ids.filter(isUuid).slice(0, 20) : [], s = ids.length ? await resolveStore(String(b.m ?? '')) : null; if (!s) return new Response(null, { status: 204 });
  try { await rateLimit(`goruldu:${s.id}:${await clientIp()}`, 60, 10); } catch { return new Response(null, { status: 204 }); }
  await withTenant(s.id, (t) => t.q(`insert into campaign_analytics(tenant_id,campaign_id,day,views) select $1,id,(now() at time zone 'Europe/Istanbul')::date,1 from campaigns where id=any($2::uuid[]) and status='aktif' on conflict (tenant_id,campaign_id,day) do update set views=campaign_analytics.views+1`, [s.id, ids])); return new Response(null, { status: 204 });
}
