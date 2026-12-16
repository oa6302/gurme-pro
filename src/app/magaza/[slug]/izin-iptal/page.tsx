import { store } from '@/server/web';
import { ActionForm } from '@/components/client';
import { unsubscribe } from '../actions';
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ m?: string; k?: string }> }) { const s = await store((await params).slug), q = await searchParams; return <div className="max-w-md mx-auto px-4 pt-12"><h1 className="mb-3">Kampanya iletileri</h1><p className="mb-5">{s.name} artık size kampanya ve yeni ürün haberi göndermesin mi? Sipariş bildirimleriniz etkilenmez.</p><ActionForm action={unsubscribe} hidden={{ _m: s.key, m: q.m, k: q.k }} submit="Kampanya iletilerini durdur" /></div>; }
