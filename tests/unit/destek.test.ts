// Destek merkezi: talep numarası, doğrulama, mükerrer gönderim, durum akışı, yeniden açma, dahili not gizliliği, işletmeler arası ayrım, bildirim, süre ölçümü.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { entitlements } from '@/server/tenants';
import * as S from '@/server/support';
import { shop, uid, type Shop } from './helpers';

let A: Shop, B: Shop, admin: { id: string; name: string };
const P = withPlatform, who = (s: Shop) => ({ id: s.owner, name: 'Sahip' });
const open = (s: Shop, i: Partial<Parameters<typeof S.openTicket>[4]> = {}) => withTenant(s.id, async (t) => S.openTicket(t, s.id, await entitlements(t, s.id), who(s), { subject: 'Mağazamı yayına alamıyorum', body: `Yayınla düğmesi pasif görünüyor ${uid()}`, category: 'magaza', ...i }));

beforeAll(async () => { A = await shop('Destek A', 'kurumsal'); B = await shop('Destek B', 'baslangic'); admin = { id: (await P((t) => t.one(`insert into users(email,name,password_hash,is_platform_admin) values ($1,'Destek Uzmanı','x',true) returning id`, [`${uid()}@t.local`])))!.id, name: 'Destek Uzmanı' }; });
afterAll(async () => { await closeDb(); });

