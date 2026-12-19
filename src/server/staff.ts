import { AppError, withPlatform, type Tx } from './db';
import { hashPassword, newToken } from './crypto';
import { log, needLimit, type Ent } from './tenants';
import { startReset } from './notify';

/** İşlemi yapan kişi. Yetki kontrolü sayfada değil burada, sunucuda yapılır. */
export type Actor = { tenantId: string; userId: string; name: string; role: string; perms: Set<string>; ent: Ent };
export type StaffStatus = 'aktif' | 'davet' | 'pasif' | 'cikarildi';
export const STATUS: Record<StaffStatus, string> = { aktif: 'Aktif', davet: 'Davet bekliyor', pasif: 'Geçici olarak pasif', cikarildi: 'İşletmeden çıkarıldı' };

/** Hazır görevlerin işletme sahibine anlatılan kısa tarifi. */
export const ROLE_INFO: Record<string, string> = {
  sahip: 'Bütün yönetim alanları, personel, abonelik ve işletme ayarları.',
  yonetici: 'Ürün, sipariş, stok, finans ve personel işlemleri. Abonelik ve işletme sahipliği hariç.',
  sube_yoneticisi: 'Yalnızca atandığı şubenin siparişleri, stokları ve operasyonu.',
  siparis_personeli: 'Siparişleri görür, durumlarını günceller. Finans ve personel göremez.',
  mutfak_personeli: 'Yalnızca mutfak ekranı ve hazırlık durumları.',
  garson: 'Masalar, adisyon ve mutfağa sipariş gönderme.',
  kurye: 'Yalnızca kendisine verilen teslimatlar.',
  depo_yoneticisi: 'Depolar, stok girişi ve çıkışı, sayım, transfer ve onaylar.',
  depo_personeli: 'Stok girişi, çıkışı ve sayım. Onay ve finans hariç.',
  stok_sorumlusu: 'Stok takibi ve stok hareketleri.',
  satinalma_sorumlusu: 'Tedarikçiler ve satın alma talepleri.',
  urun_yoneticisi: 'Ürünler, kategoriler, fiyatlar ve görseller.',
  musteri_temsilcisi: 'Müşteriler, yorumlar, iade ve şikâyet talepleri.',
  muhasebe: 'Gelir, gider, kasa, tedarikçi borçları ve tahsilatlar.',
  ozel: 'İşletmenin kendi tanımladığı yetkiler.',
};

const one = async (t: Tx, tenantId: string, id: string) => {
  const m = await t.one(`select m.*, u.email, u.name, u.last_login_at from tenant_memberships m join users u on u.id=m.user_id where m.id=$1 and m.tenant_id=$2 for update of m`, [id, tenantId]);
  if (!m) throw new AppError('Personel bulunamadı.'); return m;
};
export const statusOf = (m: { active: boolean; removed_at: Date | null; last_login_at: Date | null; invited_at?: Date | null }): StaffStatus =>
  m.removed_at ? 'cikarildi' : !m.active ? 'pasif' : !m.last_login_at && m.invited_at ? 'davet' : 'aktif';

