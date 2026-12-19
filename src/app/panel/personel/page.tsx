import Link from 'next/link';
import { panel } from '@/server/web';
import { ActionButton, ActionForm, Dialog } from '@/components/client';
import { Badge, Card, Empty, Note, PageHead, Select, Stat } from '@/components/ui';
import { staffCancel, staffRemove, roleDelete, roleSave } from '../personel-actions';
import { staffStation } from '../yemek-actions';
import { Resend, StaffAdd, StaffEdit, type PermGroup, type RoleOpt } from './staff-add';
import { ROLE_INFO, STATUS, activity, staffView } from '@/server/staff';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'Personel ve yetki yönetimi' };

/** Yetkiler modüllere göre gruplanır; listede olmayan yeni yetkiler "Diğer"e düşer. */
const GROUPS: [string, string[]][] = [
  ['Satış ve müşteriler', ['siparis', 'tahsilat', 'musteri', 'talep', 'para_iade', 'yorum', 'iletisim', 'kurye_yonetim', 'kurye']],
  ['Mutfak ve masalar', ['mutfak', 'masa']],
  ['Ürünler ve kampanyalar', ['urun', 'fiyat', 'maliyet', 'kampanya']],
  ['Depo ve tedarik', ['stok', 'depo_onay', 'satinalma', 'satinalma_onay', 'qr']],
  ['Finans ve raporlar', ['finans', 'cari', 'rapor', 'danisman']],
  ['Mağaza', ['icerik', 'marka', 'teslimat', 'sosyal', 'sosyal_onay', 'uygulama', 'odeme_ayar']],
  ['Yönetim', ['personel', 'sube', 'ayar', 'destek', 'abonelik']],
];
const TONE: Record<string, string> = { aktif: 'green', davet: 'amber', pasif: 'gray', cikarildi: 'gray' };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toLocaleUpperCase('tr')).join('');

