-- Yayınlama, sipariş tahsilatı, online ödeme, platform tahsilatı ve ek hizmetler.
-- İki para akışı ayrı tablolardadır: payment_transactions + online_payments (müşteri → işletme), platform_charges + subscription_payments + platform_online_payments (işletme → platform).

-- ── Mağaza yayını ──
alter table tenants add column published_at timestamptz;
update tenants set published_at=coalesce(approved_at, created_at) where status in ('active','stopped');
grant update (published_at) on tenants to gp_tenant;

-- ── Sipariş tahsilat defteri ──
alter table orders drop constraint orders_pay_status_check;
alter table orders add constraint orders_pay_status_check check (pay_status in ('bekliyor','odendi','basarisiz','kismi','iade_bekliyor','iade'));
alter table orders add column paid_amount integer not null default 0 check (paid_amount >= 0), add column refunded_amount integer not null default 0 check (refunded_amount >= 0),
  add column pay_due_at timestamptz, add column vat_total integer, add constraint refund_within_paid check (refunded_amount <= paid_amount);
alter table order_items add column vat_rate smallint check (vat_rate between 0 and 50);
create table payment_transactions (
  id bigint generated always as identity primary key, tenant_id uuid not null, order_id uuid not null, kind text not null check (kind in ('tahsilat','iade','basarisiz')),
  amount integer not null check (amount >= 0), method text not null, provider text not null default 'elle', provider_ref text not null default '', actor text not null, note text not null default '', created_at timestamptz not null default now(),
  check (amount > 0 or kind='basarisiz'), foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
create index ptx_order on payment_transactions(tenant_id, order_id);
create index ptx_time on payment_transactions(tenant_id, created_at);
create unique index ptx_once on payment_transactions(tenant_id, provider, provider_ref, kind) where provider<>'elle' and provider_ref<>'';
-- Defter satırı sonradan değişmez; düzeltme yeni satırla yapılır.
create function ptx_frozen() returns trigger language plpgsql as $$ begin raise exception 'Tahsilat kaydı değiştirilemez'; end $$;
create trigger ptx_no_update before update on payment_transactions for each row execute function ptx_frozen();

-- Var olan ödemeler deftere taşınır.
insert into payment_transactions(tenant_id,order_id,kind,amount,method,actor,created_at)
  select o.tenant_id, o.id, 'tahsilat', o.total, o.pay_method, e.actor, e.created_at from orders o
  join lateral (select actor, created_at from order_events where order_id=o.id and kind='odendi' order by id desc limit 1) e on true where o.pay_status in ('odendi','iade') and o.total > 0;
insert into payment_transactions(tenant_id,order_id,kind,amount,method,actor,created_at,note)
  select o.tenant_id, o.id, 'tahsilat', o.total, o.pay_method, 'sistem', coalesce(o.completed_at,o.updated_at), 'Eski kayıttan' from orders o where o.pay_status in ('odendi','iade') and o.total > 0 and not exists (select 1 from payment_transactions x where x.order_id=o.id);
insert into payment_transactions(tenant_id,order_id,kind,amount,method,actor,created_at,note)
  select r.tenant_id, r.order_id, 'iade', r.amount, r.method, r.done_by, r.done_at, r.reference from refund_records r join orders o on o.id=r.order_id where r.status='yapildi' and o.pay_status in ('odendi','iade');
insert into payment_transactions(tenant_id,order_id,kind,amount,method,actor,created_at,note)
  select o.tenant_id, o.id, 'iade', o.total, o.pay_method, 'sistem', coalesce(o.cancelled_at,o.returned_at,o.updated_at), 'Eski kayıttan' from orders o where o.pay_status='iade' and o.total > 0 and not exists (select 1 from refund_records r where r.order_id=o.id and r.status<>'iptal');
update orders o set paid_amount=x.p, refunded_amount=least(x.p, x.r) from (select order_id, coalesce(sum(amount) filter (where kind='tahsilat'),0)::int as p, coalesce(sum(amount) filter (where kind='iade'),0)::int as r from payment_transactions group by 1) x where x.order_id=o.id;
drop table payments;

-- Tahsilat raporu artık kısmi ödeme ve iadeyi de bilir.
do $$ declare f text := pg_get_functiondef('refresh_sales(uuid)'::regprocedure); n text; begin
  n := replace(f, $q$coalesce(sum(total) filter (where pay_status='odendi' and status not in ('iptal','iade')),0)$q$, $q$coalesce(sum(paid_amount-refunded_amount) filter (where status not in ('iptal','iade')),0)$q$); if n = f then raise exception 'refresh_sales beklenen biçimde değil'; end if; execute n; end $$;
drop trigger orders_dirty on orders;
create trigger orders_dirty after insert or delete or update of status, pay_status, paid_amount, refunded_amount, total, subtotal, discount, created_at, branch_id on orders for each row execute function mark_sales_dirty();

alter table refund_records alter column request_id drop not null;
alter table refund_records drop constraint refund_records_status_check;
alter table refund_records add constraint refund_records_status_check check (status in ('bekliyor','gonderiliyor','yapildi','iptal'));

-- ── İşletmenin ödeme ayarları ──
alter table tenant_settings add column vat_rate smallint check (vat_rate between 0 and 50);
-- Gel-al siparişte "kapıda" yerine "işletmede" ödeme: açık olan yöntemlerin karşılığı da açılır.
update tenant_settings set pay_methods = pay_methods || case when pay_methods ? 'kapida_nakit' then '["isletmede_nakit"]'::jsonb else '[]' end || case when pay_methods ? 'kapida_kart' then '["isletmede_kart"]'::jsonb else '[]' end;
alter table tenant_settings alter column pay_methods set default '["kapida_nakit","kapida_kart","isletmede_nakit","isletmede_kart"]';
create table bank_accounts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, bank text not null, holder text not null, iban text not null check (iban ~ '^TR[0-9]{24}$'), active boolean not null default true, created_at timestamptz not null default now(), unique (tenant_id, id), unique (tenant_id, iban));
insert into bank_accounts(tenant_id,bank,holder,iban) select s.tenant_id, 'Banka hesabı', coalesce(nullif(s.legal->>'unvan',''), t.name), upper(regexp_replace(s.iban,'\s','','g')) from tenant_settings s join tenants t on t.id=s.tenant_id where upper(regexp_replace(s.iban,'\s','','g')) ~ '^TR[0-9]{24}$';
create table payment_receipts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null, media_id uuid, note text not null default '', status text not null default 'bekliyor' check (status in ('bekliyor','onay','red')), decided_by text not null default '', decided_at timestamptz, reason text not null default '', created_at timestamptz not null default now(),
  unique (tenant_id, id), foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade, foreign key (tenant_id, media_id) references media(tenant_id, id));
