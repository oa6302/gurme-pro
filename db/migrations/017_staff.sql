-- Personel ve yetki yönetimi: işletmeye özel roller, telefon ve pozisyon, işletmeden çıkarılma kaydı (silmeden), davet zamanı.
insert into roles(key,name,position) values ('ozel','Özel rol',99) on conflict do nothing;

create table if not exists tenant_custom_roles (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null check (length(name) between 2 and 40), perms text[] not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, id));
alter table tenant_custom_roles enable row level security; alter table tenant_custom_roles force row level security;
create policy platform_all on tenant_custom_roles to gp_platform using (true) with check (true);
create policy tenant_iso on tenant_custom_roles to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant());
grant select, insert, update, delete on tenant_custom_roles to gp_tenant, gp_platform;

alter table tenant_memberships
  add column if not exists phone text not null default '',
  add column if not exists title text not null default '',
  add column if not exists custom_role_id uuid,
  add column if not exists invited_at timestamptz,
  add column if not exists removed_at timestamptz,
  add column if not exists removed_by text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'tenant_memberships_custom_role_fk') then
    alter table tenant_memberships add constraint tenant_memberships_custom_role_fk foreign key (tenant_id, custom_role_id) references tenant_custom_roles(tenant_id, id);
  end if;
end $$;
-- Çıkarılan kişi panele giremez; kaydı ve geçmiş işlemleri korunur.
alter table tenant_memberships drop constraint if exists tenant_memberships_removed_inactive;
alter table tenant_memberships add constraint tenant_memberships_removed_inactive check (removed_at is null or not active);
create index if not exists activity_t_user on activity_logs(tenant_id, user_id, created_at desc);
-- Kasiyer: sipariş görür, tahsilat alır, masa hesabını kapatır. Ayarlara ve personele erişemez.
insert into roles(key,name,position) values ('kasiyer','Kasiyer',15) on conflict do nothing;
insert into role_permissions select 'kasiyer', p from unnest(array['siparis','tahsilat','masa','musteri']) p where exists (select 1 from permissions where key=p) on conflict do nothing;
