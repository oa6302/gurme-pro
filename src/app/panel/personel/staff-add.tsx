'use client';
import { useState } from 'react';
import { ActionForm, CopyButton, type Result } from '@/components/client';
import { staffAdd, staffResend, staffUpdate } from '../personel-actions';

export type RoleOpt = { value: string; label: string; perms: string[]; info: string };
export type PermGroup = { title: string; items: [string, string][] };

/** Davet bağlantısı: e-posta ayarlı değilse işletme sahibi bağlantıyı kendisi iletir. */
function Link({ link, mail }: { link: string; mail: boolean }) {
  const url = typeof window !== 'undefined' ? location.origin + link : link;
  return <div className="space-y-3"><p>{mail ? 'Davet e-postası gönderiliyor. E-posta ulaşmazsa aşağıdaki bağlantıyı kendiniz de iletebilirsiniz.' : 'E-posta gönderimi ayarlı değil; davet e-postası gönderilmedi. Şifresini belirlemesi için bu bağlantıyı kişiye kendiniz iletin.'} Bağlantı bir saat geçerlidir ve bir kez kullanılır.</p><p className="break-all bg-ground rounded-md p-3 font-mono text-[.93rem]">{url}</p><CopyButton text={url}>Bağlantıyı kopyala</CopyButton></div>;
}

/** Görev seçilince o görevin yetkileri işaretlenir; "özel yetki" açılırsa kişiye özel düzenlenir. */
function Perms({ roles, groups, role, setRole, initial, custom: c0, branches, branch }: { roles: RoleOpt[]; groups: PermGroup[]; role: string; setRole: (v: string) => void; initial?: string[]; custom?: boolean; branches: [string, string][]; branch?: string }) {
  const r = roles.find((x) => x.value === role), [custom, setCustom] = useState(!!c0), [sel, setSel] = useState<string[]>(initial ?? r?.perms ?? []);
  const shown = custom ? sel : r?.perms ?? [];
  return <>
    <label className="block"><span className="lbl">Görev</span><select className="in" name="role" value={role} onChange={(e) => { setRole(e.target.value); if (!custom) setSel(roles.find((x) => x.value === e.target.value)?.perms ?? []); }}>{roles.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>{r && <span className="block text-mute text-[.93rem] mt-1">{r.info}</span>}</label>
    {branches.length > 0 && <label className="block"><span className="lbl">Şube</span><select className="in" name="branch" defaultValue={branch ?? ''} required={role === 'sube_yoneticisi'}><option value="">Bütün şubeler</option>{branches.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><span className="block text-mute text-[.93rem] mt-1">Şube seçilirse kişi yalnızca o şubenin kayıtlarıyla çalışır.</span></label>}
    <fieldset className="border-t pt-3"><legend className="font-semibold">Yetkiler</legend>
      {!role.startsWith('ozel:') && role !== 'sahip' && <label className="flex gap-3 items-start py-1"><input type="checkbox" className="chk mt-0.5" name="custom" checked={custom} onChange={(e) => { setCustom(e.target.checked); setSel(r?.perms ?? []); }} /><span>Bu kişiye özel yetki ver<span className="block text-mute text-[.93rem]">Açarsanız görevin standart yetkileri yerine aşağıdaki seçim geçerli olur.</span></span></label>}
      <div className="space-y-3 mt-2">{groups.map((g) => { const items = g.items; if (!items.length) return null; return <div key={g.title}><p className="text-[.93rem] font-bold text-navy">{g.title}</p><div className="grid sm:grid-cols-2 gap-x-4">{items.map(([k, l]) => <label key={k} className="flex gap-3 items-start py-1"><input type="checkbox" className="chk mt-0.5" name={custom ? 'perm' : undefined} value={k} disabled={!custom} checked={shown.includes(k)} onChange={(e) => setSel(e.target.checked ? [...sel, k] : sel.filter((x) => x !== k))} /><span>{l}</span></label>)}</div></div>; })}</div>
    </fieldset></>;
}

export function StaffAdd({ roles, groups, branches, full }: { roles: RoleOpt[]; groups: PermGroup[]; branches: [string, string][]; full: boolean }) {
  const [res, set] = useState<{ link: string; mail: boolean } | null>(null), [role, setRole] = useState(roles.find((r) => r.value === 'siparis_personeli')?.value ?? roles[0]?.value ?? '');
  if (res) return <Link {...res} />;
  if (full) return <p>Paketinizdeki kullanıcı hakkı dolu. Yeni personel eklemek için önce bir kişiyi pasif yapın veya paketinizi yükseltin.</p>;
  return <ActionForm action={staffAdd} keepOpen submit="Daveti oluştur" submitClass="btn mt-4" className="space-y-4" onDone={(r: Result) => r.data?.link && set({ link: r.data.link, mail: !!r.data.mail })}>
    <div className="grid sm:grid-cols-2 gap-3"><label className="block"><span className="lbl">Ad soyad</span><input className="in" name="name" required minLength={2} maxLength={80} autoComplete="off" /></label><label className="block"><span className="lbl">E-posta</span><input className="in" type="email" name="email" required autoComplete="off" /></label>
      <label className="block"><span className="lbl">Telefon (isteğe bağlı)</span><input className="in" type="tel" name="phone" inputMode="tel" placeholder="0532 123 45 67" /></label><label className="block"><span className="lbl">Pozisyon (isteğe bağlı)</span><input className="in" name="title" maxLength={60} placeholder="Ör. Akşam vardiyası kasası" /></label></div>
    <Perms roles={roles} groups={groups} role={role} setRole={setRole} branches={branches} />
  </ActionForm>;
}

export function StaffEdit({ id, roles, groups, branches, role: r0, perms, custom, branch, phone, title, status }: { id: string; roles: RoleOpt[]; groups: PermGroup[]; branches: [string, string][]; role: string; perms: string[]; custom: boolean; branch: string; phone: string; title: string; status: string }) {
  const [role, setRole] = useState(r0);
  return <ActionForm action={staffUpdate} hidden={{ id }} submit="Kaydet" submitClass="btn mt-4" className="space-y-4">
    <div className="grid sm:grid-cols-2 gap-3"><label className="block"><span className="lbl">Telefon</span><input className="in" type="tel" name="phone" inputMode="tel" defaultValue={phone} /></label><label className="block"><span className="lbl">Pozisyon</span><input className="in" name="title" maxLength={60} defaultValue={title} /></label></div>
    <label className="block"><span className="lbl">Erişim</span><select className="in" name="status" defaultValue={status === 'pasif' ? 'pasif' : 'aktif'}><option value="aktif">Aktif: panele girebilir</option><option value="pasif">Geçici olarak pasif: giremez, kaydı korunur</option></select><span className="block text-mute text-[.93rem] mt-1">Pasif yapılınca açık oturumları hemen kapanır. Pasif kişiler kullanıcı hakkından sayılmaz.</span></label>
    <Perms roles={roles} groups={groups} role={role} setRole={setRole} initial={perms} custom={custom} branches={branches} branch={branch} />
  </ActionForm>;
}

export function Resend({ id }: { id: string }) {
  const [res, set] = useState<{ link: string; mail: boolean } | null>(null);
  return res ? <Link {...res} /> : <ActionForm action={staffResend} keepOpen hidden={{ id }} submit="Yeni davet bağlantısı oluştur" submitClass="btn btn-2" onDone={(r: Result) => r.data?.link && set({ link: r.data.link, mail: !!r.data.mail })}><p>Önceki bağlantı bir saat sonra kendiliğinden geçersiz olur.</p></ActionForm>;
}