create index receipts_order on payment_receipts(tenant_id, order_id);
-- Sağlayıcı anahtarları AES-256-GCM ile şifreli durur; ekranda hiçbir zaman geri gösterilmez.
create table payment_accounts (
  tenant_id uuid primary key references tenants(id) on delete cascade, provider text not null check (provider in ('iyzico','paytr')), mode text not null default 'test' check (mode in ('test','canli')), secret_enc text not null, hint text not null default '', status text not null default 'denenmedi' check (status in ('denenmedi','bagli','hata')), last_error text not null default '', checked_at timestamptz, updated_at timestamptz not null default now());
create table online_payments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null, provider text not null, mode text not null, oid text not null unique, token text not null default '', frame_url text not null default '', amount integer not null check (amount > 0), status text not null default 'bekliyor' check (status in ('bekliyor','inceleme','odendi','basarisiz')),
  provider_ref text not null default '', error text not null default '', back_url text not null, created_at timestamptz not null default now(), finished_at timestamptz, unique (tenant_id, id), foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
create index online_open on online_payments(tenant_id, status, created_at);
create index online_token on online_payments(token) where token<>'';

-- ── Platformun kendi tahsilatı ──
alter table platform_settings add column bank text not null default '', add column bank_holder text not null default '', add column iban text not null default '', add column renew_days int not null default 7 check (renew_days between 1 and 60), add column commission_bp int not null default 0 check (commission_bp between 0 and 5000);
alter table tenants add column commission_bp int check (commission_bp between 0 and 5000);
alter table subscriptions drop constraint subscriptions_period_check;
alter table subscriptions add constraint subscriptions_period_check check (period in ('month','year','ozel'));
alter table subscriptions add column started_at timestamptz not null default now(), add column custom_price integer check (custom_price >= 0), add column custom_note text not null default '';
update subscriptions s set started_at=t.created_at from tenants t where t.id=s.tenant_id;
create table platform_addons (
  id uuid primary key default gen_random_uuid(), key text not null unique, name text not null, description text not null default '', price integer not null default 0 check (price >= 0), billing text not null default 'tek' check (billing in ('tek','month','year')), grants jsonb not null default '{}', active boolean not null default false, position int not null default 0);
create sequence platform_charge_no start 1001;
create table platform_charges (
  id uuid primary key default gen_random_uuid(), no int not null unique default nextval('platform_charge_no'), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('abonelik','ek_hizmet','komisyon','diger')), title text not null, plan_id uuid references subscription_plans(id), addon_id uuid references platform_addons(id), qty int not null default 1 check (qty between 1 and 1000), period text check (period in ('month','year','ozel')),
  amount integer not null check (amount >= 0), status text not null default 'bekliyor' check (status in ('bekliyor','odendi','basarisiz','iptal','iade')), due_on date, dedupe text, bank_note text not null default '', note text not null default '', created_by text not null, created_at timestamptz not null default now(), paid_at timestamptz, unique (tenant_id, id));
