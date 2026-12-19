-- İşletme ayarları: alan adının barındırmaya bağlanma durumu ayrı tutulur (DNS doğrulandı ≠ yayında). Son dışa aktarma kaydı.
alter table tenant_domains add column if not exists hosting text not null default 'bekliyor', add column if not exists hosting_note text not null default '', add column if not exists checked_at timestamptz;
alter table tenant_domains drop constraint if exists tenant_domains_hosting_check;
alter table tenant_domains add constraint tenant_domains_hosting_check check (hosting in ('bekliyor','eklendi','hata'));
update tenant_domains set hosting='bekliyor' where hosting is null;
alter table tenant_settings add column if not exists kep text not null default '';
