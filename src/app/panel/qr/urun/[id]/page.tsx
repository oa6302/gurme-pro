import { notFound } from 'next/navigation';
import { panel } from '@/server/web';
import { InternalView } from '../../view';
export const metadata = { title: 'Ürün' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const c = await panel('qr|stok'), { id } = await params; if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  return <InternalView c={c} kind="urun" id={id} />;
}
