import { withPlatform } from '@/server/db';
import { safeEqual } from '@/server/crypto';
import { staffSession } from '@/server/web';
/** Derleme hattının okuduğu yapılandırma. Yalnızca onaylı uygulamalar için; platform yöneticisi oturumu veya APP_BUILD_TOKEN gerekir. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const k = process.env.APP_BUILD_TOKEN, s = await staffSession(), ok = (k && safeEqual(req.headers.get('authorization') ?? '', `Bearer ${k}`)) || (s?.is_platform_admin && (!s.totp_enabled || s.mfa_ok)); if (!ok) return new Response(null, { status: 401 });
  const { slug } = await params, r = await withPlatform((t) => t.one(`select a.*, t.slug, t.name, b.color_primary, (select d.domain from tenant_domains d where d.tenant_id=t.id and d.verified_at is not null order by verified_at limit 1) as domain from app_configs a join tenants t on t.id=a.tenant_id join tenant_branding b on b.tenant_id=t.id where t.slug=$1 and a.approved_at is not null and t.status='active'`, [slug]));
  if (!r) return Response.json({ hata: 'Onaylı uygulama bulunamadı.' }, { status: 404 }); const app = process.env.APP_URL ?? 'http://localhost:3000';
  return new Response(JSON.stringify({ slug: r.slug, storeName: r.name, appName: r.app_name, applicationId: r.application_id, versionName: r.version_name, versionCode: r.version_code, splashColor: r.splash_color, primaryColor: r.color_primary, storeUrl: r.domain ? `https://${r.domain}/` : `${app}/magaza/${r.slug}`, iconUrl: `${app}/magaza/${r.slug}/icon/1024` }, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="${r.slug}.json"` } });
}
