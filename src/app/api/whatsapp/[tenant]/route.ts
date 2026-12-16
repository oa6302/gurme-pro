import { isUuid, withTenant } from '@/server/db';
import { account, handleWebhook, validSignature } from '@/server/whatsapp';
import { safeEqual } from '@/server/crypto';
type P = { params: Promise<{ tenant: string }> };
export async function GET(req: Request, { params }: P) { const { tenant } = await params, q = new URL(req.url).searchParams, a = isUuid(tenant) ? await withTenant(tenant, account) : undefined; return a && q.get('hub.mode') === 'subscribe' && safeEqual(q.get('hub.verify_token') ?? '', a.verify_token) ? new Response(q.get('hub.challenge') ?? '') : new Response(null, { status: 403 }); }
export async function POST(req: Request, { params }: P) { const { tenant } = await params, raw = await req.text(), a = isUuid(tenant) && raw.length < 1_000_000 ? await withTenant(tenant, account) : undefined; if (!a || !validSignature(a, raw, req.headers.get('x-hub-signature-256'))) return new Response(null, { status: 401 }); try { await handleWebhook(tenant, JSON.parse(raw)); } catch (e) { console.error('[whatsapp]', (e as Error).message); return new Response(null, { status: 500 }); } return Response.json({ ok: true }); }
