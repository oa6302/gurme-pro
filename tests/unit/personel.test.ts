// Personel ve yetki: davet, limit, yetki yükseltme engeli, özel rol, sahip koruması, oturum kapatma, çıkarma, işletmeler arası ayrım, işlem geçmişi.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { entitlements } from '@/server/tenants';
import * as S from '@/server/staff';
import { sha } from '@/server/crypto';
import { shop, uid, type Shop } from './helpers';

let A: Shop, B: Shop, owner: S.Actor;
const P = withPlatform;
const perms = (role: string) => P(async (t) => new Set((await t.q('select permission_key as k from role_permissions where role_key=$1', [role])).map((x) => x.k as string)));
const actor = async (s: Shop, userId: string, role: string, name = 'Test Kişi'): Promise<S.Actor> => ({ tenantId: s.id, userId, name, role, perms: await perms(role), ent: await withTenant(s.id, (t) => entitlements(t, s.id)) });
const row = (id: string) => P((t) => t.one('select m.*, u.last_login_at, u.email from tenant_memberships m join users u on u.id=m.user_id where m.id=$1', [id]));
const can = (id: string, p: string) => P(async (t) => !!(await t.one('select member_can(role_key, perm_overrides, $2) as ok from tenant_memberships where id=$1', [id, p]))!.ok);
const session = async (userId: string, tenantId: string | null) => { const h = sha(`s-${uid()}`); await P((t) => t.q(`insert into sessions(token_hash,user_id,tenant_id,mfa_ok,expires_at) values ($1,$2,$3,true,now()+interval '1 day')`, [h, userId, tenantId])); return h; };
const alive = (h: string) => P(async (t) => !!(await t.one('select 1 from sessions where token_hash=$1', [h])));
const add = (a: S.Actor, role = 'siparis_personeli', extra: Partial<S.StaffInput> = {}) => S.addStaff(a, { name: 'Ayşe Yılmaz', email: `p-${uid()}@deneme.local`, role, ...extra });

beforeAll(async () => { A = await shop('Personel A', 'kurumsal'); B = await shop('Personel B', 'baslangic'); owner = await actor(A, A.owner, 'sahip', 'A Sahibi'); });
afterAll(async () => { await closeDb(); });

