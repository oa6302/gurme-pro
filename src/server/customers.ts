import { AppError, type Tx } from './db';
import { assertPassword, hashPassword, newToken, sha, verifyPassword } from './crypto';
import { normPhone } from './orders';
import { setMarketing } from './notify';

export async function registerCustomer(t: Tx, tenantId: string, i: { name: string; email: string; phone: string; password: string; marketing: boolean }) {
  const email = i.email.trim().toLowerCase(), phone = normPhone(i.phone);
  if (i.name.trim().length < 3) throw new AppError('Adınızı ve soyadınızı yazın.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Geçerli bir e-posta adresi yazın.');
  if (!phone) throw new AppError('Telefon numarasını kontrol edin. Örnek: 0532 123 45 67');
  assertPassword(i.password);
  const r = await t.one<{ id: string }>(`insert into customers(tenant_id,name,email,phone,password_hash) values ($1,$2,$3,$4,$5) on conflict (tenant_id,email) where password_hash is not null do nothing returning id`, [tenantId, i.name.trim(), email, phone, await hashPassword(i.password)]);
  if (!r) throw new AppError('Bu e-posta ile bir hesap var. Giriş yapmayı deneyin.');
  await setMarketing(t, tenantId, r.id, i.marketing, 'üyelik formu');
  return openCustomerSession(t, tenantId, r.id);
}
export async function loginCustomer(t: Tx, tenantId: string, email: string, password: string) {
  const c = await t.one('select id, password_hash from customers where email=$1 and password_hash is not null', [email.trim().toLowerCase()]);
  if (!(await verifyPassword(password, c?.password_hash))) throw new AppError('E-posta veya şifre hatalı.');
  return openCustomerSession(t, tenantId, c!.id);
}
export async function openCustomerSession(t: Tx, tenantId: string, customerId: string) {
  const token = newToken();
  await t.q(`insert into customer_sessions(token_hash,tenant_id,customer_id,expires_at) values ($1,$2,$3, now() + interval '60 days')`, [sha(token), tenantId, customerId]);
  return token;
}
export const customerByToken = (t: Tx, token: string | undefined) => token
  ? t.one('select c.id, c.name, c.email, c.phone, c.marketing_ok, c.notify from customer_sessions s join customers c on c.tenant_id=s.tenant_id and c.id=s.customer_id where s.token_hash=$1 and s.expires_at > now() and c.anonymized_at is null', [sha(token)])
  : Promise.resolve(undefined);

export async function exportCustomer(t: Tx, id: string) {
  return {
    olusturma: new Date().toISOString(), musteri: await t.one('select name, email, phone, marketing_ok, created_at from customers where id=$1', [id]),
    adresler: await t.q('select title, line, note from customer_addresses where customer_id=$1', [id]),
    siparisler: await t.q(`select o.order_no, o.status, o.delivery_date, o.slot_label, o.address, o.total, o.created_at, (select json_agg(json_build_object('urun',i.name,'miktar',coalesce(i.actual_qty,i.qty),'birim',i.unit,'tutar',i.line_total)) from order_items i where i.order_id=o.id) as urunler from orders o where customer_id=$1 order by created_at`, [id]),
  };
}
/** KVKK silme talebi: kişisel veriler kaldırılır; mali kayıt için sipariş tutarları kimliksiz olarak kalır. */
export async function anonymizeCustomer(t: Tx, id: string) {
  if (await t.one(`select 1 from orders where customer_id=$1 and status not in ('tamamlandi','iptal')`, [id])) throw new AppError('Devam eden siparişiniz var. Sipariş tamamlandıktan sonra hesabınızı silebilirsiniz.');
  await t.q(`update customers set name='Silinmiş müşteri', email='', phone='', password_hash=null, marketing_ok=false, anonymized_at=now() where id=$1`, [id]);
  await t.q('delete from customer_addresses where customer_id=$1', [id]);
  await t.q('delete from push_subscriptions where customer_id=$1 or order_id in (select id from orders where customer_id=$1)', [id]);
  await t.q('delete from back_in_stock_requests where customer_id=$1', [id]);
  await t.q('delete from customer_sessions where customer_id=$1', [id]);
  await t.q(`delete from notifications where customer_id=$1 or order_id in (select id from orders where customer_id=$1)`, [id]);
  await t.q(`update orders set contact_name='Silinmiş müşteri', contact_phone='', contact_email='', address='', address_note='', note='', lat=null, lng=null where customer_id=$1`, [id]);
  // Yorumun puanı kalır, kişiyle bağı kopar. Kupon sınırı kaydındaki telefon takma değere döner.
  const os = (await t.q('select id from orders where customer_id=$1', [id])).map((o) => o.id);
  await t.q(`update store_reviews set author='Eski müşteri' where order_id=any($1::uuid[])`, [os]); await t.q(`update product_reviews set author='Eski müşteri', customer_id=null where order_id=any($1::uuid[])`, [os]);
  await t.q(`update coupon_usages set customer_key='silindi:'||order_id where order_id=any($1::uuid[])`, [os]); await t.q(`update campaign_usage_logs set customer_key='silindi:'||order_id where order_id=any($1::uuid[])`, [os]);
  await t.q(`update return_requests set body='[silindi]', media_id=null where order_id=any($1::uuid[])`, [os]); await t.q(`update recurring_orders set status='iptal', address='', address_note='' where customer_id=$1`, [id]);
  await t.q(`update whatsapp_messages set body='[silindi]' where conversation_id in (select id from whatsapp_conversations where customer_id=$1)`, [id]); await t.q(`update whatsapp_conversations set name='' where customer_id=$1`, [id]);
}
