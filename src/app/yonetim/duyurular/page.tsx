import { admin } from '@/server/web';
import { withPlatform } from '@/server/db';
import { ActionButton, ActionForm } from '@/components/client';
import { Badge, Card, Field, Input, PageHead } from '@/components/ui';
import { announceSave, announceToggle } from '../actions';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Duyurular' };
export default async function Page() { await admin(); const rows = await withPlatform((t) => t.q('select * from announcements order by created_at desc')); return <><PageHead title="Sistem duyuruları" sub="En yeni etkin duyuru tüm işletme panellerinin üstünde görünür." /><Card title="Yeni duyuru" className="max-w-2xl"><ActionForm action={announceSave} reset submit="Yayınla" submitClass="btn mt-4" className="space-y-4"><Field label="Başlık"><Input name="title" required maxLength={100} /></Field><Field label="Metin"><Input name="body" maxLength={400} /></Field></ActionForm></Card><ul className="panel !p-0 divide-y mt-6 max-w-2xl">{rows.map((r) => <li key={r.id} className="px-4 py-3 flex gap-3 items-center"><span className="flex-1"><b>{r.title}</b> {r.active ? <Badge tone="green">Yayında</Badge> : <Badge>Kapalı</Badge>}<span className="block text-mute">{r.body} {fmtTime(r.created_at)}</span></span><ActionButton className="btn-text" action={announceToggle} hidden={{ id: r.id }}>{r.active ? 'Kaldır' : 'Yayınla'}</ActionButton></li>)}</ul></>; }
