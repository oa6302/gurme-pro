'use client';
import { useState } from 'react';
import { ActionForm, CopyButton } from '@/components/client';
import { staffSave } from '../actions';
export function StaffAdd({ roles, branches }: { roles: [string, string][]; branches: [string, string][] }) {
  const [link, set] = useState(''), [role, setRole] = useState('siparis_personeli'), url = link && typeof window !== 'undefined' ? location.origin + link : '';
  if (link) return <div className="space-y-3"><p>Personel eklendi. Şifresini belirlemesi için bu bağlantıyı ona iletin. Bağlantı bir saat geçerlidir ve bir kez kullanılır.</p><p className="break-all bg-ground rounded-md p-3">{url}</p><CopyButton text={url}>Bağlantıyı kopyala</CopyButton></div>;
  return <ActionForm action={staffSave} submit="Personeli ekle" submitClass="btn mt-4" className="space-y-4" onDone={(r) => r.data?.link && set(r.data.link)}><label className="block"><span className="lbl">Ad soyad</span><input className="in" name="name" required /></label><label className="block"><span className="lbl">E-posta</span><input className="in" type="email" name="email" required /></label><label className="block"><span className="lbl">Görev</span><select className="in" name="role" value={role} onChange={(e) => setRole(e.target.value)}>{roles.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>{branches.length > 0 && <label className="block"><span className="lbl">Şube</span><select className="in" name="branch" required={role === 'sube_yoneticisi'}><option value="">Tüm şubeler</option>{branches.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}</ActionForm>;
}
