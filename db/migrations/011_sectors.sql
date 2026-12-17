-- Çok sektörlü yiyecek içecek işletmeleri: sektör seçimi, müşteri seçenekleri, menüler, reçeteler, mutfak, masalar, alerjenler.
-- Hammadde ve menü ayrı bir ürün sistemi değildir: products.kind ile ayrılır; böylece depo, satın alma, parti, fire, kampanya ve raporlar aynen çalışır.

-- ───────── Sektörler (platform yönetir) ─────────
create table business_types (key text primary key check (key ~ '^[a-z0-9-]{2,40}$'), name text not null check (length(name) between 2 and 60), description text not null default '', icon text not null default '🍽️',
  profile text not null default 'hizli' check (profile in ('hizli','restoran','market')), unit text not null default 'adet', position int not null default 100, active boolean not null default true);
create table sector_categories (id uuid primary key default gen_random_uuid(), type_key text not null references business_types(key) on delete cascade, kind text not null check (kind in ('alt','magaza')), name text not null check (length(name) between 2 and 60), position int not null default 0, unique (type_key, kind, name));
create table sector_templates (id uuid primary key default gen_random_uuid(), type_key text not null references business_types(key) on delete cascade, name text not null check (length(name) between 2 and 60), min_select int not null default 0 check (min_select >= 0), max_select int not null default 1 check (max_select >= 1 and max_select >= min_select), options jsonb not null default '[]', position int not null default 0, unique (type_key, name));
create table business_type_selections (tenant_id uuid not null references tenants(id) on delete cascade, type_key text not null references business_types(key), subs jsonb not null default '[]', custom text not null default '', created_at timestamptz not null default now(), primary key (tenant_id, type_key));

-- ───────── Ürün ─────────
alter table products drop constraint products_unit_check;
alter table products add constraint products_unit_check check (unit in ('adet','kg','gram','litre','ml','paket','kutu','demet','porsiyon','tabak','durum','ekmek_arasi','menu','diger'));
alter table products add column kind text not null default 'urun' check (kind in ('urun','menu','malzeme')), add column prep_minutes int check (prep_minutes between 0 and 600), add column ingredients text not null default '', add column prep_note text not null default '',
  add column allergen_state text not null default 'bilinmiyor' check (allergen_state in ('bilinmiyor','bildirildi')), add column allergen_by text, add column allergen_at timestamptz,
  add constraint malzeme_satilmaz check (kind <> 'malzeme' or status <> 'active');
create index products_kind on products(tenant_id, kind);

create table product_option_groups (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, name text not null check (length(name) between 1 and 60), min_select int not null default 0 check (min_select >= 0), max_select int not null default 1 check (max_select between 1 and 30 and max_select >= min_select), position int not null default 0, type_key text, created_at timestamptz not null default now(), unique (tenant_id, id));
create table product_options (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, group_id uuid not null, name text not null check (length(name) between 1 and 60), price integer not null default 0 check (price >= 0), is_default boolean not null default false, active boolean not null default true, position int not null default 0,
  product_id uuid, variant_id uuid, qty numeric(12,3) check (qty > 0), unique (tenant_id, id), check ((product_id is null) = (qty is null)), foreign key (tenant_id, group_id) references product_option_groups(tenant_id, id) on delete cascade,
  foreign key (tenant_id, product_id) references products(tenant_id, id), foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id));
create index product_options_g on product_options(tenant_id, group_id);
-- Hangi üründe hangi seçenek grubu sorulur
create table product_modifiers (tenant_id uuid not null, product_id uuid not null, group_id uuid not null, position int not null default 0, primary key (tenant_id, product_id, group_id),
  foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade, foreign key (tenant_id, group_id) references product_option_groups(tenant_id, id) on delete cascade);
create table menu_item_products (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, menu_id uuid not null, product_id uuid not null, variant_id uuid, qty numeric(12,3) not null check (qty > 0), position int not null default 0, check (menu_id <> product_id),
  foreign key (tenant_id, menu_id) references products(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id), foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id));
create index menu_items_m on menu_item_products(tenant_id, menu_id);
create table recipes (tenant_id uuid not null, product_id uuid not null, yield numeric(12,3) not null default 1 check (yield > 0), note text not null default '', updated_by text not null default '', updated_at timestamptz not null default now(), primary key (tenant_id, product_id), foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);
create table recipe_ingredients (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, product_id uuid not null, variant_id uuid, ingredient_id uuid not null, qty numeric(12,3) not null check (qty > 0), position int not null default 0, check (ingredient_id <> product_id), unique nulls not distinct (tenant_id, product_id, variant_id, ingredient_id),
  foreign key (tenant_id, product_id) references recipes(tenant_id, product_id) on delete cascade, foreign key (tenant_id, ingredient_id) references products(tenant_id, id), foreign key (tenant_id, product_id, variant_id) references product_variants(tenant_id, product_id, id));
