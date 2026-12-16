import { store } from '@/server/web';
import { withTenant } from '@/server/db';
import { sha } from '@/server/crypto';
import { listProducts } from '@/server/catalog';
import { ActionButton } from '@/components/client';
import { takeCart } from '../../actions';
import { fmtQty } from '@/lib/domain';
export const metadata = { title: 'Size hazırlanan sepet', robots: { index: false }, referrer: 'no-referrer' };
export default async function Page({ params }: { params: Promise<{ slug: string; token: string }> }) { const p = await params, s = await store(p.slug), x = await withTenant(s.id, async (t) => { const c = await t.one('select * from shared_carts where token_hash=$1 and expires_at>now()', [sha(p.token)]); return c ? { c, ps: await listProducts(t, { branchId: c.branch_id, ids: c.items.map((i: any) => i.productId) }) } : null; }); return <div className="max-w-xl mx-auto px-4 pt-12"><h1>{x ? 'Size hazırlanan sepet' : 'Bağlantının süresi dolmuş'}</h1>{x ? <><ul className="divide-y-2 border-y-2 my-6">{x.c.items.map((i: any) => { const q = x.ps.find((y) => y.id === i.productId); return q && <li key={i.productId} className="py-3 flex justify-between text-lg"><b>{q.name}</b><span>{fmtQty(i.qty, q.unit, q.unit_label)}</span></li>; })}</ul><p className="mb-5">Sepetinize alın, fiyatı ve teslimat zamanını görün. Siz onaylamadan sipariş oluşmaz.</p><ActionButton className="btn btn-lg" action={takeCart} hidden={{ _m: s.key, token: p.token }}>Sepetime al</ActionButton></> : <p className="mt-3 text-lg">Mağazadan yeni bir bağlantı isteyebilir veya ürünleri kendiniz seçebilirsiniz.</p>}</div>; }
