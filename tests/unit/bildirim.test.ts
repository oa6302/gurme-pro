// Bildirim merkezi: kategori bazlı kişisel tercih uygulanır, zorunlu kategori kapatılamaz, panel bildirimi her zaman oluşur; okuma kişiye özeldir.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform, withTenant } from '@/server/db';
import { CATS, catOf, emitBusiness, mutedFor } from '@/server/notify';
import { registerProvider } from '@/server/channels';
import { shop, uid, type Shop } from './helpers';

let S: Shop;
const T = (fn: (t: any) => Promise<any>): Promise<any> => withTenant(S.id, fn);
const deliveries = (key: string) => withPlatform((t) => t.q(`select d.channel, d.status from notification_deliveries d join notifications n on n.id=d.notification_id where n.event_key=$1 and n.user_id=$2`, [key, S.owner]));
beforeAll(async () => { S = await shop('Bildirim tercihleri'); });
afterAll(async () => { registerProvider('email', null); await closeDb(); });

describe('Bildirim tercihleri', () => {
  it('her tür bir kategoriye düşer; ödeme ve sistem zorunludur', () => {
    for (const k of ['yeni_siparis', 'odeme', 'stok', 'tedarik_odeme', 'talep', 'kampanya', 'gunluk_rapor', 'guvenlik']) expect(CATS.some((c) => c.types.includes(k))).toBe(true);
    expect(catOf('guvenlik').zorunlu).toBe(true); expect(catOf('odeme').zorunlu).toBe(true); expect(catOf('stok').zorunlu).toBeFalsy();
    const n = { kapat: { stok: ['email'], sistem: ['email', 'push'], odeme: ['push'] } };
    expect(mutedFor(n, 'stok', 'email')).toBe(true); expect(mutedFor(n, 'stok', 'push')).toBe(false); expect(mutedFor(n, 'guvenlik', 'email')).toBe(false); expect(mutedFor(n, 'odeme', 'push')).toBe(false); expect(mutedFor(null, 'stok', 'email')).toBe(false);
  });
  it('kapatılan kategoride e-posta kuyruğa girmez ama panel bildirimi oluşur; zorunlu kategoride e-posta yine gider', async () => {
    registerProvider('email', { name: 'deneme', send: async () => ({ ref: 'x' }) } as any);
    await T((t) => t.q(`update tenant_memberships set notify=$2 where user_id=$1`, [S.owner, JSON.stringify({ eposta: true, push: true, kapat: { stok: ['email'] } })]));
    const k1 = `stok-${uid()}`, k2 = `abonelik-${uid()}`;
    await T((t) => emitBusiness(t, S.id, { type: 'stok', key: k1, title: 'Kaşar azaldı', body: 'Stok kritik.', link: '/panel/depo' }));
    await T((t) => emitBusiness(t, S.id, { type: 'abonelik', key: k2, title: 'Abonelik', body: 'Hatırlatma.', link: '/panel/abonelik' }));
    expect(await T((t) => t.one(`select 1 from notifications where event_key=$1 and user_id=$2`, [k1, S.owner]))).toBeTruthy();
    expect((await deliveries(k1)).filter((d) => d.channel === 'email')).toEqual([]); expect((await deliveries(k2)).filter((d) => d.channel === 'email')).toHaveLength(1);
  });
});