export default async function Page() {
  const c = await panel('personel');
  const x = await c.tx(async (t) => ({ v: await staffView(t, c.ent), roles: await t.q('select key, name from roles order by position'), rp: await t.q('select role_key, permission_key from role_permissions'), ps: await t.q('select key, name from permissions'), cr: await t.q('select id, name, perms from tenant_custom_roles order by name'), bs: await t.q('select id, name from branches where active order by is_main desc, name'), ss: await t.q('select id, name from preparation_stations where active order by position'), log: (await activity(t, {})).rows.slice(0, 8) }));
  const names = new Map(x.ps.map((p) => [p.key as string, p.name as string])), known = new Set(GROUPS.flatMap((g) => g[1]));
  const groups: PermGroup[] = [...GROUPS, ['Diğer', [...names.keys()].filter((k) => !known.has(k))] as [string, string[]]].map(([title, keys]) => ({ title, items: keys.filter((k) => names.has(k) && (c.role === 'sahip' || k !== 'abonelik')).map((k) => [k, names.get(k)!] as [string, string]) }));
  const permsOf = (key: string) => x.rp.filter((r) => r.role_key === key).map((r) => r.permission_key as string);
  const roles: RoleOpt[] = [...x.roles.filter((r) => r.key !== 'ozel' && (r.key !== 'sahip' || c.role === 'sahip')).map((r) => ({ value: r.key as string, label: r.name as string, perms: permsOf(r.key), info: ROLE_INFO[r.key] ?? '' })),
    ...x.cr.map((r) => ({ value: `ozel:${r.id}`, label: `Özel: ${r.name}`, perms: r.perms as string[], info: 'İşletmenizin tanımladığı rol. Rol değişince bu kişinin yetkileri de değişir.' }))];
  const bs = x.bs.map((b) => [b.id, b.name] as [string, string]), { list, sum } = x.v, full = sum.limit !== -1 && sum.used >= sum.limit;
  const live = list.filter((m) => m.status !== 'cikarildi'), gone = list.filter((m) => m.status === 'cikarildi');
  const card = (m: (typeof list)[number]) => {
    const mine = m.user_id === c.user.id, owner = m.role_key === 'sahip', can = !mine && (!owner || c.role === 'sahip') && m.status !== 'cikarildi', ov = m.perm_overrides ?? {};
    return <li key={m.id} className="px-4 py-4 flex flex-wrap gap-3 items-start">
      <span aria-hidden className={`size-11 shrink-0 rounded-full grid place-items-center font-bold ${owner ? 'bg-navy text-white' : 'bg-ground text-navy'}`}>{initials(m.name)}</span>
      <div className="flex-1 min-w-[220px]">
        <p className="font-bold">{m.name}{mine && <span className="text-mute font-normal"> (siz)</span>}{m.title && <span className="text-mute font-normal">, {m.title}</span>}</p>
        <p className="text-mute text-[.95rem] break-all">{m.email}{m.phone && <> · <a href={`tel:${m.phone}`} className="text-ink">{m.phone}</a></>}</p>
        <p className="flex flex-wrap gap-1.5 mt-1.5"><Badge tone="navy">{m.role}</Badge><Badge>{m.branch ?? 'Bütün şubeler'}</Badge><Badge tone={TONE[m.status]}>{STATUS[m.status]}</Badge>{!owner && m.role_key !== 'ozel' && ((ov.add?.length ?? 0) + (ov.remove?.length ?? 0) > 0) && <Badge tone="amber">Kişiye özel yetki</Badge>}{m.totp_enabled && <Badge tone="green">İki adımlı doğrulama</Badge>}</p>
        <p className="text-mute text-[.93rem] mt-1">{m.status === 'cikarildi' ? `${fmtTime(m.removed_at)} tarihinde ${m.removed_by || 'yetkili'} tarafından çıkarıldı.` : m.last_login_at ? `Son giriş: ${fmtTime(m.last_login_at)}` : m.invited_at ? `Davet: ${fmtTime(m.invited_at)}. Henüz hesabını etkinleştirmedi.` : 'Henüz giriş yapmadı.'}</p>
        {owner && !mine && c.role !== 'sahip' && <p className="text-mute text-[.93rem]">İşletme sahibinin hesabını yalnızca işletme sahibi değiştirebilir.</p>}
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        {x.ss.length > 0 && m.status === 'aktif' && m.perms?.includes('mutfak') && !m.perms.includes('siparis') && <ActionForm action={staffStation} hidden={{ id: m.id }} className="flex gap-1.5"><Select name="station" aria-label={`${m.name} mutfak istasyonu`} className="!w-auto !min-h-[38px]" defaultValue={m.station_id ?? ''} options={[['', 'Bütün mutfak'], ...x.ss.map((s) => [s.id, s.name] as [string, string])]} /><button className="btn btn-2 btn-sm">Bağla</button></ActionForm>}
        {can && <Dialog label="Düzenle" title={`${m.name}: görev ve yetkiler`} className="btn btn-2 btn-sm" wide><StaffEdit id={m.id} roles={roles} groups={groups} branches={bs} role={m.role_key === 'ozel' ? `ozel:${m.custom_role_id}` : m.role_key} perms={m.perms ?? []} custom={m.role_key !== 'ozel' && ((ov.add?.length ?? 0) + (ov.remove?.length ?? 0) > 0)} branch={m.branch_id ?? ''} phone={m.phone} title={m.title} status={m.status} /></Dialog>}
        {can && m.status === 'davet' && <Dialog label="Daveti yeniden gönder" title={`${m.name}: davet`} className="btn btn-2 btn-sm"><Resend id={m.id} /></Dialog>}
        {can && m.status === 'davet' && <ActionButton action={staffCancel} hidden={{ id: m.id }} className="btn-text" confirm={`${m.name} için davet iptal edilsin mi? Kullanıcı hakkı boşalır.`}>Daveti iptal et</ActionButton>}
        {can && m.status !== 'davet' && <ActionButton action={staffRemove} hidden={{ id: m.id }} className="btn-text" confirm={`${m.name} işletmeden çıkarılsın mı? Panele giremez ve açık oturumları kapanır. Geçmiş işlemlerinde adı korunur; kişisel hesabı silinmez.`}>İşletmeden çıkar</ActionButton>}
      </div>
    </li>;
  };
  return <>
    <PageHead title="Personel ve yetki yönetimi" sub="İşletmenizde çalışan kişileri ekleyin, görevlerini belirleyin ve hangi şubeye veya modüle erişebileceklerini yönetin.">
      <Dialog label="+ Personel ekle" title="Personel davet et" wide><StaffAdd roles={roles.filter((r) => r.value !== 'sahip')} groups={groups} branches={bs} full={full} /></Dialog>
    </PageHead>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      <Stat label="Kullanıcı hakkı" value={sum.limit === -1 ? `${sum.used} / sınırsız` : `${sum.used} / ${sum.limit}`} note={sum.left == null ? 'Paketinizde sınır yok' : `${sum.left} kişilik yer kaldı`} tone={sum.over ? 'bad' : full ? 'warn' : undefined} />
      <Stat label="Aktif personel" value={sum.aktif} />
      <Stat label="Davet bekleyen" value={sum.davet} note={sum.davet ? 'Hesabını henüz etkinleştirmedi' : undefined} tone={sum.davet ? 'warn' : undefined} />
      <Stat label="Pasif" value={sum.pasif} note="Haktan sayılmaz" />
    </div>
    {sum.over ? <div className="mb-5"><Note tone="red">Paketinizdeki kullanıcı hakkı aşılmış ({sum.used} / {sum.limit}). Kayıtlar silinmez; ancak yeni davet ve yeniden açma yapılamaz. Bazı kişileri pasif yapın veya <Link href="/panel/abonelik" className="underline font-semibold">paketinizi yükseltin</Link>.</Note></div>
      : full ? <div className="mb-5"><Note tone="amber">Kullanıcı hakkınız doldu. Yeni personel için bir kişiyi pasif yapın veya <Link href="/panel/abonelik" className="underline font-semibold">paketleri inceleyin</Link>.</Note></div> : null}
    <p className="text-mute text-[.93rem] mb-2">Davet bekleyen kişiler de kullanıcı hakkından sayılır. Pasif yapılan ve işletmeden çıkarılan kişiler sayılmaz.</p>
    <div className="panel !p-0"><ul className="divide-y">{live.map(card)}</ul></div>
    {gone.length > 0 && <details className="panel mt-4"><summary className="font-bold cursor-pointer">İşletmeden çıkarılanlar ({gone.length})</summary><p className="text-mute text-[.93rem] mt-2">Bu kişiler panele giremez. Yaptıkları işlemler geçmişte kendi adlarıyla durur. Yeniden çalışmaya başlarsa "Personel ekle" ile aynı e-postayla davet edin.</p><ul className="divide-y">{gone.map(card)}</ul></details>}

    <div className="grid lg:grid-cols-2 gap-6 mt-6 items-start">
      <Card title="Görevler ve özel roller" aside={<Dialog label="+ Özel rol" title="Yeni özel rol" className="btn btn-2 btn-sm" wide><RoleForm groups={groups} /></Dialog>}>
        <details><summary className="cursor-pointer font-semibold">Hazır görevler neleri yapabilir?</summary><dl className="mt-2 space-y-2">{x.roles.filter((r) => ROLE_INFO[r.key] && r.key !== 'ozel').map((r) => <div key={r.key}><dt className="font-semibold">{r.name}</dt><dd className="text-mute text-[.95rem]">{ROLE_INFO[r.key]}</dd></div>)}</dl></details>
        <div className="mt-4">{x.cr.length ? <ul className="divide-y">{x.cr.map((r) => <li key={r.id} className="py-3 flex flex-wrap gap-2 items-center justify-between"><div><p className="font-semibold">{r.name}</p><p className="text-mute text-[.93rem]">{(r.perms as string[]).map((p) => names.get(p) ?? p).join(', ')}</p></div><div className="flex gap-2"><Dialog label="Düzenle" title={`Özel rol: ${r.name}`} className="btn btn-2 btn-sm" wide><RoleForm groups={groups} id={r.id} name={r.name} perms={r.perms} /></Dialog><ActionButton action={roleDelete} hidden={{ id: r.id }} className="btn-text" confirm={`${r.name} rolü silinsin mi?`}>Sil</ActionButton></div></li>)}</ul> : <p className="text-mute">Henüz özel rolünüz yok. Hazır görevler işinize uymuyorsa, örneğin "Hafta sonu kasası" gibi, kendi rolünüzü oluşturun.</p>}</div>
      </Card>
      <Card title="Son işlemler" aside={<Link href="/panel/personel/islemler" className="btn btn-2 btn-sm">Tüm işlem geçmişi</Link>}>
        {x.log.length ? <ul className="space-y-2">{x.log.map((l) => <li key={l.id}><span className="text-mute text-[.93rem]">{fmtTime(l.created_at)}</span><br /><b>{l.actor}</b>: {l.label}{l.detail?.kisi ? ` (${l.detail.kisi})` : ''}</li>)}</ul> : <Empty title="Henüz işlem yok" text="Personelinizin yaptığı önemli işlemler burada görünür." />}
      </Card>
    </div>
  </>;
}

function RoleForm({ groups, id, name = '', perms = [] }: { groups: PermGroup[]; id?: string; name?: string; perms?: string[] }) {
  return <ActionForm action={roleSave} hidden={{ id }} submit="Rolü kaydet" submitClass="btn mt-4" className="space-y-4">
    <label className="block"><span className="lbl">Rol adı</span><input className="in" name="name" defaultValue={name} required minLength={2} maxLength={40} placeholder="Ör. Hafta sonu kasası" /></label>
    {id && <p className="text-mute text-[.93rem]">Kaydedince bu roldeki herkesin yetkileri değişir ve açık oturumları yenilenir.</p>}
    <div className="space-y-3">{groups.map((g) => g.items.length ? <fieldset key={g.title}><legend className="text-[.93rem] font-bold text-navy">{g.title}</legend><div className="grid sm:grid-cols-2 gap-x-4">{g.items.map(([k, l]) => <label key={k} className="flex gap-3 items-start py-1"><input type="checkbox" className="chk mt-0.5" name="perm" value={k} defaultChecked={perms.includes(k)} /><span>{l}</span></label>)}</div></fieldset> : null)}</div>
  </ActionForm>;
}
