// Ortam değişkeni girmeden ilk kurulum: tek kullanımlık kodu bilen kişi platform yöneticisini ve kendi mağazasını oluşturur.
// Kodun kendisi hiçbir yerde tutulmaz, yalnız özeti durur. Yönetici oluştuğu anda veya süre dolunca sayfa kapanır.
import { AppError, withPlatform } from './db';
import { assertPassword, hashPassword, newToken, safeEqual, sha, verifyPassword } from './crypto';
import type { SectorPick } from './sectors';
import { createTenant, log } from './tenants';
const KOD = { ozet: 'dc9c91698cc811e8e4720c19a8c62afbf9f5ae8f414caef33b89aae9ceda4ab3', son: '2026-12-31T23:59:59+03:00' };
const ozet = () => process.env.KURULUM_KODU ? sha(process.env.KURULUM_KODU) : KOD.ozet;
export const setupOpen = async () => (!!process.env.KURULUM_KODU || Date.now() < Date.parse(KOD.son)) && !(await withPlatform((t) => t.one('select 1 from users where is_platform_admin limit 1')));
export interface Setup { code: string; name: string; email: string; password: string; shop: string; phone: string; sectors: SectorPick[] }
export async function firstSetup(i: Setup) {
  if (!(await setupOpen())) throw new AppError('Kurulum daha önce tamamlanmış. Giriş sayfasını kullanın.');
  if (!safeEqual(sha(i.code.trim()), ozet())) throw new AppError('Kurulum kodu hatalı. Size verilen bağlantıyı yeniden açın.');
  const email = i.email.trim().toLowerCase(), actor = { name: i.name.trim() || 'Platform yöneticisi' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Geçerli bir e-posta adresi yazın.');
  if (i.shop.trim().length === 1) throw new AppError('İşletme adını yazın.');
  assertPassword(i.password); if (i.shop.trim() && !i.sectors.length) throw new AppError('Ne sattığınızı seçin. Birden çok seçebilirsiniz.');
  const had = await withPlatform((t) => t.one('select id, password_hash from users where email=$1', [email]));
  // Aynı e-postayla daha önce mağaza başvurusu yapılmışsa hesap ancak kendi şifresiyle yönetici yapılır.
  if (had && !(await verifyPassword(i.password, had.password_hash))) throw new AppError('Bu e-postayla zaten bir hesabınız var. Şifre alanına o hesabın şifresini yazın.');
  const hash = had ? '' : await hashPassword(i.password);
  const userId = await withPlatform(async (t) => {
    await t.q("select pg_advisory_xact_lock(hashtext('ilk-kurulum'))");
    if (await t.one('select 1 from users where is_platform_admin limit 1')) throw new AppError('Kurulum daha önce tamamlanmış. Giriş sayfasını kullanın.');
    const id = had ? had.id as string : (await t.one('insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [email, actor.name, hash]))!.id as string;
    await t.q('update users set is_platform_admin=true where id=$1', [id]); await log(t, null, { id, name: actor.name }, 'platform.kuruldu'); return id;
  });
  // Yöneticinin bekleyen başvurusu varsa açılır; yoksa ve işletme adı yazıldıysa mağazası kurulur.
  let shops = await withPlatform((t) => t.q(`update tenants set status='active', approved_at=coalesce(approved_at,now()) where status='pending' and id in (select tenant_id from tenant_memberships where user_id=$1 and role_key='sahip') returning id`, [userId])) as { id: string }[];
  if (!shops.length && i.shop.trim()) {
    const open = (slug?: string) => createTenant({ name: i.shop, slug, sectors: i.sectors, phone: i.phone, planKey: 'kurumsal', approve: true, owner: { name: actor.name, email }, actor: { id: userId, name: actor.name } });
    // Addan oluşan adres dolu veya çok kısaysa kurulum yarıda kalmasın.
    shops = [{ id: (await open().catch((e) => { if (e instanceof AppError) return open(`magaza-${newToken().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`); throw e; })).tenantId }];
  }
  // Platform sahibinin kendi mağazası deneme süresi bitince kapanmasın.
  for (const s of shops) await withPlatform((t) => t.q("update subscriptions set plan_id=(select id from subscription_plans where key='kurumsal'), status='active', current_end=now()+interval '10 years' where tenant_id=$1", [s.id]));
  return { userId, shop: shops.length > 0 };
}
