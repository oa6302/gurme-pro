import { saveSectors, sectorDefaults, type SectorPick } from './sectors';
import { AppError, isUuid, withPlatform, withTenant, type Tx } from './db';
import { hashPassword, assertPassword, newToken } from './crypto';
import { FEATURES, slugify } from '@/lib/domain';
import { DEFAULT_PAGES } from './content-defaults';
import { emitPlatform } from './notify';
import { DEFAULT_GROUPS } from './campaigns';

export const platformDomain = () => (process.env.PLATFORM_DOMAIN ?? '').trim().toLowerCase().replace(/^\.|\/.*$/g, '');
/** Mağazanın müşteriye verilecek adresi: alt alan adı varsa o, yoksa platform yolu. */
export const storeUrl = (slug: string) => (platformDomain() ? `https://${slug}.${platformDomain()}` : `${process.env.APP_URL ?? 'http://localhost:3000'}/magaza/${slug}`);
export const RESERVED = new Set(['www', 'api', 'panel', 'yonetim', 'admin', 'giris', 'magaza', 'medya', 'destek', 'gurmepro', 'gurme-pro', 'basvuru', 'uygulama', 'kurulum', 'mail', 'ftp', 'app', 'static', 'cdn', 'odeme']);
export type Ent = Record<string, number>;

export async function log(t: Tx, tenantId: string | null, actor: { id?: string | null; name: string }, action: string, detail: object = {}) {
  await t.q('insert into activity_logs(tenant_id,user_id,actor,action,detail) values ($1,$2,$3,$4,$5)', [tenantId, actor.id ?? null, actor.name, action, JSON.stringify(detail)]);
}

export async function entitlements(t: Tx, tenantId: string): Promise<Ent> {
  const rows = await t.q<{ key: string; value: number }>(
    `select f.key, coalesce(o.value, f.value) as value from subscriptions s join subscription_features f on f.plan_id = s.plan_id
     left join tenant_limit_overrides o on o.tenant_id = s.tenant_id and o.key = f.key where s.tenant_id = $1`, [tenantId]);
  const ent: Ent = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  // Satın alınan ek hizmetler paketin üzerine eklenir; süresi dolan kendiliğinden düşer.
  for (const a of await t.q<{ qty: number; grants: Ent }>(`select qty, grants from tenant_addons where tenant_id=$1 and status='aktif' and (ends_at is null or ends_at>now())`, [tenantId])) for (const [k, v] of Object.entries(a.grants)) if (ent[k] !== -1) ent[k] = FLAGS.has(k) ? 1 : (ent[k] ?? 0) + v * a.qty;
  return ent;
}
const FLAGS = new Set(FEATURES.filter((x) => x.kind === 'flag').map((x) => x.key));
export function needLimit(ent: Ent, key: string, current: number, what: string, adding = 1) {
  const max = ent[key] ?? 0;
  if (max !== -1 && current + adding > max) throw new AppError(`Paketinizin ${what} sınırı ${max}. Daha fazlası için paketinizi yükseltin.`);
}
export function needFeature(ent: Ent, key: string, what: string) {
  if (!ent[key]) throw new AppError(`${what} mevcut paketinizde yok. Abonelik sayfasından paketleri inceleyebilirsiniz.`);
}

export interface NewTenant { name: string; slug?: string; sector?: string; sectors?: SectorPick[]; phone?: string; planKey?: string; approve: boolean; /** Mağaza hemen herkese açılsın mı? Verilmezse taslak başlar; işletme önizleyip kendisi yayınlar. */ publish?: boolean; owner: { name: string; email: string; password?: string }; actor?: { id?: string; name: string } }

