-- Türkçe büyük/küçük harf ve aksan duyarsız arama
create function tr_fold(v text) returns text language sql immutable as
$$ select translate(lower(translate(v, 'İIÇĞÖŞÜÂÎÛ', 'iicgosuaiu')), 'çğıöşüâîû', 'cgiosuaiu') $$;

insert into permissions(key,name) values
 ('siparis','Siparişleri yönetme'),('musteri','Müşterileri görme'),('urun','Ürün, kategori ve fotoğraf yönetimi'),('stok','Stok yönetimi'),
 ('kampanya','Kampanya yönetimi'),('icerik','İçerik yönetimi'),('marka','Marka ve tasarım'),('teslimat','Teslimat ayarları'),('sube','Şube yönetimi'),
 ('personel','Kullanıcı yönetimi'),('rapor','Raporlar'),('ayar','Mağaza ayarları'),('uygulama','Mobil uygulama'),('destek','Destek talepleri'),('abonelik','Abonelik');
insert into roles(key,name,position) values
 ('sahip','İşletme sahibi',1),('yonetici','Yönetici',2),('siparis_personeli','Sipariş personeli',3),('urun_yoneticisi','Ürün yöneticisi',4),('sube_yoneticisi','Şube yöneticisi',5);
insert into role_permissions select 'sahip', key from permissions;
insert into role_permissions select 'yonetici', key from permissions where key not in ('abonelik');
insert into role_permissions values ('siparis_personeli','siparis'),('siparis_personeli','musteri'),('urun_yoneticisi','urun'),('urun_yoneticisi','stok'),
 ('sube_yoneticisi','siparis'),('sube_yoneticisi','stok'),('sube_yoneticisi','teslimat'),('sube_yoneticisi','rapor');

-- Paketler fiyatsız gelir; fiyatı platform sahibi Super Admin panelinden girer.
insert into subscription_plans(key,name,description,trial_days,position) values
 ('baslangic','Başlangıç','Tek mağazayla online satışa başlayan işletmeler için.',14,1),
 ('profesyonel','Profesyonel','Kampanya, gelişmiş rapor ve kendi tasarımını isteyenler için.',14,2),
 ('kurumsal','Kurumsal','Birden çok şubesi ve kendi mobil uygulaması olan markalar için.',14,3);
insert into subscription_features(plan_id,key,value)
select p.id, f.key, f.value from subscription_plans p join (values
 ('baslangic','urun',75),('baslangic','kullanici',2),('baslangic','depolama_mb',250),('baslangic','sube',1),('baslangic','kampanya',0),('baslangic','gelismis_rapor',0),('baslangic','ozel_tasarim',0),('baslangic','marka_gizleme',0),('baslangic','alan_adi',0),('baslangic','mobil_uygulama',0),('baslangic','oncelikli_destek',0),
 ('profesyonel','urun',750),('profesyonel','kullanici',6),('profesyonel','depolama_mb',2048),('profesyonel','sube',1),('profesyonel','kampanya',1),('profesyonel','gelismis_rapor',1),('profesyonel','ozel_tasarim',1),('profesyonel','marka_gizleme',0),('profesyonel','alan_adi',0),('profesyonel','mobil_uygulama',0),('profesyonel','oncelikli_destek',0),
 ('kurumsal','urun',-1),('kurumsal','kullanici',-1),('kurumsal','depolama_mb',20480),('kurumsal','sube',-1),('kurumsal','kampanya',1),('kurumsal','gelismis_rapor',1),('kurumsal','ozel_tasarim',1),('kurumsal','marka_gizleme',1),('kurumsal','alan_adi',1),('kurumsal','mobil_uygulama',1),('kurumsal','oncelikli_destek',1)
) f(plan,key,value) on f.plan = p.key;

-- Ortak ürün kütüphanesi: yalnızca ad, birim ve çizim. Fiyat ve ürün iddiası içermez.
insert into product_templates(name,category_name,unit,art,perishable,approved) values
 ('Beyaz peynir','Peynir','kg','peynir',true,true),('Eski kaşar','Peynir','kg','peynir',true,true),('Tulum peyniri','Peynir','kg','peynir',true,true),('Lor peyniri','Peynir','kg','peynir',true,true),
 ('Siyah zeytin','Zeytin','kg','zeytin',true,true),('Yeşil zeytin','Zeytin','kg','zeytin',true,true),('Sızma zeytinyağı','Zeytinyağı','litre','zeytinyagi',false,true),
 ('Çiçek balı','Bal ve reçel','adet','bal',false,true),('Petek bal','Bal ve reçel','kg','bal',false,true),('Vişne reçeli','Bal ve reçel','adet','recel',false,true),('Kayısı reçeli','Bal ve reçel','adet','recel',false,true),
 ('Kangal sucuk','Şarküteri','kg','sucuk',true,true),('Pastırma','Şarküteri','gram','et',true,true),('Dana kavurma','Şarküteri','kg','et',true,true),
 ('Tereyağı','Kahvaltılık','kg','tereyag',true,true),('Köy yumurtası','Kahvaltılık','adet','yumurta',true,true),('Günlük süt','Kahvaltılık','litre','sut',true,true),
 ('Ekşi mayalı ekmek','Fırın','adet','ekmek',true,true),('Kuşbaşı','Et','kg','et',true,true),('Dana kıyma','Et','kg','et',true,true),
 ('Domates salçası','Yöresel','adet','salca',false,true),('Biber salçası','Yöresel','adet','salca',false,true),('Ceviz içi','Kuruyemiş','gram','ceviz',false,true),('Siyah çay','İçecek','paket','cay',false,true),
 ('Nohut','Bakliyat','kg','bakliyat',false,true),('Kırmızı mercimek','Bakliyat','kg','bakliyat',false,true),('Pul biber','Baharat','gram','baharat',false,true),('Domates','Manav','kg','domates',true,true);
