-- Tedarikçi, satın alma, mal kabul, alış faturası, cari hesap, ödeme planı, ödeme, QR kod.
-- Para tutarları kuruş (integer), miktarlar numeric. Mali hareketler silinmez; düzeltme ve iptal ayrı kayıttır.
insert into permissions(key,name) values ('satinalma_onay','Satın alma, mal kabul ve fatura onayı'),('cari','Tedarikçi borcu, ödeme planı ve ödemeler'),('qr','QR kod, etiket ve tarama') on conflict do nothing;
insert into role_permissions select r, p from (values ('sahip','satinalma_onay'),('sahip','cari'),('sahip','qr'),('yonetici','satinalma_onay'),('yonetici','cari'),('yonetici','qr'),('muhasebe','cari'),
  ('satinalma_sorumlusu','qr'),('depo_yoneticisi','qr'),('depo_yoneticisi','satinalma_onay'),('depo_personeli','qr'),('stok_sorumlusu','qr'),('sube_yoneticisi','qr')) x(r, p)
  where exists (select 1 from roles where key=x.r) on conflict do nothing;

-- ── Tedarikçi ──
alter table suppliers rename column tax to tax_no;
alter table suppliers add column kind text not null default 'diger', add column tax_office text not null default '', add column iban text not null default '', add column bank text not null default '',
  add column groups text not null default '', add column pay_method text not null default '', add column terms_days int check (terms_days is null or terms_days between 0 and 365),
  add column rating smallint check (rating between 1 and 5), add column archived_at timestamptz;
create table supplier_contacts (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, supplier_id uuid not null, name text not null check (length(name) >= 2), role text not null default '', phone text not null default '', email text not null default '',
  created_at timestamptz not null default now(), foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id) on delete cascade);
create table supplier_products (tenant_id uuid not null references tenants(id) on delete cascade, supplier_id uuid not null, product_id uuid not null, code text not null default '', last_price integer check (last_price >= 0), last_on date, lead_days int check (lead_days between 0 and 180), active boolean not null default true,
  created_at timestamptz not null default now(), primary key (tenant_id, supplier_id, product_id), foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
-- Fiyat ürünün satış birimi içindir (kg, adet ya da 100 g); stok maliyetiyle aynı ölçü.
create table supplier_price_history (id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, supplier_id uuid not null, product_id uuid not null, unit_price integer not null check (unit_price >= 0),
  source text not null check (source in ('satinalma','mal_kabul','fatura','elle')), ref_id uuid, day date not null, created_at timestamptz not null default now(),
  foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
create index sph_p on supplier_price_history(tenant_id, product_id, day desc);
create table procurement_settings (tenant_id uuid primary key references tenants(id) on delete cascade, approval_limit integer check (approval_limit >= 0), remind_days int not null default 1 check (remind_days between 0 and 30), soon_days int not null default 3 check (soon_days between 1 and 30));

-- ── Satın alma ──
alter table purchase_orders drop constraint purchase_orders_status_check;
alter table purchase_orders add constraint purchase_orders_status_check check (status in ('taslak','onay_bekliyor','onaylandi','siparis_verildi','hazirlaniyor','kismi','teslim_alindi','fatura_bekleniyor','tamamlandi','iptal'));
alter table purchase_orders add column sent_at timestamptz, add column cancel_note text not null default '';
alter table purchase_order_items add column discount integer not null default 0 check (discount >= 0), add column tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 100);

-- ── Mal kabul: sayım ayrı, stok girişi onayla ──
alter table goods_receipts add column status text not null default 'onaylandi' check (status in ('bekliyor','onaylandi','reddedildi')), add column approved_by text, add column approved_at timestamptz, add column issues text not null default '';
create table goods_receipt_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, receipt_id uuid not null, purchase_item_id uuid, product_id uuid not null, variant_id uuid,
  ordered numeric(14,3), received numeric(14,3) not null check (received >= 0), damaged numeric(14,3) not null default 0 check (damaged >= 0), unit_cost integer check (unit_cost >= 0), lot text not null default '', produced_on date, expires_on date, note text not null default '',
  foreign key (tenant_id, receipt_id) references goods_receipts(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id));
