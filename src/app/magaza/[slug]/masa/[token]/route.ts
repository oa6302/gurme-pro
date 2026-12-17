import { NextResponse } from 'next/server';
import { withTenant } from '@/server/db';
import { cartToken, setBranchCookie, setTable } from '@/server/web';
import { sha } from '@/server/crypto';
import { resolveStore } from '@/server/tenants';
import { tableByToken } from '@/server/kitchen';
/** Masadaki karekodun adresi: masayı tanır, menüyü açar. Siparişi yine işletme onaylar. */
export async function GET(_: Request, { params }: { params: Promise<{ slug: string; token: string }> }) {
  const p = await params, s = await resolveStore(p.slug), d = s && /^[\w-]{10,60}$/.test(p.token) ? await withTenant(s.id, (t) => tableByToken(t, p.token)) : undefined;
  if (!s || !d) return new NextResponse('<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Masa bulunamadı</title><body style="font:18px/1.5 system-ui;display:grid;place-items:center;min-height:90vh;padding:24px;text-align:center"><p>Bu masa karekodu artık geçerli değil.<br>Lütfen garsondan yardım isteyin.</p></body></html>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  await setTable(s, p.token); await setBranchCookie(s, d.branch_id); const tk = await cartToken(s); if (tk) await withTenant(s.id, (t) => t.q('update carts set branch_id=$2 where token_hash=$1', [sha(tk), d.branch_id]));
  return new NextResponse(null, { status: 303, headers: { location: `${s.base}/urunler` } });
}
