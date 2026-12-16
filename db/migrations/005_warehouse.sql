-- Depo, envanter ve stok yönetimi
-- Kural: stok miktarı hiçbir yerden doğrudan yazılamaz. Uygulama yalnızca stock_movements'a satır ekler;
-- warehouse_inventory bu defterden tetikleyiciyle türetilir. Defter satırları değiştirilemez ve silinemez.

insert into permissions(key,name) values ('depo_onay','Depo tanımlama, transfer ve sayım onayı'),('satinalma','Tedarikçi ve satın alma'),('maliyet','Alış fiyatı ve maliyetleri görme');
update permissions set name='Stok giriş, çıkış, sayım ve transfer talebi' where key='stok';
insert into roles(key,name,position) values ('depo_yoneticisi','Depo yöneticisi',6),('depo_personeli','Depo personeli',7),('stok_sorumlusu','Stok sorumlusu',8),('satinalma_sorumlusu','Satın alma sorumlusu',9);
insert into role_permissions select r, p from unnest(array['sahip','yonetici']) r, unnest(array['depo_onay','satinalma','maliyet']) p;
insert into role_permissions values ('urun_yoneticisi','maliyet'),('depo_yoneticisi','stok'),('depo_yoneticisi','depo_onay'),('depo_yoneticisi','satinalma'),('depo_yoneticisi','maliyet'),
  ('depo_personeli','stok'),('stok_sorumlusu','stok'),('stok_sorumlusu','depo_onay'),('satinalma_sorumlusu','satinalma'),('satinalma_sorumlusu','maliyet');
-- Rolün üzerine kişi bazında izin ekleme/çıkarma: {"add":["rapor"],"remove":["stok"]}
alter table tenant_memberships add column perm_overrides jsonb not null default '{}';
create function member_can(p_role text, p_over jsonb, p_perm text) returns boolean language sql stable as $$
  select coalesce(p_over->'add' ? p_perm, false) or (exists (select 1 from role_permissions where role_key=p_role and permission_key=p_perm) and not coalesce(p_over->'remove' ? p_perm, false)) $$;

alter table tenant_settings add column expiry_days jsonb not null default '[30,15,7]';
alter table stock_alerts rename to back_in_stock_requests;

create table suppliers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, name text not null check (length(name) >= 2), contact text not null default '', phone text not null default '', email text not null default '', address text not null default '', tax text not null default '', note text not null default '',
  active boolean not null default true, created_at timestamptz not null default now(), unique (tenant_id, id));
alter table products add column supplier_id uuid, add foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id);
-- Koli, kasa, çuval gibi alış birimleri: factor = ürünün satış biriminde karşılığı (1 koli = 12 adet)
create table product_packs (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, product_id uuid not null, name text not null, factor numeric(12,3) not null check (factor > 0), unique (tenant_id, product_id, name), unique (tenant_id, id), foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
create table branch_prices (tenant_id uuid not null, branch_id uuid not null, product_id uuid not null, variant_id uuid, price integer not null check (price >= 0), unique nulls not distinct (tenant_id, branch_id, product_id, variant_id),
  foreign key (tenant_id, branch_id) references branches(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id) on delete cascade);

create table warehouses (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid not null, name text not null check (length(name) >= 2), code text not null, kind text not null default 'magaza' check (kind in ('ana','soguk','kuru','sube','magaza')),
  address text not null default '', note text not null default '', manager_id uuid references users(id) on delete set null,
  sells boolean not null default true, priority int not null default 10, active boolean not null default true, created_at timestamptz not null default now(), unique (tenant_id, id), unique (tenant_id, code), foreign key (tenant_id, branch_id) references branches(tenant_id, id));
-- Satırı olan personel yalnızca listedeki depolarda işlem yapar; satırı olmayan personel (şube sınırı dışında) hepsinde.
create table warehouse_users (tenant_id uuid not null, warehouse_id uuid not null, user_id uuid not null references users(id) on delete cascade, primary key (tenant_id, warehouse_id, user_id), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id) on delete cascade);
create table warehouse_locations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, warehouse_id uuid not null, code text not null, name text not null default '', unique (tenant_id, id), unique (tenant_id, warehouse_id, code), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id) on delete cascade);
create table warehouse_levels (tenant_id uuid not null, warehouse_id uuid not null, product_id uuid not null, variant_id uuid, min_qty numeric(12,3) not null default 0 check (min_qty >= 0), max_qty numeric(12,3), location_id uuid, unique nulls not distinct (tenant_id, warehouse_id, product_id, variant_id), check (max_qty is null or max_qty >= min_qty),
  foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id) on delete cascade, foreign key (tenant_id, location_id) references warehouse_locations(tenant_id, id));