create index gri_r on goods_receipt_items(tenant_id, receipt_id);

-- ── Alış faturası ──
create table purchase_invoices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, supplier_id uuid not null, purchase_id uuid,
  invoice_no text not null check (length(invoice_no) between 1 and 40), invoice_date date not null, due_date date, kind text not null default 'alis' check (kind in ('alis','gider','iade')),
  status text not null default 'taslak' check (status in ('taslak','onaylandi','iptal')), subtotal integer not null default 0, discount integer not null default 0 check (discount >= 0), tax integer not null default 0 check (tax >= 0), total integer not null check (total >= 0),
  stated_total integer check (stated_total >= 0), method text not null default '', note text not null default '', source text not null default 'elle' check (source in ('elle','okuma')),
  match_status text not null default 'siparissiz' check (match_status in ('uyumlu','fark_var','siparissiz')), match_note text not null default '', diff_ok_by text, diff_ok_note text,
  efatura_uuid text, efatura_status text not null default 'yok' check (efatura_status in ('yok','dogrulandi')),
  created_by text not null, approved_by text, approved_at timestamptz, void_by text, void_at timestamptz, void_note text, created_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, no), check (due_date is null or due_date >= invoice_date),
  foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, purchase_id) references purchase_orders(tenant_id, id));
-- Aynı tedarikçinin aynı numaralı faturası iki kez girilemez (iptal edilen hariç).
create unique index pinv_once on purchase_invoices(tenant_id, supplier_id, lower(invoice_no)) where status <> 'iptal';
create table purchase_invoice_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, invoice_id uuid not null, product_id uuid, variant_id uuid, description text not null default '',
  qty numeric(14,3) not null check (qty > 0), unit_price integer not null check (unit_price >= 0), discount integer not null default 0 check (discount >= 0), tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  net integer not null, tax integer not null, total integer not null, position int not null default 0,
  foreign key (tenant_id, invoice_id) references purchase_invoices(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id));
create table invoice_documents (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, invoice_id uuid, receipt_id uuid, media_id uuid not null, kind text not null default 'fatura' check (kind in ('fatura','irsaliye','dekont','diger')),
  actor text not null, created_at timestamptz not null default now(), check (invoice_id is not null or receipt_id is not null),
  foreign key (tenant_id, invoice_id) references purchase_invoices(tenant_id, id) on delete cascade, foreign key (tenant_id, receipt_id) references goods_receipts(tenant_id, id), foreign key (tenant_id, media_id) references media(tenant_id, id));
create table document_processing_logs (id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, media_id uuid, status text not null check (status in ('okundu','okunamadi','hizmet_yok')), engine text not null default '', result jsonb, actor text not null, created_at timestamptz not null default now());

-- ── Cari hesap: borç artışı artı, azalışı eksi. Satırlar değiştirilmez, silinmez. ──
create table supplier_account_transactions (
  id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, supplier_id uuid not null,
  kind text not null check (kind in ('acilis','fatura','fatura_iptal','odeme','odeme_iptal','iade','duzeltme')), amount integer not null check (amount <> 0), day date not null,
  ref_type text not null default '', ref_id uuid, note text not null default '', actor text not null, created_at timestamptz not null default now(),
  foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id));
create unique index sat_once on supplier_account_transactions(tenant_id, kind, ref_id) where ref_id is not null;
create index sat_s on supplier_account_transactions(tenant_id, supplier_id, day);

-- ── Ödeme planı: her değişiklik yeni sürümdür, eskisi saklanır ──
create table invoice_payment_plans (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, invoice_id uuid not null, version int not null, active boolean not null default true, reason text not null default '', actor text not null, created_at timestamptz not null default now(),
  unique (tenant_id, id), unique (tenant_id, invoice_id, version), foreign key (tenant_id, invoice_id) references purchase_invoices(tenant_id, id) on delete cascade);
