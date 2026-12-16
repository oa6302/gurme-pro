-- İndirim, kampanya ve kupon yönetimi. Kupon = yalnızca kod girilince çalışan kampanya (coupon_only).
alter table tenant_settings add column min_margin int not null default 10 check (min_margin between 0 and 90);
alter table order_items add column discount integer not null default 0 check (discount >= 0), add column list_price integer;
alter table broadcasts add column group_id uuid;

create table campaign_customer_groups (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, name text not null, kind text not null check (kind in ('yeni','duzenli','uyuyan','harcama')),
  param int not null default 0 check (param >= 0), days int not null default 90 check (days between 1 and 730), created_at timestamptz not null default now(), unique (tenant_id, id), unique (tenant_id, name));
create table campaigns (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, name text not null check (length(name) between 2 and 80), description text not null default '',
  kind text not null check (kind in ('urun','sepet','xaly','birlikte','teslimat')), discount_type text not null default 'percent' check (discount_type in ('percent','amount','price')), value integer not null default 0 check (value >= 0),
  buy_qty int not null default 0, get_qty int not null default 0, min_cart integer not null default 0 check (min_cart >= 0), max_discount integer check (max_discount is null or max_discount > 0),
  group_id uuid, starts_at timestamptz not null default now(), ends_at timestamptz, priority int not null default 5 check (priority between 1 and 10), stackable boolean not null default false, with_coupon boolean not null default false,
  total_limit int check (total_limit is null or total_limit > 0), customer_limit int check (customer_limit is null or customer_limit > 0), stock_qty numeric(12,3) check (stock_qty is null or stock_qty > 0), stock_sold numeric(12,3) not null default 0, used int not null default 0,
  on_stock_end text not null default 'durdur' check (on_stock_end in ('durdur','onay')), status text not null default 'aktif' check (status in ('aktif','duraklatildi','onay_bekliyor','bitti','silindi')), coupon_only boolean not null default false,
  created_by text not null default '', created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (tenant_id, id),
  check (ends_at is null or ends_at > starts_at), check (discount_type <> 'percent' or kind = 'teslimat' or value between 1 and 100), check (kind <> 'xaly' or (buy_qty between 1 and 20 and get_qty between 1 and 20)), foreign key (tenant_id, group_id) references campaign_customer_groups(tenant_id, id));
create index campaigns_live on campaigns(tenant_id, status, starts_at);
create table campaign_products (tenant_id uuid not null, campaign_id uuid not null, product_id uuid not null, qty numeric(12,3) not null default 1 check (qty > 0), primary key (tenant_id, campaign_id, product_id), foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
create table campaign_categories (tenant_id uuid not null, campaign_id uuid not null, category_id uuid not null, primary key (tenant_id, campaign_id, category_id), foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id) on delete cascade, foreign key (tenant_id, category_id) references categories(tenant_id, id) on delete cascade);
-- Zaman kuralı: hangi günler ve saatler. Satır yoksa kampanya süresince her an geçerlidir.
create table campaign_rules (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, campaign_id uuid not null, weekdays int[] not null default '{1,2,3,4,5,6,7}', hour_from text not null default '00:00' check (hour_from ~ '^[0-2][0-9]:[0-5][0-9]$'), hour_to text not null default '24:00' check (hour_to ~ '^[0-2][0-9]:[0-5][0-9]$'), check (hour_to > hour_from), foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id) on delete cascade);
create table coupons (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, campaign_id uuid not null, code text not null check (code ~ '^[A-Z0-9]{3,20}$'), name text not null default '', max_uses int check (max_uses is null or max_uses > 0), per_customer int check (per_customer is null or per_customer > 0), used int not null default 0, active boolean not null default true, created_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, code), check (max_uses is null or used <= max_uses), foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id) on delete cascade);
create table coupon_usages (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, coupon_id uuid not null, order_id uuid not null, customer_key text not null, amount integer not null, released_at timestamptz, created_at timestamptz not null default now(), unique (tenant_id, coupon_id, order_id), foreign key (tenant_id, coupon_id) references coupons(tenant_id, id), foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
-- Siparişe uygulanan her indirimin donmuş kaydı. Kampanya sonradan değişse de bu satırlar değişmez.
create table campaign_usage_logs (id bigint generated always as identity primary key, tenant_id uuid not null, campaign_id uuid not null, campaign_name text not null, coupon_code text not null default '', order_id uuid not null, order_item_id uuid references order_items(id) on delete cascade, customer_key text not null, qty numeric(12,3) not null default 0, amount integer not null default 0, placed_amount integer not null default 0, proportional boolean not null default false, released_at timestamptz, created_at timestamptz not null default now(),
  foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id), foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
create index cul_c on campaign_usage_logs(tenant_id, campaign_id, created_at); create index cul_o on campaign_usage_logs(tenant_id, order_id);
create table campaign_notifications (tenant_id uuid not null, campaign_id uuid not null, broadcast_id uuid not null references broadcasts(id) on delete cascade, created_at timestamptz not null default now(), primary key (tenant_id, campaign_id, broadcast_id), foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id) on delete cascade);
create table campaign_analytics (tenant_id uuid not null, campaign_id uuid not null, day date not null, views int not null default 0, primary key (tenant_id, campaign_id, day), foreign key (tenant_id, campaign_id) references campaigns(tenant_id, id) on delete cascade);

do $$ declare t text; begin
  foreach t in array array['campaign_customer_groups','campaigns','campaign_products','campaign_categories','campaign_rules','coupons','coupon_usages','campaign_usage_logs','campaign_notifications','campaign_analytics'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t); execute format('grant select, insert, update on %I to gp_tenant', t);
  end loop; end $$;
grant delete on campaign_customer_groups, campaign_products, campaign_categories, campaign_rules, coupons to gp_tenant;
revoke update on campaign_usage_logs from gp_tenant; grant update (amount, released_at) on campaign_usage_logs to gp_tenant;
grant usage on all sequences in schema public to gp_tenant, gp_platform;

-- Net ürün satışı artık satırın kendi indiriminden hesaplanır.
do $$ declare d text; begin
  select pg_get_functiondef('refresh_sales(uuid)'::regprocedure) into d;
  d := replace(d, 'select i.line_total * (1 - case when o.subtotal > 0 then o.discount::numeric / o.subtotal else 0 end) as net', 'select (i.line_total - i.discount)::numeric as net');
  if position('i.line_total - i.discount' in d) = 0 then raise exception 'refresh_sales güncellenemedi'; end if;
  execute d;
end $$;
