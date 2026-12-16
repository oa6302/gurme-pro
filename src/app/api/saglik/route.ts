import { withPlatform } from '@/server/db';
import { setupMissing } from '@/lib/setup';
export const dynamic = 'force-dynamic';
/** Dış izleme ve kurulum denetimi. Adres, kullanıcı adı gibi gizli bilgi vermez; yalnızca hata kodunu söyler. */
export async function GET() {
  if (setupMissing()) return Response.json({ durum: 'veritabani-bagli-degil' }, { status: 503 });
  try { await withPlatform((t) => t.q('select 1')); return Response.json({ durum: 'iyi' }); } catch (e) { console.error('[saglik]', (e as Error).message); return Response.json({ durum: 'veritabanina-ulasilamiyor', kod: String((e as any)?.code ?? 'bilinmiyor').slice(0, 30) }, { status: 503 }); }
}
