import { withPlatform } from '@/server/db';
import { trafficTick } from '@/server/traffic-cron';
import { panelCtx, staffSession } from '@/server/web';
export async function GET(req: Request) {
  trafficTick();
  const sql = (w: string) => `select (select count(*)::int from notifications where ${w} and read_at is null and hidden_at is null) as n, (select json_build_object('id',id,'title',title) from notifications where ${w} and hidden_at is null and priority<=2 order by created_at desc limit 1) as last`, H = { 'cache-control': 'no-store' };
  if (new URL(req.url).searchParams.get('k') === 'platform') { const s = await staffSession(); if (!s?.is_platform_admin) return new Response(null, { status: 401 }); return Response.json(await withPlatform((t) => t.one(sql(`user_id=$1 and audience='platform'`), [s.id])), { headers: H }); }
  const c = await panelCtx(); return c ? Response.json(await c.tx((t) => t.one(sql('user_id=$1'), [c.user.id])), { headers: H }) : new Response(null, { status: 401 });
}
