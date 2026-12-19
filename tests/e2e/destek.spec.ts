// Destek merkezi uçtan uca: işletme talep açar (ilgili sayfa eklenir), numara görünür, yönetim dahili not ve yanıt yazar, işletme yalnızca yanıtı görür, kapatır ve yazarak yeniden açar. İşletme tarafı telefonda.
import { expect, test, type Browser } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const login = async (b: Browser, email: string, ctx = {}) => { const p = await (await b.newContext(ctx)).newPage(); await p.goto('/giris'); await p.fill('[name=email]', email); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/(panel|yonetim)/); return p; };
test('destek talebi açılır, yanıtlanır, kapatılır ve yeniden açılır', async ({ browser }) => {
  const p = await login(browser, 'a@deneme.local', TEL); p.on('dialog', (d) => d.accept());
  const subject = `Kampanya kaydedilmiyor ${Date.now()}`;
  await p.goto('/panel/destek?konu=Paket%20y%C3%BCkseltme&sayfa=/panel/abonelik'); await expect(p.locator('[name=category]')).toHaveValue('abonelik'); await expect(p.getByText('Talebe eklenecek sayfa: /panel/abonelik')).toBeVisible();
  await p.goto('/panel/destek'); await expect(p.getByRole('heading', { name: 'Destek merkezi' })).toBeVisible(); for (const l of ['Açık taleplerim', 'Yanıtımı bekleyen', 'Çözümlenen']) await expect(p.getByText(l, { exact: true }).first()).toBeVisible();
  await p.getByRole('button', { name: '+ Destek talebi aç' }).click(); const d = p.locator('dialog[open]');
  await d.locator('[name=category]').selectOption('teknik'); await d.locator('[name=priority]').selectOption('onemli'); await d.locator('[name=subject]').fill(subject); await d.locator('[name=body]').fill('Kampanya formunu kaydettiğimde liste değişmiyor.');
  await d.getByRole('button', { name: 'Destek talebini gönder' }).click(); await p.waitForURL(/\/panel\/destek\/[0-9a-f-]{36}/); const url = p.url(), id = url.split('/').pop()!;
  await expect(p.getByRole('heading', { name: subject })).toBeVisible(); await expect(p.getByText(/D-\d{6}/).first()).toBeVisible(); await expect(p.getByText('Yeni', { exact: true }).first()).toBeVisible();
  const no = (await p.getByText(/D-\d{6}/).first().textContent())!.match(/D-\d{6}/)![0];

  const y = await login(browser, 'yonetim@deneme.local'); await y.goto(`/yonetim/destek?ara=${no}&durum=`); await expect(y.getByText(subject)).toBeVisible(); await y.getByText(subject).click(); await y.waitForURL(new RegExp(id));
  await y.locator('textarea[name=body]').fill('Kampanya tablosunu kontrol et, iç not.'); await y.getByLabel(/Dahili not olarak kaydet/).check(); await y.getByRole('button', { name: 'Gönder' }).click(); await expect(y.getByText('Dahili not, işletme görmez')).toBeVisible();
  await y.locator('textarea[name=body]').fill('Sayfayı yenileyip yeniden deneyin, düzelttik.'); await y.getByRole('button', { name: 'Gönder' }).click(); await expect(y.getByText('Sayfayı yenileyip yeniden deneyin, düzelttik.')).toBeVisible();
  await y.getByRole('button', { name: 'Üzerime al' }).click(); await expect(y.getByRole('button', { name: 'Bırak' })).toBeVisible();

  await p.goto('/panel/destek?d=bekleyen'); const row = p.locator(`a[href="/panel/destek/${id}"]`); await expect(row).toContainText('Yeni yanıt'); await expect(row).toContainText('Sizden yanıt bekleniyor');
  await row.click(); await expect(p.getByText('Sayfayı yenileyip yeniden deneyin, düzelttik.')).toBeVisible(); await expect(p.getByText('Kampanya tablosunu kontrol et')).toHaveCount(0);
  await p.getByRole('button', { name: 'Talebi kapat' }).click(); await expect(p.getByText('Kapatıldı', { exact: true }).first()).toBeVisible();
  await p.locator('textarea[name=body]').fill('Sorun yeniden başladı.'); await p.getByRole('button', { name: 'Yaz ve talebi yeniden aç' }).click(); await expect(p.getByText('Destek ekibinden yanıt bekleniyor').first()).toBeVisible();
  const w = await p.evaluate(() => document.documentElement.scrollWidth); expect(w).toBeLessThanOrEqual(392);
});
