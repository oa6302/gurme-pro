import { panel } from '@/server/web';
import { lookup } from '@/server/qr';
import { Empty, PageHead } from '@/components/ui';
import { InternalView } from '../../view';
export const metadata = { title: 'Okutulan kod' };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const c = await panel('qr|stok'), { token } = await params, r = await c.tx((t) => lookup(t, token));
  if (!r.found) return <><PageHead title="Kod açılamadı" /><div className="panel"><Empty title={r.why} text="Kod başka bir işletmeye aitse ya da iptal edildiyse açılmaz." /></div></>;
  if (!['urun', 'depo', 'raf', 'parti'].includes(r.kind)) return <><PageHead title="Müşteri kodu" /><div className="panel"><Empty title="Bu kod müşteriler içindir" text="Okutan müşteri mağazanıza yönlendirilir." /></div></>;
  return <InternalView c={c} kind={r.kind} id={r.id} />;
}
