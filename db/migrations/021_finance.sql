-- Finans merkezi: para hesapları (nakit kasa, banka, POS, online, diğer), hesaplar arası aktarım (gelir/gider sayılmaz), finansman hareketi (sermaye, borç alma),
-- işletmeye özel kategoriler, tekrarlayan giderler, ödenecek giderler (gerçekleşmiş sayılmaz). Kayıtlar silinmez; iptal gerekçesiyle tutulur.
create table money_accounts (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('nakit','banka','pos','online','diger')),
  name text not null check (length(name) between 2 and 60), bank_account_id uuid, opening integer, opening_on date, opening_by text, opening_at timestamptz, active boolean not null default true, position int not null default 100,
  created_at timestamptz not null default now(), unique (tenant_id, id), check ((opening is null) = (opening_on is null)));
create index money_accounts_t on money_accounts(tenant_id, kind);
insert into money_accounts(tenant_id,kind,name,position) select t.id, k.kind, k.name, k.pos from tenants t, (values ('nakit','Nakit kasa',1),('banka','Banka hesabım',2),('pos','Fiziksel POS',3),('online','Online kart tahsilatları',4)) k(kind,name,pos);

alter table finance_entries drop constraint if exists finance_entries_kind_check;
alter table finance_entries add constraint finance_entries_kind_check check (kind in ('gelir','gider','tedarikci','finansman'));
alter table finance_entries drop constraint if exists finance_entries_method_check;
alter table finance_entries add constraint finance_entries_method_check check (method in ('nakit','banka','kart','diger'));
alter table finance_entries add column if not exists account_id uuid, add column if not exists payee text not null default '', add column if not exists plan_item_id uuid, add column if not exists idem text;
alter table finance_entries add constraint finance_entries_account_fk foreign key (tenant_id, account_id) references money_accounts(tenant_id, id);
create unique index if not exists finance_entries_plan on finance_entries(tenant_id, plan_item_id) where plan_item_id is not null and void_at is null;
create unique index if not exists finance_entries_idem on finance_entries(tenant_id, idem) where idem is not null;

create table money_transfers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, from_account uuid not null, to_account uuid not null, amount integer not null check (amount > 0),
  fee integer not null default 0 check (fee >= 0), day date not null, note text not null default '', idem text not null, actor text not null, created_at timestamptz not null default now(),
  void_at timestamptz, void_by text, void_note text, unique (tenant_id, idem), check (from_account <> to_account), check (fee < amount),
  foreign key (tenant_id, from_account) references money_accounts(tenant_id, id), foreign key (tenant_id, to_account) references money_accounts(tenant_id, id));
create index money_transfers_t on money_transfers(tenant_id, day);

alter table cash_counts add column if not exists account_id uuid;
update cash_counts c set account_id = (select id from money_accounts a where a.tenant_id=c.tenant_id and a.kind='nakit' order by position limit 1) where account_id is null;

create table finance_categories (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, kind text not null check (kind in ('gelir','gider')), name text not null check (length(name) between 2 and 60),
  active boolean not null default true, created_at timestamptz not null default now(), unique (tenant_id, kind, name));

create table finance_recurring (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, title text not null check (length(title) between 2 and 80), category text not null, amount integer not null check (amount > 0),
  payee text not null default '', every text not null check (every in ('gun','hafta','ay','yil','ozel')), step int not null default 1 check (step between 1 and 365), start_on date not null, next_on date not null, end_on date,
  active boolean not null default true, actor text not null, created_at timestamptz not null default now(), unique (tenant_id, id));
alter table cash_plan_items add column if not exists category text not null default '', add column if not exists payee text not null default '', add column if not exists recurring_id uuid,
  add column if not exists cancelled boolean not null default false, add column if not exists note text not null default '';
create unique index if not exists cash_plan_recurring on cash_plan_items(tenant_id, recurring_id, due_on) where recurring_id is not null;

do $$ declare t text; begin
  foreach t in array array['money_accounts','money_transfers','finance_categories','finance_recurring'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t);
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t);
    execute format('grant select, insert, update, delete on %I to gp_platform', t); execute format('grant select, insert on %I to gp_tenant', t);
  end loop;
end $$;
-- Hesap silinmez, kapatılır; açılış bakiyesi yalnızca boşken yazılır (kodda). Aktarım yalnızca iptal edilir.
grant update (name, active, position, bank_account_id, opening, opening_on, opening_by, opening_at) on money_accounts to gp_tenant;
grant update (void_at, void_by, void_note) on money_transfers to gp_tenant;
grant update (name, active) on finance_categories to gp_tenant;
grant update (title, category, amount, payee, every, step, next_on, end_on, active) on finance_recurring to gp_tenant;
-- Açılış bakiyesi bir kez yazılır; sonradan değiştirilemez (düzeltme kayıtla yapılır).
create or replace function money_opening_guard() returns trigger language plpgsql as $$ begin
  if old.opening is not null and (new.opening is distinct from old.opening or new.opening_on is distinct from old.opening_on) then raise exception 'Başlangıç bakiyesi değiştirilemez' using errcode = '42501'; end if; return new; end $$;
create trigger money_opening_guard before update on money_accounts for each row execute function money_opening_guard();
