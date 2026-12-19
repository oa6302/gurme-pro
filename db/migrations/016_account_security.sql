-- Hesap güvenliği: bekleyen 2FA kurulumu (şifreli, süreli), kod tekrarı koruması,
-- tek kullanımlık kurtarma kodları, oturum cihaz bilgisi ve tanınan cihazlar.
alter table users
  add column if not exists totp_pending text,
  add column if not exists totp_pending_at timestamptz,
  add column if not exists totp_last_step bigint,
  add column if not exists password_changed_at timestamptz;

alter table sessions
  add column if not exists device text not null default '',
  add column if not exists last_seen_at timestamptz not null default now();

create table if not exists user_recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  code_hash text not null, used_at timestamptz, created_at timestamptz not null default now(),
  unique (user_id, code_hash));
create index if not exists user_recovery_codes_user on user_recovery_codes(user_id) where used_at is null;

create table if not exists user_known_devices (
  user_id uuid not null references users(id) on delete cascade,
  device_hash text not null, device text not null, first_seen_at timestamptz not null default now(), last_seen_at timestamptz not null default now(),
  primary key (user_id, device_hash));

-- Yalnızca platform rolü (sunucu) erişir; işletme rolü bu tablolara hiç dokunamaz.
grant select, insert, update, delete on user_recovery_codes, user_known_devices to gp_platform;
revoke all on user_recovery_codes, user_known_devices from gp_tenant;
alter table user_recovery_codes enable row level security; alter table user_recovery_codes force row level security;
create policy platform_all on user_recovery_codes to gp_platform using (true) with check (true);
alter table user_known_devices enable row level security; alter table user_known_devices force row level security;
create policy platform_all on user_known_devices to gp_platform using (true) with check (true);
