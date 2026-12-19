// İşletme ayarları: hatalı bilgiler birlikte gösterilir, geçerli bilgiler biçimlenerek kaydedilir, mağazada görünür; alan adı eklenir, doğrulanmadan bağlı gösterilmez; telefonda taşmaz.
import { expect, test } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test('işletme ayarları uçtan uca', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); p.on('dialog', (d) => d.accept()); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/ayarlar'); await expect(p.getByRole('heading', { name: 'İşletme ayarları' })).toBeVisible();
  await p.fill('[name=phone]', '0532'); await p.fill('[name=vergi_no]', '1234567891'); await p.fill('[name=s_Instagram]', 'facebook.com/x'); await p.getByRole('button', { name: 'Ayarları kaydet' }).click();
  const err = p.getByRole('alert').first(); await expect(err).toContainText('Telefon'); await expect(err).toContainText('Instagram'); await expect(err).toContainText('Vergi');
  await p.fill('[name=phone]', '+90 414 222 33 44'); await p.fill('[name=vergi_no]', '1234567890'); await p.fill('[name=s_Instagram]', 'instagram.com/anadolusofrasi'); await p.fill('[name=unvan]', 'Anadolu Sofrası Gıda Ltd'); await p.fill('[name=address]', 'Örnek Mahallesi, Çarşı Caddesi No: 1');
  await p.getByRole('button', { name: 'Ayarları kaydet' }).click(); await expect(p.getByRole('status').first()).toContainText('Kaydedildi'); await p.reload();
  await expect(p.locator('[name=phone]')).toHaveValue('0414 222 33 44'); await expect(p.locator('[name=s_Instagram]')).toHaveValue('https://instagram.com/anadolusofrasi'); await expect(p.getByText(/Son değişiklik:/)).toBeVisible();
  await p.getByRole('button', { name: 'Ayarları kaydet' }).click(); await expect(p.getByRole('status').first()).toContainText('Değişiklik yok');
  const dom = `www.e2e${Date.now()}.com`; await p.fill('[name=domain]', 'yanlış alan'); await p.getByRole('button', { name: 'Alan adı ekle' }).click(); await expect(p.getByRole('alert').first()).toContainText('www.isletmeniz.com');
  await p.fill('[name=domain]', `https://${dom}/`); await p.getByRole('button', { name: 'Alan adı ekle' }).click(); const box = p.locator('div.border.rounded-lg', { hasText: dom }); await expect(box).toContainText('DNS kaydı bekleniyor'); await expect(box).not.toContainText('Bağlandı');
  await box.getByRole('button', { name: 'Kontrol et' }).click(); await expect(p.getByText(/kaydı henüz görünmüyor|değeri farklı/).first()).toBeVisible({ timeout: 15000 }); await expect(box).toContainText('DNS kaydı bekleniyor');
  await box.getByRole('button', { name: 'Kaldır' }).click(); await expect(box).toHaveCount(0);
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
  await p.goto('/magaza/gurme-a'); await expect(p.getByText('0414 222 33 44').first()).toBeVisible();
});