create table stock_batches (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, product_id uuid not null, variant_id uuid, lot text not null default '', produced_on date, expires_on date, producer text not null default '', supplier_id uuid,
  unit_cost integer check (unit_cost is null or unit_cost >= 0), created_at timestamptz not null default now(), unique (tenant_id, id), check (expires_on is null or produced_on is null or expires_on >= produced_on),
  foreign key (tenant_id, product_id) references products(tenant_id, id), foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id), foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id));
create index batches_p on stock_batches(tenant_id, product_id, expires_on);
create table warehouse_inventory (
  tenant_id uuid not null, warehouse_id uuid not null, batch_id uuid not null, product_id uuid not null, variant_id uuid, qty numeric(14,3) not null check (qty >= 0), updated_at timestamptz not null default now(), primary key (tenant_id, warehouse_id, batch_id),
  foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id), foreign key (tenant_id, batch_id) references stock_batches(tenant_id, id));
create index winv_p on warehouse_inventory(tenant_id, product_id, warehouse_id);

create table stock_movements (
  id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, warehouse_id uuid not null, batch_id uuid not null, product_id uuid not null, variant_id uuid,
  delta numeric(14,3) not null check (delta <> 0),
  kind text not null check (kind in ('giris','cikis','siparis','siparis_iade','transfer_cikis','transfer_giris','fire','sayim','duzeltme')), reason text not null default '', unit_cost integer,
  ref_type text not null default '', ref_id uuid, day date not null default (now() at time zone 'Europe/Istanbul')::date, user_id uuid, actor text not null, note text not null default '', created_at timestamptz not null default now(),
  foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id), foreign key (tenant_id, batch_id) references stock_batches(tenant_id, id));
create index mov_t on stock_movements(tenant_id, created_at desc); create index mov_p on stock_movements(tenant_id, product_id, day); create index mov_ref on stock_movements(tenant_id, ref_type, ref_id);

create table stock_reservations (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null, order_item_id uuid not null references order_items(id) on delete cascade, warehouse_id uuid not null, product_id uuid not null, variant_id uuid, qty numeric(12,3) not null check (qty > 0),
  status text not null default 'aktif' check (status in ('aktif','kullanildi','birakildi')), created_at timestamptz not null default now(), closed_at timestamptz,
  foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade, foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id));
create index resv_active on stock_reservations(tenant_id, product_id, warehouse_id) where status='aktif'; create index resv_o on stock_reservations(tenant_id, order_id);

create table stock_transfers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, from_id uuid not null, to_id uuid not null, status text not null default 'hazirlaniyor' check (status in ('hazirlaniyor','yolda','teslim','iptal')),
  expected_on date, note text not null default '', requested_by text not null, approved_by text not null default '', received_by text not null default '', created_at timestamptz not null default now(), shipped_at timestamptz, closed_at timestamptz,
  unique (tenant_id, id), unique (tenant_id, no), check (from_id <> to_id), foreign key (tenant_id, from_id) references warehouses(tenant_id, id), foreign key (tenant_id, to_id) references warehouses(tenant_id, id));
create table stock_transfer_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, transfer_id uuid not null, product_id uuid not null, variant_id uuid, qty numeric(12,3) not null check (qty > 0), foreign key (tenant_id, transfer_id) references stock_transfers(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id));

create table inventory_counts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, warehouse_id uuid not null, status text not null default 'sayiliyor' check (status in ('sayiliyor','onay_bekliyor','onaylandi','iptal')),
  created_by text not null, approved_by text not null default '', created_at timestamptz not null default now(), closed_at timestamptz, unique (tenant_id, id), unique (tenant_id, no), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id));
create table inventory_count_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, count_id uuid not null, product_id uuid not null, variant_id uuid, batch_id uuid not null, system_qty numeric(12,3) not null, counted_qty numeric(12,3) check (counted_qty is null or counted_qty >= 0), note text not null default '',
  unique (tenant_id, count_id, batch_id), foreign key (tenant_id, count_id) references inventory_counts(tenant_id, id) on delete cascade, foreign key (tenant_id, batch_id) references stock_batches(tenant_id, id));
create table stock_adjustments (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, count_id uuid, movement_id bigint not null references stock_movements(id), delta numeric(14,3) not null, reason text not null default '', approved_by text not null, created_at timestamptz not null default now());

create table purchase_orders (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, supplier_id uuid not null, warehouse_id uuid not null, status text not null default 'taslak' check (status in ('taslak','onay_bekliyor','siparis_verildi','kismi','tamamlandi','iptal')),
  expected_on date, note text not null default '', created_by text not null, approved_by text not null default '', created_at timestamptz not null default now(), closed_at timestamptz, unique (tenant_id, id), unique (tenant_id, no),
  foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id));
create table purchase_order_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, purchase_id uuid not null, product_id uuid not null, variant_id uuid, qty numeric(12,3) not null check (qty > 0), received numeric(12,3) not null default 0 check (received >= 0), unit_price integer not null default 0 check (unit_price >= 0),
  foreign key (tenant_id, purchase_id) references purchase_orders(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id));
