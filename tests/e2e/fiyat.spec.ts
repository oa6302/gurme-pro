// Ürün fiyatlarım ekranı arayüzden: kartlar, alış fiyatı girme, maliyet altı uyarısı, çoklu kategori, toplu değişiklik sihirbazı, geri alma, kâr hedefi. Telefonda ve masaüstünde.
import { expect, test, type Browser, type Page } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const login = async (b: Browser, email: string, mobile = false) => { const p = await (await b.newContext(mobile ? TEL : {})).newPage(); await p.goto('/giris'); await p.fill('[name=email]', email); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/(panel|yonetim)/); return p; };
const said = (p: Page, t: string | RegExp) => expect(p.locator('[role=status]').filter({ hasText: t }).first()).toBeVisible();
const dlg = (p: Page) => p.locator('dialog[open]');
const sudo = async (p: Page) => { const box = p.getByRole('heading', { name: 'Şifrenizi yeniden girin' }); await Promise.race([p.waitForURL(/\/panel\/fiyatlar$/), box.waitFor()]); if (await box.isVisible()) { await p.locator('dialog[open] input[type=password]').fill(PW); await p.getByRole('button', { name: 'Doğrula' }).click(); } await p.waitForURL(/\/panel\/fiyatlar$/); };
const card = (p: Page, name: string) => p.locator('li[id^="p-"]').filter({ has: p.getByRole('link', { name, exact: true }) });
test.describe.configure({ mode: 'serial' }); test.setTimeout(120_000);
let p: Page;
const KOY = 'Pastırma';

test('kartlar sade dille görünür, açıklamalar açılır; alış fiyatı birimiyle girilir ve kâr hesaplanır', async ({ browser }) => {
  p = await login(browser, 'a@deneme.local'); await p.goto('/panel/fiyatlar');
  await expect(p.getByRole('heading', { name: 'Ürün fiyatlarım' })).toBeVisible(); for (const t of ['Fiyatı kontrol edilecek', 'Alış fiyatı girilmemiş', 'Zarar riski olan ürünler', 'Ürünlerinizin tipik kâr marjı']) await expect(p.getByRole('link', { name: t })).toBeVisible();
  await p.getByLabel('Ürünlerinizin tipik kâr marjı: açıklama').click(); await expect(p.getByText(/tam ortadaki değer/)).toBeVisible();
  await p.getByRole('link', { name: 'Alış fiyatı girilmemiş' }).click(); await expect(p).toHaveURL(/d=maliyet/);
  const c = card(p, KOY); await expect(c.getByText('Girilmemiş')).toBeVisible(); await c.getByRole('button', { name: 'Alış fiyatını gir' }).click();
  await expect(dlg(p).getByText('Bu fiyat hangi birim için?')).toBeVisible(); await dlg(p).locator('[name=unit]').first().selectOption('kg'); await dlg(p).locator('[name=buy]').first().fill('1200'); await dlg(p).getByRole('button', { name: 'Kaydet', exact: true }).click();
  await said(p, /Pastırma: maliyet .*120,00, satış .*195,00, brüt kâr .*75,00 \(%38,5\)/); await expect(dlg(p)).toHaveCount(0);
  await p.goto('/panel/fiyatlar?s=ad'); const k = card(p, KOY); await expect(k.locator('dd').first()).toContainText('120,00');
});

test('fiyatı güncelle: maliyetin altı açık onay ister; yeni fiyat mağazada görünür', async () => {
  await p.goto('/panel/fiyatlar?s=ad'); let c = card(p, KOY); await c.getByRole('button', { name: 'Fiyatı güncelle' }).click();
  await dlg(p).locator('[name=price]').fill('100'); await dlg(p).getByRole('button', { name: 'Fiyatı kaydet' }).click(); await expect(dlg(p).getByText(/zararına satarsınız/)).toBeVisible();
  await dlg(p).locator('[name=price]').fill('210'); await dlg(p).getByRole('button', { name: 'Fiyatı kaydet' }).click(); await said(p, /fiyatı .*210,00 oldu/);
  const html = await (await p.request.get('/magaza/gurme-a/urunler?ara=Past%C4%B1rma')).text(); expect(html).toContain('210,00');
  c = card(p, KOY); await expect(c).toContainText('210,00');
});

