'use server';
import { f, panelAct } from '@/server/web';
import { alertPlatform, openTicket, PRIORITY, tenantClose, tenantReply, ticketNo } from '@/server/support';

const fileOf = (fd: FormData) => { const v = fd.get('file'); return v instanceof File && v.size ? v : null; };

/** Destek talebi aboneliği duran işletmede de açılabilir. Aynı içerik bir dakika içinde ikinci kez gönderilirse yeni talep açılmaz. */
export const ticketNew = panelAct('destek', async (c, fd) => {
  const r = await c.tx((t) => openTicket(t, c.tenantId, c.ent, { id: c.user.id, name: c.user.name }, { subject: f.s(fd, 'subject', 200), body: f.s(fd, 'body', 5000), category: f.s(fd, 'category', 30), priority: f.s(fd, 'priority', 20), page: f.s(fd, 'page', 200), file: fileOf(fd) }));
  if (!r.duplicate) { const pr = f.s(fd, 'priority', 20); await alertPlatform({ type: 'destek', key: `destek:${r.id}`, title: `${c.tenant.name}: ${f.s(fd, 'subject', 120)}`, body: `Yeni destek talebi ${ticketNo(r.no!)}${pr && pr !== 'normal' ? `, öncelik: ${PRIORITY[pr]?.[0] ?? pr}` : ''}.`, link: `/yonetim/destek/${r.id}`, priority: pr === 'acil' || c.ent.oncelikli_destek ? 1 : 2 }); }
  return { message: r.duplicate ? 'Bu talep az önce gönderildi; aynı talep açıldı.' : `Talebiniz alındı. Talep numaranız ${ticketNo(r.no!)}.`, redirect: `/panel/destek/${r.id}` };
}, { whenSuspended: true });
export const ticketReply = panelAct('destek', async (c, fd) => {
  const id = f.id(fd, 'id')!, r = await c.tx((t) => tenantReply(t, c.tenantId, c.ent, { id: c.user.id, name: c.user.name }, id, f.s(fd, 'body', 5000), fileOf(fd)));
  await alertPlatform({ type: 'destek', key: `destek:${id}:${r.messageId}`, title: `${c.tenant.name} destek talebine yazdı`, body: r.reopened ? 'Talep yeniden açıldı.' : 'Yeni mesaj var.', link: `/yonetim/destek/${id}` });
  return { message: r.reopened ? 'Mesajınız iletildi; talep yeniden açıldı.' : 'Mesajınız iletildi.' };
}, { whenSuspended: true });
export const ticketClose = panelAct('destek', async (c, fd) => { await c.tx((t) => tenantClose(t, c.tenantId, { id: c.user.id, name: c.user.name }, f.id(fd, 'id')!)); return { message: 'Talep kapatıldı. Yazarsanız yeniden açılır.' }; }, { whenSuspended: true });
