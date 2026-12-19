// Siparişlerim: özet kartları, iki sıra sekme, süzgeçler, sekmeye özel boş ekran, kişisel bilgisiz dışa aktarma. Telefonda.
import { expect, test } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test('siparişlerim: kartlar ve sekmeler, süzgeç, boş ekran ve dışa aktarma', async ({ browser }) => {
  const p = await (await browser.newContext(TEL)).newPage(); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/siparisler'); await expect(p.getByRole('heading', { name: 'Siparişlerim' })).toBeVisible();
  for (const l of ['Açık siparişler', 'Yeni', 'Hazırlanıyor', 'Ödeme bekleyen', 'Bugün tamamlanan']) await expect(p.getByRole('link', { name: new RegExp(`^${l}`) }).first()).toBeVisible();
  await expect(p.getByRole('navigation', { name: 'Ödeme ve iade' }).getByRole('link', { name: 'Dekont onayı' })).toBeVisible();
  await p.getByRole('navigation', { name: 'Ödeme ve iade' }).getByRole('link', { name: 'İade bekleyenler' }).click(); await expect(p).toHaveURL(/d=paraiade/);
  await expect(p.getByText(/Bekleyen iade talebi bulunmuyor|#\d+/).first()).toBeVisible();
  await p.goto('/panel/siparisler?d=tamam'); await p.locator('[name=tur]').selectOption('masa'); await expect(p).toHaveURL(/tur=masa/); await expect(p).toHaveURL(/d=tamam/);
  await expect(p.getByRole('link', { name: 'Filtreleri temizle' })).toBeVisible(); await p.getByRole('link', { name: 'Filtreleri temizle' }).click(); await expect(p).not.toHaveURL(/tur=/);
  await p.goto('/panel/siparisler?d=tamam&bas=2001-01-01&bit=2001-01-02'); await expect(p.getByText('Bu süzgece uyan sipariş yok.')).toBeVisible();
  const r = await p.request.get('/api/indir?tur=siparis-liste&b=csv&d=tamam'); expect(r.status()).toBe(200); const csv = await r.text(); expect(csv.split('\n')[0]).toContain('Ödeme durumu'); expect(csv).not.toMatch(/Müşteri|Telefon|Adres/);
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
