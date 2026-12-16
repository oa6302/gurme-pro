import Link from 'next/link';
import { panel } from '@/server/web';
import { ActionForm, Dialog } from '@/components/client';
import { Badge, Empty, Field, Input, PageHead } from '@/components/ui';
import { ticketNew } from '../actions';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Destek' };
const S: Record<string, [string, string]> = { acik: ['Yanıt bekliyor', 'amber'], yanitlandi: ['Yanıtlandı', 'green'], kapali: ['Kapandı', 'gray'] };
export default async function Page({ searchParams }: { searchParams: Promise<{ konu?: string }> }) {
  const c = await panel('destek'), q = (await searchParams).konu, rows = await c.tx((t) => t.q('select * from support_tickets order by updated_at desc')), F = <ActionForm action={ticketNew} submit="Talebi gönder" submitClass="btn mt-4" className="space-y-4"><Field label="Konu"><Input name="subject" required defaultValue={q} /></Field><Field label="Açıklama"><textarea className="in" name="body" required defaultValue={q ? `${q}.` : ''} /></Field></ActionForm>;
  return <><PageHead title="Destek">{!q && <Dialog label="Destek talebi aç" title="Yeni destek talebi">{F}</Dialog>}</PageHead>{q && <div className="panel mb-6 max-w-xl">{F}</div>}<div className="panel !p-0">{rows.length ? <ul className="divide-y">{rows.map((r) => <li key={r.id}><Link href={`/panel/destek/${r.id}`} className="flex gap-4 items-center px-4 py-3.5 hover:bg-ground"><span className="flex-1"><b>{r.subject}</b><span className="block text-mute text-[.95rem]">{r.created_by}, {fmtTime(r.updated_at)}</span></span><Badge tone={S[r.status][1]}>{S[r.status][0]}</Badge></Link></li>)}</ul> : <Empty title="Destek talebiniz yok" text="Sorularınızı buradan yazın, yanıtı bildirim olarak alırsınız." />}</div></>;
}
