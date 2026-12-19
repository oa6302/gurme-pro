import Link from 'next/link';
import { panel } from '@/server/web';
import { AutoSubmit } from '@/components/client';
import { Badge, Empty, PageHead } from '@/components/ui';
import { TOPICS, activity } from '@/server/staff';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'İşlem geçmişi' };

const DETAIL: Record<string, string> = { kisi: 'Kişi', eposta: 'E-posta', rol: 'Görev', degisen: 'Değişen', aktif: 'Aktif', rol_adi: 'Rol', yetki: 'Yetki sayısı', cihaz: 'Cihaz', no: 'Sipariş', durum: 'Durum', tutar: 'Tutar' };
const show = (d: Record<string, unknown>) => Object.entries(d ?? {}).filter(([, v]) => v !== '' && v != null && typeof v !== 'object').slice(0, 4).map(([k, v]) => `${DETAIL[k] ?? k}: ${v === true ? 'evet' : v === false ? 'hayır' : String(v)}`).join(', ');

/** Kayıtlar yalnızca eklenebilir; bu sayfa okur, hiçbir kaydı değiştirmez veya silmez. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams, c = await panel('personel');
  const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : null), day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const f = { user: uuid(q.kisi), topic: q.konu && TOPICS.includes(q.konu) ? q.konu : null, from: day(q.bas), to: day(q.bit), page: Math.max(1, Number(q.s) || 1) };
  const x = await c.tx(async (t) => ({ a: await activity(t, f), people: await t.q('select u.id, u.name from tenant_memberships m join users u on u.id=m.user_id order by u.name') }));
  const href = (p: number) => `?${new URLSearchParams(Object.entries({ kisi: f.user, konu: f.topic, bas: f.from, bit: f.to, s: String(p) }).filter(([, v]) => v) as [string, string][])}`;
  return <>
    <PageHead title="İşlem geçmişi" sub="Personelin panelde yaptığı önemli işlemler. Kayıtlar değiştirilemez ve silinemez."><Link href="/panel/personel" className="btn btn-2">Personele dön</Link></PageHead>
    <AutoSubmit className="panel grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end mb-4">
      <label className="block"><span className="lbl">Kişi</span><select name="kisi" className="in" defaultValue={f.user ?? ''}><option value="">Herkes</option>{x.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="block"><span className="lbl">Konu</span><select name="konu" className="in" defaultValue={f.topic ?? ''}><option value="">Bütün konular</option>{TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
      <label className="block"><span className="lbl">Başlangıç</span><input type="date" name="bas" className="in" defaultValue={f.from ?? ''} /></label>
      <label className="block"><span className="lbl">Bitiş</span><input type="date" name="bit" className="in" defaultValue={f.to ?? ''} /></label>
      <div className="flex gap-2"><button className="btn flex-1">Süz</button><Link href="/panel/personel/islemler" className="btn btn-2">Temizle</Link></div>
    </AutoSubmit>
    {x.a.rows.length ? <div className="panel !p-0"><ul className="divide-y">{x.a.rows.map((r) => <li key={r.id} className="px-4 py-3 flex flex-wrap gap-x-4 gap-y-1"><span className="text-mute w-[150px] shrink-0">{fmtTime(r.created_at)}</span><span className="flex-1 min-w-[220px]"><b>{r.actor}</b>: {r.label}{show(r.detail) && <span className="block text-mute text-[.93rem]">{show(r.detail)}</span>}</span><Badge>{r.topic}</Badge></li>)}</ul></div>
      : <div className="panel"><Empty title="Kayıt bulunamadı" text="Seçtiğiniz kişi, konu ve tarihlerde işlem yok. Süzgeci değiştirin veya temizleyin." /></div>}
    <nav className="flex gap-2 mt-4" aria-label="Sayfalar">{x.a.page > 1 && <Link className="btn btn-2" href={href(x.a.page - 1)}>Önceki</Link>}{x.a.more && <Link className="btn btn-2" href={href(x.a.page + 1)}>Sonraki</Link>}</nav>
  </>;
}
