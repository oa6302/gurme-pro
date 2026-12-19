'use server';
import { after } from 'next/server';
import { f, panelAct, type Ctx } from '@/server/web';
import { providerFor } from '@/server/channels';
import * as S from '@/server/staff';

const actor = (c: Ctx): S.Actor => ({ tenantId: c.tenantId, userId: c.user.id, name: c.user.name, role: c.role, perms: c.perms, ent: c.ent });
/** Görev seçimi: hazır görev anahtarı ya da "ozel:<rol kimliği>". */
const roleOf = (fd: FormData) => { const v = f.s(fd, 'role', 60); return v.startsWith('ozel:') ? { role: 'ozel', customRoleId: v.slice(5) } : { role: v, customRoleId: null }; };
const input = (fd: FormData): S.StaffInput => ({ ...roleOf(fd), name: f.s(fd, 'name', 100), email: f.s(fd, 'email', 150), phone: f.s(fd, 'phone', 30), title: f.s(fd, 'title', 60), branch: f.id(fd, 'branch'), perms: f.b(fd, 'custom') ? fd.getAll('perm').map(String) : null, active: fd.has('status') ? f.s(fd, 'status') === 'aktif' : undefined });
/** Bağlantıyı yalnızca e-posta gerçekten gönderilebiliyorsa "gönderildi" diye anlatır. */
const invited = (r: { link: string | null; send: null | (() => Promise<void>) }, who: string, again = false) => {
  if (!r.link) return { message: `${who} eklendi. Mevcut hesabıyla giriş yapabilir.` };
  if (r.send) after(r.send); const mail = !!providerFor('email');
  const head = again ? 'Yeni davet bağlantısı oluşturuldu' : `${who} eklendi`;
  return { message: mail ? `${head}; davet e-postası gönderiliyor.` : `${head}. E-posta gönderimi ayarlı olmadığı için bağlantıyı kendiniz iletin.`, data: { link: r.link, mail } };
};

export const staffAdd = panelAct('personel', async (c, fd) => invited(await S.addStaff(actor(c), input(fd)), f.s(fd, 'name', 100)), { sudo: true });
export const staffUpdate = panelAct('personel', async (c, fd) => { await S.updateStaff(actor(c), f.id(fd, 'id')!, input(fd)); return { message: 'Personel kaydedildi.' }; }, { sudo: true });
export const staffResend = panelAct('personel', async (c, fd) => invited(await S.resendInvite(actor(c), f.id(fd, 'id')!), '', true), { sudo: true });
export const staffCancel = panelAct('personel', async (c, fd) => { await S.cancelInvite(actor(c), f.id(fd, 'id')!); return { message: 'Davet iptal edildi; kullanıcı hakkı boşaldı.' }; }, { sudo: true });
export const staffRemove = panelAct('personel', async (c, fd) => { await S.removeStaff(actor(c), f.id(fd, 'id')!); return { message: 'Kişi işletmeden çıkarıldı, açık oturumları kapatıldı. Geçmiş işlemleri korunuyor.' }; }, { sudo: true });
export const roleSave = panelAct('personel', async (c, fd) => { await S.saveCustomRole(actor(c), { id: f.id(fd, 'id'), name: f.s(fd, 'name', 60), perms: fd.getAll('perm').map(String) }); return { message: 'Rol kaydedildi. Bu roldeki kişilerin yetkileri güncellendi.' }; }, { sudo: true });
export const roleDelete = panelAct('personel', async (c, fd) => { await S.deleteCustomRole(actor(c), f.id(fd, 'id')!); return { message: 'Rol silindi.' }; }, { sudo: true });