describe('Personel ve yetki yönetimi', () => {
  it('yeni kişi davetle eklenir: bir saatlik tek kullanımlık bağlantı, telefon biçimi, davet durumu', async () => {
    const r = await add(owner, 'siparis_personeli', { phone: '0532 123 45 67', title: 'Kasa' }); expect(r.fresh).toBe(true); expect(r.link).toMatch(/^\/giris\/yenile\?t=/);
    const m = await row(r.id); expect(m!.phone).toBe('+905321234567'); expect(m!.title).toBe('Kasa'); expect(S.statusOf(m as any)).toBe('davet');
    await expect(add(owner, 'siparis_personeli', { email: m!.email })).rejects.toThrow(/zaten personel/);
    await expect(add(owner, 'siparis_personeli', { phone: '12' })).rejects.toThrow(/Telefon/);
  });
  it('kullanıcı hakkı: davet bekleyenler sayılır, dolunca yeni davet ve yeniden açma engellenir; eşzamanlı eklemede aşılmaz', async () => {
    const b = await actor(B, B.owner, 'sahip'); const limit = b.ent.kullanici; expect(limit).toBeGreaterThan(0);
    const used = await withTenant(B.id, async (t) => (await S.staffView(t, b.ent)).sum.used);
    const results = await Promise.allSettled(Array.from({ length: limit - used + 2 }, () => add(b)));
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(limit - used); expect(results.filter((x) => x.status === 'rejected').every((x) => /kullanıcı/i.test(String((x as PromiseRejectedResult).reason)))).toBe(true);
    const v = await withTenant(B.id, (t) => S.staffView(t, b.ent)); expect(v.sum.used).toBe(limit); expect(v.sum.left).toBe(0);
    const someone = v.list.find((x) => x.role_key !== 'sahip')!; await S.updateStaff(b, someone.id, { role: someone.role_key, active: false });
    await add(b); await expect(S.updateStaff(b, someone.id, { role: someone.role_key, active: true })).rejects.toThrow(/kullanıcı/i);
  });
  it('yetki yükseltme yok: yönetici sahip veya abonelik veremez, kendinde olmayan yetkiyi veremez, kendi yetkisini değiştiremez', async () => {
    const y = await add(owner, 'yonetici'), ya = await actor(A, (await row(y.id))!.user_id, 'yonetici', 'Yönetici');
    await expect(add(ya, 'sahip')).rejects.toThrow(/sahibi yetkisini yalnızca/);
    const k = await add(ya, 'siparis_personeli'); await expect(S.updateStaff(ya, k.id, { role: 'siparis_personeli', perms: ['siparis', 'abonelik'] })).rejects.toThrow(/Abonelik/);
    const lim = { ...ya, perms: new Set(['personel', 'siparis']) }; await expect(S.updateStaff(lim, k.id, { role: 'siparis_personeli', perms: ['siparis', 'finans'] })).rejects.toThrow(/Kendinizde olmayan/);
    await expect(S.updateStaff(ya, y.id, { role: 'sahip' })).rejects.toThrow(/Kendi görevinizi/);
    const sid = (await withTenant(A.id, (t) => t.one(`select id from tenant_memberships where role_key='sahip' limit 1`)))!.id; await expect(S.updateStaff(ya, sid, { role: 'yonetici' })).rejects.toThrow(/yalnızca işletme sahibi/);
    await expect(S.removeStaff(ya, sid)).rejects.toThrow(/yalnızca işletme sahibi/);
  });
  it('kişiye özel yetki: görevin yetkisi kaldırılır veya eklenir, sunucu da öyle uygular', async () => {
    const k = await add(owner, 'siparis_personeli'); expect(await can(k.id, 'musteri')).toBe(true); expect(await can(k.id, 'finans')).toBe(false);
    await S.updateStaff(owner, k.id, { role: 'siparis_personeli', perms: ['siparis', 'finans'] }); expect(await can(k.id, 'musteri')).toBe(false); expect(await can(k.id, 'finans')).toBe(true); expect(await can(k.id, 'siparis')).toBe(true);
  });
  it('özel rol: oluşturulur, atanır, değişince roldeki herkes güncellenir ve oturumları yenilenir; kullanımdayken silinmez', async () => {
    const id = await S.saveCustomRole(owner, { name: 'Hafta sonu kasası', perms: ['siparis', 'tahsilat', 'bilinmeyen'] });
    await expect(S.saveCustomRole(owner, { name: 'hafta sonu KASASI', perms: ['siparis'] })).rejects.toThrow(/Bu adda/); await expect(S.saveCustomRole(owner, { name: 'Boş', perms: [] })).rejects.toThrow(/En az bir/);
    const k = await add(owner, 'ozel', { customRoleId: id }); expect(await can(k.id, 'tahsilat')).toBe(true); expect(await can(k.id, 'urun')).toBe(false);
    const h = await session((await row(k.id))!.user_id, A.id);
    await S.saveCustomRole(owner, { id, name: 'Hafta sonu kasası', perms: ['siparis', 'urun'] }); expect(await can(k.id, 'tahsilat')).toBe(false); expect(await can(k.id, 'urun')).toBe(true); expect(await alive(h)).toBe(false);
    await expect(S.deleteCustomRole(owner, id)).rejects.toThrow(/1 kişi/); await S.updateStaff(owner, k.id, { role: 'siparis_personeli' }); await S.deleteCustomRole(owner, id);
    await expect(add(owner, 'ozel', { customRoleId: id })).rejects.toThrow(/Özel rol bulunamadı/);
  });
  it('şube: şube yöneticisi şubesiz olamaz; başka işletmenin şubesi atanamaz; şube değişince oturum kapanır', async () => {
    await expect(add(owner, 'sube_yoneticisi')).rejects.toThrow(/Şube yöneticisi için şube/); await expect(add(owner, 'siparis_personeli', { branch: B.branch })).rejects.toThrow(/Şube bulunamadı/);
    const k = await add(owner, 'sube_yoneticisi', { branch: A.branch }), h = await session((await row(k.id))!.user_id, A.id);
    await S.updateStaff(owner, k.id, { role: 'siparis_personeli', branch: null }); expect(await alive(h)).toBe(false);
  });
  it('pasif yapma ve çıkarma: o işletmedeki oturumlar kapanır, başka işletmedeki yetkisi ve oturumu sürer, kayıt silinmez', async () => {
    const k = await add(owner, 'siparis_personeli'), u = (await row(k.id))!.user_id;
    await P((t) => t.q(`insert into tenant_memberships(tenant_id,user_id,role_key) values ($1,$2,'siparis_personeli')`, [B.id, u]));
    const ha = await session(u, A.id), hb = await session(u, B.id);
    await S.updateStaff(owner, k.id, { role: 'siparis_personeli', active: false }); expect(await alive(ha)).toBe(false); expect(await alive(hb)).toBe(true);
    await S.updateStaff(owner, k.id, { role: 'siparis_personeli', active: true }); await P((t) => t.q('update users set last_login_at=now() where id=$1', [u]));
    await expect(S.cancelInvite(owner, k.id)).rejects.toThrow(/kabul edilmiş/);
    await S.removeStaff(owner, k.id); const m = (await row(k.id))!; expect(m.removed_at).toBeTruthy(); expect(m.active).toBe(false); expect(S.statusOf(m as any)).toBe('cikarildi');
    expect(await P(async (t) => (await t.one('select active from tenant_memberships where tenant_id=$1 and user_id=$2', [B.id, u]))!.active)).toBe(true); expect(await alive(hb)).toBe(true);
    await expect(S.updateStaff(owner, k.id, { role: 'siparis_personeli', active: true })).rejects.toThrow(/çıkarılmış/);
    const again = await S.addStaff(owner, { name: 'Ayşe Yılmaz', email: m.email, role: 'kasiyer' }); expect(again.id).toBe(k.id); expect(again.fresh).toBe(false); expect((await row(k.id))!.removed_at).toBeNull();
  });
  it('davet iptali: kabul edilmemiş davet silinir ve hak boşalır', async () => {
    const k = await add(owner, 'siparis_personeli'); await S.cancelInvite(owner, k.id); expect(await row(k.id)).toBeFalsy();
  });
  it('son aktif işletme sahibi kapatılamaz, çıkarılamaz, görevi düşürülemez; ikinci sahip varsa olur', async () => {
    const sid = (await withTenant(A.id, (t) => t.one(`select id from tenant_memberships where role_key='sahip' and user_id=$1`, [A.owner])))!.id;
    const s2 = await add(owner, 'sahip'), s2a = await actor(A, (await row(s2.id))!.user_id, 'sahip', 'İkinci sahip');
    await S.updateStaff(owner, s2.id, { role: 'sahip', active: false });
    await expect(S.updateStaff(s2a, sid, { role: 'sahip', active: false })).rejects.toThrow(/tek aktif sahibi/); await expect(S.removeStaff(s2a, sid)).rejects.toThrow(/tek aktif sahibi/); await expect(S.updateStaff(s2a, sid, { role: 'yonetici' })).rejects.toThrow(/tek aktif sahibi/);
    await expect(S.removeStaff(owner, sid)).rejects.toThrow(/Kendinizi/);
  });
  it('işletmeler birbirinin personelini ve rollerini göremez, değiştiremez', async () => {
    const k = await add(owner, 'siparis_personeli'), b = await actor(B, B.owner, 'sahip');
    const vb = await withTenant(B.id, (t) => S.staffView(t, b.ent)); expect(vb.list.map((x) => x.id)).not.toContain(k.id);
    await expect(S.updateStaff(b, k.id, { role: 'yonetici' })).rejects.toThrow(/bulunamadı/); await expect(S.removeStaff(b, k.id)).rejects.toThrow(/bulunamadı/);
    expect(await withTenant(B.id, (t) => t.q('select * from tenant_custom_roles'))).toEqual([]);
  });
  it('işlem geçmişi: okunur adlar, kişi ve konu süzgeci; işletme kaydı değiştiremez ve silemez', async () => {
    const all = await withTenant(A.id, (t) => S.activity(t, {})); expect(all.rows.some((r) => r.label === 'Personel ekledi')).toBe(true); expect(all.rows.some((r) => r.label === 'Özel rol oluşturdu')).toBe(true);
    const mine = await withTenant(A.id, (t) => S.activity(t, { user: A.owner, topic: 'Roller' })); expect(mine.rows.length).toBeGreaterThan(0); expect(mine.rows.every((r) => r.user_id === A.owner && r.topic === 'Roller')).toBe(true);
    expect((await withTenant(B.id, (t) => S.activity(t, {}))).rows.every((r) => r.actor !== 'A Sahibi')).toBe(true);
    await expect(withTenant(A.id, (t) => t.q('delete from activity_logs'))).rejects.toThrow(/permission denied/); await expect(withTenant(A.id, (t) => t.q(`update activity_logs set actor='x'`))).rejects.toThrow(/permission denied/);
    expect(S.actionLabel('stok.duzeltme')).toBe('Stok düzeltmesi yaptı'); expect(S.actionLabel('ozel.bir_sey')).toBe('İşlem: bir sey');
  });
});