create unique index charge_dedupe on platform_charges(tenant_id, dedupe) where dedupe is not null and status<>'iptal';
create index charge_open on platform_charges(status, created_at);
create table tenant_addons (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, addon_id uuid not null references platform_addons(id), qty int not null default 1, grants jsonb not null, status text not null default 'aktif' check (status in ('aktif','bekliyor','tamam','iptal')), started_at timestamptz not null default now(), ends_at timestamptz, unique (tenant_id, addon_id));
alter table subscription_payments add column charge_id uuid references platform_charges(id), add column kind text not null default 'abonelik' check (kind in ('abonelik','ek_hizmet','komisyon','diger','iade')), add column method text not null default 'havale', add column title text not null default '', add column doc_no int generated always as identity, add column invoice_no text not null default '';
alter table subscription_payments alter column period drop not null;
alter table subscription_payments drop constraint subscription_payments_amount_check;
alter table subscription_payments add constraint subscription_payments_amount_check check (amount >= 0 or kind='iade');
create table platform_payment_account (id int primary key default 1 check (id=1), provider text not null check (provider in ('iyzico','paytr')), mode text not null default 'test' check (mode in ('test','canli')), secret_enc text not null, hint text not null default '', status text not null default 'denenmedi' check (status in ('denenmedi','bagli','hata')), last_error text not null default '', checked_at timestamptz, updated_at timestamptz not null default now());
create table platform_online_payments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, charge_id uuid not null references platform_charges(id) on delete cascade, provider text not null, mode text not null, oid text not null unique, token text not null default '', frame_url text not null default '', amount integer not null check (amount > 0), status text not null default 'bekliyor' check (status in ('bekliyor','inceleme','odendi','basarisiz')), provider_ref text not null default '', error text not null default '', back_url text not null, created_at timestamptz not null default now(), finished_at timestamptz);

-- ── Paket özellikleri ──
insert into subscription_features(plan_id,key,value) select p.id, k, case when p.key='baslangic' then 0 else 1 end from subscription_plans p, unnest(array['depo','kurye']) k on conflict do nothing;
insert into subscription_features(plan_id,key,value) select p.id, 'online_odeme', 1 from subscription_plans p on conflict do nothing;
-- Fiyatı ve satış durumunu platform sahibi belirler; fiyat girilmeden satışa açılmaz.
insert into platform_addons(key,name,description,billing,grants,position) values
 ('alan-adi','Özel alan adı','Mağazanız www.isletmeniz.com gibi kendi adresinizde açılır.','year','{"alan_adi":1}',1),
 ('android','Markaya özel Android uygulaması','Müşterileriniz için kendi adınızı ve logonuzu taşıyan uygulama.','tek','{"mobil_uygulama":1}',2),
 ('depolama','Ek depolama alanı (1 GB)','Fotoğraf ve görseller için ek alan.','month','{"depolama_mb":1024}',3),
 ('personel','Ek personel hesabı','Bir kişi daha panele giriş yapabilir.','month','{"kullanici":1}',4),
 ('danisman','Ek danışman sorusu (100 soru)','Yapay zekâ danışmanına ayda 100 soru daha.','month','{"yapay_zeka":100}',5),
 ('whatsapp','WhatsApp bağlantısı','Kendi WhatsApp Business hesabınız panele bağlanır. Meta ücretleri size aittir.','month','{"whatsapp":1}',6),
 ('kurulum','Profesyonel kurulum hizmeti','Ürünleriniz, fotoğraflarınız ve ayarlarınız sizin için girilir.','tek','{}',7);

insert into permissions(key,name) values ('tahsilat','Sipariş ödemesi alma ve onaylama'),('odeme_ayar','Ödeme yöntemleri ve sağlayıcı ayarları');
insert into role_permissions select r.key, 'tahsilat' from roles r where exists (select 1 from role_permissions p where p.role_key=r.key and p.permission_key in ('siparis','masa')) or r.key in ('muhasebe','kurye') on conflict do nothing;
insert into role_permissions values ('sahip','odeme_ayar'),('yonetici','odeme_ayar') on conflict do nothing;

-- ── Yetki ve satır güvenliği ──
do $$ declare t text; begin
  foreach t in array array['payment_transactions','bank_accounts','payment_receipts','payment_accounts','online_payments','platform_addons','platform_charges','tenant_addons','platform_payment_account','platform_online_payments'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t); execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
  end loop;
  foreach t in array array['payment_transactions','bank_accounts','payment_receipts','payment_accounts','online_payments'] loop
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t); execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
  foreach t in array array['bank_accounts','payment_receipts','payment_accounts','online_payments'] loop execute format('grant update on %I to gp_tenant', t); end loop;
  foreach t in array array['bank_accounts','payment_accounts'] loop execute format('grant delete on %I to gp_tenant', t); end loop;
  foreach t in array array['platform_charges','tenant_addons'] loop execute format('create policy tenant_read on %I for select to gp_tenant using (tenant_id = current_tenant())', t); execute format('grant select on %I to gp_tenant', t); end loop;
end $$;
create policy shared_read on platform_addons for select to gp_tenant using (active or exists (select 1 from tenant_addons a where a.addon_id=platform_addons.id));
grant select on platform_addons to gp_tenant;
-- Yedek alan hesap sayaçları da okuyabilmeli.
grant usage, select on all sequences in schema public to gp_platform;
revoke update, delete on payment_transactions from gp_platform;
grant delete on payment_transactions to gp_platform;
