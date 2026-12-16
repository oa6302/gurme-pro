-- GURME PRO – temel şema
-- Para birimi: tüm tutarlar kuruş cinsinden tam sayıdır. Miktarlar numeric(12,3).
-- İzolasyon üç katmanlıdır: (1) RLS, (2) tenant_id içeren bileşik yabancı anahtarlar, (3) sunucu tarafı yetki kontrolü.

do $$ begin
  if not exists (select 1 from pg_roles where rolname='gp_tenant') then create role gp_tenant nologin; end if;
  if not exists (select 1 from pg_roles where rolname='gp_platform') then create role gp_platform nologin; end if;
end $$;
grant gp_tenant, gp_platform to current_user;

create function current_tenant() returns uuid language sql stable as
$$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

-- ───────────────────────── Platform ─────────────────────────
create table tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{1,48}[a-z0-9])$'),
  name text not null check (length(name) between 2 and 80),
  status text not null default 'pending' check (status in ('pending','active','stopped')),
  status_note text not null default '',
  sector text not null default '',
  order_seq integer not null default 1000,
  created_at timestamptz not null default now(),
  approved_at timestamptz
);
create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  name text not null,
  password_hash text not null,
  is_platform_admin boolean not null default false,
  totp_secret text, totp_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create unique index users_email on users(email);
create table roles (key text primary key, name text not null, position int not null);
create table permissions (key text primary key, name text not null);
create table role_permissions (
  role_key text not null references roles(key), permission_key text not null references permissions(key),
  primary key (role_key, permission_key));
create table platform_settings (
  id int primary key default 1 check (id = 1),
  name text not null default 'GURME PRO', logo_data text, support_email text not null default '', support_phone text not null default '',
  auto_approve boolean not null default false, grace_days int not null default 7 check (grace_days between 0 and 60)
);
insert into platform_settings(id) values (1);
create table subscription_plans (
  id uuid primary key default gen_random_uuid(), key text not null unique, name text not null, description text not null default '',
  price_month integer not null default 0 check (price_month >= 0), price_year integer not null default 0 check (price_year >= 0),
  trial_days integer not null default 14 check (trial_days between 0 and 365),
  active boolean not null default true, position int not null default 0
);
-- value: sayısal limit; -1 = sınırsız; aç/kapa özelliklerde 1/0
create table subscription_features (
  plan_id uuid not null references subscription_plans(id) on delete cascade, key text not null, value integer not null, primary key (plan_id, key));
create table announcements (
  id uuid primary key default gen_random_uuid(), title text not null, body text not null default '', active boolean not null default true, created_at timestamptz not null default now());
create table product_templates (
  id uuid primary key default gen_random_uuid(), name text not null, category_name text not null, unit text not null, art text not null default 'sepet',
  description text not null default '', perishable boolean not null default true, approved boolean not null default false, created_at timestamptz not null default now());
create table sessions (
  token_hash text primary key, user_id uuid not null references users(id) on delete cascade, tenant_id uuid references tenants(id) on delete set null,
  mfa_ok boolean not null default false, created_at timestamptz not null default now(), expires_at timestamptz not null);
create table auth_tokens (
  token_hash text primary key, subject text not null check (subject in ('user','customer')), subject_id uuid not null, tenant_id uuid, expires_at timestamptz not null, used_at timestamptz);
create table rate_limits (key text primary key, hits int not null, reset_at timestamptz not null);

-- ───────────────────────── İşletme ayarları ─────────────────────────
create table media (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null default '', mime text not null, bytes integer not null, width int, height int, data bytea not null,
  created_at timestamptz not null default now(), unique (tenant_id, id));
create table tenant_domains (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  domain text not null unique check (domain = lower(domain)), verify_token text not null, verified_at timestamptz, created_at timestamptz not null default now());
create table tenant_branding (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  logo_id uuid, favicon_id uuid, cover_id uuid, slogan text not null default '',
  color_primary text not null default '#C8202F' check (color_primary ~ '^#[0-9A-Fa-f]{6}$'),
  color_secondary text not null default '#F5A11A' check (color_secondary ~ '^#[0-9A-Fa-f]{6}$'),
  color_heading text not null default '#14264B' check (color_heading ~ '^#[0-9A-Fa-f]{6}$'),
  color_button text not null default '#C8202F' check (color_button ~ '^#[0-9A-Fa-f]{6}$'),
  awning boolean not null default true,
  hide_platform_brand boolean not null default false,
  foreign key (tenant_id, logo_id) references media(tenant_id, id),
  foreign key (tenant_id, favicon_id) references media(tenant_id, id),
  foreign key (tenant_id, cover_id) references media(tenant_id, id));
