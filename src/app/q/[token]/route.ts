import { cookies } from 'next/headers';
import { withTenant } from '@/server/db';
import { isInternal, publicPath, resolveToken } from '@/server/qr';
/** Basılı QR kodu. Müşteri kodu mağazaya, depo kodu panele (giriş ve yetki denetimiyle) yönlendirir. Kod yalnızca anahtar taşır. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, r = await resolveToken(token), at = (p: string) => new URL(p, req.url), go = (u: URL) => new Response(null, { status: 302, headers: { location: u.toString(), 'cache-control': 'no-store' } });
  if (!r) return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Kod geçersiz</title><p style="font:18px system-ui;padding:24px">Bu kod geçersiz veya iptal edilmiş.</p>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  if (isInternal(r.kind)) return go(at(`/panel/qr/k/${token}`));
  const path = await withTenant(r.tenant_id, (t) => publicPath(t, r.slug, r.kind, r.target_id));
  if (r.kind === 'sube' && r.target_id) (await cookies()).set(`gpb_${r.tenant_id.replace(/-/g, '').slice(0, 12)}`, r.target_id, { path: '/', maxAge: 180 * 86400, sameSite: 'lax', httpOnly: true, secure: (process.env.APP_URL ?? '').startsWith('https://') });
  const u = at(path); u.searchParams.set('kaynak', 'qr'); return go(u);
}
