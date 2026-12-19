import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { admin } from '@/server/web';
import { isUuid, withPlatform } from '@/server/db';
import { ActionButton, ActionForm } from '@/components/client';
import { Badge, Check, PageHead } from '@/components/ui';
import { ticketAnswer, ticketUpdate } from '../../actions';
import { PRIORITY, STATUS, ticketNo } from '@/server/support';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Destek talebi' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const a = await admin(), { id } = await params; if (!isUuid(id)) notFound();
  const d = await withPlatform(async (t) => { const k = await t.one(`select k.*, t.name, t.slug, s.plan_id, c.name as category_name from support_tickets k join tenants t on t.id=k.tenant_id join subscriptions s on s.tenant_id=t.id left join support_categories c on c.key=k.category where k.id=$1`, [id]); if (!k) return null;
    await t.q('update support_tickets set platform_seen_at=now() where id=$1', [id]);
    return { k, m: await t.q('select m.*, md.name as file_name from support_messages m left join media md on md.id=m.media_id where m.ticket_id=$1 order by m.id', [id]), cats: await t.q('select key, name from support_categories where active order by position'), others: await t.q(`select id, no, subject, status, created_at from support_tickets where tenant_id=$1 and id<>$2 order by created_at desc limit 5`, [k.tenant_id, id]) }; });
  if (!d) notFound(); const k = d.k;
  const sel = (name: string, value: string, opts: [string, string][], label: string) => <ActionForm action={ticketUpdate} hidden={{ id }} inline className="flex gap-2 items-end"><label className="block"><span className="lbl">{label}</span><select className="in max-w-full" name={name} defaultValue={value}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label><button className="btn btn-2 btn-sm">Kaydet</button></ActionForm>;
  return <div className="max-w-4xl">
    <PageHead title={k.subject} sub={<span>{ticketNo(k.no)} · <Link className="link" href={`/yonetim/isletmeler/${k.tenant_id}`}>{k.name}</Link> · paket {k.plan_id} · açan {k.created_by} · {fmtTime(k.created_at)}</span>}><Link href="/yonetim/destek" className="btn btn-2">Tüm talepler</Link></PageHead>
    <section className="panel mb-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end" aria-label="Talep bilgileri">
      {sel('status', k.status, Object.entries(STATUS).map(([v, [l]]) => [v, l]), 'Durum')}{sel('priority', k.priority, Object.entries(PRIORITY).map(([v, [l]]) => [v, l]), 'Öncelik')}{sel('category', k.category, d.cats.map((c) => [c.key, c.name]), 'Kategori')}
      <div><span className="lbl">Atanan</span><p className="mb-1">{k.assigned_name || 'Atanmadı'}</p>{k.assigned_to === a.id ? <ActionButton action={ticketUpdate} hidden={{ id, assign: 'birak' }} className="btn btn-2 btn-sm">Bırak</ActionButton> : <ActionButton action={ticketUpdate} hidden={{ id, assign: 'ben' }} className="btn btn-2 btn-sm">Üzerime al</ActionButton>}</div>
      <p className="sm:col-span-2 lg:col-span-4 text-mute text-[.93rem]">İlk yanıt: {k.first_response_at ? fmtTime(k.first_response_at) : 'henüz yok'} · Çözüm: {k.resolved_at ? fmtTime(k.resolved_at) : '—'}{k.page ? <> · İlgili sayfa: {k.page}</> : null}</p></section>
    <ol className="space-y-3" aria-label="Mesaj geçmişi">{d.m.map((m) => <li key={m.id} className={`rounded-lg p-4 max-w-[88%] ${m.internal ? 'bg-[#fff6e5] border border-dashed border-amber-400 ml-auto' : m.from_platform ? 'bg-info-bg ml-auto' : 'bg-white'}`}>
      <p className="text-[.93rem] font-semibold mb-1">{m.author}{m.internal && <> <Badge tone="amber">Dahili not, işletme görmez</Badge></>}</p><p className="whitespace-pre-line break-words">{m.body}</p>
      {m.media_id && <p className="mt-2"><a className="link inline-flex items-center gap-1" href={`/api/ozel/${m.media_id}`} target="_blank" rel="noopener"><Paperclip size={16} aria-hidden />{m.file_name || 'Ek dosya'}</a></p>}<p className="text-mute text-[.88rem] mt-1">{fmtTime(m.created_at)}</p></li>)}</ol>
    <ActionForm action={ticketAnswer} hidden={{ id }} reset submit="Gönder" submitClass="btn mt-3" className="mt-5 panel space-y-3">
      <label className="block"><span className="lbl">Yanıt veya dahili not</span><textarea className="in" name="body" required rows={5} maxLength={4000} /></label>
      <div className="grid sm:grid-cols-2 gap-3"><label className="block"><span className="lbl">Yanıttan sonra durum</span><select className="in max-w-full" name="status" defaultValue="bilgi_bekleniyor"><option value="bilgi_bekleniyor">İşletmeden yanıt bekleniyor</option><option value="inceleniyor">İnceleniyor</option><option value="cozumlendi">Çözümlendi</option><option value="kapali">Kapatıldı</option></select></label><label className="block"><span className="lbl">Dosya (isteğe bağlı)</span><input className="in" type="file" name="file" accept="image/png,image/jpeg,image/webp,application/pdf" /></label></div>
      <Check name="internal" label="Dahili not olarak kaydet (işletmeye gösterilmez, bildirim gitmez)" /></ActionForm>
    {d.others.length > 0 && <section className="panel mt-4"><h2 className="!text-xl mb-2">Bu işletmenin diğer talepleri</h2><ul>{d.others.map((o) => <li key={o.id} className="py-1"><Link className="link" href={`/yonetim/destek/${o.id}`}>{ticketNo(o.no)} {o.subject}</Link> <span className="text-mute">{STATUS[o.status][0]}, {fmtTime(o.created_at)}</span></li>)}</ul></section>}
  </div>;
}
