// Kullanım: npm run admin:create -- eposta@alan.com "Ad Soyad"   (şifre ADMIN_PASSWORD ortam değişkeninden okunur)
import './_env';
import { closeDb, withPlatform } from '../src/server/db';
import { assertPassword, hashPassword } from '../src/server/crypto';
const [email, name] = process.argv.slice(2), pw = process.env.ADMIN_PASSWORD ?? '';
if (!email || !name || !pw) { console.error('Kullanım: ADMIN_PASSWORD=... npm run admin:create -- eposta "Ad Soyad"'); process.exit(1); }
assertPassword(pw); const hash = await hashPassword(pw);
await withPlatform((t) => t.q(`insert into users(email,name,password_hash,is_platform_admin) values ($1,$2,$3,true)`, [email.toLowerCase(), name, hash]));
console.log('Platform yöneticisi oluşturuldu:', email); await closeDb();
