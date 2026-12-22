-- Ödeme ayarları: banka hesabına açıklama, ayarların eşzamanlı kaydına karşı sürüm, online ödeme komisyonunun işletmenin anlaşmasına göre tahmini.
alter table bank_accounts add column if not exists note text not null default '';
alter table tenant_settings add column if not exists pay_version int not null default 0,
  add column if not exists online_fee_bp int not null default 0 check (online_fee_bp between 0 and 2000),
  add column if not exists online_fee_fixed int not null default 0 check (online_fee_fixed between 0 and 100000);
