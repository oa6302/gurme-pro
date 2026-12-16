import { withPlatform } from './db';
import { assertPassword, hashPassword } from './crypto';
/** İlk platform yöneticisi: ADMIN_EMAIL ve ADMIN_PASSWORD tanımlıysa ve hiç yönetici yoksa bir kez oluşturulur. Sonra bu iki değişken silinmelidir. */
export async function firstAdmin() {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase(), pw = process.env.ADMIN_PASSWORD ?? ''; if (!email || !pw) return;
  if (await withPlatform((t) => t.one('select 1 from users where is_platform_admin'))) return; assertPassword(pw); const h = await hashPassword(pw); await withPlatform((t) => t.q('insert into users(email,name,password_hash,is_platform_admin) values ($1,$2,$3,true) on conflict (email) do nothing', [email, 'Platform Yöneticisi', h])); console.log('[kurulum] Platform yöneticisi oluşturuldu:', email);
}
