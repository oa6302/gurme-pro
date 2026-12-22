// Ödeme yöntemleri ekranı: sipariş türüne göre gruplar, hazır olmayan yöntem kilitli, müşterinin gördüğü özet, kaydedilmemiş değişiklik uyarısı, tahsilat özeti; telefonda taşmaz.
import { expect, test } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test('ödeme yöntemleri ekranı', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/odeme'); await expect(p.getByRole('heading', { name: 'Ödeme yöntemleri', exact: true })).toBeVisible();
  for (const h of ['Her siparişte', 'Adrese teslim', 'Gel-al', 'Masa siparişleri', 'Ürünlerinizin KDV oranı (%)', 'Tahsilat özeti']) await expect(p.getByRole('heading', { name: h, exact: true })).toBeVisible();
  await expect(p.getByText('Müşteriniz şu an ne görüyor?')).toBeVisible(); await expect(p.getByText(/Bugün \(gün sonu kasa\)/)).toBeVisible();
  const online = p.locator('[name=pay][value=online]'); if (!(await online.isChecked())) await expect(online).toBeDisabled();
  const kart = p.locator('[name=pay][value=kapida_kart]'), was = await kart.isChecked(); await kart.setChecked(!was);
  let asked = ''; p.once('dialog', (d) => { asked = d.message(); d.dismiss(); }); await p.getByRole('link', { name: 'Finans', exact: true }).first().click(); await expect.poll(() => asked).toContain('Kaydedilmemiş'); await expect(p).toHaveURL(/\/panel\/odeme/);
  await p.getByRole('button', { name: 'Yöntemleri kaydet' }).click(); await expect(p.getByRole('status').first()).toContainText('kaydedildi'); await p.reload(); await expect(p.locator('[name=pay][value=kapida_kart]')).toBeChecked({ checked: !was });
  await p.locator('[name=pay][value=kapida_kart]').setChecked(was); await p.getByRole('button', { name: 'Yöntemleri kaydet' }).click(); await expect(p.getByRole('status').first()).toContainText('kaydedildi');
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