/** Görevin standart yetkileri. Özel rolde rolün kendi listesi. */
async function basePerms(t: Tx, tenantId: string, role: string, customRoleId: string | null) {
  if (role === 'ozel') {
    if (!customRoleId) throw new AppError('Özel rolü seçin.');
    const r = await t.one('select perms from tenant_custom_roles where id=$1 and tenant_id=$2', [customRoleId, tenantId]);
    if (!r) throw new AppError('Özel rol bulunamadı.'); return r.perms as string[];
  }
  if (!(await t.one('select 1 from roles where key=$1', [role]))) throw new AppError('Görev bulunamadı.');
  return (await t.q('select permission_key as k from role_permissions where role_key=$1', [role])).map((x) => x.k as string);
}
/** Kimse kendisinde olmayan bir yetkiyi başkasına veremez; abonelik ve sahiplik yalnızca işletme sahibindedir. */
function canGrant(a: Actor, perms: string[], role: string) {
  if (role === 'sahip' && a.role !== 'sahip') throw new AppError('İşletme sahibi yetkisini yalnızca işletme sahibi verebilir.');
  if (perms.includes('abonelik') && a.role !== 'sahip') throw new AppError('Abonelik yetkisini yalnızca işletme sahibi verebilir.');
  const extra = perms.filter((p) => !a.perms.has(p));
  if (a.role !== 'sahip' && extra.length) throw new AppError('Kendinizde olmayan bir yetkiyi başkasına veremezsiniz.');
}
async function checkBranch(t: Tx, tenantId: string, branch: string | null, role: string) {
  if (role === 'sube_yoneticisi' && !branch) throw new AppError('Şube yöneticisi için şube seçin.');
  if (branch && !(await t.one('select 1 from branches where id=$1 and tenant_id=$2', [branch, tenantId]))) throw new AppError('Şube bulunamadı.');
}
/** Son aktif işletme sahibi hesabı kapatılamaz, çıkarılamaz, görevi düşürülemez. */
async function keepOwner(t: Tx, tenantId: string, m: Record<string, any>) {
  if (m.role_key !== 'sahip' || !m.active) return;
  const n = (await t.one<{ n: number }>(`select count(*)::int n from tenant_memberships where tenant_id=$1 and role_key='sahip' and active and id<>$2`, [tenantId, m.id]))!.n;
  if (!n) throw new AppError('İşletmenin tek aktif sahibi bu hesap. İşletme sahibi hesabı kapatılamaz, çıkarılamaz ve görevi değiştirilemez. Sahiplik devri için destek talebi açın.');
}
const usedSeats = async (t: Tx, tenantId: string) => (await t.one<{ n: number }>('select count(*)::int as n from tenant_memberships where tenant_id=$1 and active', [tenantId]))!.n;
const L = (t: Tx, a: Actor, action: string, d: object) => log(t, a.tenantId, { id: a.userId, name: a.name }, action, d);
const endSessions = (t: Tx, userId: string, tenantId: string) => t.q('delete from sessions where user_id=$1 and tenant_id=$2', [userId, tenantId]);
const clean = (v: string, max: number) => v.trim().replace(/\s+/g, ' ').slice(0, max);
const phoneOk = (v: string) => { const d = v.replace(/[\s()-]/g, ''); if (!d) return ''; if (!/^\+?\d{10,15}$/.test(d)) throw new AppError('Telefon numarasını rakamlarla yazın, ör. 0532 123 45 67.'); return d.startsWith('+') ? d : d.startsWith('0') ? `+9${d}` : d.length === 10 ? `+90${d}` : `+${d}`; };

export type StaffInput = { name?: string; email?: string; phone?: string; title?: string; role: string; customRoleId?: string | null; branch?: string | null; perms?: string[] | null; active?: boolean };

/**
 * Personel ekler. Kullanıcı hakkı, eşzamanlı eklemelere karşı işletme kilidiyle kontrol edilir; davet bekleyenler de haktan sayılır.
 * Hesabı olmayan kişi için bir saat geçerli, tek kullanımlık şifre belirleme bağlantısı üretilir; e-posta ayarlı değilse bağlantı yalnızca ekranda gösterilir.
 */
export async function addStaff(a: Actor, i: StaffInput) {
  const email = (i.email ?? '').trim().toLowerCase(), name = clean(i.name ?? '', 80), phone = phoneOk(i.phone ?? ''), title = clean(i.title ?? '', 60);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2) throw new AppError('Ad soyad ve geçerli bir e-posta yazın.');
  const tmp = await hashPassword(newToken());
  const r = await withPlatform(async (t) => {
    await t.q('select pg_advisory_xact_lock(hashtext($1))', ['personel:' + a.tenantId]);
    needLimit(a.ent, 'kullanici', await usedSeats(t, a.tenantId), 'kullanıcı');
    const base = await basePerms(t, a.tenantId, i.role, i.customRoleId ?? null); canGrant(a, base, i.role); await checkBranch(t, a.tenantId, i.branch ?? null, i.role);
    let u = await t.one('select id, last_login_at from users where email=$1', [email]); const fresh = !u;
    u ??= await t.one('insert into users(email,name,password_hash) values ($1,$2,$3) returning id, last_login_at', [email, name, tmp]);
    const ex = await t.one('select id, removed_at from tenant_memberships where tenant_id=$1 and user_id=$2', [a.tenantId, u!.id]);
    if (ex && !ex.removed_at) throw new AppError('Bu kişi zaten personel listenizde.');
    const ov = i.role === 'ozel' ? { add: base } : {};
    const vals = [a.tenantId, u!.id, i.role, i.branch ?? null, JSON.stringify(ov), phone, title, i.role === 'ozel' ? i.customRoleId : null];
    const m = ex ? await t.one(`update tenant_memberships set role_key=$3, branch_id=$4, perm_overrides=$5, phone=$6, title=$7, custom_role_id=$8, active=true, removed_at=null, removed_by='', invited_at=now() where tenant_id=$1 and user_id=$2 returning id`, vals)
      : await t.one(`insert into tenant_memberships(tenant_id,user_id,role_key,branch_id,perm_overrides,phone,title,custom_role_id,invited_at) values ($1,$2,$3,$4,$5,$6,$7,$8,now()) returning id`, vals);
    await L(t, a, 'personel.eklendi', { kisi: name, eposta: email, rol: i.role });
    return { id: m!.id as string, userId: u!.id as string, fresh, everLogged: !!u!.last_login_at };
  });
  if (!r.fresh) return { ...r, link: null as string | null, send: null as null | (() => Promise<void>) };
  const s = await startReset({ tenantId: null, subject: 'user', id: r.userId, email });
  return { ...r, link: s.link, send: s.send };
}