create table tenant_settings (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  home_title text not null default '', home_intro text not null default '', notice text not null default '',
  phone text not null default '', whatsapp text not null default '', email text not null default '', address text not null default '',
  social jsonb not null default '{}', legal jsonb not null default '{}',
  guest_checkout boolean not null default true,
  pay_methods jsonb not null default '["kapida_nakit","kapida_kart"]', iban text not null default '',
  lead_hours int not null default 3 check (lead_hours between 0 and 240),
  max_days int not null default 14 check (max_days between 1 and 90),
  change_hours int not null default 6 check (change_hours between 0 and 240),
  cancel_hours int not null default 6 check (cancel_hours between 0 and 240),
  cancel_terms text not null default '',
  weigh_tolerance int not null default 5 check (weigh_tolerance between 0 and 20),
  templates jsonb not null default '{}');
create table tenant_limit_overrides (tenant_id uuid not null references tenants(id) on delete cascade, key text not null, value integer not null, primary key (tenant_id, key));
create table branches (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null, address text not null default '', phone text not null default '', hours jsonb not null default '{}',
  is_main boolean not null default false, active boolean not null default true,
  delivery boolean not null default true, pickup boolean not null default true,
  daily_capacity int check (daily_capacity is null or daily_capacity >= 0),
  created_at timestamptz not null default now(), unique (tenant_id, id));
create unique index branches_one_main on branches(tenant_id) where is_main;
create table tenant_memberships (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade, role_key text not null references roles(key),
  branch_id uuid, active boolean not null default true, created_at timestamptz not null default now(),
  unique (tenant_id, user_id), foreign key (tenant_id, branch_id) references branches(tenant_id, id),
  check (role_key <> 'sube_yoneticisi' or branch_id is not null));

-- ───────────────────────── Katalog ─────────────────────────
create table categories (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  parent_id uuid, name text not null, slug text not null, art text not null default 'sepet', position int not null default 0, active boolean not null default true,
  unique (tenant_id, id), unique (tenant_id, slug), check (parent_id is distinct from id),
  foreign key (tenant_id, parent_id) references categories(tenant_id, id));
create table products (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  category_id uuid, name text not null, slug text not null, description text not null default '',
  unit text not null check (unit in ('adet','kg','gram','litre','ml','paket','kutu','demet','diger')), unit_label text not null default '',
  price integer not null check (price >= 0), sale_price integer check (sale_price is null or (sale_price >= 0 and sale_price < price)), sale_started_at timestamptz,
  min_qty numeric(12,3) not null default 1 check (min_qty > 0), step numeric(12,3) not null default 1 check (step > 0),
  barcode text not null default '', attributes jsonb not null default '[]', perishable boolean not null default true,
  track_stock boolean not null default true, status text not null default 'active' check (status in ('active','hidden','archived')),
  featured boolean not null default false, art text not null default 'sepet', template_id uuid references product_templates(id) on delete set null,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, slug), foreign key (tenant_id, category_id) references categories(tenant_id, id));
create index products_list on products(tenant_id, status, category_id);
create table product_variants (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, product_id uuid not null, name text not null, price integer check (price is null or price >= 0),
  position int not null default 0, active boolean not null default true, unique (tenant_id, id), unique (tenant_id, product_id, id),
  foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
create table product_images (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, product_id uuid not null, media_id uuid not null, position int not null default 0,
  foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade,
  foreign key (tenant_id, media_id) references media(tenant_id, id) on delete cascade);
-- Uygulanan (müşterinin gördüğü) fiyatın geçmişi: indirim öncesi fiyat buradan hesaplanır.
create table price_history (
  id bigint generated always as identity primary key, tenant_id uuid not null, product_id uuid not null, price integer not null, created_at timestamptz not null default now(),
  foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
create index price_history_p on price_history(tenant_id, product_id, created_at);

-- ───────────────────────── Müşteri, sepet ─────────────────────────
create table customers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  email text not null default '', name text not null, phone text not null default '', password_hash text,
  marketing_ok boolean not null default false, created_at timestamptz not null default now(), anonymized_at timestamptz, unique (tenant_id, id));
create unique index customers_account on customers(tenant_id, email) where password_hash is not null;
create table customer_sessions (
  token_hash text primary key, tenant_id uuid not null, customer_id uuid not null, expires_at timestamptz not null,
  foreign key (tenant_id, customer_id) references customers(tenant_id, id) on delete cascade);
create table customer_addresses (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, customer_id uuid not null, title text not null, line text not null, note text not null default '',
  foreign key (tenant_id, customer_id) references customers(tenant_id, id) on delete cascade);
create table carts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, token_hash text not null,
  branch_id uuid not null, coupon_code text not null default '', updated_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, token_hash), foreign key (tenant_id, branch_id) references branches(tenant_id, id) on delete cascade);
