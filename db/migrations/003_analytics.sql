-- Akıllı İşletme Analiz Modülü
-- Tanımlar:  ciro = iptal ve iade dışındaki siparişlerin toplamı (sipariş tarihine göre)
--            tahsilat = ödemesi alınmış siparişlerin toplamı
--            brüt kâr = indirim düşülmüş ürün satışı − sipariş anındaki ürün maliyeti (teslimat ücreti hariç)
--            net kâr = brüt kâr + teslimat geliri − kayıtlı giderler (yalnızca maliyet ve gider kaydı varsa)

alter table products add column cost integer check (cost is null or cost >= 0), add column extra_cost integer check (extra_cost is null or extra_cost >= 0);
alter table product_variants add column cost integer check (cost is null or cost >= 0);
alter table order_items add column unit_cost integer, add column category_id uuid, add column category_name text not null default '';
alter table orders add column completed_at timestamptz, add column cancelled_at timestamptz, add column returned_at timestamptz;
alter table orders drop constraint orders_status_check;
alter table orders add constraint orders_status_check check (status in ('alindi','onaylandi','hazirlaniyor','yolda','tamamlandi','iptal','iade'));
alter table tenant_settings add column report_email boolean not null default false;
create index orders_phone on orders(tenant_id, contact_phone);
create index order_items_p on order_items(tenant_id, product_id);

create table expenses (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, day date not null, kind text not null, amount integer not null check (amount > 0), note text not null default '', created_at timestamptz not null default now());
create index expenses_d on expenses(tenant_id, day);

-- Özet tablolar. Siparişlerin tamamı her açılışta taranmaz: değişen günler işaretlenir, yalnızca o günler yeniden hesaplanır.
create table sales_hourly (
  tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid not null, day date not null, hour int not null,
  orders int not null, completed int not null, cancelled int not null, returned int not null, revenue bigint not null, completed_total bigint not null, cancelled_total bigint not null, returned_total bigint not null,
  collected bigint not null, discount bigint not null, delivery_fee bigint not null, primary key (tenant_id, branch_id, day, hour));
create table sales_product_hourly (
  tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid not null, day date not null, hour int not null, product_id uuid not null, category_id uuid, unit text not null,
  qty numeric(14,3) not null, orders int not null, revenue numeric(16,4) not null, cost numeric(16,4) not null, costed_revenue numeric(16,4) not null);
create index sph on sales_product_hourly(tenant_id, day, product_id);
create table analytics_dirty (tenant_id uuid not null, day date not null, primary key (tenant_id, day));
create table business_reports (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('gunluk','haftalik')), period_start date not null, period_end date not null, data jsonb not null, created_at timestamptz not null default now(), unique (tenant_id, kind, period_start));

do $$ declare t text; begin
  foreach t in array array['expenses','sales_hourly','sales_product_hourly','analytics_dirty','business_reports'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_tenant, gp_platform', t);
  end loop;
end $$;

create function ist_day(ts timestamptz) returns date language sql stable as $$ select (ts at time zone 'Europe/Istanbul')::date $$;
create function mark_sales_dirty() returns trigger language plpgsql as $$
begin
  if tg_op <> 'INSERT' then insert into analytics_dirty values (old.tenant_id, ist_day(old.created_at)) on conflict do nothing; end if;
  if tg_op <> 'DELETE' then insert into analytics_dirty values (new.tenant_id, ist_day(new.created_at)) on conflict do nothing; end if;
  return null;
end $$;
create trigger orders_dirty after insert or delete or update of status, pay_status, total, subtotal, discount, created_at, branch_id on orders for each row execute function mark_sales_dirty();
-- Kalem değişiklikleri (tartım) her zaman sipariş tutarını da güncellediği için ayrı tetikleyici gerekmez.

create function refresh_sales(p_tenant uuid) returns int language plpgsql as $$
declare days date[];
begin
  if not exists (select 1 from analytics_dirty where tenant_id = p_tenant) then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('satis:' || p_tenant::text));
  with d as (delete from analytics_dirty where tenant_id = p_tenant returning day) select array_agg(day) into days from d;
  if days is null then return 0; end if;
  delete from sales_hourly where tenant_id = p_tenant and day = any(days);
  delete from sales_product_hourly where tenant_id = p_tenant and day = any(days);
  insert into sales_hourly
    select o.tenant_id, o.branch_id, ist_day(o.created_at), extract(hour from o.created_at at time zone 'Europe/Istanbul')::int,
      count(*) filter (where status not in ('iptal','iade')), count(*) filter (where status='tamamlandi'), count(*) filter (where status='iptal'), count(*) filter (where status='iade'),
      coalesce(sum(total) filter (where status not in ('iptal','iade')),0), coalesce(sum(total) filter (where status='tamamlandi'),0), coalesce(sum(total) filter (where status='iptal'),0), coalesce(sum(total) filter (where status='iade'),0),
      coalesce(sum(total) filter (where pay_status='odendi' and status not in ('iptal','iade')),0), coalesce(sum(discount) filter (where status not in ('iptal','iade')),0), coalesce(sum(delivery_fee) filter (where status not in ('iptal','iade')),0)
    from orders o where o.tenant_id = p_tenant and o.created_at >= (select min(x) from unnest(days) x)::timestamp at time zone 'Europe/Istanbul' and o.created_at < ((select max(x) from unnest(days) x) + 1)::timestamp at time zone 'Europe/Istanbul' and ist_day(o.created_at) = any(days)
    group by 1,2,3,4;
  insert into sales_product_hourly
    select o.tenant_id, o.branch_id, ist_day(o.created_at), extract(hour from o.created_at at time zone 'Europe/Istanbul')::int, i.product_id, min(i.category_id::text)::uuid, i.unit,
      sum(coalesce(i.actual_qty,i.qty)), count(distinct o.id), sum(r.net),
      coalesce(sum(i.unit_cost * coalesce(i.actual_qty,i.qty) / (case when i.unit in ('gram','ml') then 100 else 1 end)),0), coalesce(sum(r.net) filter (where i.unit_cost is not null),0)
    from orders o join order_items i on i.tenant_id=o.tenant_id and i.order_id=o.id
      cross join lateral (select i.line_total * (1 - case when o.subtotal > 0 then o.discount::numeric / o.subtotal else 0 end) as net) r
    where o.tenant_id = p_tenant and o.status not in ('iptal','iade') and i.product_id is not null
      and o.created_at >= (select min(x) from unnest(days) x)::timestamp at time zone 'Europe/Istanbul' and o.created_at < ((select max(x) from unnest(days) x) + 1)::timestamp at time zone 'Europe/Istanbul' and ist_day(o.created_at) = any(days)
    group by 1,2,3,4,5,7;
  return array_length(days,1);
end $$;
