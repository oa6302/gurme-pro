import { notFound } from 'next/navigation';
import { panel } from '@/server/web';
import { InternalView } from '../view';
export const metadata = { title: 'Depo kaydı' };
/** Aramadan açılan depo veya raf: yetki her seferinde sunucuda denetlenir. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tur?: string; id?: string }> }) {
  const c = await panel('qr|stok'), q = await searchParams; if (!['depo', 'raf', 'urun', 'parti'].includes(q.tur ?? '') || !/^[0-9a-f-]{36}$/.test(q.id ?? '')) notFound();
  return <InternalView c={c} kind={q.tur!} id={q.id!} />;
}
