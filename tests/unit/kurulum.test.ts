import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, withPlatform } from '@/server/db';
import { firstSetup, setupOpen, type Setup } from '@/server/first-setup';
import { createTenant } from '@/server/tenants';
import { uid } from './helpers';
const none = () => withPlatform((t) => t.q('update users set is_platform_admin=false'));
const form = (x: Partial<Setup> = {}): Setup => ({ code: 'deneme-kurulum-kodu', name: 'Ali Veli', email: `${uid()}@t.local`, password: 'uzun-bir-sifre-1', shop: `Kurulum ${uid()}`, phone: '', sectors: [{ key: 'kasap', subs: [] }, { key: 'doner', subs: [] }], ...x });
beforeAll(async () => { process.env.KURULUM_KODU = 'deneme-kurulum-kodu'; await none(); });
afterAll(async () => { await none(); await closeDb(); });
const shopsOf = (id: string) => withPlatform((t) => t.q('select n.slug, n.status, s.status as sub from tenants n join tenant_memberships m on m.tenant_id=n.id join subscriptions s on s.tenant_id=n.id where m.user_id=$1', [id]));
describe('İlk kurulum', () => {
  it('yanlış kodla hesap oluşmaz', async () => { const f = form({ code: 'x' }); await expect(firstSetup(f)).rejects.toThrow('kodu hatalı'); expect(await withPlatform((t) => t.one('select 1 from users where email=$1', [f.email]))).toBeFalsy(); });
  it('aynı anda iki kurulumdan yalnız biri olur, sonra sayfa kapanır', async () => {
    const r = await Promise.allSettled([firstSetup(form()), firstSetup(form())]), ok = r.filter((x) => x.status === 'fulfilled') as PromiseFulfilledResult<{ userId: string }>[];
    expect(ok).toHaveLength(1); expect(await setupOpen()).toBe(false); expect(await shopsOf(ok[0].value.userId)).toMatchObject([{ status: 'active', sub: 'active' }]); await expect(firstSetup(form())).rejects.toThrow('tamamlanmış');
  });
  it('kullanılamayan mağaza adında da tamamlanır', async () => { await none(); const r = await firstSetup(form({ shop: 'Panel' })); expect((await shopsOf(r.userId))[0].slug).toMatch(/^magaza-/); });
  it('bekleyen başvurusu olan kendi şifresiyle yönetici olur, mağazası açılır', async () => {
    await none(); const f = form(); await createTenant({ name: 'Bekleyen', slug: `bk-${uid()}`, approve: false, owner: { name: 'Ali Veli', email: f.email, password: f.password } });
    await expect(firstSetup({ ...f, password: 'baska-bir-sifre-2' })).rejects.toThrow('hesabın şifresini'); const r = await firstSetup(f), l = await shopsOf(r.userId); expect(l).toMatchObject([{ status: 'active', sub: 'active' }]); expect((await withPlatform((t) => t.one('select p.key from tenant_memberships m join subscriptions s on s.tenant_id=m.tenant_id join subscription_plans p on p.id=s.plan_id where m.user_id=$1', [r.userId])))!.key).toBe('kurumsal');
  });
});
