import { isUuid, withTenant } from '@/server/db';
/** Mağaza görselleri herkese açıktır; belge görselleri (irsaliye vb.) yalnızca yetkili panel oturumuyla açılır. */
export async function GET(req: Request, { params }: { params: Promise<{ tenant: string; id: string }> }) {
  const p = await params; if (!isUuid(p.tenant) || !isUuid(p.id)) return new Response(null, { status: 404 });
  const r = await withTenant(p.tenant, (t) => t.one('select m.mime, m.data, m.private, exists(select 1 from goods_receipts g where g.media_id=m.id) as doc from media m where id=$1', [p.id])); if (!r) return new Response(null, { status: 404 });
  if (r.private) return new Response(null, { status: 404 });
  if (r.doc) { const { panelCtx } = await import('@/server/web'), c = await panelCtx(); if (!c || c.tenantId !== p.tenant || !(c.perms.has('stok') || c.perms.has('satinalma'))) return new Response(null, { status: 404 }); }
  // Sosyal medya platformları WebP kabul etmediği için istenince JPEG verilir.
  if (new URL(req.url).searchParams.get('b') === 'jpg' && !r.doc) return new Response(new Uint8Array(await (await import('sharp')).default(Buffer.from(r.data)).flatten({ background: '#fff' }).jpeg({ quality: 90 }).toBuffer()), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' } });
  return new Response(new Uint8Array(r.data), { headers: { 'content-type': r.mime, 'cache-control': r.doc ? 'private, no-store' : 'public, max-age=31536000, immutable', 'content-security-policy': "default-src 'none'" } });
}
