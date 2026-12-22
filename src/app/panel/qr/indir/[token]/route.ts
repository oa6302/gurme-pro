import { panelCtx } from '@/server/web';
import { DESIGNS, PUBLIC, renderQr } from '@/server/qr';
/** QR görselini indirir (PNG veya SVG). Yalnızca bu işletmenin etkin kodu; müşteri kodu için QR veya ayar, depo kodu için QR veya stok yetkisi. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const c = await panelCtx(), { token } = await params, u = new URL(req.url); if (!c) return new Response('Oturum kapalı', { status: 401 });
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return new Response('Bulunamadı', { status: 404 });
  const q = await c.tx((t) => t.one('select kind, label from qr_codes where token=$1 and active', [token])); if (!q) return new Response('Bulunamadı', { status: 404 });
  const pub = q.kind in PUBLIC; if (!(c.perms.has('qr') || (pub ? c.perms.has('ayar') : c.perms.has('stok')))) return new Response('Yetkiniz yok', { status: 403 });
  const fmt = u.searchParams.get('b') === 'svg' ? 'svg' as const : 'png' as const, design = DESIGNS[u.searchParams.get('tasarim') ?? ''] ? u.searchParams.get('tasarim')! : 'renkli';
  const r = await c.tx((t) => renderQr(t, token, design, fmt)), name = `${(q.label || 'qr').toLocaleLowerCase('tr').normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'qr'}.${fmt}`;
  return new Response(new Uint8Array(r.body), { headers: { 'content-type': r.mime, 'content-disposition': `${u.searchParams.get('goster') ? 'inline' : 'attachment'}; filename="${name}"`, 'cache-control': 'private, no-store' } });
}
