import { panelCtx } from '@/server/web';
import { lookup } from '@/server/qr';
/** Panelde okutulan kod: bu işletmeye aitse açılacak adresi döner. */
export async function GET(req: Request) {
  const c = await panelCtx(); if (!c) return Response.json({ why: 'Oturumunuz kapanmış. Yeniden giriş yapın.' }, { status: 401 });
  if (!c.perms.has('qr') && !c.perms.has('stok')) return Response.json({ why: 'Kod okutma yetkiniz yok.' }, { status: 403 });
  const r = await c.tx((t) => lookup(t, (new URL(req.url).searchParams.get('kod') ?? '').slice(0, 300)));
  if (!r.found) return Response.json({ why: r.why });
  return Response.json({ url: r.token ? `/panel/qr/k/${r.token}` : `/panel/qr/urun/${r.id}` }, { headers: { 'cache-control': 'no-store' } });
}
