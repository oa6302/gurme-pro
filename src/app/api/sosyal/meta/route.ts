import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { panelCtx } from '@/server/web';
import { newToken, safeEqual, sha } from '@/server/crypto';
import { authUrl, connectMeta, metaReady } from '@/server/social';
/** OAuth: durum değeri çerezle ve işletmeyle eşleşmeden kod kullanılmaz. */
export async function GET(req: Request) {
  const c = await panelCtx(), back = (m: string, ok = false) => redirect(`/panel/sosyal/hesaplar?${new URLSearchParams(ok ? { tamam: m } : { hata: m })}`); if (!c || !c.perms.has('sosyal_onay') || !c.ent.sosyal || c.readOnly) return new Response(null, { status: 404 }); if (!metaReady()) return back('Platform yöneticisi Meta uygulamasını henüz tanımlamamış.');
  const q = new URL(req.url).searchParams, jar = await cookies(), code = q.get('code'), st = q.get('state');
  if (!code && !q.get('error')) { const n = newToken(); jar.set('gp_meta', n, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && !process.env.GP_DEMO, maxAge: 600, path: '/api/sosyal' }); redirect(authUrl(sha(n + c.tenantId))); }
  const n = jar.get('gp_meta')?.value; jar.delete({ name: 'gp_meta', path: '/api/sosyal' }); if (q.get('error')) return back('Bağlantı izni verilmedi.'); if (!n || !st || !safeEqual(st, sha(n + c.tenantId))) return back('Güvenlik doğrulaması başarısız. Yeniden deneyin.');
  let msg = '', ok = false; try { msg = `${await connectMeta(c.tenantId, code!, c.user.name)} hesap bağlandı.`; ok = true; } catch (e) { msg = (e as Error).message; } return back(msg, ok);
}