create table cart_items (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, cart_id uuid not null, product_id uuid not null, variant_id uuid,
  qty numeric(12,3) not null check (qty > 0), note text not null default '', created_at timestamptz not null default now(),
  unique nulls not distinct (tenant_id, cart_id, product_id, variant_id),
  foreign key (tenant_id, cart_id) references carts(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id) on delete cascade);

-- ───────────────────────── Teslimat ─────────────────────────
create table delivery_zones (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, name text not null, areas text not null default '',
  fee integer not null default 0 check (fee >= 0), min_order integer not null default 0 check (min_order >= 0), free_over integer check (free_over is null or free_over >= 0),
  active boolean not null default true, unique (tenant_id, id), foreign key (tenant_id, branch_id) references branches(tenant_id, id) on delete cascade);
create table delivery_slots (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, weekday int not null check (weekday between 1 and 7),
  start_time text not null check (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'), end_time text not null check (end_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  capacity int not null check (capacity >= 0), method text not null default 'both' check (method in ('delivery','pickup','both')), active boolean not null default true,
  check (end_time > start_time), unique (tenant_id, id), unique (tenant_id, branch_id, weekday, start_time, method),
  foreign key (tenant_id, branch_id) references branches(tenant_id, id) on delete cascade);
create table delivery_closures (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid not null, day date not null, note text not null default '',
  unique (tenant_id, branch_id, day), foreign key (tenant_id, branch_id) references branches(tenant_id, id) on delete cascade);

-- ───────────────────────── İçerik ve kampanya ─────────────────────────
create table banners (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, title text not null, body text not null default '',
  media_id uuid, link text not null default '', starts_on date, ends_on date, active boolean not null default true, position int not null default 0,
  foreign key (tenant_id, media_id) references media(tenant_id, id));
create table content_pages (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, slug text not null, title text not null, body text not null default '',
  position int not null default 0, active boolean not null default true, is_legal boolean not null default false, updated_at timestamptz not null default now(), unique (tenant_id, slug));

-- ───────────────────────── Sipariş ─────────────────────────
create table orders (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete restrict, branch_id uuid not null, order_no integer not null, customer_id uuid not null,
  status text not null default 'alindi' check (status in ('alindi','onaylandi','hazirlaniyor','yolda','tamamlandi','iptal')),
  method text not null check (method in ('delivery','pickup')), delivery_date date not null, slot_id uuid, slot_label text not null, slot_start text not null,
  zone_id uuid, zone_name text not null default '', address text not null default '', address_note text not null default '',
  contact_name text not null, contact_phone text not null, contact_email text not null default '',
  subtotal integer not null, discount integer not null default 0, coupon_code text not null default '',
  delivery_fee integer not null default 0, total integer not null check (total >= 0), placed_total integer not null,
  pay_method text not null, pay_status text not null default 'bekliyor' check (pay_status in ('bekliyor','odendi','iade')),
  note text not null default '', cancel_reason text not null default '', idempotency_key text not null, track_token text not null unique,
  consent jsonb not null default '{}', created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, order_no), unique (tenant_id, idempotency_key),
  foreign key (tenant_id, branch_id) references branches(tenant_id, id), foreign key (tenant_id, customer_id) references customers(tenant_id, id));
create index orders_day on orders(tenant_id, branch_id, delivery_date, status);
create index orders_created on orders(tenant_id, created_at);
-- Ürün adı, birimi, miktarı ve sipariş anındaki fiyat burada donar.
create table order_items (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null, product_id uuid, variant_id uuid,
  name text not null, variant_name text not null default '', unit text not null, unit_label text not null default '', qty numeric(12,3) not null, actual_qty numeric(12,3),
  unit_price integer not null, line_total integer not null, stock_tracked boolean not null default true, note text not null default '',
  foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
create index order_items_o on order_items(tenant_id, order_id);
create table order_events (
  id bigint generated always as identity primary key, tenant_id uuid not null, order_id uuid not null, kind text not null, actor text not null, note text not null default '', created_at timestamptz not null default now(),
  foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
-- Market siparişlerinin ödemeleri. SaaS abonelik ödemeleriyle (subscription_payments) hiçbir ilişkisi yoktur.
create table payments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null, provider text not null default 'manuel', method text not null,
  amount integer not null, status text not null default 'bekliyor', provider_ref text, created_at timestamptz not null default now(),
  foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);


-- ───────────────────────── Abonelik, destek, kayıt ─────────────────────────
create table subscriptions (
  tenant_id uuid primary key references tenants(id) on delete cascade, plan_id uuid not null references subscription_plans(id), period text not null default 'month' check (period in ('month','year')),
  status text not null check (status in ('trialing','active','past_due','suspended')), current_end timestamptz not null, notified_at timestamptz, updated_at timestamptz not null default now());
create table subscription_payments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, plan_name text not null, period text not null, amount integer not null check (amount >= 0),
  provider text not null default 'manuel', note text not null default '', paid_at timestamptz not null default now());
