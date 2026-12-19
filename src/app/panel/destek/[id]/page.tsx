import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { isUuid } from '@/server/db';
import { panel } from '@/server/web';
import { ActionButton, ActionForm } from '@/components/client';
import { Badge, PageHead } from '@/components/ui';
import { ticketClose, ticketReply } from '../../destek-actions';
import { markSeen, PRIORITY, STATUS, ticketNo } from '@/server/support';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Destek talebi' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const c = await panel('destek'), { id } = await params; if (!isUuid(id)) notFound();
  const d = await c.tx(async (t) => { const k = await t.one('select k.*, c.name as category_name from support_tickets k left join support_categories c on c.key=k.category where k.id=$1', [id]); if (!k) return null; const prev = k.tenant_seen_at; await markSeen(t, id); return { k, prev, m: await t.q('select m.*, md.name as file_name, md.mime from support_messages m left join media md on md.id=m.media_id where m.ticket_id=$1 order by m.id', [id]) }; });
  if (!d) notFound(); const k = d.k, st = STATUS[k.status], closed = ['cozumlendi', 'kapali'].includes(k.status);
  return <div className="max-w-3xl">
    <PageHead title={k.subject} sub={<span>{ticketNo(k.no)} · {k.category_name ?? 'Diğer'} · açılış {fmtTime(k.created_at)}</span>}><Link href="/panel/destek" className="btn btn-2">Tüm talepler</Link></PageHead>
    <section className="panel mb-4 flex flex-wrap gap-3 items-center" aria-label="Talep durumu"><Badge tone={st[1]}>{st[0]}</Badge>{k.priority !== 'normal' && <Badge tone={PRIORITY[k.priority][1]}>{PRIORITY[k.priority][0]}</Badge>}<span className="flex-1 min-w-[200px]">{st[2]}</span>{!closed && <ActionButton action={ticketClose} hidden={{ id }} className="btn btn-2 btn-sm" confirm="Sorununuz çözüldüyse talebi kapatabilirsiniz. Yazarsanız yeniden açılır. Kapatılsın mı?">Talebi kapat</ActionButton>}
      {k.page && <p className="basis-full text-mute text-[.93rem]">İlgili sayfa: <Link className="link" href={k.page}>{k.page}</Link></p>}</section>
    <ol className="space-y-3" aria-label="Mesaj geçmişi">{d.m.map((m) => { const isNew = m.from_platform && (!d.prev || new Date(m.created_at) > new Date(d.prev)); return <li key={m.id} className={`rounded-lg p-4 max-w-[88%] ${m.from_platform ? 'bg-info-bg' : 'bg-white ml-auto'}`}>
      <p className="text-[.93rem] font-semibold mb-1">{m.from_platform ? `GURME PRO destek ekibi (${m.author})` : m.author}{isNew && <> <Badge tone="red">Yeni</Badge></>}</p><p className="whitespace-pre-line break-words">{m.body}</p>
      {m.media_id && <p className="mt-2"><a className="link inline-flex items-center gap-1" href={`/api/ozel/${m.media_id}`} target="_blank" rel="noopener"><Paperclip size={16} aria-hidden />{m.file_name || 'Ek dosya'}</a></p>}
      <p className="text-mute text-[.88rem] mt-1">{fmtTime(m.created_at)}{!m.from_platform && k.platform_seen_at && new Date(k.platform_seen_at) >= new Date(m.created_at) ? ' · destek ekibi okudu' : ''}</p></li>; })}</ol>
    <ActionForm action={ticketReply} hidden={{ id }} reset submit={closed ? 'Yaz ve talebi yeniden aç' : 'Gönder'} submitClass="btn mt-3" className="mt-5 panel space-y-3">
      <label className="block"><span className="lbl">{closed ? 'Sorun devam ediyorsa yazın' : 'Mesajınız'}</span><textarea className="in" name="body" required rows={4} maxLength={4000} placeholder="Mesajınızı yazın" /></label>
      <label className="block"><span className="lbl">Dosya ekle (isteğe bağlı)</span><input className="in" type="file" name="file" accept="image/png,image/jpeg,image/webp,application/pdf" /></label>
    </ActionForm>
  </div>;
}
