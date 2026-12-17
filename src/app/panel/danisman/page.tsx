import Link from 'next/link';
import { isUuid } from '@/server/db';
import { panel } from '@/server/web';
import { FOOD_READY } from '@/server/food-advisor';
import { mySectors } from '@/server/sectors';
import { aiReady, READY, usage } from '@/server/advisor';
import { AdvisorChat } from '@/components/advisor-chat';
import { ActionButton } from '@/components/client';
import { Card, Note, PageHead } from '@/components/ui';
import { adviceAct, askAdvisor, chatDelete } from '../modul-actions';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Yapay zekâ danışmanı' };
export default async function Page({ searchParams }: { searchParams: Promise<{ s?: string }> }) {
  const c = await panel('danisman'), s = (await searchParams).s, id = isUuid(s) ? s : '', x = await c.tx(async (t) => ({ ms: id ? await t.q('select m.role, m.body, m.blocks, m.engine from ai_messages m join ai_conversations k on k.id=m.conversation_id where k.id=$1 and k.user_id=$2 order by m.id', [id, c.user.id]) : [], cs: await t.q('select id, title, updated_at from ai_conversations where user_id=$1 order by updated_at desc limit 12', [c.user.id]), rs: (await t.q(`select * from ai_recommendations where status='yeni' order by created_at desc limit 20`)).filter((r) => c.perms.has(r.perm)).slice(0, 5), n: await usage(t) })), lim = c.ent.yapay_zeka;
  const ss = await c.tx((t) => mySectors(t, c.tenantId)), ready = ss.some((x) => x.profile !== 'market') ? [...new Set([...ss.flatMap((x) => FOOD_READY[x.type_key] ?? []), ...FOOD_READY['*']])].slice(0, 6) : [];
  return <><PageHead title="Yapay zekâ danışmanı" sub={`Veriler ${fmtTime(new Date())} itibarıyla güncel. Bu ay ${x.n}${lim > 0 ? ` / ${lim}` : ''} soru.`}>{id && <Link className="btn btn-2" href="/panel/danisman">Yeni sohbet</Link>}</PageHead>{!aiReady() && <div className="mb-5"><Note>Şu an hesap motoru çalışıyor: sorunuzdaki konuyu tanır, kayıtlarınızdan hesaplar ve sonucu hazır cümlelerle verir. Serbest anlatımlı yanıtlar için platform yöneticisinin dil modelini bağlaması gerekir.</Note></div>}
    <div className="grid xl:grid-cols-[2fr_1fr] gap-6 items-start"><AdvisorChat ask={askAdvisor} conv={id} start={x.ms as any} ready={[...ready, ...READY]} /><div className="space-y-6">{x.rs.length > 0 && <Card title="Önerilen adımlar"><ul className="divide-y">{x.rs.map((r) => <li key={r.id} className="py-3"><b>{r.title}</b><p className="text-[.97rem]">{r.why}</p><div className="flex gap-2 mt-2"><ActionButton action={adviceAct} hidden={{ id: r.id }} className="btn btn-sm">{r.action}</ActionButton><ActionButton action={adviceAct} hidden={{ id: r.id, d: 'gizle' }} className="btn-text">Gizle</ActionButton></div></li>)}</ul><p className="hint">Danışman fiyat, kampanya, stok veya siparişi kendisi değiştirmez. İlgili ekranda siz onaylarsınız.</p></Card>}<Card title="Önceki sohbetler">{x.cs.length ? <ul className="divide-y">{x.cs.map((k) => <li key={k.id} className="py-2 flex justify-between gap-2"><Link className={`hover:underline ${k.id === id ? 'font-bold' : ''}`} href={`/panel/danisman?s=${k.id}`}>{k.title}</Link><ActionButton className="btn-text !min-h-0" action={chatDelete} hidden={{ id: k.id }} confirm="Sohbet silinsin mi?">Sil</ActionButton></li>)}</ul> : <p className="text-mute">Henüz sohbet yok.</p>}</Card></div></div></>;
}
