// Aboneliğim ve paketim: durum, başvuru ayrımı, kullanım kartları, gruplu karşılaştırma, sağlayıcı gerektiren özellikler. Telefonda.
import { expect, test } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test('abonelik sayfası: durum, başvuru ayrı, kullanım çubukları ve paket karşılaştırması', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/abonelik'); await expect(p.getByRole('heading', { name: 'Aboneliğim ve paketim' })).toBeVisible();
  await expect(p.getByText('GURME PRO’ya ödediğiniz yazılım ücreti, müşterilerinizin sipariş ödemelerinden tamamen ayrıdır.')).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Başvuru ve mağaza' })).toBeVisible(); await expect(p.getByRole('link', { name: 'Başvuru durumunu gör' }).first()).toHaveAttribute('href', '/panel/yayin');
  for (const l of ['Ürünler', 'Kullanıcılar', 'Şubeler', 'Dosya ve depolama (MB)']) { const box = p.getByRole('region', { name: l }); await expect(box).toBeVisible(); await expect(box.getByText(/Sınırsız|Normal kullanım|Sınıra yaklaşıyor|Sınır doldu|Sınır aşıldı/).first()).toBeVisible(); expect((await box.getByRole('progressbar').count()) + (await box.getByText('Sınırsız').count())).toBeGreaterThan(0); }
  await expect(p.getByText('Mevcut paketiniz').first()).toBeVisible();
  const kur = p.locator('section.panel').filter({ has: p.getByRole('heading', { name: /^Kurumsal/ }) }); const g = kur.locator('details').filter({ hasText: 'Sipariş ve operasyon' }); await g.getByText('Sipariş ve operasyon', { exact: true }).click();
  await expect(g.getByText('Sağlayıcı bağlantısı gerekir').first()).toBeVisible();
  const bas = p.locator('section.panel').filter({ has: p.getByRole('heading', { name: /^Başlangıç/ }) }); const h = bas.locator('details').filter({ hasText: 'Mağaza ve tasarım' }); await h.getByText('Mağaza ve tasarım', { exact: true }).click(); await expect(h.getByText('Bu pakette yok').first()).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Abonelik durursa ne olur?' })).toBeVisible(); await expect(p.getByText('Hiçbir aşamada verileriniz silinmez.')).toBeVisible();
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
