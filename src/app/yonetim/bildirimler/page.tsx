import { admin } from '@/server/web';
import { withPlatform } from '@/server/db';
import { PLATFORM } from '@/server/notify';
import { CHANNEL_NAMES, channelReady, type Channel } from '@/server/channels';
import { ActionButton } from '@/components/client';
import { PushOptIn } from '@/components/store';
import { Badge, Card, Empty, PageHead } from '@/components/ui';
import { notesRead } from '../actions';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Bildirimler' };
export default async function Page() {
  const a = await admin(), d = await withPlatform(async (t) => ({ n: await t.q(`select * from notifications where user_id=$1 and audience='platform' and hidden_at is null order by created_at desc limit 150`, [a.id]), c: await t.q(`select channel, status, count(*)::int as n from notification_deliveries where created_at > now()-interval '24 hours' group by 1,2`) }));
  return <><PageHead title="Bildirimler"><ActionButton action={notesRead}>Tümünü okundu yap</ActionButton></PageHead><PushOptIn vapid={process.env.VAPID_PUBLIC_KEY ?? ''} scope="/yonetim/" body={{ audience: 'platform' }} text="Platform uyarılarını bu cihazda almak ister misiniz?" /><div className="grid xl:grid-cols-[1.5fr_1fr] gap-6 mt-5 items-start"><div className="panel !p-0">{d.n.length ? <ul className="divide-y">{d.n.map((n) => <li key={n.id} className={`px-4 py-3.5 flex gap-3 ${n.read_at ? '' : 'bg-[#f5f8ff]'}`}><div className="flex-1 min-w-0"><a href={`/bildirim/${n.id}`} className="font-bold hover:underline">{n.title}</a><p className="break-words">{n.body}</p><p className="text-mute text-[.93rem]">{PLATFORM[n.type]}, {fmtTime(n.created_at)}</p></div><ActionButton className="btn-text" action={notesRead} hidden={{ id: n.id, hide: 1 }}>Sil</ActionButton></li>)}</ul> : <Empty title="Bildirim yok" />}</div>
    <Card title="Gönderim kanalları"><ul className="divide-y">{(Object.keys(CHANNEL_NAMES) as Channel[]).map((k) => { const w = channelReady(k), n = (s: string) => d.c.find((x) => x.channel === k && x.status === s)?.n ?? 0; return <li key={k} className="py-3"><div className="flex justify-between gap-3"><b>{CHANNEL_NAMES[k]}</b>{w ? <Badge tone="amber">Ayarlanmadı</Badge> : <Badge tone="green">Hazır</Badge>}</div><p className="text-mute text-[.95rem]">{w || `Son 24 saat: ${n('gonderildi')} gönderildi, ${n('hata')} başarısız, ${n('kuyrukta')} kuyrukta`}</p></li>; })}</ul><p className="hint">Kurulum adımları: docs/KURULUM.md</p></Card></div></>;
}
