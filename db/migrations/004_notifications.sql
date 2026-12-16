-- Çift taraflı bildirim sistemi
-- notifications            : bir olayın BİR kişiye bildirimi (uygulama içi kayıt, okundu bilgisi kişiye özeldir)
-- notification_deliveries  : o bildirimin dış kanallardan (e-posta, web push, android push, sms) her bir gönderimi = kuyruk

alter table tenant_settings add column notify jsonb not null default '{}';
alter table tenant_memberships add column notify jsonb not null default '{}';
alter table customers add column notify jsonb not null default '{}';

create table notifications (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants(id) on delete cascade,
  audience text not null check (audience in ('musteri','isletme','platform')),
  user_id uuid references users(id) on delete cascade, customer_id uuid, order_id uuid,
  recipient text generated always as (coalesce(user_id::text, customer_id::text, 'siparis:' || order_id::text)) stored,
  type text not null, event_key text not null, priority int not null default 2 check (priority between 1 and 3),
  title text not null, body text not null default '', link text not null default '',
  created_at timestamptz not null default now(), read_at timestamptz, hidden_at timestamptz,
  check ((audience = 'platform') = (tenant_id is null)), check (audience <> 'musteri' or (customer_id is not null or order_id is not null)), check (audience = 'musteri' or user_id is not null),
  -- Aynı olay aynı kişiye ikinci kez yazılamaz.
  unique nulls not distinct (tenant_id, audience, recipient, event_key), unique (tenant_id, id),
  foreign key (tenant_id, customer_id) references customers(tenant_id, id) on delete cascade, foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);
create index notifications_user on notifications(user_id, created_at desc) where hidden_at is null;
create index notifications_cust on notifications(tenant_id, customer_id, created_at desc) where hidden_at is null;
create index notifications_unread on notifications(user_id, tenant_id) where read_at is null and hidden_at is null;

create table push_subscriptions (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants(id) on delete cascade, kind text not null check (kind in ('web','android')),
  audience text not null check (audience in ('musteri','isletme','platform')), user_id uuid references users(id) on delete cascade, customer_id uuid, order_id uuid,
  endpoint text not null, p256dh text not null default '', auth text not null default '', device text not null default '', created_at timestamptz not null default now(),
  check ((audience = 'platform') = (tenant_id is null)), unique nulls not distinct (tenant_id, audience, user_id, customer_id, order_id, endpoint),
  foreign key (tenant_id, customer_id) references customers(tenant_id, id) on delete cascade, foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade);

create table notification_deliveries (
  id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants(id) on delete cascade, notification_id uuid not null references notifications(id) on delete cascade,
  channel text not null check (channel in ('email','web_push','android_push','sms','whatsapp')), target text not null, subscription_id uuid references push_subscriptions(id) on delete set null,
  title text not null, body text not null, marketing boolean not null default false, priority int not null default 2,
  status text not null default 'kuyrukta' check (status in ('kuyrukta','gonderiliyor','gonderildi','hata','atlandi')), attempts int not null default 0,
  scheduled_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '24 hours', claimed_at timestamptz, sent_at timestamptz, provider text not null default '', provider_ref text not null default '', error text not null default '',
  created_at timestamptz not null default now(), unique (notification_id, channel, target));
create index deliveries_queue on notification_deliveries(priority, scheduled_at) where status in ('kuyrukta','gonderiliyor');
create index deliveries_tenant on notification_deliveries(tenant_id, created_at desc);

create table broadcasts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('kampanya','yeni_urun')), title text not null check (length(title) between 3 and 80), body text not null check (length(body) between 3 and 500),
  link text not null default '', scheduled_at timestamptz not null default now(), status text not null default 'bekliyor' check (status in ('bekliyor','gonderildi','iptal')), recipients int not null default 0, created_by text not null, created_at timestamptz not null default now());
create table stock_alerts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, product_id uuid not null, customer_id uuid not null, created_at timestamptz not null default now(), unique (tenant_id, product_id, customer_id),
  foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade, foreign key (tenant_id, customer_id) references customers(tenant_id, id) on delete cascade);
-- Pazarlama izni kaydı: değiştirilemez, yalnızca eklenir (ispat yükümlülüğü).
create table consent_logs (
  id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, customer_id uuid not null, granted boolean not null, source text not null, created_at timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references customers(tenant_id, id) on delete cascade);

do $$ declare t text; begin
  foreach t in array array['notifications','push_subscriptions','notification_deliveries','broadcasts','stock_alerts','consent_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t);
    execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
end $$;
grant update, delete on push_subscriptions, broadcasts, stock_alerts to gp_tenant;
grant update (title, body, read_at, hidden_at, created_at) on notifications to gp_tenant;
grant delete on notifications to gp_tenant;
grant usage on all sequences in schema public to gp_tenant, gp_platform;
