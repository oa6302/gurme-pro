// Bildirim merkezi: özet kartları, kategori süzgeci, okunmadı yap, arşivle ve geri al, kategoriye göre kişisel tercih, kanal durumları, rapor süzgeci. Telefonda.
import { expect, test } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test('bildirim merkezi uçtan uca', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/bildirimler'); await expect(p.getByRole('heading', { name: 'Bildirim merkezi' })).toBeVisible();
  for (const l of ['Toplam bildirim', 'Okunmamış', 'Bugün', 'Okunmamış önemli uyarı']) await expect(p.getByText(l, { exact: true }).first()).toBeVisible();
  const first = p.locator('main li').filter({ has: p.getByRole('button', { name: 'Arşivle' }) }).first(); const href = (await first.locator('a.font-bold').getAttribute('href'))!;
  const row = () => p.locator('main li').filter({ has: p.locator(`a.font-bold[href="${href}"]`) });
  if (await row().getByRole('button', { name: 'Okundu', exact: true }).count()) { await row().getByRole('button', { name: 'Okundu', exact: true }).click(); await expect(row().getByRole('button', { name: 'Okunmadı yap' })).toBeVisible(); }
  await row().getByRole('button', { name: 'Okunmadı yap' }).click(); await expect(row().getByRole('button', { name: 'Okundu', exact: true })).toBeVisible();
  await row().getByRole('button', { name: 'Arşivle' }).click(); await expect(row()).toHaveCount(0);
  await p.getByRole('link', { name: 'Arşiv', exact: true }).click(); await expect(p).toHaveURL(/d=arsiv/); await expect(row()).toBeVisible(); await row().getByRole('button', { name: 'Arşivden çıkar' }).click(); await expect(row()).toHaveCount(0);
  await p.goto('/panel/bildirimler'); await p.locator('#bk').selectOption('siparis'); await expect(p).toHaveURL(/k=siparis/); await expect(p.getByText('Siparişler', { exact: true }).first()).toBeVisible();
  await p.getByRole('button', { name: 'Kişisel tercihim' }).click(); const d = p.locator('dialog[open]'); await expect(d.getByRole('checkbox', { name: /Mağaza, abonelik.*e-posta/ })).toBeDisabled();
  await d.getByRole('checkbox', { name: 'Stok ve depo: e-posta' }).uncheck(); await d.getByRole('button', { name: 'Tercihimi kaydet' }).click(); await expect(d).toHaveCount(0);
  await p.reload(); await p.getByRole('button', { name: 'Kişisel tercihim' }).click(); await expect(p.locator('dialog[open]').getByRole('checkbox', { name: 'Stok ve depo: e-posta' })).not.toBeChecked(); await expect(p.locator('dialog[open]').getByRole('checkbox', { name: 'Stok ve depo: telefon bildirimi' })).toBeChecked(); await p.keyboard.press('Escape');
  await p.goto('/panel/bildirimler?b=ayarlar'); await expect(p.getByRole('heading', { name: 'Kanalların durumu' })).toBeVisible(); await expect(p.getByText('Her zaman açık')).toBeVisible(); await expect(p.getByText(/Bağlantı kurulmadı|Çalışıyor/).first()).toBeVisible();
  await p.goto('/panel/bildirimler?b=rapor'); await expect(p.getByText('Başarı oranı')).toBeVisible(); await p.locator('[name=durum]').selectOption('hata'); await expect(p).toHaveURL(/durum=hata/);
  await p.goto('/panel/bildirimler?b=sablonlar'); await p.getByText('Örnek müşteriye nasıl görünür?').first().click(); await expect(p.getByText(/Elif Yıldız|Anadolu Sofrası/).first()).toBeVisible();
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
