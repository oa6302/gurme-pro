'use server';
import { AppError } from '@/server/db';
import { f, panelAct } from '@/server/web';
import { log, needFeature } from '@/server/tenants';
import { newToken } from '@/server/crypto';
import { alertPlatform } from '@/server/notify';
import { attachHosting, FIELDS, saveSettings, SOCIAL } from '@/server/settings';

export const settingsSave = panelAct('ayar', async (c, fd) => {
  const r = await c.tx((t) => saveSettings(t, c.tenantId, { id: c.user.id, name: c.user.name }, { phone: f.s(fd, 'phone', 30), whatsapp: f.s(fd, 'whatsapp', 30), email: f.s(fd, 'email', 150), address: f.s(fd, 'address', 300), social: Object.fromEntries(SOCIAL.map(([k]) => [k, f.s(fd, `s_${k}`, 200)])), unvan: f.s(fd, 'unvan', 200), vergi_dairesi: f.s(fd, 'vergi_dairesi', 80), vergi_no: f.s(fd, 'vergi_no', 20), mersis: f.s(fd, 'mersis', 30), etbis: f.s(fd, 'etbis', 40), kep: f.s(fd, 'kep', 150), guest: f.b(fd, 'guest') }));
  return { message: r.changed.length ? `Kaydedildi: ${r.changed.map((k) => FIELDS[k] ?? k).join(', ')}.` : 'Değişiklik yok; kaydedilecek bir şey bulunmadı.' };
});
const clean = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/\.$/, '');
export const domainAdd = panelAct('ayar', async (c, fd) => c.tx(async (t) => {
  needFeature(c.ent, 'alan_adi', 'Özel alan adı'); const d = clean(f.s(fd, 'domain', 200));
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d)) throw new AppError('Alan adını www.isletmeniz.com biçiminde yazın; Türkçe karakter ve boşluk kullanmayın.');
  if (/(^|\.)(gurmepro|gurme-pro|vercel)\./.test(d) || (process.env.PLATFORM_DOMAIN && d.endsWith(process.env.PLATFORM_DOMAIN))) throw new AppError('Platformun alan adı eklenemez.');
  if ((await t.one('select count(*)::int n from tenant_domains'))!.n >= 3) throw new AppError('En fazla üç alan adı eklenebilir.');
  if (await t.one('select 1 from tenant_domains where domain=$1', [d])) throw new AppError('Bu alan adı zaten ekli.');
  try { await t.q('insert into tenant_domains(tenant_id,domain,verify_token) values ($1,$2,$3)', [c.tenantId, d, 'gurmepro-' + newToken().slice(0, 24)]); }
  catch (e) { if ((e as { code?: string }).code === '23505') throw new AppError('Bu alan adı başka bir mağazada kayıtlı. Size aitse destek talebi açın.'); throw e; }
  await log(t, c.tenantId, { id: c.user.id, name: c.user.name }, 'alanadi.eklendi', { alan: d }); return { message: 'Alan adı eklendi. Aşağıdaki DNS kaydını girip "Kontrol et" düğmesine basın.' };
}));
/** DNS'te TXT kaydı gerçekten görünüyorsa doğrulanır; ardından barındırmaya bağlanır. Bağlanmadıysa "yayında" denmez. */
export const domainVerify = panelAct('ayar', async (c, fd) => {
  const d = await c.tx((t) => t.one('select * from tenant_domains where id=$1', [f.id(fd, 'id')])); if (!d) throw new AppError('Alan adı bulunamadı.'); const { resolveTxt } = await import('node:dns/promises');
  const txt = (await resolveTxt(`_gurmepro.${d.domain}`).catch(() => [] as string[][])).map((x) => x.join(''));
  await c.tx((t) => t.q('update tenant_domains set checked_at=now() where id=$1', [d.id]));
  if (!txt.includes(d.verify_token)) throw new AppError(txt.length ? 'TXT kaydı bulundu ama değeri farklı. Değeri eksiksiz kopyalayın.' : 'Doğrulama kaydı henüz görünmüyor. DNS değişiklikleri birkaç saat sürebilir; daha sonra yeniden kontrol edin.');
  const h = d.hosting === 'eklendi' ? { status: 'eklendi' as const, note: '' } : await attachHosting(d.domain);
  await c.tx(async (t) => { await t.q('update tenant_domains set verified_at=coalesce(verified_at, now()), hosting=$2, hosting_note=$3 where id=$1', [d.id, h.status, h.note]); await log(t, c.tenantId, { id: c.user.id, name: c.user.name }, 'alanadi.dogrulandi', { alan: d.domain, barindirma: h.status }); });
  if (h.status !== 'eklendi') await alertPlatform({ type: 'destek', key: `alanadi:${d.id}`, title: `${c.tenant.name}: alan adı bağlanmayı bekliyor`, body: `${d.domain} doğrulandı; barındırmaya eklenmesi gerekiyor.`, link: `/yonetim/isletmeler/${c.tenantId}` });
  return { message: h.status === 'eklendi' ? 'Alan adı doğrulandı ve bağlandı. Adres yönlendirmesi (CNAME) tamamlanınca mağazanız bu adreste açılır.' : `Alan adı sahipliği doğrulandı. ${h.note}` };
});
export const domainRemove = panelAct('ayar', (c, fd) => c.tx(async (t) => { const d = await t.one('delete from tenant_domains where id=$1 returning domain', [f.id(fd, 'id')]); if (!d) throw new AppError('Alan adı bulunamadı.'); await log(t, c.tenantId, { id: c.user.id, name: c.user.name }, 'alanadi.kaldirildi', { alan: d.domain }); return { message: 'Alan adı kaldırıldı. Mağazanız platform adresinde açılmaya devam eder.' }; }));
