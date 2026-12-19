import { setupMissing } from '@/lib/setup';
import { NextResponse, type NextRequest } from 'next/server';
// Özel alan adları: www.gurmea.com/urunler → /magaza/h~www.gurmea.com/urunler. Alan adının doğrulanmış olup olmadığına mağaza çözümleyici bakar.
// PLATFORM_DOMAIN=gurmepro.com ise panel.gurmepro.com işletme paneli, yonetim.gurmepro.com platform yönetimi, donercim.gurmepro.com mağazadır.
const pd = (process.env.PLATFORM_DOMAIN ?? '').trim().toLowerCase(), front: Record<string, string> = pd ? { [`panel.${pd}`]: '/panel', [`yonetim.${pd}`]: '/yonetim' } : {};
const own = new Set([new URL(process.env.APP_URL ?? 'http://localhost:3000').host, ...(pd ? [pd, `www.${pd}`, `panel.${pd}`, `yonetim.${pd}`] : []), ...(process.env.PLATFORM_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)]);
// Veritabanı bağlanana kadar her sayfa çöker; onun yerine yapılacak işi söyleyen sayfa gösterilir.
const SETUP = `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Kurulum tamamlanmadı</title><body style="margin:0;background:#14264B;color:#1c2436;font:18px/1.55 system-ui;min-height:100vh;display:grid;place-items:center"><main style="background:#fff;border-top:10px solid #C8202F;border-radius:8px;padding:28px;margin:16px;max-width:560px"><h1 style="color:#14264B;font-size:30px;line-height:1.1;margin:0 0 12px">Site yayında, veritabanı bağlı değil</h1><p>Vercel’de şu adımları tamamlayın:</p><ol style="padding-left:22px"><li>Projede <b>Storage → Create Database → Neon</b> seçin, bölgeyi Frankfurt yapın.</li><li>Veritabanını bu projeye bağlayın.</li><li><b>Deployments</b> sayfasında en üstteki yayının menüsünden <b>Redeploy</b> deyin.</li></ol><p>Kendi sunucunuzda <b>DATABASE_URL</b> ayarını girip uygulamayı yeniden başlatın.</p></main></body></html>`;
export function proxy(req: NextRequest) {
  if (setupMissing() && !req.nextUrl.pathname.startsWith('/api/')) return new NextResponse(SETUP, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  const host = (req.headers.get('host') ?? '').toLowerCase(), path = req.nextUrl.pathname, h = new Headers(req.headers);
  h.set('x-yol', path + req.nextUrl.search);
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) || host.endsWith('.vercel.app');
  if (front[host] && path === '/') return NextResponse.redirect(`${(req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol).replace(':', '')}://${host}${front[host]}`);
  if (own.has(host) || local || /^\/(medya|api|_next|bildirim|git|q)\//.test(path) || path === '/sw.js' || path === '/isletme.webmanifest') return NextResponse.next({ request: { headers: h } });
  if (/^\/(panel|yonetim|giris|basvuru|kurulum|magaza|kurye)(\/|$)/.test(path)) return NextResponse.redirect(new URL(path, process.env.APP_URL ?? 'http://localhost:3000'));
  const url = req.nextUrl.clone(); url.pathname = `/magaza/h~${host.split(':')[0]}${path === '/' ? '' : path}`;
  return NextResponse.rewrite(url, { request: { headers: h } });
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon|icon-|offline).*)'] };
