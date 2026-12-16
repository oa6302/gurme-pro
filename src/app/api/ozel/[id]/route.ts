import { isUuid, withTenant } from '@/server/db';
import { panelCtx } from '@/server/web';
import { resolveStore } from '@/server/tenants';
/** Kişisel görseller (teslimat kanıtı, şikâyet fotoğrafı, kurye fotoğrafı). Personel yetkisiyle veya müşterinin kendi sipariş anahtarıyla açılır. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, u = new URL(req.url), m = u.searchParams.get('m'), s = u.searchParams.get('s'), no = new Response(null, { status: 404 }); if (!isUuid(id)) return no; let r: any;
  if (m && s) { const st = await resolveStore(m); if (st) r = await withTenant(st.id, (t) => t.one('select m.mime, m.data from media m where m.id=$1 and exists (select 1 from return_requests q join orders o on o.id=q.order_id where q.media_id=m.id and o.track_token=$2)', [id, s])); }
  else { const c = await panelCtx(); if (c) r = await c.tx((t) => t.one(`select m.mime, m.data from media m where m.id=$1 and m.private and ((exists (select 1 from couriers k where k.photo_id=m.id) and $2) or (exists (select 1 from return_requests q join orders o on o.id=q.order_id where q.media_id=m.id and ($4::uuid is null or o.branch_id=$4::uuid)) and $3) or (exists (select 1 from delivery_proofs p join courier_assignments a on a.id=p.assignment_id join orders o on o.id=a.order_id where p.media_id=m.id and ($4::uuid is null or o.branch_id=$4::uuid)) and $2))`, [id, c.perms.has('kurye_yonetim') || c.perms.has('siparis'), c.perms.has('talep') || c.perms.has('para_iade'), c.branchId])); }
  return r ? new Response(new Uint8Array(r.data), { headers: { 'content-type': r.mime, 'cache-control': 'private, no-store', 'content-security-policy': "default-src 'none'" } }) : no;
}