/** Görev, şube, telefon, pozisyon, durum ve kişiye özel yetkiler. Kendi hesabını ve (sahip değilse) sahibin hesabını değiştiremez. */
export async function updateStaff(a: Actor, id: string, i: StaffInput) {
  await withPlatform(async (t) => {
    await t.q('select pg_advisory_xact_lock(hashtext($1))', ['personel:' + a.tenantId]);
    const m = await one(t, a.tenantId, id);
    if (m.user_id === a.userId) throw new AppError('Kendi görevinizi ve yetkilerinizi değiştiremezsiniz.');
    if (m.removed_at) throw new AppError('Bu kişi işletmeden çıkarılmış. Yeniden eklemek için "Personel ekle" ile davet edin.');
    if (m.role_key === 'sahip' && a.role !== 'sahip') throw new AppError('İşletme sahibinin hesabını yalnızca işletme sahibi değiştirebilir.');
    const active = i.active ?? m.active;
    if ((i.role !== 'sahip' || !active) && m.role_key === 'sahip') await keepOwner(t, a.tenantId, m);
    const base = await basePerms(t, a.tenantId, i.role, i.customRoleId ?? null);
    const want = i.perms ?? base; canGrant(a, want, i.role); await checkBranch(t, a.tenantId, i.branch ?? null, i.role);
    if (active && !m.active) needLimit(a.ent, 'kullanici', await usedSeats(t, a.tenantId), 'kullanıcı');
    const ov = i.role === 'ozel' ? { add: want } : i.perms ? { add: want.filter((x) => !base.includes(x)), remove: base.filter((x) => !want.includes(x)) } : {};
    await t.q(`update tenant_memberships set role_key=$2, branch_id=$3, active=$4, perm_overrides=$5, phone=$6, title=$7, custom_role_id=$8 where id=$1`,
      [id, i.role, i.branch ?? null, active, JSON.stringify(ov), i.phone != null ? phoneOk(i.phone) : m.phone, i.title != null ? clean(i.title, 60) : m.title, i.role === 'ozel' ? i.customRoleId : null]);
    if (!active || i.role !== m.role_key || (i.branch ?? null) !== m.branch_id) await endSessions(t, m.user_id, a.tenantId);
    const changes = [i.role !== m.role_key && 'görev', (i.branch ?? null) !== m.branch_id && 'şube', active !== m.active && (active ? 'yeniden açıldı' : 'pasif yapıldı'), i.perms && 'yetkiler'].filter(Boolean);
    await L(t, a, i.role !== m.role_key || i.perms ? 'personel.yetki' : (i.branch ?? null) !== m.branch_id ? 'personel.sube' : 'personel.guncellendi', { kisi: m.name, rol: i.role, degisen: changes.join(', ') || 'bilgiler', aktif: active });
  });
}

