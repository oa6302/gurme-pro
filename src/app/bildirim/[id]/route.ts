import { NextResponse } from 'next/server';
import { isUuid, withPlatform } from '@/server/db';
import { staffSession } from '@/server/web';
/** Personel bildirim bağlantısı. Bildirimin sahibi olmayan kişi açamaz; doğru işletmenin panelinde açılır. Sayfa yetkisi ayrıca denetlenir. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, base = process.env.APP_URL ?? 'http://localhost:3000', s = await staffSession();
  if (!s) return NextResponse.redirect(`${base}/giris?sonra=${encodeURIComponent(`/bildirim/${id}`)}`);
  const n = isUuid(id) ? await withPlatform(async (t) => { const x = await t.one('update notifications set read_at=coalesce(read_at,now()) where id=$1 and user_id=$2 returning link, tenant_id', [id, s.id]); if (x?.tenant_id && x.tenant_id !== s.tenant_id) await t.q('update sessions set tenant_id=$2 where token_hash=$1 and exists (select 1 from tenant_memberships where user_id=$3 and tenant_id=$2 and active)', [s.token_hash, x.tenant_id, s.id]); return x; }) : null;
  return NextResponse.redirect(base + (n?.link?.startsWith('/') ? n.link : '/panel/bildirimler'));
}