create unique index ipp_active on invoice_payment_plans(tenant_id, invoice_id) where active;
create table invoice_payment_installments (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, plan_id uuid not null, invoice_id uuid not null, supplier_id uuid not null, seq int not null,
  due_on date not null, amount integer not null check (amount > 0), paid integer not null default 0 check (paid >= 0 and paid <= amount), remind_on date, cancelled boolean not null default false, created_at timestamptz not null default now(),
  unique (tenant_id, id), foreign key (tenant_id, plan_id) references invoice_payment_plans(tenant_id, id) on delete cascade, foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id));
create index ipi_due on invoice_payment_installments(tenant_id, due_on) where not cancelled;

-- ── Ödeme ──
create table supplier_payments (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, supplier_id uuid not null, amount integer not null check (amount > 0),
  method text not null check (method in ('nakit','banka','kart','diger')), method_note text not null default '', day date not null, note text not null default '', media_id uuid, finance_entry_id uuid, idem text not null,
  actor text not null, created_at timestamptz not null default now(), void_at timestamptz, void_by text, void_note text,
  unique (tenant_id, id), unique (tenant_id, no), unique (tenant_id, idem), foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, media_id) references media(tenant_id, id));
create table payment_allocations (id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, payment_id uuid not null, invoice_id uuid not null, installment_id uuid, amount integer not null check (amount > 0), void boolean not null default false, created_at timestamptz not null default now(),
  foreign key (tenant_id, payment_id) references supplier_payments(tenant_id, id), foreign key (tenant_id, invoice_id) references purchase_invoices(tenant_id, id), foreign key (tenant_id, installment_id) references invoice_payment_installments(tenant_id, id));
create table payment_reminders (id bigint generated always as identity primary key, tenant_id uuid not null references tenants(id) on delete cascade, installment_id uuid not null, kind text not null check (kind in ('yaklasan','gecikti')), day date not null, created_at timestamptz not null default now(),
  unique (tenant_id, installment_id, kind, day));
create table supplier_returns (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, supplier_id uuid not null, warehouse_id uuid not null, product_id uuid not null, variant_id uuid, qty numeric(14,3) not null check (qty > 0),
  credit integer not null default 0 check (credit >= 0), note text not null default '', actor text not null, created_at timestamptz not null default now(), unique (tenant_id, id),
  foreign key (tenant_id, supplier_id) references suppliers(tenant_id, id), foreign key (tenant_id, warehouse_id) references warehouses(tenant_id, id));
-- İşletmenin kendi girdiği beklenen tahsilat ve planlı giderler (kira, maaş). Nakit akışı tahmininde kullanılır; gerçekleşmiş bakiye değildir.
create table cash_plan_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('tahsilat','gider')), title text not null check (length(title) between 2 and 80),
  amount integer not null check (amount > 0), due_on date not null, done boolean not null default false, actor text not null, created_at timestamptz not null default now());

-- ── QR ve barkod ──
-- Kodda yalnızca tahmin edilemeyen anahtar bulunur; fiyat, borç veya müşteri bilgisi taşımaz.
create table qr_codes (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, token text not null unique check (length(token) >= 16),
  kind text not null check (kind in ('urun','depo','raf','parti','magaza','vitrin','kampanya','menu','sube','tanitim')), target_id uuid, label text not null default '', active boolean not null default true, scans int not null default 0, created_by text not null, created_at timestamptz not null default now());
create unique index qr_one on qr_codes(tenant_id, kind, target_id) nulls not distinct where active;
create table barcode_records (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, code text not null check (length(code) between 4 and 40), product_id uuid not null, variant_id uuid, pack_id uuid, note text not null default '',
  unique (tenant_id, code), foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);

-- Tedarikçi ödemesi gelir-gider defterine de düşer; "diğer" ödeme şekli eklenir.
alter table finance_entries drop constraint finance_entries_method_check;
alter table finance_entries add constraint finance_entries_method_check check (method in ('nakit','banka','kart','diger'));

do $$ declare t text; begin
  foreach t in array array['supplier_contacts','supplier_products','supplier_price_history','procurement_settings','goods_receipt_items','purchase_invoices','purchase_invoice_items','invoice_documents','document_processing_logs','supplier_account_transactions',
    'invoice_payment_plans','invoice_payment_installments','supplier_payments','payment_allocations','payment_reminders','supplier_returns','cash_plan_items','qr_codes','barcode_records'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t); execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
  foreach t in array array['supplier_contacts','supplier_products','procurement_settings','purchase_invoice_items','invoice_documents','cash_plan_items','qr_codes','barcode_records'] loop execute format('grant update, delete on %I to gp_tenant', t); end loop;