/** Davet bağlantısını yeniler. Yalnızca hiç giriş yapmamış kişiler için; eski bağlantı süresi dolunca zaten geçersizdir. */
export async function resendInvite(a: Actor, id: string) {
  const m = await withPlatform(async (t) => {
    const m = await one(t, a.tenantId, id); if (m.removed_at || !m.active) throw new AppError('Bu kişinin erişimi kapalı. Önce yeniden açın.');
    if (m.last_login_at) throw new AppError('Bu kişi hesabını etkinleştirmiş; davet gerekmiyor. Şifresini unuttuysa giriş ekranından yenileyebilir.');
    await t.q('update tenant_memberships set invited_at=now() where id=$1', [id]); await L(t, a, 'personel.davet', { kisi: m.name }); return m;
  });
  const s = await startReset({ tenantId: null, subject: 'user', id: m.user_id, email: m.email });
  return { link: s.link, send: s.send };
}
/** Henüz kabul edilmemiş daveti geri alır: kayıt silinir, kullanıcı hakkı boşalır. Kişinin başka işletmelerdeki hesabı etkilenmez. */
export async function cancelInvite(a: Actor, id: string) {
  await withPlatform(async (t) => {
    const m = await one(t, a.tenantId, id); if (m.last_login_at) throw new AppError('Davet kabul edilmiş. Erişimi kapatmak için "İşletmeden çıkar" kullanın.');
    if (m.user_id === a.userId) throw new AppError('Kendi hesabınızı silemezsiniz.');
    await t.q('delete from tenant_memberships where id=$1', [id]); await endSessions(t, m.user_id, a.tenantId);
    await t.q(`update auth_tokens set used_at=now() where subject='user' and subject_id=$1 and used_at is null and not exists (select 1 from tenant_memberships where user_id=$1)`, [m.user_id]);
    await L(t, a, 'personel.davet_iptal', { kisi: m.name, eposta: m.email });
  });
}
/** İşletmeden çıkarır: giriş kapanır, oturumlar düşer, geçmiş işlemlerde adı kalır. Kişisel hesap ve başka işletmelerdeki yetkileri etkilenmez. */
export async function removeStaff(a: Actor, id: string) {
  await withPlatform(async (t) => {
    await t.q('select pg_advisory_xact_lock(hashtext($1))', ['personel:' + a.tenantId]);
    const m = await one(t, a.tenantId, id); if (m.user_id === a.userId) throw new AppError('Kendinizi işletmeden çıkaramazsınız.');
    if (m.role_key === 'sahip' && a.role !== 'sahip') throw new AppError('İşletme sahibini yalnızca işletme sahibi çıkarabilir.');
    if (m.removed_at) return; await keepOwner(t, a.tenantId, m);
    await t.q('update tenant_memberships set active=false, removed_at=now(), removed_by=$2 where id=$1', [id, a.name]); await endSessions(t, m.user_id, a.tenantId);
    await L(t, a, 'personel.cikarildi', { kisi: m.name });
  });
}

/** İşletmeye özel rol. Değişince o roldeki herkesin yetkisi aynı anda güncellenir. */
export async function saveCustomRole(a: Actor, i: { id?: string | null; name: string; perms: string[] }) {
  const name = clean(i.name, 40); if (name.length < 2) throw new AppError('Rol adını yazın.');
  return withPlatform(async (t) => {
    const known = new Set((await t.q('select key from permissions')).map((x) => x.key as string)), perms = [...new Set(i.perms)].filter((p) => known.has(p));
    if (!perms.length) throw new AppError('En az bir yetki seçin.'); canGrant(a, perms, 'ozel');
    const key = (v: string) => v.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
    const dup = (await t.q('select id, name from tenant_custom_roles where tenant_id=$1', [a.tenantId])).some((r) => r.id !== i.id && key(r.name) === key(name));
    if (dup || ['sahip', 'işletme sahibi'].includes(key(name))) throw new AppError('Bu adda bir rol var. Başka bir ad seçin.');
    let id = i.id ?? null;
    if (id) { if (!(await t.one('update tenant_custom_roles set name=$3, perms=$4, updated_at=now() where id=$1 and tenant_id=$2 returning id', [id, a.tenantId, name, perms]))) throw new AppError('Rol bulunamadı.');
      const ms = await t.q(`update tenant_memberships set perm_overrides=$3 where tenant_id=$1 and custom_role_id=$2 and role_key='ozel' returning user_id`, [a.tenantId, id, JSON.stringify({ add: perms })]);
      for (const m of ms) await endSessions(t, m.user_id, a.tenantId);
    } else id = (await t.one('insert into tenant_custom_roles(tenant_id,name,perms) values ($1,$2,$3) returning id', [a.tenantId, name, perms]))!.id;
    await L(t, a, i.id ? 'rol.guncellendi' : 'rol.olusturuldu', { rol: name, yetki: perms.length }); return id as string;
  });
}
export async function deleteCustomRole(a: Actor, id: string) {
  await withPlatform(async (t) => {
    const r = await t.one('select name from tenant_custom_roles where id=$1 and tenant_id=$2', [id, a.tenantId]); if (!r) throw new AppError('Rol bulunamadı.');
    const n = (await t.one<{ n: number }>('select count(*)::int n from tenant_memberships where tenant_id=$1 and custom_role_id=$2 and removed_at is null', [a.tenantId, id]))!.n;
    if (n) throw new AppError(`Bu rolde ${n} kişi var. Önce onlara başka bir görev verin.`);
    await t.q('update tenant_memberships set custom_role_id=null where tenant_id=$1 and custom_role_id=$2', [a.tenantId, id]);
    await t.q('delete from tenant_custom_roles where id=$1', [id]); await L(t, a, 'rol.silindi', { rol: r.name });
  });
}

