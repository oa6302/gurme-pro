import { NextResponse, type NextRequest } from 'next/server';
// Özel alan adları: www.gurmea.com/urunler → /magaza/h~www.gurmea.com/urunler. Alan adının doğrulanmış olup olmadığına mağaza çözümleyici bakar.
const own = new Set([new URL(process.env.APP_URL ?? 'http://localhost:3000').host, ...(process.env.PLATFORM_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)]);
export function proxy(req: NextRequest) {
  const host = (req.headers.get('host') ?? '').toLowerCase(), path = req.nextUrl.pathname, h = new Headers(req.headers);
  h.set('x-yol', path + req.nextUrl.search);
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) || host.endsWith('.vercel.app');
  if (own.has(host) || local || /^\/(medya|api|_next|bildirim|git)\//.test(path) || path === '/sw.js' || path === '/isletme.webmanifest') return NextResponse.next({ request: { headers: h } });
  if (/^\/(panel|yonetim|giris|basvuru|magaza|kurye)(\/|$)/.test(path)) return NextResponse.redirect(new URL(path, process.env.APP_URL ?? 'http://localhost:3000'));
  const url = req.nextUrl.clone(); url.pathname = `/magaza/h~${host.split(':')[0]}${path === '/' ? '' : path}`;
  return NextResponse.rewrite(url, { request: { headers: h } });
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon|icon-|offline).*)'] };
