import { runDaily, runTick } from '@/server/jobs';
import { safeEqual } from '@/server/crypto';
export const maxDuration = 300;
/** /api/cron?is=sik  → 1-5 dakikada bir.   /api/cron?is=gunluk → günde bir.   Yetki: Authorization: Bearer CRON_SECRET */
export async function GET(req: Request) {
  const k = process.env.CRON_SECRET, a = req.headers.get('authorization') ?? ''; if (!k || !safeEqual(a, `Bearer ${k}`)) return new Response(null, { status: 401 });
  return Response.json(new URL(req.url).searchParams.get('is') === 'gunluk' ? { ...(await runDaily()), tick: await runTick() } : await runTick());
}
