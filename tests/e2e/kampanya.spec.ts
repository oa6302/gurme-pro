// İndirim ve kampanyalar: Başlangıç paketinde ürün indirimi açık, kampanya türleri kilitli ama tanıtılır; Profesyonel pakette kampanya listesi, durdur/başlat ve paylaşım. Telefonda taşmaz.
import { expect, test, type Page } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const said = (p: Page, t: string | RegExp) => expect(p.locator('[role=status]').filter({ hasText: t }).first()).toBeVisible();
test('başlangıç paketi: ürün indirimi açık, gelişmiş kampanyalar kilitli', async ({ browser }) => {
  test.setTimeout(90_000); const p = await (await browser.newContext(TEL)).newPage(), e = `kamp${Date.now()}@deneme.local`;
  await p.goto('/basvuru?paket=baslangic'); await p.check('[name=sektor][value=doner]'); await p.fill('[name=name]', 'İndirim Döner'); await p.fill('[name=slug]', `indirim-${Date.now()}`); await p.fill('[name=owner]', 'Deneme Sahip'); await p.fill('[name=phone]', '0532 111 22 33'); await p.fill('[name=email]', e); await p.fill('[name=password]', PW); await p.check('[name=kosul]'); await p.getByRole('button', { name: 'Mağazamı oluştur' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/urunler/yeni'); await p.fill('[name=name]', 'Tavuk dürüm'); await p.fill('[name=price]', '250'); await p.getByRole('button', { name: /Ürünü (ekle|kaydet)/ }).click(); await p.waitForURL(/\/panel\/urunler/);
  await p.goto('/panel/kampanyalar'); await expect(p.getByRole('heading', { name: 'İndirimlerim ve Kampanyalarım' })).toBeVisible(); await expect(p.getByText('Profesyonel paket').first()).toBeVisible();
  const row = p.locator('#indirim li', { hasText: 'Tavuk dürüm' }); await row.locator('[name=sale]').fill('200'); await row.getByRole('button', { name: 'İndirim uygula' }).click(); await said(p, '%20 indirim');
  await p.reload(); await expect(p.locator('#indirim li', { hasText: 'Tavuk dürüm' })).toContainText('%20 indirim');
  await p.locator('#indirim li', { hasText: 'Tavuk dürüm' }).locator('[name=sale]').fill('300'); await p.locator('#indirim li', { hasText: 'Tavuk dürüm' }).getByRole('button', { name: 'Güncelle' }).click(); await expect(p.getByText(/normal fiyattan .* düşük olmalı/).first()).toBeVisible();
  const card = p.locator('[aria-label="Kampanya türleri"] details', { hasText: 'Kupon kodu' }); await card.locator('summary').click(); await expect(card.getByRole('link', { name: 'Profesyonel paketi incele' })).toBeVisible();
  await expect(p.getByRole('link', { name: 'Kampanya oluştur' })).toHaveCount(0); await p.goto('/panel/kampanyalar/yeni'); await expect(p.getByText('Profesyonel paketle daha fazla kampanya oluşturun.')).toBeVisible();
  await p.goto('/panel/kampanyalar'); await p.locator('#indirim li', { hasText: 'Tavuk dürüm' }).getByRole('button', { name: 'Kaldır' }).click(); await said(p, 'indirim kaldırıldı');
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
  // Hiç siparişi olmayan işletmede istatistik ekranı boş grafik yerine açıklama gösterir.
  await p.goto('/panel/istatistik'); await expect(p.getByRole('heading', { name: 'İşletmemin Satışları ve Performansı' })).toBeVisible(); await expect(p.getByText('Henüz siparişiniz bulunmuyor.')).toBeVisible(); await expect(p.getByText('Bugünkü satışım')).toHaveCount(0);
});
test('profesyonel paket: kampanya kartları açık, aktif kampanya durdurulur ve yeniden başlatılır, paylaşım seçenekleri var', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); p.on('dialog', (d) => d.accept()); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/kampanyalar'); await expect(p.getByText('Paketinizde açık').first()).toBeVisible(); await expect(p.locator('[aria-label="Kampanya türleri"] a')).toHaveCount(9);
  const live = p.locator('li').filter({ has: p.getByRole('button', { name: 'Durdur' }) }).first();
  await expect(live).toBeVisible(); { await expect(live.getByRole('link', { name: 'WhatsApp’ta paylaş' })).toHaveAttribute('href', /wa\.me/); await expect(live.getByRole('button', { name: 'Bağlantıyı kopyala' })).toBeVisible(); const name = (await live.locator('b').first().textContent())!;
    await live.getByRole('button', { name: 'Durdur' }).click(); await said(p, 'duraklatıldı'); const paused = p.locator('li', { hasText: name }).filter({ has: p.getByRole('button', { name: 'Yeniden başlat' }) }); await expect(paused).toBeVisible(); await paused.getByRole('button', { name: 'Yeniden başlat' }).click(); await said(p, 'yayında'); }
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