test('kategori çiplerinden birden çok seçilir, filtre temizlenir', async () => {
  await p.goto('/panel/fiyatlar'); const nav = p.getByRole('navigation', { name: 'Kategoriler' }), chips = nav.getByRole('link'); const n = await chips.count(); expect(n).toBeGreaterThan(2);
  const t1 = await chips.nth(1).innerText(), t2 = await chips.nth(2).innerText(), cnt = (x: string) => Number(x.trim().split(/\s+/).pop()), second = t2.trim().replace(/\s+\d+$/, ''); await chips.nth(1).click(); await expect(p).toHaveURL(/k=/); await nav.getByRole('link', { name: new RegExp(`^${second}`) }).click(); await expect(p).toHaveURL(/k=.*k=/);
  expect([...new URL(p.url()).searchParams.getAll('k')]).toHaveLength(2); await expect(p.locator('li[id^="p-"]')).toHaveCount(cnt(t1) + cnt(t2)); await expect(p.getByText(`${cnt(t1) + cnt(t2)} ürün gösteriliyor`)).toBeVisible();
  await p.getByRole('link', { name: 'Filtreleri temizle' }).click(); await expect(p).toHaveURL(/\/panel\/fiyatlar$/);
});

test('toplu fiyat sihirbazı: kategori seç, yüzde 10 artır, önizle, onayla; sonra geri al', async () => {
  await p.goto('/panel/fiyatlar'); await p.getByRole('link', { name: 'Toplu fiyat değiştir' }).click(); await p.waitForURL(/toplu/);
  await p.getByLabel('Seçtiğim kategoriler').check(); const box = p.locator('fieldset:not([hidden]) input[name=cats]').first(); await box.check(); await p.getByRole('button', { name: 'İleri' }).click();
  await p.getByLabel(/Fiyatları yüzde olarak artır/).check(); await p.getByRole('button', { name: 'İleri' }).click(); await p.locator('[name=value]').fill('10'); await p.getByRole('button', { name: 'Önizlemeyi göster' }).click();
  await p.waitForURL(/fiyatlar\/[0-9a-f-]+$/); await expect(p.getByRole('heading', { name: 'Değişikliği kontrol edin' })).toBeVisible(); const row = p.locator('tbody tr').first(), oldT = await row.locator('td').nth(2).innerText(), newT = await row.locator('td').nth(3).innerText();
  const num = (s: string) => Number(s.replace(/[^\d,]/g, '').replace(',', '.')); expect(num(newT)).toBeCloseTo(num(oldT) * 1.1, 1);
  p.once('dialog', (d) => d.accept()); await p.getByRole('button', { name: 'Fiyatları güncelle' }).click(); await sudo(p);
  await p.getByText('Toplu fiyat değişikliği geçmişi').click(); await p.getByRole('link', { name: 'Yüzde 10 artış' }).first().click(); await expect(p.getByText('Uygulandı').first()).toBeVisible();
  await p.getByRole('button', { name: 'Önceki fiyatlara geri dön' }).click(); await p.waitForURL(/fiyatlar\/[0-9a-f-]+$/); await expect(p.getByText(/Geri alma: Yüzde 10 artış/).first()).toBeVisible();
  const r2 = p.locator('tbody tr').first(); expect(num(await r2.locator('td').nth(3).innerText())).toBeCloseTo(num(oldT), 1);
  p.once('dialog', (d) => d.accept()); await p.getByRole('button', { name: 'Fiyatları güncelle' }).click(); await sudo(p);
});

test('kategori kâr hedefi kaydedilir, hedef ile gerçekleşen ayrı görünür', async () => {
  await p.goto('/panel/fiyatlar'); const sec = p.locator('details', { hasText: 'Kategorilere göre kâr hedeflerim' }); if (!(await sec.evaluate((e) => (e as HTMLDetailsElement).open))) await sec.locator('summary').first().click();
  const li = sec.locator('li').first(); await li.locator('[name=target]').fill('25'); await li.getByRole('button', { name: 'Kaydet' }).click(); await said(p, 'Kategori hedefi kaydedildi');
  await p.reload(); await expect(p.locator('details', { hasText: 'Kategorilere göre kâr hedeflerim' }).locator('li').first()).toContainText('Hedef brüt kâr marjı: %25'); await expect(p.locator('details li').first()).toContainText('Gerçekleşen');
});

test('fiyat ekranları telefonda taşmaz, işlemler açılır', async ({ browser }) => {
  const m = await login(browser, 'a@deneme.local', true);
  for (const u of ['/panel/fiyatlar', '/panel/fiyatlar?d=maliyet', '/panel/fiyatlar/toplu']) { expect((await m.goto(u))!.status(), u).toBe(200); expect(await m.evaluate(() => document.documentElement.scrollWidth - innerWidth), u).toBeLessThanOrEqual(1); }
  await m.goto('/panel/fiyatlar'); await card(m, KOY).getByRole('button', { name: 'Fiyatı güncelle' }).click(); await expect(dlg(m).locator('[name=price]')).toBeVisible(); await m.keyboard.press('Escape');
  await m.screenshot({ path: 'test-results/fiyat-telefon.png', fullPage: false }); await m.goto('/panel/fiyatlar/toplu'); await m.screenshot({ path: 'test-results/fiyat-toplu-telefon.png' });
});