describe('Destek merkezi', () => {
  it('talep numaralı açılır; boş, anlamsız ve kategorisiz talep reddedilir', async () => {
    const r = await open(A); expect(r.duplicate).toBe(false); expect(S.ticketNo(r.no!)).toMatch(/^D-\d{6}$/);
    const k = await withTenant(A.id, (t) => t.one('select status, category, priority, user_id from support_tickets where id=$1', [r.id])); expect(k).toMatchObject({ status: 'yeni', category: 'magaza', priority: 'normal', user_id: A.owner });
    await expect(open(A, { subject: '' })).rejects.toThrow(/konu/); await expect(open(A, { body: 'aaaaaaaaaaaaa' })).rejects.toThrow(/ayrıntılı/); await expect(open(A, { body: '!!!!!!!!!!!!!' })).rejects.toThrow(/ayrıntılı/); await expect(open(A, { category: 'yok' })).rejects.toThrow(/kategori/);
  });
  it('aynı içerik iki kez gönderilirse ikinci talep açılmaz', async () => {
    const body = `Ödeme ekranında hata alıyorum ${uid()}`, a = await open(A, { body }), b = await open(A, { body });
    expect(b.duplicate).toBe(true); expect(b.id).toBe(a.id); expect(Number((await withTenant(A.id, (t) => t.one('select count(*) n from support_messages where ticket_id=$1', [a.id])))!.n)).toBe(1);
  });
  it('yalnızca PNG, JPG, WebP veya PDF eklenebilir', async () => {
    const bad = { name: 'x.exe', size: 10, type: 'application/octet-stream', arrayBuffer: async () => new ArrayBuffer(10) };
    await expect(open(A, { file: bad })).rejects.toThrow(/PNG, JPG/);
    const pdf = Buffer.from('%PDF-1.4\n%test\n'), r = await open(A, { file: { name: 'ekran.pdf', size: pdf.length, type: 'application/pdf', arrayBuffer: async () => pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.length) } });
    expect((await withTenant(A.id, (t) => t.one('select m.media_id, md.private from support_messages m join media md on md.id=m.media_id where m.ticket_id=$1', [r.id])))!.private).toBe(true);
  });
  it('dahili not işletmeye görünmez ve bildirim göndermez; yanıt durumu değiştirir, ilk yanıt süresini yazar ve bildirim gönderir', async () => {
    const r = await open(A);
    await S.platformMessage(admin, r.id, { body: 'Ödeme sağlayıcı kaydını kontrol et', internal: true });
    expect(await withTenant(A.id, (t) => t.q('select body from support_messages where ticket_id=$1', [r.id]))).toHaveLength(1);
    let k = await P((t) => t.one('select status, first_response_at from support_tickets where id=$1', [r.id])); expect(k).toMatchObject({ status: 'yeni', first_response_at: null });
    expect(await P((t) => t.q(`select 1 from notifications where tenant_id=$1 and event_key like $2`, [A.id, `destek:${r.id}%`]))).toHaveLength(0);
    await S.platformMessage(admin, r.id, { body: 'Telefon numaranızı ekleyip yeniden deneyin.', internal: false });
    k = await P((t) => t.one('select status, first_response_at from support_tickets where id=$1', [r.id])); expect(k!.status).toBe('bilgi_bekleniyor'); expect(k!.first_response_at).not.toBeNull();
    expect((await P((t) => t.q(`select 1 from notifications where tenant_id=$1 and event_key like $2`, [A.id, `destek:${r.id}%`]))).length).toBeGreaterThan(0);
    const list = await withTenant(A.id, (t) => S.tenantTickets(t, 'bekleyen')); expect(list.rows.map((x) => x.id)).toContain(r.id); expect(list.rows.find((x) => x.id === r.id)!.last.platform).toBe(true);
  });
  it('işletme dahili not yazamaz, geçmiş mesajı değiştiremez veya silemez, önceliği kendisi değiştiremez', async () => {
    const r = await open(A);
    await expect(withTenant(A.id, (t) => t.q('insert into support_messages(tenant_id,ticket_id,author,body,internal,from_platform) values ($1,$2,$3,$4,true,true)', [A.id, r.id, 'X', 'sahte']))).rejects.toThrow();
    await expect(withTenant(A.id, (t) => t.q(`update support_messages set body='değişti' where ticket_id=$1`, [r.id]))).rejects.toThrow();
    await expect(withTenant(A.id, (t) => t.q('delete from support_messages where ticket_id=$1', [r.id]))).rejects.toThrow();
    await expect(withTenant(A.id, (t) => t.q(`update support_tickets set priority='acil' where id=$1`, [r.id]))).rejects.toThrow();
    await expect(withTenant(A.id, (t) => t.q('delete from support_tickets where id=$1', [r.id]))).rejects.toThrow();
  });
  it('çözümlenen ve kapatılan talep işletme yazınca yeniden açılır; kapatma kaydı tutulur', async () => {
    const r = await open(A); await S.platformMessage(admin, r.id, { body: 'Ayar düzeltildi.', internal: false, status: 'cozumlendi' });
    expect((await P((t) => t.one('select status, resolved_at from support_tickets where id=$1', [r.id])))!.resolved_at).not.toBeNull();
    const re = await withTenant(A.id, async (t) => S.tenantReply(t, A.id, await entitlements(t, A.id), who(A), r.id, 'Sorun yeniden başladı.', null)); expect(re.reopened).toBe(true);
    expect((await P((t) => t.one('select status, resolved_at from support_tickets where id=$1', [r.id])))).toMatchObject({ status: 'yanit_bekleniyor', resolved_at: null });
    await withTenant(A.id, (t) => S.tenantClose(t, A.id, who(A), r.id)); await expect(withTenant(A.id, (t) => S.tenantClose(t, A.id, who(A), r.id))).rejects.toThrow(/zaten/);
    expect(await P((t) => t.q(`select 1 from activity_logs where tenant_id=$1 and action in ('destek.yeniden_acildi','destek.kapatildi')`, [A.id]))).toHaveLength(2);
  });
  it('işletme başka işletmenin talebini göremez ve yazamaz', async () => {
    const r = await open(A);
    expect(await withTenant(B.id, (t) => t.one('select 1 from support_tickets where id=$1', [r.id]))).toBeFalsy();
    await expect(withTenant(B.id, async (t) => S.tenantReply(t, B.id, await entitlements(t, B.id), who(B), r.id, 'Merhaba dünya', null))).rejects.toThrow(/bulunamadı/);
    expect((await withTenant(B.id, (t) => S.tenantTickets(t, ''))).rows.some((x) => x.id === r.id)).toBe(false);
  });
  it('platform: atama, öncelik ve kategori değişir; numara ve işletme adıyla aranır; süre istatistiği gerçek kayıttan hesaplanır', async () => {
    const r = await open(A);
    expect(await S.platformUpdate(admin, r.id, { assign: 'ben', priority: 'acil', category: 'odeme', status: 'inceleniyor' })).toBe(true);
    expect(await P((t) => t.one('select assigned_to, assigned_name, priority, category, status from support_tickets where id=$1', [r.id]))).toMatchObject({ assigned_to: admin.id, priority: 'acil', category: 'odeme', status: 'inceleniyor' });
    expect(await S.platformUpdate(admin, r.id, { priority: 'acil' })).toBe(false);
    expect((await S.platformTickets({ search: S.ticketNo(r.no!) })).map((x) => x.id)).toEqual([r.id]);
    expect((await S.platformTickets({ search: 'destek a', mine: admin.id })).map((x) => x.id)).toContain(r.id);
    expect((await S.platformTickets({ status: 'acik', priority: 'acil' }))[0].id).toBe(r.id);
    const st = await S.supportStats(30); expect(st.sum.hepsi).toBeGreaterThan(0); expect(typeof st.sum.ilk_yanit_saat).toBe('number');
  });
});
