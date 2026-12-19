import Link from 'next/link';
import { headers } from 'next/headers';
import { panel } from '@/server/web';
import { ActionForm, Dialog } from '@/components/client';
import { Badge, Empty, Field, Input, PageHead, Stat } from '@/components/ui';
import { ticketNew } from '../destek-actions';
import { PRIORITY, STATUS, tenantTickets, ticketNo } from '@/server/support';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Destek merkezi' };
const VIEWS: [string, string][] = [['', 'Tüm destek geçmişim'], ['acik', 'Açık taleplerim'], ['bekleyen', 'Yanıtımı bekleyenler'], ['cozulen', 'Çözümlenenler']];

export default async function Page({ searchParams }: { searchParams: Promise<{ konu?: string; kategori?: string; d?: string; sayfa?: string }> }) {
  const c = await panel('destek'), q = await searchParams, view = VIEWS.some(([k]) => k === q.d) ? q.d! : '';
  const ref = (await headers()).get('referer') ?? '', page = q.sayfa?.startsWith('/panel') ? q.sayfa : (() => { try { const u = new URL(ref); return u.pathname.startsWith('/panel') && !u.pathname.startsWith('/panel/destek') ? u.pathname : ''; } catch { return ''; } })();
  const { list, cats } = await c.tx(async (t) => ({ list: await tenantTickets(t, view), cats: await t.q('select key, name from support_categories where active order by position, name') }));
  const cat = cats.some((x) => x.key === q.kategori) ? q.kategori : q.konu && /paket/i.test(q.konu) ? 'abonelik' : '';
  const F = <ActionForm action={ticketNew} hidden={{ page }} submit="Destek talebini gönder" submitClass="btn mt-4" className="space-y-4">
    <div className="grid sm:grid-cols-2 gap-3"><Field label="Kategori"><select className="in" name="category" required defaultValue={cat}><option value="" disabled>Seçin</option>{cats.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select></Field>
      <Field label="Önem" hint="Acil, ekibin önce bakmasını sağlar; kesin yanıt süresi değildir."><select className="in" name="priority" defaultValue="normal">{Object.entries(PRIORITY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field></div>
    <Field label="Konu" hint="Ör. Mağazamı yayına alamıyorum"><Input name="subject" required minLength={3} maxLength={120} defaultValue={q.konu} /></Field>
    <Field label="Açıklama" hint="Ne yapmaya çalıştığınızı, ne olduğunu ve varsa hata mesajını yazın."><textarea className="in" name="body" required minLength={10} maxLength={4000} rows={6} defaultValue={q.konu ? `${q.konu}.\n\n` : ''} /></Field>
    <Field label="Ekran görüntüsü veya belge (isteğe bağlı)" hint="PNG, JPG, WebP veya PDF, en fazla 10 MB."><input className="in" type="file" name="file" accept="image/png,image/jpeg,image/webp,application/pdf" /></Field>
    {page && <p className="text-mute text-[.93rem]">Talebe eklenecek sayfa: {page}</p>}
  </ActionForm>;
  const href = (d: string) => (d ? `/panel/destek?d=${d}` : '/panel/destek');
  return <>
    <PageHead title="Destek merkezi" sub="GURME PRO kullanımıyla ilgili sorularınızı, sorunlarınızı ve taleplerinizi bize iletin. Destek ekibimizden gelen yanıtları buradan takip edebilirsiniz.">{!q.konu && <Dialog label="+ Destek talebi aç" title="Yeni destek talebi" wide>{F}</Dialog>}</PageHead>
    {q.konu && <div className="panel mb-6 max-w-2xl"><h2 className="!text-2xl mb-3">Yeni destek talebi</h2>{F}</div>}
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4"><Stat label="Açık taleplerim" value={list.sum.acik} href={href('acik')} /><Stat label="Yanıtımı bekleyen" value={list.sum.bekleyen} tone={list.sum.bekleyen ? 'bad' : undefined} href={href('bekleyen')} /><Stat label="Çözümlenen" value={list.sum.cozulen} href={href('cozulen')} /><Stat label="Tüm destek geçmişim" value={list.sum.hepsi} href={href('')} /></div>
    <nav className="flex gap-2 scroll-x no-bar mb-4" aria-label="Talep durumu">{VIEWS.map(([k, l]) => <Link key={k} href={href(k)} aria-current={view === k ? 'page' : undefined} className={`flex-none rounded-full px-4 py-2 font-semibold ${view === k ? 'bg-navy text-white' : 'bg-white'}`}>{l}</Link>)}</nav>
    <div className="panel !p-0">{list.rows.length ? <ul className="divide-y">{list.rows.map((r) => { const unread = r.last?.platform && (!r.tenant_seen_at || new Date(r.last.at) > new Date(r.tenant_seen_at)); return <li key={r.id}><Link href={`/panel/destek/${r.id}`} className={`flex flex-wrap gap-x-4 gap-y-1 items-center px-4 py-3.5 hover:bg-ground ${unread ? 'bg-[#f5f8ff]' : ''}`}>
      <span className="flex-1 min-w-[230px]"><span className="text-mute text-[.9rem] font-semibold">{ticketNo(r.no)}</span> <b>{r.subject}</b>{unread && <> <Badge tone="red">Yeni yanıt</Badge></>}
        <span className="block text-mute text-[.93rem]">{r.category_name ?? 'Diğer'}, açılış {fmtTime(r.created_at)}, son güncelleme {fmtTime(r.updated_at)}</span>
        {r.last && <span className="block text-[.95rem] mt-0.5 line-clamp-1">{r.last.platform ? 'Destek ekibi: ' : 'Siz: '}{r.last.body}</span>}</span>
      <span className="flex gap-1.5 flex-wrap">{r.priority !== 'normal' && <Badge tone={PRIORITY[r.priority][1]}>{PRIORITY[r.priority][0]}</Badge>}<Badge tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge></span></Link></li>; })}</ul>
      : view ? <Empty title="Bu listede talep yok." text="Başka bir sekmeye bakabilirsiniz." /> : <Empty title="Henüz destek talebiniz bulunmuyor." text="Bir sorunuz veya yardıma ihtiyaç duyduğunuz bir konu olduğunda buradan bize ulaşabilirsiniz.">{!q.konu && <div className="mt-4"><Dialog label="İlk destek talebini oluştur" title="Yeni destek talebi" wide>{F}</Dialog></div>}</Empty>}</div>
    <p className="text-mute text-[.93rem] mt-3">Destek talepleri danışmana sorulan soru hakkınızdan düşülmez. Yanıt geldiğinde panelde bildirim görürsünüz{c.ent.oncelikli_destek ? '; paketiniz öncelikli destek içerir' : ''}.</p>
  </>;
}