/** Personel listesi ve özet. İşletme kendi kayıtlarını yalnızca kendi RLS kapsamında görür. */
export async function staffView(t: Tx, ent: Ent) {
  const rows = await t.q(`select m.id, m.user_id, m.role_key, m.branch_id, m.station_id, m.active, m.perm_overrides, m.phone, m.title, m.custom_role_id, m.invited_at, m.removed_at, m.removed_by, m.created_at, u.name, u.email, u.last_login_at, u.totp_enabled,
      case when m.role_key='ozel' then cr.name else r.name end as role, b.name as branch,
      (select array_agg(key order by key) from permissions where member_can(m.role_key,m.perm_overrides,key)) as perms
    from tenant_memberships m join users u on u.id=m.user_id join roles r on r.key=m.role_key left join branches b on b.id=m.branch_id left join tenant_custom_roles cr on cr.id=m.custom_role_id
    order by (m.removed_at is not null), m.active desc, r.position, u.name`);
  const list = (rows as Record<string, any>[]).map((r) => ({ ...r, status: statusOf(r as any) }) as Record<string, any> & { status: StaffStatus });
  const used = list.filter((r) => r.active).length, limit = ent.kullanici ?? -1;
  return { list, sum: { limit, used, left: limit === -1 ? null : Math.max(0, limit - used), over: limit !== -1 && used > limit, aktif: list.filter((r) => r.status === 'aktif').length, davet: list.filter((r) => r.status === 'davet').length, pasif: list.filter((r) => r.status === 'pasif').length, cikan: list.filter((r) => r.status === 'cikarildi').length } };
}

