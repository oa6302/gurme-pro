import { withPlatform } from '@/server/db';
export const dynamic = 'force-dynamic';
export async function GET() { try { await withPlatform((t) => t.q('select 1')); return Response.json({ durum: 'iyi' }); } catch { return Response.json({ durum: 'veritabanina-ulasilamiyor' }, { status: 503 }); } }
