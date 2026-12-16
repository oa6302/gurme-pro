import { hitLink } from '@/server/social';
import { resolveStore } from '@/server/tenants';
/** Takip bağlantısı: tıklamayı kimliksiz sayar, işletmenin kendi sayfasına yönlendirir. Çerez burada yazılmaz; ziyaretçiye mağazada sorulur. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params, bot = /bot|crawl|preview|facebookexternalhit|whatsapp|telegram|slack|twitter/i.test(req.headers.get('user-agent') ?? ''), app = process.env.APP_URL ?? 'http://localhost:3000'; if (!/^[\w]{6,16}$/.test(code)) return Response.redirect(app, 302);
  const l = await hitLink(code, bot); if (!l) return Response.redirect(app, 302); const s = await resolveStore(l.slug), u = new URL((s ? `${s.origin}${s.base}` : `${app}/magaza/${l.slug}`) + l.path); u.searchParams.set('utm_source', l.platform); u.searchParams.set('utm_medium', 'sosyal'); u.searchParams.set('utm_campaign', l.label.toLocaleLowerCase('tr').replace(/[^a-z0-9çğıöşü]+/g, '-').slice(0, 40)); u.searchParams.set('k', code); return new Response(null, { status: 302, headers: { location: u.toString(), 'cache-control': 'no-store' } });
}