/** İşlem kaydının okunur adı. Bilinmeyen kayıtlar konu adıyla gösterilir. */
const ACTION: Record<string, string> = {
  giris: 'Panele giriş yaptı', olusturuldu: 'İşletme hesabı oluşturuldu', basvuru: 'Mağaza başvurusu yapıldı', 'isletme.olusturuldu': 'İşletme hesabı oluşturuldu', 'isletme.onaylandi': 'Başvuru onaylandı', 'isletme.acildi': 'Mağaza yeniden açıldı', 'isletme.durduruldu': 'Mağaza durduruldu', onaylandi: 'Başvuru onaylandı', 'isletme.duzenlendi': 'İşletme bilgileri platform tarafından düzenlendi', 'rapor.indirildi': 'Rapor indirdi', 'abonelik.durduruldu': 'Abonelik durduruldu', 'abonelik.odeme': 'Abonelik ödemesi kaydedildi', 'urun.kaydedildi': 'Ürün kaydetti', 'stok.giris': 'Stok girişi yaptı', 'stok.cikis': 'Stok çıkışı yaptı', 'transfer.olusturuldu': 'Depolar arası aktarım başlattı', 'personel.eklendi': 'Personel ekledi', 'personel.guncellendi': 'Personel bilgisini güncelledi', 'personel.yetki': 'Personel yetkisini değiştirdi', 'personel.sube': 'Şube atamasını değiştirdi', 'personel.davet': 'Daveti yeniden gönderdi', 'personel.davet_iptal': 'Daveti iptal etti', 'personel.cikarildi': 'Personeli işletmeden çıkardı',
  'rol.olusturuldu': 'Özel rol oluşturdu', 'rol.guncellendi': 'Özel rolü değiştirdi', 'rol.silindi': 'Özel rolü sildi',
  'siparis.durum': 'Sipariş durumunu değiştirdi', siparis: 'Sipariş oluşturdu', 'urun.silindi': 'Ürün sildi', 'fiyat.degisti': 'Ürün fiyatını değiştirdi', 'fiyat.toplu': 'Toplu fiyat değişikliği yaptı', 'stok.duzeltme': 'Stok düzeltmesi yaptı',
  'tahsilat.acildi': 'Tahsilat kaydı oluşturdu', 'tahsilat.iptal': 'Tahsilatı iptal etti', 'odeme.alindi': 'Ödeme kaydetti', 'iade.yapildi': 'İade yaptı', 'iade.sonuc': 'İade sonucunu kaydetti', 'tedarikci.odeme': 'Tedarikçiye ödeme kaydetti',
  'fatura.onaylandi': 'Alış faturasını onayladı', 'fatura.kaydedildi': 'Alış faturası kaydetti', 'satinalma.olusturuldu': 'Satın alma oluşturdu', 'satinalma.durum': 'Satın alma durumunu değiştirdi', 'malkabul.sayildi': 'Mal kabul sayımı yaptı',
  'depo.kaydedildi': 'Depo kaydetti', 'ayar.guncellendi': 'İşletme ayarlarını değiştirdi', 'veri.indirildi': 'Tüm verileri indirdi', 'alanadi.eklendi': 'Alan adı ekledi', 'alanadi.dogrulandi': 'Alan adını doğruladı', 'alanadi.kaldirildi': 'Alan adını kaldırdı', 'destek.acildi': 'Destek talebi açtı', 'destek.kapatildi': 'Destek talebini kapattı', 'destek.yeniden_acildi': 'Destek talebini yeniden açtı', 'marka.guncellendi': 'Marka ve görünümü değiştirdi', 'sube.kaydedildi': 'Şube kaydetti', 'odeme.yontemler': 'Ödeme yöntemlerini değiştirdi', 'kupon.olusturuldu': 'Kupon oluşturdu', 'adisyon.kapandi': 'Masa hesabını kapattı',
};
const TOPIC: Record<string, string> = { isletme: 'İşletme', basvuru: 'İşletme', olusturuldu: 'İşletme', onaylandi: 'İşletme', rapor: 'Raporlar', abonelik: 'Abonelik', personel: 'Personel', rol: 'Roller', siparis: 'Sipariş', urun: 'Ürün', fiyat: 'Fiyat', stok: 'Stok', depo: 'Depo', tahsilat: 'Tahsilat', odeme: 'Ödeme', iade: 'İade', tedarikci: 'Tedarik', fatura: 'Tedarik', satinalma: 'Tedarik', malkabul: 'Tedarik', finans: 'Finans', ayar: 'Ayarlar', alanadi: 'Ayarlar', veri: 'Ayarlar', destek: 'Destek', marka: 'Marka', sube: 'Şube', kupon: 'Kampanya', kampanya: 'Kampanya', adisyon: 'Masa', giris: 'Giriş' };
export const actionLabel = (a: string) => ACTION[a] ?? (a.includes('.') ? `${TOPIC[a.split('.')[0]] ?? 'İşlem'}: ${a.split('.').slice(1).join(' ').replace(/_/g, ' ')}` : `Kayıt: ${a.replace(/_/g, ' ')}`);
export const topicOf = (a: string) => TOPIC[a.split('.')[0]] ?? 'Diğer';
export const TOPICS = [...new Set(Object.values(TOPIC))];

/** İşlem geçmişi: kişiye, konuya ve tarihe göre süzülür. Kayıtlar yalnızca eklenebilir; kimse değiştiremez veya silemez. */
export async function activity(t: Tx, q: { user?: string | null; topic?: string | null; from?: string | null; to?: string | null; page?: number }) {
  const prefixes = q.topic ? Object.entries(TOPIC).filter(([, v]) => v === q.topic).map(([k]) => k) : null, size = 50, page = Math.max(1, q.page ?? 1);
  const rows = await t.q(`select id, user_id, actor, action, detail, created_at from activity_logs
    where ($1::uuid is null or user_id=$1) and ($2::text[] is null or split_part(action,'.',1) = any($2)) and ($3::date is null or created_at >= $3::date) and ($4::date is null or created_at < $4::date + 1)
    order by id desc limit $5 offset $6`, [q.user ?? null, prefixes, q.from || null, q.to || null, size + 1, (page - 1) * size]);
  return { rows: (rows as Record<string, any>[]).slice(0, size).map((r) => ({ ...r, label: actionLabel(r.action), topic: topicOf(r.action) }) as Record<string, any> & { label: string; topic: string }), more: rows.length > size, page };
}