create table support_tickets (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, subject text not null, status text not null default 'acik' check (status in ('acik','yanitlandi','kapali')),
  created_by text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (tenant_id, id));
create table support_messages (
  id bigint generated always as identity primary key, tenant_id uuid not null, ticket_id uuid not null, from_platform boolean not null default false, author text not null, body text not null, created_at timestamptz not null default now(),
  foreign key (tenant_id, ticket_id) references support_tickets(tenant_id, id) on delete cascade);
create table activity_logs (
  id bigint generated always as identity primary key, tenant_id uuid references tenants(id) on delete set null, user_id uuid, actor text not null, action text not null, detail jsonb not null default '{}', created_at timestamptz not null default now());
create index activity_t on activity_logs(tenant_id, created_at desc);
create table app_configs (
  tenant_id uuid primary key references tenants(id) on delete cascade, app_name text not null check (length(app_name) between 2 and 30),
  application_id text not null unique check (application_id ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$'),
  version_name text not null default '1.0.0' check (version_name ~ '^\d+\.\d+\.\d+$'), version_code int not null default 1 check (version_code > 0),
  splash_color text not null default '#14264B' check (splash_color ~ '^#[0-9A-Fa-f]{6}$'), play_owner text not null default '', approved_at timestamptz, updated_at timestamptz not null default now());

-- ───────────────────────── Yetkiler ve RLS ─────────────────────────
grant usage on schema public to gp_tenant, gp_platform;
grant select, insert, update, delete on all tables in schema public to gp_platform;
grant usage on all sequences in schema public to gp_platform, gp_tenant;

do $$ declare t text; begin
  -- Tüm tablolarda RLS açık ve tablo sahibi için de zorunlu: rol seçmeden yapılan sorgu hiçbir satır göremez.
  for t in select tablename from pg_tables where schemaname='public' and tablename <> 'schema_migrations' loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
  end loop;
  -- İşletmenin tam yetkili olduğu tablolar
  foreach t in array array['media','tenant_domains','tenant_branding','tenant_settings','branches','tenant_memberships','categories','products','product_variants','product_images',
    'customers','customer_sessions','customer_addresses','carts','cart_items','delivery_zones','delivery_slots','delivery_closures',
    'banners','content_pages','orders','order_items','payments','support_tickets','app_configs'] loop
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_tenant', t);
  end loop;
  -- Yalnızca eklenebilen (değiştirilemeyen) kayıtlar
  foreach t in array array['price_history','order_events','support_messages','activity_logs'] loop
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
  -- İşletmenin yalnızca okuyabildiği kayıtlar: abonelik ve limitler işletme tarafından değiştirilemez
  foreach t in array array['subscriptions','subscription_payments','tenant_limit_overrides'] loop
    execute format('create policy tenant_read on %I for select to gp_tenant using (tenant_id = current_tenant())', t);
    execute format('grant select on %I to gp_tenant', t);
  end loop;
  -- Ortak, okunabilir platform tabloları
  foreach t in array array['roles','permissions','role_permissions','platform_settings','subscription_plans','subscription_features'] loop
    execute format('create policy shared_read on %I for select to gp_tenant using (true)', t);
    execute format('grant select on %I to gp_tenant', t);
  end loop;
end $$;
create policy shared_read on announcements for select to gp_tenant using (active);
create policy shared_read on product_templates for select to gp_tenant using (approved);
grant select on announcements, product_templates to gp_tenant;
create policy tenant_self on tenants for select to gp_tenant using (id = current_tenant());
create policy tenant_self_u on tenants for update to gp_tenant using (id = current_tenant()) with check (id = current_tenant());
grant select on tenants to gp_tenant;
grant update (name, order_seq) on tenants to gp_tenant;
create policy tenant_users on users for select to gp_tenant using (exists (select 1 from tenant_memberships m where m.user_id = users.id and m.tenant_id = current_tenant()));
grant select (id, email, name, totp_enabled, last_login_at) on users to gp_tenant;
