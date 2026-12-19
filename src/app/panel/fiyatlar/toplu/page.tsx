import Link from 'next/link';
import { panel } from '@/server/web';
import { priceTable } from '@/server/pricing';
import { BulkWizard } from '@/components/pricing-client';
import { Card, Empty, PageHead } from '@/components/ui';
import { pricePreview } from '../../modul-actions';
import { money } from '@/lib/domain';
export const metadata = { title: 'Toplu fiyat değiştir' };
export default async function Page({ searchParams }: { searchParams: Promise<{ k?: string | string[] }> }) {
  const c = await panel('fiyat'), q = await searchParams, rows = await c.tx((t) => priceTable(t)), init = (Array.isArray(q.k) ? q.k : q.k ? [q.k] : []).filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const cats = [...new Map(rows.filter((r) => r.category_id).map((r) => [r.category_id!, { id: r.category_id!, name: r.category, n: rows.filter((y) => y.category_id === r.category_id).length }])).values()];
  return <><PageHead title="Toplu fiyat değiştir" sub="Üç kısa adımı tamamlayın; sonraki ekranda eski ve yeni fiyatları görüp onaylarsınız."><Link className="btn btn-2" href="/panel/fiyatlar">Ürün fiyatlarım</Link></PageHead>
    <Card>{rows.length ? <BulkWizard action={pricePreview} cats={cats} initialCats={init} prods={rows.map((r) => ({ id: r.id, name: r.name, category: r.category, price: money(r.price) }))} /> : <Empty title="Satışta ürününüz yok" text="Önce ürün ekleyin." />}</Card>
    <p className="text-mute mt-4">Kampanyalı ürünlerde normal fiyat değişir; indirimli fiyat ayrı tutulur ve yeni fiyattan düşükse aynen kalır. Verilmiş siparişlerin fiyatı değişmez.</p></>;
}
