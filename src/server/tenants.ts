import { saveSectors, sectorDefaults, type SectorPick } from './sectors';
import { AppError, withPlatform, withTenant, type Tx } from './db';
import { hashPassword, assertPassword, newToken } from './crypto';
import { slugify } from '@/lib/domain';
import { DEFAULT_PAGES } from './content-defaults';
import { emitPlatform } from './notify';
import { DEFAULT_GROUPS } from './campaigns';

export const RESERVED = new Set(['www', 'api', 'panel', 'yonetim', 'admin', 'giris', 'magaza', 'medya', 'destek', 'gurmepro', 'gurme-pro', 'basvuru', 'uygulama', 'kurulum']);
export type Ent = Record<string, number>;

export async function log(t: Tx, tenantId: string | null, actor: { id?: string | null; name: string }, action: string, detail: object = {}) {
  await t.q('insert into activity_logs(tenant_id,user_id,actor,action,detail) values ($1,$2,$3,$4,$5)', [tenantId, actor.id ?? null, actor.name, action, JSON.stringify(detail)]);
}

export async function entitlements(t: Tx, tenantId: string): Promise<Ent> {
  const rows = await t.q<{ key: string; value: number }>(
    `select f.key, coalesce(o.value, f.value) as value from subscriptions s join subscription_features f on f.plan_id = s.plan_id
     left join tenant_limit_overrides o on o.tenant_id = s.tenant_id and o.key = f.key where s.tenant_id = $1`, [tenantId]);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
export function needLimit(ent: Ent, key: string, current: number, what: string, adding = 1) {
  const max = ent[key] ?? 0;
  if (max !== -1 && current + adding > max) throw new AppError(`Paketinizin ${what} sınırı ${max}. Daha fazlası için paketinizi yükseltin.`);
}
export function needFeature(ent: Ent, key: string, what: string) {
  if (!ent[key]) throw new AppError(`${what} mevcut paketinizde yok. Abonelik sayfasından paketleri inceleyebilirsiniz.`);
}

export interface NewTenant { name: string; slug?: string; sector?: string; sectors?: SectorPick[]; phone?: string; planKey?: string; approve: boolean; owner: { name: string; email: string; password?: string }; actor?: { id?: string; name: string } }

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
    const ten = (await t.one<{ id: string }>(`insert into tenants(slug,name,sector,status,approved_at) values ($1,$2,$3,$4,$5) returning id`, [slug, name, i.sector ?? '', i.approve ? 'active' : 'pending', i.approve ? new Date() : null]))!;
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
  const host = key.startsWith('h~') ? key.slice(2).toLowerCase() : null;
  const ten = await withPlatform((t) => t.one(host
    ? `select t.* from tenants t join tenant_domains d on d.tenant_id=t.id where d.domain=$1 and d.verified_at is not null`
    : 'select * from tenants where slug=$1', [host ?? key]));
  if (!ten) return null;
  return withTenant(ten.id, async (t) => {
    const [branding, settings, branches, sub, ent, plat] = [
      await t.one('select * from tenant_branding'), await t.one('select * from tenant_settings'),
      await t.q('select * from branches where active order by is_main desc, name'), await t.one('select status from subscriptions'),
      await entitlements(t, ten.id), await t.one('select name from platform_settings')];
    if (host && !ent.alan_adi) return null;
    const closedReason = ten.status !== 'active' ? 'kapali' : sub?.status === 'suspended' ? 'siparise_kapali' : '';
    return { id: ten.id, key, slug: ten.slug, name: ten.name, status: ten.status, base: host ? '' : `/magaza/${ten.slug}`, origin: host ? `https://${host}` : process.env.APP_URL ?? 'http://localhost:3000',
      accepting: !closedReason, closedReason, branding, settings, branches, ent, showPlatform: !(ent.marka_gizleme && branding!.hide_platform_brand), platformName: plat!.name, recurring: !!ent.tekrar_siparis, ...(await t.one(`select exists (select 1 from business_type_selections s join business_types b on b.key=s.type_key where b.profile<>'market') as food, (not exists (select 1 from business_type_selections) or exists (select 1 from business_type_selections s join business_types b on b.key=s.type_key where b.profile='market')) as weighed`)) as { food: boolean; weighed: boolean }, booking: !!settings!.reservations && branches.some((b) => b.dine_in), whatsapp: !!ent.whatsapp && !!(await t.one(`select 1 from whatsapp_accounts where status='bagli'`)) };
  });
}

/** Kurulum adımları: panelin ilk ekranında gösterilir. */
export async function onboarding(t: Tx) {
  const r = (await t.one(`select
    (select count(*) from products where status='active')::int as products,
    (select logo_id is not null from tenant_branding) as logo,
    (select phone<>'' and address<>'' from tenant_settings) as contact,
    (select coalesce(legal->>'unvan','')<>'' and coalesce(legal->>'vergi_no','')<>'' from tenant_settings) as legal,
    (select count(*) from delivery_zones where active)::int as zones`))!;
  return [
    { done: r.logo, text: 'Logonuzu yükleyin, renklerinizi seçin', href: '/panel/marka' },
    { done: r.products > 0, text: 'İlk ürününüzü ekleyin veya hazır ürünlerden aktarın', href: '/panel/urunler/kutuphane' },
    { done: r.zones > 0, text: 'Teslimat bölgenizi ve ücretini girin', href: '/panel/teslimat' },
    { done: r.contact, text: 'Telefon ve adresinizi yazın', href: '/panel/ayarlar' },
    { done: r.legal, text: 'Yasal işletme bilgilerinizi tamamlayın', href: '/panel/ayarlar' },
  ];
}
