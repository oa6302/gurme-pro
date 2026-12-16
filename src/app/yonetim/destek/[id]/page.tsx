import Link from 'next/link';
import { notFound } from 'next/navigation';
import { admin } from '@/server/web';
import { isUuid, withPlatform } from '@/server/db';
import { ActionForm } from '@/components/client';
import { Check, PageHead } from '@/components/ui';
import { ticketAnswer } from '../../actions';
import { fmtTime } from '@/lib/domain';
export default async function Page({ params }: { params: Promise<{ id: string }> }) { await admin(); const { id } = await params; if (!isUuid(id)) notFound(); const d = await withPlatform(async (t) => ({ k: await t.one('select k.*, t.name from support_tickets k join tenants t on t.id=k.tenant_id where k.id=$1', [id]), m: await t.q('select * from support_messages where ticket_id=$1 order by id', [id]) })); if (!d.k) notFound(); return <div className="max-w-3xl"><PageHead title={d.k.subject} sub={<Link className="link" href={`/yonetim/isletmeler/${d.k.tenant_id}`}>{d.k.name}</Link>} /><ul className="space-y-3">{d.m.map((m) => <li key={m.id} className={`rounded-lg p-4 max-w-[85%] ${m.from_platform ? 'bg-info-bg ml-auto' : 'bg-white'}`}><p className="whitespace-pre-line">{m.body}</p><p className="text-mute text-[.93rem] mt-1">{m.author}, {fmtTime(m.created_at)}</p></li>)}</ul><ActionForm action={ticketAnswer} hidden={{ id }} reset submit="Yanıtla" submitClass="btn mt-3" className="mt-5"><textarea className="in" name="body" required aria-label="Yanıt" /><Check name="close" label="Yanıtla ve talebi kapat" /></ActionForm></div>; }
