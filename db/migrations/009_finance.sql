-- Gelir-gider, tedarikçi ödemeleri, kasa sayımı; hassas işlemlerde yeniden şifre
insert into permissions(key,name) values ('finans','Gelir, gider ve kasa');
insert into role_permissions select r, 'finans' from unnest(array['sahip','yonetici','muhasebe']) r;
alter table sessions add column confirmed_at timestamptz not null default now();
create table finance_entries (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid, kind text not null check (kind in ('gelir','gider','tedarikci')), category text not null check (length(category) between 2 and 60),
  amount integer not null check (amount > 0), method text not null check (method in ('nakit','banka','kart')), day date not null, note text not null default '', supplier_id uuid, media_id uuid, actor text not null, created_at timestamptz not null default now(),
  void_at timestamptz, void_by text, void_note text, unique (tenant_id, id), check ((kind = 'tedarikci') = (supplier_id is not null)), check ((void_at is null) = (void_by is null)),
  foreign key (tenant_id, branch_id) references branches(tenant_id, id), foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, media_id) references media(tenant_id, id));
create index fe_day on finance_entries(tenant_id, day);
create table cash_counts (id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid, counted integer not null check (counted >= 0), expected integer not null, note text not null default '', actor text not null, created_at timestamptz not null default now(), foreign key (tenant_id, branch_id) references branches(tenant_id, id));
-- Giderler tek yerde tutulur: eski tablo buraya taşınır.
insert into finance_entries(tenant_id,kind,category,amount,method,day,note,actor) select tenant_id,'gider',case when length(kind)>=2 then left(kind,60) else 'Diğer gider' end,amount,'banka',day,coalesce(note,''),'aktarım' from expenses where amount>0;
drop table expenses;
do $$ declare t text; begin
  foreach t in array array['finance_entries','cash_counts'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t); execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
end $$;
-- Tutar ve gün sonradan değiştirilemez; kayıt yalnızca gerekçesiyle iptal edilir.
grant update (void_at, void_by, void_note) on finance_entries to gp_tenant;
grant usage on all sequences in schema public to gp_tenant, gp_platform;
