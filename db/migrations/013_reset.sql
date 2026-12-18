-- Platform sahibinin isteğiyle (18 Aralık 2026) bütün hesaplar ve işletmeler silinir, site ilk kuruluma döner.
-- Paketler, iş kolları, ürün kütüphanesi ve platform ayarları kalır. Örnek mağazalar açılışta yeniden oluşur.
-- truncate ... cascade, işletmeye ve kullanıcıya bağlı bütün tabloları da boşaltır.
truncate tenants, users, platform_online_payments, platform_payment_account cascade;
do $$ declare t text; begin
  -- Kiracıya bağlı olmayıp kullanıcı veya işletme izi taşıyan kalan tablolar
  foreach t in array array['activity_logs','analytics_dirty','announcements','platform_notifications','rate_limits','support_tickets','push_subscriptions','login_attempts','password_resets','sessions'] loop
    if to_regclass(t) is not null then execute format('delete from %I', t); end if;
  end loop;
end $$;