create table goods_receipts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, warehouse_id uuid not null, supplier_id uuid, purchase_id uuid, doc_no text not null default '', day date not null, media_id uuid, total integer, note text not null default '', actor text not null, created_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, no), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id), foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, purchase_id) references purchase_orders(tenant_id, id), foreign key (tenant_id, media_id) references media(tenant_id, id));
create table waste_records (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, warehouse_id uuid not null, product_id uuid not null, variant_id uuid, batch_id uuid not null, qty numeric(12,3) not null check (qty > 0), kind text not null check (kind in ('bozulma','kirik','skt','tartim','eksik','diger')),
  cost integer, note text not null default '', actor text not null, day date not null default (now() at time zone 'Europe/Istanbul')::date, created_at timestamptz not null default now(), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id), foreign key (tenant_id, product_id) references products(tenant_id, id));
create table stock_alerts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('tukendi','kritik','skt_yakin','skt_gecti','transfer_gecikti','satinalma_gecikti')), warehouse_id uuid, product_id uuid, variant_id uuid, ref_id uuid, level int not null default 0, text text not null, opened_at timestamptz not null default now(), resolved_at timestamptz);
create unique index alerts_open on stock_alerts(tenant_id, kind, warehouse_id, product_id, variant_id, ref_id, level) nulls not distinct where resolved_at is null;

do $$ declare t text; begin
  foreach t in array array['suppliers','product_packs','branch_prices','warehouses','warehouse_users','warehouse_locations','warehouse_levels','stock_batches','warehouse_inventory','stock_movements','stock_reservations','stock_transfers','stock_transfer_items',
    'inventory_counts','inventory_count_items','stock_adjustments','purchase_orders','purchase_order_items','goods_receipts','waste_records','stock_alerts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t);
    execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
  foreach t in array array['suppliers','product_packs','branch_prices','warehouses','warehouse_users','warehouse_locations','warehouse_levels','stock_reservations','stock_transfers','inventory_counts','inventory_count_items','purchase_orders','purchase_order_items','stock_alerts'] loop
    execute format('grant update, delete on %I to gp_tenant', t);
  end loop;
end $$;
-- Stok bakiyesi uygulama rolüne kapalıdır; yalnızca aşağıdaki tetikleyici yazar.
revoke insert on warehouse_inventory from gp_tenant;
grant update (unit_cost) on stock_batches to gp_tenant;
revoke update, delete on stock_movements, stock_adjustments, waste_records, goods_receipts from gp_platform;
grant usage on all sequences in schema public to gp_tenant, gp_platform;

create function apply_movement() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from stock_batches b where b.tenant_id=new.tenant_id and b.id=new.batch_id and b.product_id=new.product_id and b.variant_id is not distinct from new.variant_id) then raise exception 'Parti ve ürün eşleşmiyor'; end if;
  if new.delta > 0 then
    insert into warehouse_inventory(tenant_id,warehouse_id,batch_id,product_id,variant_id,qty) values (new.tenant_id,new.warehouse_id,new.batch_id,new.product_id,new.variant_id,new.delta)
      on conflict (tenant_id,warehouse_id,batch_id) do update set qty=warehouse_inventory.qty+excluded.qty, updated_at=now();
  else
    update warehouse_inventory set qty=qty+new.delta, updated_at=now() where tenant_id=new.tenant_id and warehouse_id=new.warehouse_id and batch_id=new.batch_id;
    if not found then raise exception 'Bu partide stok yok' using errcode='23514'; end if;
  end if;
  return new;
end $$;
grant create on schema public to gp_platform;
alter function apply_movement() owner to gp_platform;
revoke create on schema public from gp_platform;
create trigger movement_apply after insert on stock_movements for each row execute function apply_movement();

/* Depo ve ürün bazında durum. sellable: tarihi geçmemiş miktar − aktif rezervasyon */
create view stock_status with (security_invoker = true) as
  select k.tenant_id, k.warehouse_id, w.branch_id, w.sells and w.active as sells, k.product_id, k.variant_id, sum(k.on_hand) as on_hand, sum(k.expired) as expired, sum(k.reserved) as reserved, greatest(0, sum(k.on_hand) - sum(k.expired) - sum(k.reserved)) as sellable
  from (select i.tenant_id, i.warehouse_id, i.product_id, i.variant_id, i.qty as on_hand, case when b.expires_on < (now() at time zone 'Europe/Istanbul')::date then i.qty else 0 end as expired, 0::numeric as reserved from warehouse_inventory i join stock_batches b on b.tenant_id=i.tenant_id and b.id=i.batch_id
        union all select tenant_id, warehouse_id, product_id, variant_id, 0, 0, qty from stock_reservations where status='aktif') k
  join warehouses w on w.tenant_id=k.tenant_id and w.id=k.warehouse_id group by 1,2,3,4,5,6;
grant select on stock_status to gp_tenant, gp_platform;
