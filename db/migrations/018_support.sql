-- Destek merkezi: talep numarası, kategori, öncelik, ilgili sayfa, atama, ayrıntılı durumlar, dosya eki, dahili not, okunma ve süre ölçümü.
create table if not exists support_categories (key text primary key, name text not null check (length(name) between 2 and 60), position int not null default 100, active boolean not null default true);
insert into support_categories(key,name,position) values
 ('hesap','Hesap ve giriş sorunları',1),('abonelik','Abonelik ve paketler',2),('odeme','Ödeme ve faturalandırma',3),('magaza','Mağaza ve yayınlama',4),('urun','Ürün ve kategori yönetimi',5),
 ('siparis','Sipariş yönetimi',6),('stok','Stok ve depo',7),('teslimat','Teslimat ve kurye',8),('masa','Masa ve rezervasyon',9),('personel','Personel ve yetkilendirme',10),
 ('tasarim','Tasarım ve marka',11),('teknik','Teknik sorun ve hata bildirimi',12),('ozellik','Özellik talebi',13),('diger','Diğer',99) on conflict do nothing;
alter table support_categories enable row level security; alter table support_categories force row level security;
create policy platform_all on support_categories to gp_platform using (true) with check (true);
create policy shared_read on support_categories for select to gp_tenant using (true);
grant select on support_categories to gp_tenant; grant select, insert, update, delete on support_categories to gp_platform;

create sequence if not exists support_ticket_no start 1001;
grant usage, select on sequence support_ticket_no to gp_tenant, gp_platform;
alter table support_tickets
  add column if not exists no bigint not null default nextval('support_ticket_no'),
  add column if not exists category text not null default 'diger',
  add column if not exists priority text not null default 'normal',
  add column if not exists page text not null default '',
  add column if not exists user_id uuid,
  add column if not exists assigned_to uuid references users(id) on delete set null,
  add column if not exists assigned_name text not null default '',
  add column if not exists first_response_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists tenant_seen_at timestamptz,
  add column if not exists platform_seen_at timestamptz;
create unique index if not exists support_tickets_no on support_tickets(no);
alter table support_tickets drop constraint if exists support_tickets_priority_check;
alter table support_tickets add constraint support_tickets_priority_check check (priority in ('normal','onemli','acil'));
-- Eski durumlar yeni adlarına taşınır: işletmenin yazdığı ve yanıt bekleyen talep, platformun yanıtladığı (işletmeden yanıt bekleyen) talep, kapalı talep.
alter table support_tickets drop constraint if exists support_tickets_status_check;
update support_tickets set status = case status when 'acik' then 'yanit_bekleniyor' when 'yanitlandi' then 'bilgi_bekleniyor' else status end where status in ('acik','yanitlandi');
update support_tickets set closed_at = coalesce(closed_at, updated_at) where status='kapali';
alter table support_tickets alter column status set default 'yeni';
alter table support_tickets add constraint support_tickets_status_check check (status in ('yeni','inceleniyor','bilgi_bekleniyor','yanit_bekleniyor','cozumlendi','kapali'));
update support_tickets k set first_response_at = (select min(created_at) from support_messages m where m.ticket_id=k.id and m.from_platform) where first_response_at is null;

alter table support_messages add column if not exists internal boolean not null default false, add column if not exists media_id uuid;
alter table support_messages drop constraint if exists support_messages_internal_platform;
alter table support_messages add constraint support_messages_internal_platform check (not internal or from_platform);

-- İşletme: dahili notları hiçbir sorguyla göremez; yalnızca kendi adına ve dahili olmayan mesaj ekleyebilir; geçmiş mesajları değiştiremez veya silemez.
drop policy if exists tenant_iso on support_messages;
create policy tenant_read on support_messages for select to gp_tenant using (tenant_id = current_tenant() and not internal);
create policy tenant_add on support_messages for insert to gp_tenant with check (tenant_id = current_tenant() and not internal and not from_platform);
-- İşletme talebi silemez; yalnızca durum, okunma ve süre alanlarını değiştirebilir (öncelik, atama ve kategori platformdadır).
revoke update, delete on support_tickets from gp_tenant;
grant update (status, updated_at, resolved_at, closed_at, tenant_seen_at) on support_tickets to gp_tenant;
create index if not exists support_tickets_tenant on support_tickets(tenant_id, updated_at desc);
