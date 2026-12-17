import { AppError } from '@/server/db';
import { checkCharge } from '@/server/billing';
import { checkOnline, ownerOf } from '@/server/payments';
import { rateLimit } from '@/server/web';
import { headers } from 'next/headers';
/** iyzico iki yoldan gelir: müşterinin tarayıcısı (form) ve sunucu bildirimi (JSON). İkisi de yalnızca "bak" demektir:
    sonuç, gelen metne güvenilmeden anahtarlarla iyzico'dan sorulur ve imzası doğrulanır. */
export async function POST(req: Request) {
  const type = req.headers.get('content-type') ?? '', ip = (await headers()).get('x-forwarded-for')?.split(',')[0] ?? 'yerel', json = type.includes('json'); let token = '';
  try { await rateLimit(`iyzico:${ip}`, 240, 5); token = json ? String((await req.json())?.token ?? '') : String((await req.formData()).get('token') ?? ''); } catch { return new Response('gecersiz', { status: 400 }); }
  const p = token.length > 8 && token.length < 200 ? await ownerOf('', token) : undefined; if (!p) return new Response('bulunamadi', { status: 404 });
  try { await (p.scope === 'platform' ? checkCharge(p.oid) : checkOnline(p.tenant_id, p.oid)); } catch (e) { if (!(e instanceof AppError)) console.error('[iyzico]', (e as Error).message); if (json) return new Response('tekrar', { status: 500 }); }
  return json ? new Response('OK') : new Response(null, { status: 303, headers: { location: p.back_url } });
}