create index recipe_ing on recipe_ingredients(tenant_id, ingredient_id);

-- ───────── Alerjen ─────────
create table allergens (key text primary key, name text not null, position int not null);
insert into allergens values ('gluten','Gluten içeren tahıllar',1),('sut','Süt ve süt ürünleri',2),('yumurta','Yumurta',3),('susam','Susam',4),('yer_fistigi','Yer fıstığı',5),('sert_kabuklu','Sert kabuklu yemişler',6),('soya','Soya',7),('hardal','Hardal',8),('balik','Balık',9),('kabuklu_deniz','Kabuklu deniz ürünleri',10),('yumusakca','Yumuşakçalar (midye, kalamar)',11),('kereviz','Kereviz',12),('lupin','Acı bakla (lupin)',13),('sulfit','Kükürt dioksit ve sülfitler',14);
create table product_allergens (tenant_id uuid not null, product_id uuid not null, allergen_key text not null references allergens(key), level text not null default 'icerir' check (level in ('icerir','eser')), primary key (tenant_id, product_id, allergen_key), foreign key (tenant_id, product_id) references products(tenant_id, id) on delete cascade);

-- ───────── Sepet ve sipariş ─────────
do $$ declare c text; begin select conname into c from pg_constraint where conrelid='cart_items'::regclass and contype='u'; execute format('alter table cart_items drop constraint %I', c); end $$;
alter table cart_items add column options jsonb not null default '[]', add column opt_key text not null default '';
alter table cart_items add constraint cart_items_line unique nulls not distinct (tenant_id, cart_id, product_id, variant_id, opt_key);
-- options: sipariş anındaki seçimlerin kopyası [{id,group,name,price}]; seçenek sonradan değişse de sipariş değişmez.
alter table order_items add column options jsonb not null default '[]', add column options_text text not null default '', add column kind text not null default 'urun';
create table order_item_components (id bigint generated always as identity primary key, tenant_id uuid not null, order_id uuid not null, order_item_id uuid not null references order_items(id) on delete cascade, product_id uuid not null, variant_id uuid, per_unit numeric(16,6) not null check (per_unit > 0), made boolean not null, foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade, foreign key (tenant_id, product_id) references products(tenant_id, id));
create index oic_i on order_item_components(tenant_id, order_item_id); create index oic_p on order_item_components(tenant_id, product_id);
alter table stock_reservations add column component boolean not null default false;
alter table tenant_settings add column asap boolean not null default false, add column prep_minutes int not null default 20 check (prep_minutes between 0 and 600), add column delivery_minutes int not null default 25 check (delivery_minutes between 0 and 600), add column reservations boolean not null default false;
alter table branches add column dine_in boolean not null default false;

-- ───────── Masalar ─────────
create table dining_tables (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid not null, name text not null check (length(name) between 1 and 30), area text not null default '', seats int not null default 4 check (seats between 1 and 100), token text not null unique, active boolean not null default true, position int not null default 0, unique (tenant_id, id), foreign key (tenant_id, branch_id) references branches(tenant_id, id));
create unique index dining_tables_name on dining_tables(tenant_id, branch_id, name) where active;
-- Adisyon: masada oturulduğu sürece verilen siparişler tek hesapta toplanır.
create table table_orders (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, no int not null, branch_id uuid not null, table_id uuid not null, people int check (people between 1 and 200), status text not null default 'acik' check (status in ('acik','kapali')), pay_method text, opened_by text not null, closed_by text, opened_at timestamptz not null default now(), closed_at timestamptz, unique (tenant_id, id), unique (tenant_id, no), foreign key (tenant_id, table_id) references dining_tables(tenant_id, id), foreign key (tenant_id, branch_id) references branches(tenant_id, id));
create unique index table_orders_open on table_orders(tenant_id, table_id) where status='acik';
create table table_reservations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, branch_id uuid not null, table_id uuid, name text not null, phone text not null, day date not null, time text not null check (time ~ '^[0-2][0-9]:[0-5][0-9]$'), people int not null check (people between 1 and 200), note text not null default '', status text not null default 'bekliyor' check (status in ('bekliyor','onaylandi','reddedildi','geldi','iptal')), token text not null unique, created_at timestamptz not null default now(), decided_by text, unique (tenant_id, id), foreign key (tenant_id, branch_id) references branches(tenant_id, id), foreign key (tenant_id, table_id) references dining_tables(tenant_id, id));
create index reservations_day on table_reservations(tenant_id, day);
alter table orders drop constraint orders_method_check;
alter table orders add constraint orders_method_check check (method in ('delivery','pickup','masa'));
alter table orders add column table_order_id uuid, add column asap boolean not null default false, add column ready_at timestamptz, add column allergy_note text not null default '', add column packaging jsonb not null default '[]', add foreign key (tenant_id, table_order_id) references table_orders(tenant_id, id), add constraint masa_adisyon check ((method='masa') = (table_order_id is not null));