end $$;
-- Fatura tutarı onaydan sonra değiştirilemez (uygulama da denetler); yalnızca durum, eşleşme ve iptal alanları güncellenir.
grant update on purchase_invoices to gp_tenant;
grant update (active) on invoice_payment_plans to gp_tenant;
grant update (paid, cancelled) on invoice_payment_installments to gp_tenant;
grant update (void) on payment_allocations to gp_tenant;
grant update (void_at, void_by, void_note, finance_entry_id) on supplier_payments to gp_tenant;
grant update (status, approved_by, approved_at, issues, total) on goods_receipts to gp_tenant;
grant usage on all sequences in schema public to gp_tenant, gp_platform;
-- Onaylanmış veya iptal edilmiş faturanın tutarı, tarafı ve kalemleri değiştirilemez (platform rolü yalnızca işletme silinirken siler).
create function lock_invoice() returns trigger language plpgsql as $$ begin
  if current_user = 'gp_platform' then return coalesce(new, old); end if;
  if old.status <> 'taslak' and (new.total, new.subtotal, new.tax, new.discount, new.supplier_id, new.invoice_no, new.invoice_date, new.kind, new.purchase_id, new.tenant_id) is distinct from (old.total, old.subtotal, old.tax, old.discount, old.supplier_id, old.invoice_no, old.invoice_date, old.kind, old.purchase_id, old.tenant_id) then raise exception 'Onaylanmış fatura değiştirilemez' using errcode = '42501'; end if;
  if old.status = 'iptal' and new.status <> 'iptal' then raise exception 'İptal edilmiş fatura geri açılamaz' using errcode = '42501'; end if;
  if old.status = 'onaylandi' and new.status = 'taslak' then raise exception 'Onaylanmış fatura taslağa dönemez' using errcode = '42501'; end if;
  return new; end $$;
create trigger invoice_lock before update on purchase_invoices for each row execute function lock_invoice();
create function lock_invoice_items() returns trigger language plpgsql as $$ begin
  if current_user = 'gp_platform' then return coalesce(new, old); end if;
  if exists (select 1 from purchase_invoices v where v.id = coalesce(new.invoice_id, old.invoice_id) and v.status <> 'taslak') then raise exception 'Onaylanmış faturanın kalemleri değiştirilemez' using errcode = '42501'; end if;
  return coalesce(new, old); end $$;
create trigger invoice_items_lock before insert or update or delete on purchase_invoice_items for each row execute function lock_invoice_items();

-- Eski borç hesabı (mal kabul tutarı − tedarikçi ödemesi) cari hesaba açılış ve ödeme olarak taşınır; hiçbir tutar kaybolmaz.
insert into supplier_account_transactions(tenant_id,supplier_id,kind,amount,day,ref_type,note,actor)
  select tenant_id, supplier_id, 'acilis', sum(total)::int, max(day), 'eski_mal_kabul', 'Modül öncesi mal kabul tutarları', 'aktarım' from goods_receipts where supplier_id is not null and total > 0 group by 1,2;
insert into supplier_account_transactions(tenant_id,supplier_id,kind,amount,day,ref_type,ref_id,note,actor)
  select tenant_id, supplier_id, 'odeme', -amount, day, 'gelir_gider', id, 'Modül öncesi tedarikçi ödemesi', 'aktarım' from finance_entries where kind='tedarikci' and void_at is null;
insert into subscription_features(plan_id,key,value) select p.id, f.k, case f.k when 'tedarik' then 1 when 'qr' then 1 when 'odeme_plani' then (p.key<>'baslangic')::int when 'tedarik_ai' then (p.key<>'baslangic')::int when 'fatura_okuma' then (p.key='kurumsal')::int else 0 end
  from subscription_plans p, unnest(array['tedarik','odeme_plani','qr','tedarik_ai','fatura_okuma','efatura']) f(k) on conflict do nothing;