/** Yeni işletme: mağaza, şube, marka, içerik sayfaları, teslimat saatleri ve deneme aboneliği tek işlemde oluşur. */
export async function createTenant(i: NewTenant) {
  const name = i.name.trim(), email = i.owner.email.trim().toLowerCase();
  if (name.length < 2) throw new AppError('İşletme adını yazın.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError('Geçerli bir e-posta adresi yazın.');
  const slug = slugify(i.slug || name);
  if (slug.length < 3 || RESERVED.has(slug)) throw new AppError('Bu mağaza adresi kullanılamaz, başka bir adres yazın.');
  const tempPassword = i.owner.password ? undefined : newToken().slice(0, 14);
  assertPassword(i.owner.password ?? tempPassword!);
  const hash = await hashPassword(i.owner.password ?? tempPassword!);
  return withPlatform(async (t) => {
    if (await t.one('select 1 from tenants where slug=$1', [slug])) throw new AppError(`"${slug}" adresi dolu. Başka bir mağaza adresi yazın.`);
    const plan = await t.one(`select * from subscription_plans where key=$1 and active`, [i.planKey || 'baslangic']);
    if (!plan) throw new AppError('Seçilen paket bulunamadı.');
    let user = await t.one<{ id: string }>('select id from users where email=$1', [email]);
    const existing = !!user;
    // Herkese açık başvuruda var olan bir hesaba mağaza bağlanmaz; aksi hâlde başkası adına işlem yapılabilirdi.
    if (existing && i.owner.password) throw new AppError('Bu e-posta ile bir hesap var. Yeni mağaza için platform yönetimine yazın.');
    user ??= await t.one<{ id: string }>('insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [email, i.owner.name.trim() || name, hash]);
    const ten = (await t.one<{ id: string }>(`insert into tenants(slug,name,sector,status,approved_at,published_at) values ($1,$2,$3,$4,$5,$6) returning id`, [slug, name, i.sector ?? '', i.approve ? 'active' : 'pending', i.approve ? new Date() : null, i.publish ? new Date() : null]))!;
    await t.q('insert into tenant_branding(tenant_id) values ($1)', [ten.id]);
    await t.q('insert into tenant_settings(tenant_id,home_title,phone,email) values ($1,$2,$3,$4)', [ten.id, name, i.phone ?? '', email]);
    const br = (await t.one<{ id: string }>(`insert into branches(tenant_id,name,is_main,phone) values ($1,'Merkez',true,$2) returning id`, [ten.id, i.phone ?? '']))!;
    await t.q(`insert into tenant_memberships(tenant_id,user_id,role_key) values ($1,$2,'sahip')`, [ten.id, user!.id]);
    await t.q(`insert into delivery_slots(tenant_id,branch_id,weekday,start_time,end_time,capacity)
      select $1,$2,d,s.a,s.b,10 from generate_series(1,6) d cross join (values ('10:00','13:00'),('14:00','18:00')) s(a,b)`, [ten.id, br.id]);
    for (const [k, p] of DEFAULT_PAGES.entries())
      await t.q('insert into content_pages(tenant_id,slug,title,body,position,is_legal) values ($1,$2,$3,$4,$5,$6)', [ten.id, p.slug, p.title, p.body, k, p.legal]);
    await t.q(`insert into subscriptions(tenant_id,plan_id,status,current_end) values ($1,$2,'trialing', now() + make_interval(days => $3::int))`, [ten.id, plan.id, plan.trial_days]);
    await log(t, ten.id, i.actor ?? { id: user!.id, name: i.owner.name }, 'isletme.olusturuldu', { slug, paket: plan.key });
    for (const g of DEFAULT_GROUPS) await t.q('insert into campaign_customer_groups(tenant_id,name,kind,param,days) values ($1,$2,$3,$4,$5)', [ten.id, ...g]);
    await t.q(`insert into warehouses(tenant_id,branch_id,name,code,kind,priority) values ($1,$2,'Mağaza stoğu','MGZ','magaza',1)`, [ten.id, br.id]);
    if (i.sectors?.length) { await saveSectors(t, ten.id, i.sectors); await sectorDefaults(t, ten.id, br.id); }
    await emitPlatform(t, { type: 'yeni_isletme', key: `isletme:${ten.id}`, title: i.approve ? `Yeni işletme: ${name}` : `Yeni başvuru: ${name}`, body: i.approve ? `${plan.name} paketiyle açıldı.` : 'Onayınızı bekliyor.', link: `/yonetim/isletmeler/${ten.id}`, priority: 1 });
    return { tenantId: ten.id, branchId: br.id, slug, userId: user!.id, tempPassword: existing ? undefined : tempPassword, existingUser: existing };
  });
}

export interface Store {
  id: string; key: string; slug: string; name: string; status: string; base: string; accepting: boolean; closedReason: string;
  branding: any; settings: any; branches: any[]; ent: Ent; showPlatform: boolean; platformName: string; origin: string; recurring: boolean; whatsapp: boolean; /** Yemek işletmesi: menü dili ve hemen sipariş */ food: boolean; weighed: boolean; booking: boolean;
}
/** Mağazayı kısa adıyla ya da (h~alanadi biçiminde) doğrulanmış özel alan adıyla bulur. */
export async function resolveStore(param: string): Promise<Store | null> {
  const key = decodeURIComponent(param);
  let host = key.startsWith('h~') ? key.slice(2).toLowerCase() : null, sub = '';
  // donercim.gurmepro.com → donercim mağazası (PLATFORM_DOMAIN tanımlıysa)
  const pd = platformDomain(); if (host && pd && host.endsWith('.' + pd)) { sub = host.slice(0, -pd.length - 1); if (!/^[a-z0-9-]+$/.test(sub) || RESERVED.has(sub)) return null; }
  const ten = await withPlatform((t) => t.one(host && !sub
    ? `select t.* from tenants t join tenant_domains d on d.tenant_id=t.id where d.domain=$1 and d.verified_at is not null`
    : 'select * from tenants where slug=$1', [sub || (host ?? key)]));
  if (!ten) return null;
  return withTenant(ten.id, async (t) => {
    const [branding, settings, branches, subs, ent, plat] = [
      await t.one('select * from tenant_branding'), await t.one('select * from tenant_settings'),
      await t.q('select * from branches where active order by is_main desc, name'), await t.one('select status from subscriptions'),
      await entitlements(t, ten.id), await t.one('select name from platform_settings')];
    if (host && !sub && !ent.alan_adi) return null;
    const closedReason = ten.status === 'stopped' ? 'kapali' : ten.status !== 'active' || !ten.published_at ? 'taslak' : subs?.status === 'suspended' ? 'siparise_kapali' : '';
    return { id: ten.id, key, slug: ten.slug, name: ten.name, status: ten.status, base: host ? '' : `/magaza/${ten.slug}`, origin: host ? `https://${host}` : process.env.APP_URL ?? 'http://localhost:3000',
      accepting: !closedReason, closedReason, branding, settings, branches, ent, showPlatform: !(ent.marka_gizleme && branding!.hide_platform_brand), platformName: plat!.name, recurring: !!ent.tekrar_siparis, ...(await t.one(`select exists (select 1 from business_type_selections s join business_types b on b.key=s.type_key where b.profile<>'market') as food, (not exists (select 1 from business_type_selections) or exists (select 1 from business_type_selections s join business_types b on b.key=s.type_key where b.profile='market')) as weighed`)) as { food: boolean; weighed: boolean }, booking: !!settings!.reservations && branches.some((b) => b.dine_in), whatsapp: !!ent.whatsapp && !!(await t.one(`select 1 from whatsapp_accounts where status='bagli'`)) };
  });
}

/** Kurulum adımları: panelin ilk ekranında ve yayınlama sayfasında gösterilir. need: yayın için zorunlu. */
export async function onboarding(t: Tx) {
  const r = (await t.one(`select
    (select count(*) from products where status='active' and kind<>'malzeme' and price > 0)::int as products, (select count(*) from products where status='active' and kind<>'malzeme')::int as any_products, (select logo_id is not null from tenant_branding) as logo,
    length(regexp_replace(s.phone,'\\D','','g')) >= 10 as phone_ok, length(btrim(s.address)) >= 10 as address_ok, s.phone<>'' as phone_set, s.address<>'' as address_set, jsonb_array_length(s.pay_methods) as pays,
    length(btrim(coalesce(s.legal->>'unvan',''))) >= 3 as unvan_ok, coalesce(s.legal->>'vergi_no','') ~ '^[0-9]{10,11}$' as vergi_ok, coalesce(s.legal->>'vergi_no','')<>'' as vergi_set,
    t.status, t.status_note, t.approved_at, t.published_at, t.published_at is not null as live,
    (exists (select 1 from delivery_zones where active) and exists (select 1 from branches where active and delivery)) or exists (select 1 from branches where active and (pickup or dine_in)) as reach from tenant_settings s join tenants t on t.id=s.tenant_id`))!;
  const why = (ok: boolean, msg: string) => (ok ? '' : msg);
  return { live: r.live as boolean, status: r.status as string, note: (r.status_note ?? '') as string, approvedAt: r.approved_at as Date | null, publishedAt: r.published_at as Date | null, steps: [
    { key: 'logo', need: false, done: r.logo as boolean, text: 'Logonuzu yükleyin, renklerinizi seçin', href: '/panel/marka', cta: 'Marka ayarlarına git', why: '' },
    { key: 'urun', need: true, done: r.products > 0, text: 'En az bir ürünü fiyatıyla satışa açın', href: '/panel/urunler', cta: 'Ürün ekle', why: why(r.products > 0, r.any_products > 0 ? 'Satışta ürününüz var ama hiçbirinin fiyatı girilmemiş.' : 'Satışa açık ürününüz yok.') },
    { key: 'odeme', need: true, done: r.pays > 0, text: 'Ödeme yöntemlerinizi seçin', href: '/panel/odeme', cta: 'Ödeme yöntemini ayarla', why: why(r.pays > 0, 'Müşterilerin ödeme yapabileceği bir yöntem seçilmemiş.') },
    { key: 'teslimat', need: true, done: r.reach as boolean, text: 'Teslimat bölgesi girin veya gel-al seçeneğini açın', href: '/panel/teslimat', cta: 'Teslimat ayarlarını yap', why: why(r.reach, 'Ne teslimat bölgesi ne de gel-al seçeneği açık.') },
    { key: 'iletisim', need: true, done: r.phone_ok && r.address_ok, text: 'Telefon ve adresinizi yazın', href: '/panel/ayarlar', cta: 'İşletme bilgilerini tamamla', why: why(r.phone_ok && r.address_ok, !r.phone_set ? 'Telefon numarası girilmemiş.' : !r.phone_ok ? 'Telefon numarası eksik görünüyor (en az 10 rakam).' : !r.address_set ? 'Adres girilmemiş.' : 'Adres çok kısa; mahalle, cadde ve numara yazın.') },
    { key: 'yasal', need: true, done: r.unvan_ok && r.vergi_ok, text: 'Unvan ve vergi numaranızı girin; satış sözleşmesinde görünür', href: '/panel/ayarlar', cta: 'Yasal bilgileri tamamla', why: why(r.unvan_ok && r.vergi_ok, !r.unvan_ok ? 'Ticari unvan girilmemiş.' : !r.vergi_set ? 'Vergi numarası girilmemiş.' : 'Vergi numarası 10 haneli (şahıs işletmesinde 11 haneli TC kimlik no) olmalı.') }] };
}
export async function publishStore(t: Tx, tenantId: string, on: boolean) {
  if (on) { const o = await onboarding(t), miss = o.steps.filter((x) => x.need && !x.done); if (o.status === 'pending') throw new AppError('Başvurunuz onaylandıktan sonra yayınlayabilirsiniz.'); if (o.status !== 'active') throw new AppError('Mağazanız platform yönetimi tarafından durdurulmuş.'); if (miss.length) throw new AppError(`Yayınlamak için önce tamamlayın: ${miss.map((x) => x.text.toLocaleLowerCase('tr')).join('; ')}.`); }
  // Tekrarlanan yayın isteği ilk yayın zamanını değiştirmez; kaldırma da yalnızca yayındaysa iz bırakır.
  await t.q(on ? 'update tenants set published_at=coalesce(published_at, now()) where id=$1' : 'update tenants set published_at=null where id=$1', [tenantId]);
}

/** Platform yöneticisi işletmenin adını, adresini ve iletişim bilgisini değiştirir. Eski adres boşa çıkar. */
export async function editTenant(t: Tx, who: { id?: string | null; name: string }, i: { id: string; name: string; slug: string; phone: string; email: string }) {
  const o = await t.one('select * from tenants where id=$1 for update', [i.id]); if (!o) throw new AppError('İşletme bulunamadı.'); const name = i.name.trim(), slug = slugify(i.slug || o.slug);
  if (name.length < 2) throw new AppError('İşletme adını yazın.'); if (slug.length < 3 || RESERVED.has(slug)) throw new AppError('Bu mağaza adresi kullanılamaz, başka bir adres yazın.');
  if (slug !== o.slug && (await t.one('select 1 from tenants where slug=$1', [slug]))) throw new AppError('Bu mağaza adresi başka bir işletmede kullanılıyor.');
  if (i.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email)) throw new AppError('Geçerli bir e-posta adresi yazın.');
  await t.q('update tenants set name=$2, slug=$3 where id=$1', [i.id, name, slug]); await t.q('update tenant_settings set phone=$2, email=$3 where tenant_id=$1', [i.id, i.phone.trim(), i.email.trim().toLowerCase()]);
  await log(t, i.id, who, 'isletme.duzenlendi', { ad: name, adres: slug, eski_adres: o.slug === slug ? undefined : o.slug }); return slug;
}
/** İşletmeyi bütün verisiyle siler; geri alınamaz. Başka işletmesi olmayan çalışan hesapları da silinir. Platform yöneticisi hesabına dokunulmaz. */
export async function deleteTenant(t: Tx, who: { id?: string | null; name: string }, id: string, confirm: string) {
  const o = isUuid(id) ? await t.one('select id, name, slug from tenants where id=$1 for update', [id]) : null; if (!o) throw new AppError('İşletme bulunamadı.'); if (confirm.trim() !== o.slug) throw new AppError(`Onay için mağaza adresini (${o.slug}) aynen yazın.`);
  const users = (await t.q<{ user_id: string }>('select user_id from tenant_memberships where tenant_id=$1', [id])).map((u) => u.user_id);
  const tablolar = (await t.q<{ table_name: string }>(`select c.table_name from information_schema.columns c join information_schema.tables x on x.table_name=c.table_name and x.table_schema=c.table_schema where c.table_schema='public' and c.column_name='tenant_id' and x.table_type='BASE TABLE' and c.table_name<>'tenants'`)).map((r) => r.table_name); let left = [...tablolar];
  // Yabancı anahtar sırası bilinmediği için tablolar, bağlı satırı kalmayana dek turlarla boşaltılır.
  for (let pass = 0; left.length && pass < 40; pass++) { const next: string[] = []; for (const tb of left) { await t.q('savepoint sil'); try { await t.q(`delete from "${tb}" where tenant_id=$1`, [id]); await t.q('release savepoint sil'); } catch { await t.q('rollback to savepoint sil'); next.push(tb); } } if (next.length === left.length) break; left = next; }
  if (left.length) throw new AppError(`İşletme silinemedi, bağlı kayıt kaldı: ${left.slice(0, 5).join(', ')}`);
  // Silme sırasında tetikleyicilerin yeniden yazdığı satırlar (ör. rapor kuyruğu) son bir turla temizlenir.
  for (const tb of tablolar) { await t.q('savepoint son'); try { await t.q(`delete from "${tb}" where tenant_id=$1`, [id]); await t.q('release savepoint son'); } catch { await t.q('rollback to savepoint son'); } }
  await t.q('delete from tenants where id=$1', [id]);
  for (const u of users) { await t.q('savepoint kul'); try { await t.q('delete from users where id=$1 and not is_platform_admin and not exists (select 1 from tenant_memberships m where m.user_id=$1)', [u]); await t.q('release savepoint kul'); } catch { await t.q('rollback to savepoint kul'); await t.q(`update users set password_hash='', email=email||'.silindi.'||substr(md5(random()::text),1,6) where id=$1 and not is_platform_admin and not exists (select 1 from tenant_memberships m where m.user_id=$1)`, [u]); } }
  await log(t, null, who, 'isletme.silindi', { ad: o.name, adres: o.slug }); return o.name as string;
}
/** Platform yöneticisi mağazayı adımları beklemeden yayına alır veya kaldırır. */
export async function adminPublish(t: Tx, who: { id?: string | null; name: string }, id: string, on: boolean) { const r = isUuid(id) ? await t.one(`update tenants set published_at=$2 where id=$1 and status='active' returning name`, [id, on ? new Date() : null]) : null; if (!r) throw new AppError('Önce işletmeyi onaylayın veya etkinleştirin.'); await log(t, id, who, on ? 'magaza.yayinlandi' : 'magaza.yayindan_kalkti', { yonetici: true }); }