-- ───────── Mutfak ─────────
create table preparation_stations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, name text not null check (length(name) between 2 and 40), position int not null default 0, active boolean not null default true, unique (tenant_id, id));
alter table categories add column station_id uuid, add foreign key (tenant_id, station_id) references preparation_stations(tenant_id, id);
alter table tenant_memberships add column station_id uuid, add foreign key (tenant_id, station_id) references preparation_stations(tenant_id, id);
create table kitchen_order_items (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, order_id uuid not null, order_item_id uuid not null references order_items(id) on delete cascade, station_id uuid, name text not null, detail text not null default '', note text not null default '', prep_note text not null default '', qty numeric(12,3) not null, unit text not null, unit_label text not null default '', status text not null default 'bekliyor' check (status in ('bekliyor','hazir')), done_at timestamptz, done_by text, position int not null default 0,
  foreign key (tenant_id, order_id) references orders(tenant_id, id) on delete cascade, foreign key (tenant_id, station_id) references preparation_stations(tenant_id, id));
create index koi_o on kitchen_order_items(tenant_id, order_id);
create table packaging_options (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id) on delete cascade, name text not null check (length(name) between 2 and 80), active boolean not null default true, position int not null default 0, unique (tenant_id, id));

-- ───────── Yetkiler ─────────
insert into permissions(key,name) values ('mutfak','Mutfak ekranı'),('masa','Masa ve adisyon');
insert into roles(key,name,position) values ('mutfak_personeli','Mutfak personeli',13),('garson','Garson',14);
insert into role_permissions select distinct role_key, p from role_permissions, unnest(array['mutfak','masa']) p where permission_key='siparis';
insert into role_permissions values ('mutfak_personeli','mutfak'),('garson','masa'),('garson','mutfak');
do $$ declare t text; begin
  foreach t in array array['business_types','sector_categories','sector_templates','allergens','business_type_selections','product_option_groups','product_options','product_modifiers','menu_item_products','recipes','recipe_ingredients','product_allergens','order_item_components','dining_tables','table_orders','table_reservations','preparation_stations','kitchen_order_items','packaging_options'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy platform_all on %I to gp_platform using (true) with check (true)', t); execute format('grant select, insert, update, delete on %I to gp_platform', t);
  end loop;
  foreach t in array array['business_types','sector_categories','sector_templates','allergens'] loop execute format('create policy shared_read on %I for select to gp_tenant using (true)', t); execute format('grant select on %I to gp_tenant', t); end loop;
  foreach t in array array['business_type_selections','product_option_groups','product_options','product_modifiers','menu_item_products','recipes','recipe_ingredients','product_allergens','dining_tables','table_orders','table_reservations','preparation_stations','kitchen_order_items','packaging_options'] loop
    execute format('create policy tenant_iso on %I to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant())', t); execute format('grant select, insert, update, delete on %I to gp_tenant', t); end loop;
end $$;
-- Siparişin tükettiği malzeme kaydı sonradan değiştirilemez.
create policy tenant_iso on order_item_components to gp_tenant using (tenant_id = current_tenant()) with check (tenant_id = current_tenant()); grant select, insert on order_item_components to gp_tenant;
grant update (sector) on tenants to gp_tenant;
grant usage on all sequences in schema public to gp_tenant, gp_platform; grant select on all sequences in schema public to gp_platform;

-- ───────── Başlangıç sektörleri: yalnızca örnektir, platform yöneticisi ekleyip değiştirebilir. Fiyat ve malzeme miktarı bilinçli olarak yoktur. ─────────
insert into business_types(key,name,description,icon,profile,unit,position) values
 ('cig-kofte','Çiğ köfte','Dürüm, porsiyon ve kilogramla çiğ köfte','🌯','hizli','durum',10),
 ('doner','Döner','Et ve tavuk döner, dürüm, iskender','🥙','hizli','durum',20),
 ('kebap-izgara','Kebap ve ızgara','Adana, Urfa, şiş, köfte, kanat','🍖','restoran','porsiyon',30),
 ('pide-lahmacun','Pide ve lahmacun','Kıymalı, kaşarlı, kuşbaşılı pide ve lahmacun','🫓','hizli','adet',40),
 ('tantuni-kokorec','Tantuni ve kokoreç','Tantuni, kokoreç, midye ve sokak lezzetleri','🌮','hizli','durum',50),
 ('burger-sandvic','Burger ve sandviç','Hamburger, tavuk burger, tost, sandviç','🍔','hizli','adet',60),
 ('pizza-makarna','Pizza ve makarna','Pizza, makarna, lazanya','🍕','hizli','adet',70),
 ('ev-yemekleri','Ev yemekleri ve lokanta','Günlük yemekler, çorba, pilav, zeytinyağlılar','🍲','restoran','porsiyon',80),
 ('kafe-kahvalti','Kafe ve kahvaltı','Serpme kahvaltı, tost, gözleme, kahve','☕','restoran','adet',90),
 ('pastane-tatli','Pastane ve tatlı','Baklava, künefe, pasta, sütlü tatlı','🍰','hizli','porsiyon',100),
 ('firin','Fırın ve unlu mamuller','Ekmek, simit, poğaça, börek','🥐','market','adet',110),
 ('sarkuteri-gurme','Şarküteri ve gurme','Peynir, zeytin, bal, yöresel ve organik ürünler','🧀','market','kg',120),
 ('kasap','Kasap ve et ürünleri','Kırmızı et, beyaz et, kıyma','🥩','market','kg',130),
 ('market-manav','Market ve manav','Sebze, meyve, bakliyat, temel ve dondurulmuş gıda','🛒','market','adet',140),
 ('icecek','İçecekler','Su, meşrubat, ayran, çay, kahve','🥤','hizli','adet',150),
 ('catering','Catering ve toplu yemek','Davet, organizasyon, tabldot','🍽️','restoran','porsiyon',160),
 ('balik','Balık ve deniz ürünleri','Balık restoranı, midye, taze balık','🐟','restoran','porsiyon',170),
 ('kuruyemis-baharat','Kuruyemiş ve baharat','Kuruyemiş, kuru meyve, baharat','🥜','market','gram',180),
 ('dondurma','Dondurma ve soğuk tatlılar','Külah, kâse ve kilogramla dondurma','🍨','hizli','adet',190),
 ('diger','Diğer','Listede olmayan iş kolunuzu kendiniz yazın','➕','hizli','adet',900);
insert into sector_categories(type_key,kind,name,position) values
 ('cig-kofte','alt','Çiğ köfte',0),
 ('cig-kofte','alt','Çiğ köfte dürüm',1),
 ('cig-kofte','alt','Porsiyon çiğ köfte',2),
 ('cig-kofte','alt','Kilogramla çiğ köfte',3),
 ('cig-kofte','alt','Mega çiğ köfte dürüm',4),
 ('cig-kofte','alt','Çiğ köfte tabakları',5),
 ('cig-kofte','alt','Yan ürünler ve mezeler',6),
 ('cig-kofte','magaza','Çiğ köfte dürüm',0),
 ('cig-kofte','magaza','Porsiyon çiğ köfte',1),
 ('cig-kofte','magaza','Kilogramla çiğ köfte',2),
 ('cig-kofte','magaza','Menü ve paketler',3),
 ('cig-kofte','magaza','İçecekler',4),
 ('cig-kofte','magaza','Ekstralar',5),
 ('doner','alt','Et döner',0),
 ('doner','alt','Tavuk döner',1),
 ('doner','alt','İskender',2),
 ('doner','alt','Yaprak döner',3),
 ('doner','alt','Döner dürüm',4),
 ('doner','alt','Ekmek arası döner',5),
 ('doner','alt','Porsiyon döner',6),
 ('doner','alt','Pilav üstü döner',7),
 ('doner','alt','Döner tabakları',8),
 ('doner','magaza','Et döner',0),
 ('doner','magaza','Tavuk döner',1),
 ('doner','magaza','Dürüm',2),
 ('doner','magaza','Ekmek arası',3),
 ('doner','magaza','Pilav üstü',4),
 ('doner','magaza','İskender',5),
 ('doner','magaza','Menü ve paketler',6),
 ('doner','magaza','İçecekler',7),
 ('kebap-izgara','alt','Adana kebap',0),
 ('kebap-izgara','alt','Urfa kebap',1),
 ('kebap-izgara','alt','Şiş kebap',2),
 ('kebap-izgara','alt','Beyti kebap',3),
 ('kebap-izgara','alt','Izgara köfte',4),
 ('kebap-izgara','alt','Izgara tavuk',5),
 ('kebap-izgara','alt','Kanat',6),
 ('kebap-izgara','alt','Pirzola',7),
 ('kebap-izgara','alt','Karışık ızgara',8),
 ('kebap-izgara','alt','Kebap porsiyonları',9),
 ('kebap-izgara','magaza','Kebaplar',0),
 ('kebap-izgara','magaza','Izgaralar',1),
 ('kebap-izgara','magaza','Dürümler',2),
 ('kebap-izgara','magaza','Salata ve mezeler',3),
 ('kebap-izgara','magaza','Menü ve paketler',4),
 ('kebap-izgara','magaza','Tatlılar',5),
 ('kebap-izgara','magaza','İçecekler',6),
 ('pide-lahmacun','alt','Kıymalı pide',0),
 ('pide-lahmacun','alt','Kaşarlı pide',1),
 ('pide-lahmacun','alt','Kuşbaşılı pide',2),
 ('pide-lahmacun','alt','Karışık pide',3),
 ('pide-lahmacun','alt','Lahmacun',4),
 ('pide-lahmacun','alt','Özel lahmacun çeşitleri',5),
 ('pide-lahmacun','alt','Pide menüleri',6),
 ('pide-lahmacun','magaza','Pideler',0),
 ('pide-lahmacun','magaza','Lahmacunlar',1),
 ('pide-lahmacun','magaza','Menü ve paketler',2),
 ('pide-lahmacun','magaza','Salatalar',3),
 ('pide-lahmacun','magaza','İçecekler',4),
 ('tantuni-kokorec','alt','Tavuk tantuni',0),
 ('tantuni-kokorec','alt','Et tantuni',1),
 ('tantuni-kokorec','alt','Tavuk dürüm',2),
 ('tantuni-kokorec','alt','Et dürüm',3),
 ('tantuni-kokorec','alt','Kokoreç',4),
 ('tantuni-kokorec','alt','Midye',5),
 ('tantuni-kokorec','alt','Kumru',6),
 ('tantuni-kokorec','alt','Sosisli',7),
 ('tantuni-kokorec','alt','Sucuk ekmek',8),
 ('tantuni-kokorec','alt','Diğer sokak lezzetleri',9),
 ('tantuni-kokorec','magaza','Tantuni',0),
 ('tantuni-kokorec','magaza','Kokoreç',1),
 ('tantuni-kokorec','magaza','Dürümler',2),
 ('tantuni-kokorec','magaza','Ekmek arası',3),
 ('tantuni-kokorec','magaza','Midye',4),
 ('tantuni-kokorec','magaza','Menü ve paketler',5),
 ('tantuni-kokorec','magaza','İçecekler',6),
 ('burger-sandvic','alt','Hamburger',0),
 ('burger-sandvic','alt','Cheeseburger',1),
 ('burger-sandvic','alt','Tavuk burger',2),
 ('burger-sandvic','alt','Çıtır tavuk',3),
 ('burger-sandvic','alt','Sandviç',4),
 ('burger-sandvic','alt','Kulüp sandviç',5),
 ('burger-sandvic','alt','Sıcak sandviç',6),
 ('burger-sandvic','alt','Soğuk sandviç',7),
 ('burger-sandvic','alt','Tost',8),
 ('burger-sandvic','alt','Patates kızartması',9),
 ('burger-sandvic','alt','Atıştırmalık tabakları',10),
 ('burger-sandvic','magaza','Hamburgerler',0),
 ('burger-sandvic','magaza','Tavuk burgerler',1),
 ('burger-sandvic','magaza','Sandviç ve tost',2),
 ('burger-sandvic','magaza','Menü ve paketler',3),
 ('burger-sandvic','magaza','Patates',4),
 ('burger-sandvic','magaza','Soslar',5),
 ('burger-sandvic','magaza','İçecekler',6),
 ('pizza-makarna','alt','Pizza',0),
 ('pizza-makarna','alt','Karışık pizza',1),
 ('pizza-makarna','alt','Özel pizza',2),
 ('pizza-makarna','alt','Makarnalar',3),
 ('pizza-makarna','alt','Fırın makarna',4),
 ('pizza-makarna','alt','Lazanya',5),
 ('pizza-makarna','alt','Diğer İtalyan yemekleri',6),
 ('pizza-makarna','magaza','Pizzalar',0),
 ('pizza-makarna','magaza','Makarnalar',1),
 ('pizza-makarna','magaza','Menü ve paketler',2),
 ('pizza-makarna','magaza','Salatalar',3),
 ('pizza-makarna','magaza','Tatlılar',4),
 ('pizza-makarna','magaza','İçecekler',5),
 ('ev-yemekleri','alt','Sulu yemekler',0),
 ('ev-yemekleri','alt','Et yemekleri',1),
 ('ev-yemekleri','alt','Tavuk yemekleri',2),
 ('ev-yemekleri','alt','Sebze yemekleri',3),
 ('ev-yemekleri','alt','Pilav',4),
 ('ev-yemekleri','alt','Çorba',5),
 ('ev-yemekleri','alt','Kuru fasulye',6),
 ('ev-yemekleri','alt','Nohut',7),
 ('ev-yemekleri','alt','Sarma ve dolma',8),
 ('ev-yemekleri','alt','Zeytinyağlılar',9),
 ('ev-yemekleri','alt','Günlük menüler',10),
 ('ev-yemekleri','magaza','Çorbalar',0),
 ('ev-yemekleri','magaza','Ana yemekler',1),
 ('ev-yemekleri','magaza','Pilav ve makarna',2),
 ('ev-yemekleri','magaza','Zeytinyağlılar',3),
 ('ev-yemekleri','magaza','Salatalar',4),
 ('ev-yemekleri','magaza','Günün menüsü',5),
 ('ev-yemekleri','magaza','Tatlılar',6),
 ('ev-yemekleri','magaza','İçecekler',7),
 ('kafe-kahvalti','alt','Serpme kahvaltı',0),
 ('kafe-kahvalti','alt','Kahvaltı tabağı',1),
 ('kafe-kahvalti','alt','Menemen',2),
 ('kafe-kahvalti','alt','Omlet',3),
 ('kafe-kahvalti','alt','Tost',4),
 ('kafe-kahvalti','alt','Gözleme',5),
 ('kafe-kahvalti','alt','Börek',6),
 ('kafe-kahvalti','alt','Çay ve kahve',7),
 ('kafe-kahvalti','alt','Soğuk içecekler',8),
 ('kafe-kahvalti','alt','Sıcak içecekler',9),
 ('kafe-kahvalti','magaza','Kahvaltılar',0),
 ('kafe-kahvalti','magaza','Yumurtalılar',1),
 ('kafe-kahvalti','magaza','Tost ve gözleme',2),
 ('kafe-kahvalti','magaza','Sıcak içecekler',3),
 ('kafe-kahvalti','magaza','Soğuk içecekler',4),
 ('kafe-kahvalti','magaza','Tatlılar',5),
 ('pastane-tatli','alt','Baklava',0),
 ('pastane-tatli','alt','Künefe',1),
 ('pastane-tatli','alt','Sütlü tatlılar',2),
 ('pastane-tatli','alt','Pasta',3),
 ('pastane-tatli','alt','Kek',4),
 ('pastane-tatli','alt','Kurabiye',5),
 ('pastane-tatli','magaza','Şerbetli tatlılar',0),
 ('pastane-tatli','magaza','Sütlü tatlılar',1),
 ('pastane-tatli','magaza','Pastalar',2),
 ('pastane-tatli','magaza','Kurabiye ve kek',3),
 ('pastane-tatli','magaza','İçecekler',4),
 ('firin','alt','Ekmek',0),
 ('firin','alt','Simit',1),
 ('firin','alt','Poğaça',2),
 ('firin','alt','Börek çeşitleri',3),
 ('firin','alt','Unlu mamuller',4),
 ('firin','magaza','Ekmekler',0),
 ('firin','magaza','Simit ve poğaça',1),
 ('firin','magaza','Börekler',2),
 ('firin','magaza','Kurabiye ve kek',3),
 ('sarkuteri-gurme','alt','Peynir',0),
 ('sarkuteri-gurme','alt','Zeytin',1),
 ('sarkuteri-gurme','alt','Bal',2),
 ('sarkuteri-gurme','alt','Reçel',3),
 ('sarkuteri-gurme','alt','Tereyağı',4),
 ('sarkuteri-gurme','alt','Sucuk',5),
 ('sarkuteri-gurme','alt','Salam',6),
 ('sarkuteri-gurme','alt','Sosis',7),
 ('sarkuteri-gurme','alt','Pastırma',8),
 ('sarkuteri-gurme','alt','Kahvaltılık ürünler',9),
 ('sarkuteri-gurme','alt','Yöresel gıdalar',10),
 ('sarkuteri-gurme','alt','Organik ürünler',11),
 ('sarkuteri-gurme','magaza','Peynir',0),
 ('sarkuteri-gurme','magaza','Zeytin',1),
 ('sarkuteri-gurme','magaza','Bal ve reçel',2),
 ('sarkuteri-gurme','magaza','Kahvaltılık',3),
 ('sarkuteri-gurme','magaza','Şarküteri',4),
 ('sarkuteri-gurme','magaza','Yağ ve salça',5),
 ('sarkuteri-gurme','magaza','Yöresel ürünler',6),
 ('kasap','alt','Kırmızı et',0),
 ('kasap','alt','Beyaz et',1),
 ('kasap','alt','Kıyma',2),
 ('kasap','alt','Sucuk ve köfte',3),
 ('kasap','magaza','Dana',0),
 ('kasap','magaza','Kuzu',1),
 ('kasap','magaza','Tavuk',2),
 ('kasap','magaza','Kıyma ve köfte',3),
 ('kasap','magaza','Sakatat',4),
 ('market-manav','alt','Sebze',0),
 ('market-manav','alt','Meyve',1),
 ('market-manav','alt','Bakliyat',2),
 ('market-manav','alt','Temel gıda',3),
 ('market-manav','alt','Süt ürünleri',4),
 ('market-manav','alt','Paketli gıdalar',5),
 ('market-manav','alt','Dondurulmuş gıdalar',6),
 ('market-manav','magaza','Sebze',0),
 ('market-manav','magaza','Meyve',1),
 ('market-manav','magaza','Bakliyat',2),
 ('market-manav','magaza','Temel gıda',3),
 ('market-manav','magaza','Süt ürünleri',4),
 ('market-manav','magaza','Atıştırmalık',5),
 ('market-manav','magaza','Dondurulmuş gıda',6),
 ('market-manav','magaza','İçecekler',7),
 ('icecek','alt','Su',0),
 ('icecek','alt','Meşrubat',1),
 ('icecek','alt','Ayran',2),
 ('icecek','alt','Şalgam',3),
 ('icecek','alt','Meyve suyu',4),
 ('icecek','alt','Limonata',5),
 ('icecek','alt','Kahve',6),
 ('icecek','alt','Çay',7),
 ('icecek','alt','Milkshake',8),
 ('icecek','alt','Soğuk kahve',9),
 ('icecek','magaza','Soğuk içecekler',0),
 ('icecek','magaza','Sıcak içecekler',1),
 ('catering','alt','Davet menüleri',0),
 ('catering','alt','Organizasyon yemekleri',1),
 ('catering','alt','Toplu yemek',2),
 ('catering','alt','Tabldot',3),
 ('catering','alt','Kurumsal yemek',4),
 ('catering','alt','Özel gün paketleri',5),
 ('catering','magaza','Davet menüleri',0),
 ('catering','magaza','Tabldot',1),
 ('catering','magaza','Kurumsal yemek',2),
 ('catering','magaza','Özel gün paketleri',3),
 ('balik','alt','Izgara balık',0),
 ('balik','alt','Balık ekmek',1),
 ('balik','alt','Midye',2),
 ('balik','alt','Kalamar ve karides',3),
 ('balik','alt','Taze balık',4),
 ('balik','magaza','Izgara balıklar',0),
 ('balik','magaza','Balık ekmek',1),
 ('balik','magaza','Deniz ürünleri',2),
 ('balik','magaza','Salata ve mezeler',3),
 ('balik','magaza','İçecekler',4),
 ('kuruyemis-baharat','alt','Kuruyemiş',0),
 ('kuruyemis-baharat','alt','Kuru meyve',1),
 ('kuruyemis-baharat','alt','Baharat',2),
 ('kuruyemis-baharat','alt','Çekirdek',3),
 ('kuruyemis-baharat','alt','Lokum ve şekerleme',4),
 ('kuruyemis-baharat','magaza','Kuruyemiş',0),
 ('kuruyemis-baharat','magaza','Kuru meyve',1),
 ('kuruyemis-baharat','magaza','Baharat',2),
 ('kuruyemis-baharat','magaza','Lokum ve şekerleme',3),
 ('dondurma','alt','Külah dondurma',0),
 ('dondurma','alt','Kâse dondurma',1),
 ('dondurma','alt','Kilogramla dondurma',2),
 ('dondurma','alt','Soğuk tatlılar',3),
 ('dondurma','magaza','Dondurmalar',0),
 ('dondurma','magaza','Soğuk tatlılar',1),
 ('dondurma','magaza','İçecekler',2),
 ('diger','alt','Diğer yiyecek ve içecek ürünleri',0),
 ('diger','magaza','Ürünler',0),
 ('diger','magaza','İçecekler',1);
insert into sector_templates(type_key,name,min_select,max_select,options,position) values
 ('cig-kofte','Acı seviyesi',1,1,'["Acısız", "Az acılı", "Orta acılı", "Çok acılı"]',0),
 ('cig-kofte','İçindekiler',0,5,'["Marul", "Maydanoz", "Limon", "Nar ekşisi", "Özel sos"]',1),
 ('cig-kofte','Ekstralar',0,4,'["Ekstra çiğ köfte", "Ekstra lavaş", "Ekstra sos", "İlave yeşillik"]',2),
 ('doner','Sunum',1,1,'["Ekmek arası", "Lavaş", "Pilav üstü", "Porsiyon"]',0),
 ('doner','Sos',0,3,'["Özel sos", "Acı sos", "Sarımsaklı sos"]',1),
 ('doner','Ekstralar',0,4,'["Ekstra et", "Ekstra sos", "Patates", "Ayran"]',2),
 ('kebap-izgara','Acı seviyesi',1,1,'["Acısız", "Az acılı", "Orta acılı", "Çok acılı"]',0),
 ('kebap-izgara','Porsiyon',1,1,'["Tek porsiyon", "Bir buçuk porsiyon"]',1),
 ('kebap-izgara','Yanında',0,4,'["Közlenmiş biber", "Közlenmiş domates", "Soğan salatası", "Lavaş"]',2),
 ('pide-lahmacun','Boyut',1,1,'["Normal", "Büyük"]',0),
 ('pide-lahmacun','Hamur',1,1,'["İnce", "Kalın"]',1),
 ('pide-lahmacun','Pişirme',1,1,'["Normal", "Çıtır"]',2),
 ('pide-lahmacun','Ekstra malzeme',0,4,'["Ekstra kaşar", "Yumurta", "Sucuk", "Ekstra kıyma"]',3),
 ('tantuni-kokorec','Acı seviyesi',1,1,'["Acısız", "Az acılı", "Orta acılı", "Çok acılı"]',0),
 ('tantuni-kokorec','Sunum',1,1,'["Lavaş", "Ekmek arası"]',1),
 ('tantuni-kokorec','İçindekiler',0,4,'["Soğan", "Maydanoz", "Limon", "Domates"]',2),
 ('burger-sandvic','Ekmek',1,1,'["Klasik ekmek", "Brioche ekmek", "Tam buğday ekmek"]',0),
 ('burger-sandvic','Pişme derecesi',1,1,'["Orta", "Orta iyi", "İyi pişmiş"]',1),
 ('burger-sandvic','Soslar',0,4,'["Ketçap", "Mayonez", "Barbekü sos", "Acı sos"]',2),
 ('burger-sandvic','Çıkarılacaklar',0,4,'["Soğansız", "Turşusuz", "Domatessiz", "Marulsuz"]',3),
 ('burger-sandvic','Ekstralar',0,4,'["Ekstra köfte", "Ekstra peynir", "Patates", "İçecek"]',4),
 ('pizza-makarna','Boy',1,1,'["Küçük boy", "Orta boy", "Büyük boy"]',0),
 ('pizza-makarna','Hamur',1,1,'["İnce hamur", "Klasik hamur"]',1),
 ('pizza-makarna','Ekstra malzeme',0,6,'["Mozzarella", "Mantar", "Sucuk", "Zeytin", "Mısır", "Biber"]',2),
 ('ev-yemekleri','Porsiyon',1,1,'["Yarım porsiyon", "Tam porsiyon"]',0),
 ('ev-yemekleri','Yanında',0,3,'["Ekmek", "Turşu", "Yoğurt"]',1),
 ('kafe-kahvalti','Kişi sayısı',1,1,'["Tek kişilik", "İki kişilik", "Dört kişilik"]',0),
 ('kafe-kahvalti','Yumurta',1,1,'["Sahanda", "Haşlanmış", "Omlet", "Menemen"]',1),
 ('kafe-kahvalti','Süt tercihi',0,1,'["Normal süt", "Laktozsuz süt", "Yulaf sütü"]',2),
 ('kafe-kahvalti','Ekstralar',0,3,'["Ekstra peynir", "Ekstra bal kaymak", "Ekstra çay"]',3),
 ('pastane-tatli','Üzerine',0,2,'["Kaymak", "Dondurma", "Antep fıstığı"]',0),
 ('pastane-tatli','Paket',0,1,'["Hediye paketi"]',1),
 ('firin','Dilimleme',1,1,'["Dilimlenmesin", "Dilimlensin"]',0),
 ('sarkuteri-gurme','Kesim',0,1,'["Kalıp", "Dilimli", "Vakumlu"]',0),
 ('kasap','Kesim',0,1,'["Kuşbaşı", "Bonfile dilim", "Julyen", "Bütün"]',0),
 ('kasap','Kıyma çekimi',0,1,'["Tek çekim", "Çift çekim"]',1),
 ('kasap','Paketleme',0,1,'["Vakumlu paket"]',2),
 ('market-manav','Olgunluk',0,1,'["Olgun", "Orta", "Az olgun"]',0),
 ('icecek','Boy',1,1,'["Küçük", "Orta", "Büyük"]',0),
 ('icecek','Şeker',1,1,'["Şekersiz", "Az şekerli", "Orta şekerli", "Şekerli"]',1),
 ('icecek','Buz',1,1,'["Buzlu", "Buzsuz"]',2),
 ('catering','Servis',1,1,'["Yalnızca teslimat", "Servis personeliyle"]',0),
 ('balik','Pişirme',1,1,'["Izgara", "Tava", "Buğulama"]',0),
 ('balik','Temizleme',0,1,'["Ayıklansın", "Fileto yapılsın"]',1),
 ('kuruyemis-baharat','Kavurma',0,1,'["Çiğ", "Kavrulmuş", "Tuzlu kavrulmuş"]',0),
 ('kuruyemis-baharat','Çekim',0,1,'["Tane", "Çekilmiş"]',1),
 ('dondurma','Servis',1,1,'["Külah", "Kâse"]',0),
 ('dondurma','Çeşitler',1,4,'["Sade", "Çikolata", "Limon", "Çilek", "Antep fıstığı", "Vişne"]',1),
 ('dondurma','Üzerine',0,3,'["Çikolata sos", "Fındık", "Antep fıstığı"]',2);
-- Var olan işletmelerin yazılı sektörü yeni listeye taşınır; ürün ve siparişlere dokunulmaz.
insert into business_type_selections(tenant_id,type_key,custom) select id, case sector when 'Kasap' then 'kasap' when 'Yerel market' then 'market-manav' when 'Diğer' then 'diger' else 'sarkuteri-gurme' end, case when sector='Diğer' then 'Diğer' else '' end from tenants where sector<>'';
