// Ana sayfa: karşılama, kurulum rehberi (yeni işletme), satış kartlarında "henüz satış yok", hızlı işlemler, yapılacaklar, grafik aralığı. Telefonda.
import { expect, test } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test('dolu işletme: karşılama, sayaçlar, hızlı işlemler, bekleyen sipariş eylemleri, grafik aralığı', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel'); await expect(p.getByText('İşletmenizin bugünkü durumunu ve yapılması gereken işlemleri buradan takip edebilirsiniz.')).toBeVisible();
  await expect(p.getByRole('heading', { name: /^(Günaydın|İyi günler|İyi akşamlar|İyi geceler)/ })).toBeVisible();
  await expect(p.getByRole('navigation', { name: 'Günlük işletme durumu' }).getByRole('link', { name: /Onay bekleyen/ })).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Hızlı işlemler' })).toBeVisible(); await expect(p.getByRole('link', { name: 'Ürün ekle' })).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Bugün yapılacaklar' })).toBeVisible(); await expect(p.getByRole('link', { name: 'Tüm siparişleri gör' })).toBeVisible();
  await p.getByRole('navigation', { name: 'Grafik aralığı' }).getByRole('link', { name: 'Son 7 gün' }).click(); await expect(p).toHaveURL(/grafik=7/); await expect(p.getByRole('navigation', { name: 'Grafik aralığı' }).getByRole('link', { name: 'Son 7 gün' })).toHaveAttribute('aria-current', 'true');
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
test('yeni işletme: kurulum rehberi adımları zorunlu/isteğe bağlı, sıradaki adım; hiç satış yok anlatılır', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); const e = `yeni-${Date.now()}@deneme.local`;
  await p.goto('/basvuru'); await p.check('[name=sektor][value=doner]'); await p.fill('[name=name]', 'Ana Sayfa Döner'); await p.fill('[name=slug]', `ana-sayfa-${Date.now()}`); await p.fill('[name=owner]', 'Deneme Sahip'); await p.fill('[name=phone]', '0532 111 22 33'); await p.fill('[name=email]', e); await p.fill('[name=password]', PW); await p.check('[name=kosul]'); await p.getByRole('button', { name: 'Mağazamı oluştur' }).click(); await p.waitForURL(/panel$/);
  await p.goto('/panel'); const card = p.locator('section.panel').filter({ has: p.getByRole('heading', { name: 'Mağazanızı açmaya hazırlanın' }) });
  await expect(card.getByText('Başvurunuz inceleniyor')).toBeVisible(); await expect(card.getByText('Zorunlu').first()).toBeVisible(); await expect(card.getByText('İsteğe bağlı').first()).toBeVisible(); await expect(card.getByText(/Sıradaki:/)).toBeVisible();
  await expect(p.getByText('Henüz bekleyen sipariş yok')).toBeVisible();
  if (await p.getByText('Henüz satış verisi bulunmuyor.').count()) await expect(p.getByText('Henüz satış yok').first()).toBeVisible();
});
