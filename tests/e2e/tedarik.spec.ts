// Tedarik süreci arayüzden: tedarikçi → satın alma → eksik teslimat → onay → stok → fatura farkı → onay → ödeme planı → ödeme → QR. Telefonda ve masaüstünde.
import { expect, test, type Browser, type Page } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const login = async (b: Browser, email: string, mobile = false) => { const p = await (await b.newContext(mobile ? TEL : {})).newPage(); await p.goto('/giris'); await p.fill('[name=email]', email); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/(panel|yonetim)/); return p; };
const said = (p: Page, t: string | RegExp) => expect(p.locator('[role=status]').filter({ hasText: t }).first()).toBeVisible();
const dlg = (p: Page) => p.locator('dialog[open]');
const stockOf = async (p: Page, name: string) => { await p.goto(`/panel/depo/stok?q=${encodeURIComponent(name)}`); return p.locator('li, tr').filter({ hasText: name }).first().innerText(); };
test.describe.configure({ mode: 'serial' }); test.setTimeout(150_000);
let own: Page, poUrl = '', invUrl = '';
const SUP = 'Bozova Tavukçuluk';

test('tedarikçi eklenir, ürün bağlanır, dosyası açılır', async ({ browser }) => {
  own = await login(browser, 'a@deneme.local'); const p = own; await p.goto('/panel/tedarik/tedarikciler');
  await p.getByRole('button', { name: 'Tedarikçi ekle' }).click(); const d = dlg(p); await d.locator('[name=name]').fill(SUP); await d.locator('[name=kind]').selectOption('et_tavuk'); await d.locator('[name=contact]').fill('Ahmet Bey'); await d.locator('[name=phone]').fill('0414 000 11 22'); await d.locator('[name=iban]').fill('TR33 0006 1005 1978 6457 8413 26'); await d.locator('[name=terms]').fill('30');
  await d.getByRole('button', { name: 'Tedarikçiyi kaydet' }).click(); await p.waitForURL(/tedarikciler\/[0-9a-f-]+$/); await expect(p.getByRole('heading', { name: SUP })).toBeVisible();
  await p.getByRole('button', { name: 'Ürün bağla' }).click(); await dlg(p).locator('[name=product]').selectOption({ label: 'Ezine tipi beyaz peynir' }); await dlg(p).locator('[name=price]').fill('280'); await dlg(p).getByRole('button', { name: 'Bağla' }).click(); await said(p, 'bağlandı'); await expect(p.getByRole('cell', { name: 'Ezine tipi beyaz peynir' })).toBeVisible();
});

test('satın alma oluşturulur ve onaylanır; sipariş stoğu artırmaz', async () => {
  const p = own, before = await stockOf(p, 'Ezine tipi beyaz peynir'); await p.goto('/panel/tedarik/satinalma?yeni=1');
  await p.locator('[name=supplier]').selectOption({ label: SUP }); const pick = p.getByPlaceholder('Ürün adı veya barkod yazın').first(); await pick.click(); await pick.fill('Ezine'); await p.getByRole('button', { name: 'Ezine tipi beyaz peynir' }).click();
  await p.getByLabel(/^Miktar/).first().fill('50'); await p.getByLabel(/^Birim alış fiyatı/).first().fill('280'); await p.getByLabel('KDV %').first().fill('1'); await expect(p.getByText(/Toplam\s*₺?14\.140,00/)).toBeVisible();
  await p.getByRole('button', { name: 'Satın almayı kaydet' }).click(); await p.waitForURL(/satinalma\/[0-9a-f-]+$/); poUrl = new URL(p.url()).pathname; await expect(p.getByText('Onaylandı').first()).toBeVisible();
  await expect(p.getByRole('link', { name: "WhatsApp'ta aç" })).toBeVisible(); await p.getByRole('button', { name: 'Tedarikçiye iletildi olarak işaretle' }).click(); await said(p, 'kendiliğinden gönderilmez');
  expect(await stockOf(p, 'Ezine tipi beyaz peynir')).toBe(before);
});

test('eksik teslimat sayılır, onaya kadar stok değişmez; onayla depoya girer', async () => {
  const p = own; await p.goto(poUrl); const before = await stockOf(p, 'Ezine tipi beyaz peynir'); await p.goto(poUrl);
  const box = p.locator('#mal-kabul'); await box.getByLabel(/^Gelen sağlam/).fill('48'); await box.getByLabel('Parti / lot').fill('EZ-2612'); await box.locator('[name=doc]').fill('IRS-4410'); await box.getByLabel('Onaylayıp hemen depoya al').uncheck();
  await box.getByRole('button', { name: 'Mal kabulü kaydet' }).click(); await p.waitForURL(/mal-kabul\/[0-9a-f-]+$/); await expect(p.getByText(/2 kg eksik/).first()).toBeVisible(); await expect(p.getByText('Onay bekliyor').first()).toBeVisible();
  const rec = p.url(); expect(await stockOf(p, 'Ezine tipi beyaz peynir')).toBe(before);
  await p.goto(rec); p.once('dialog', (d) => d.accept()); await p.getByRole('button', { name: 'Onayla, depoya al' }).click(); await expect(p.getByText('Depoya girdi').first()).toBeVisible();
  await expect(p.getByRole('button', { name: 'Onayla, depoya al' })).toHaveCount(0);
  const m = await p.request.get('/magaza/gurme-a/urunler?ara=Ezine'); expect(m.ok()).toBeTruthy();
});

test('fatura siparişten dolar, fark gösterilir, açıklamasız onaylanmaz; onayla borç oluşur', async () => {
  const p = own; await p.goto(poUrl); await p.getByRole('link', { name: 'Fatura gir' }).click(); await p.waitForURL(/faturalar\/yeni/);
  await p.locator('[name=no]').fill('BZV2026000123'); await p.getByLabel(/^Miktar/).first().fill('50'); await p.locator('[name=stated]').fill('14140');
  await p.getByRole('button', { name: 'Taslağı kaydet ve karşılaştır' }).click(); await p.waitForURL(/faturalar\/[0-9a-f-]+$/); invUrl = new URL(p.url()).pathname;
  await expect(p.locator('li:visible', { hasText: /sipariş edilen 50 kg, teslim alınan 48 kg, faturalanan 50 kg/ }).first()).toBeVisible();
  await p.getByRole('button', { name: 'Farkı inceleyip onayla' }).click(); await dlg(p).getByLabel(/Farkları inceledim/).check(); await dlg(p).locator('[name=diff]').fill('Eksik 2 kg sonraki teslimatta gelecek'); await dlg(p).getByRole('button', { name: 'Faturayı onayla' }).click(); await expect(dlg(p)).toHaveCount(0);
  await expect(p.getByText('Onaylandı').first()).toBeVisible();
  await p.goto('/panel/tedarik/faturalar/yeni'); await p.locator('[name=supplier]').selectOption({ label: SUP }); await p.locator('[name=no]').fill('bzv2026000123'); await p.getByRole('button', { name: 'Nakliye veya hizmet' }).click(); await p.getByLabel(/^Miktar/).last().fill('1'); await p.getByLabel(/^Birim fiyat/).last().fill('100');
  await p.getByRole('button', { name: 'Taslağı kaydet ve karşılaştır' }).click(); await expect(p.getByText(/zaten kayıtlı/).first()).toBeVisible();
});

test('ödeme planı üç taksit; kısmi ödeme; takvim ve cari hesap güncellenir', async () => {
  const p = own; await p.goto(invUrl); await p.getByRole('button', { name: 'Planı değiştir' }).click(); await dlg(p).getByText('Eşit taksitlere böl').click(); await dlg(p).locator('[name=n]').fill('3'); await dlg(p).locator('[name=every]').fill('10'); await dlg(p).locator('details [name=reason]').fill('Tedarikçiyle üç taksite anlaşıldı'); await dlg(p).getByRole('button', { name: 'Eşit taksit oluştur' }).click(); await said(p, 'Ödeme planı kaydedildi'); await expect(dlg(p)).toHaveCount(0);
  await expect(p.locator('li').filter({ hasText: '4.713,33' }).first()).toBeVisible(); await expect(p.getByText('Plan geçmişi (1 eski sürüm)')).toBeVisible();
  await p.getByRole('button', { name: 'Ödeme kaydet' }).click(); await dlg(p).locator('[name=amount]').fill('2000'); await dlg(p).locator('[name=method_note]').fill('EFT-778'); await dlg(p).getByRole('button', { name: 'Ödemeyi kaydet' }).click(); await said(p, 'Ödeme kaydedildi');
  await p.reload(); await expect(p.getByText('Kısmi ödendi').first()).toBeVisible();
  await p.goto('/panel/tedarik/tedarikciler?sira=borc'); await expect(p.locator('a').filter({ hasText: SUP })).toContainText('12.140,00');
  await p.goto('/panel/tedarik/takvim?g=ay'); await expect(p.getByText(SUP).first()).toBeVisible(); await p.goto('/panel/tedarik/nakit'); await expect(p.getByText(/Önümüzdeki 30 gün içinde/).first()).toBeVisible(); await expect(p.getByText('Bağlı değil')).toBeVisible();
});

test('QR: depo etiketi hazırlanır, okutunca ürün açılır, oturumsuz kişi veri göremez; müşteri kodu mağazaya gider', async ({ browser }) => {
  const p = own; await p.goto('/panel/qr'); await p.getByRole('button', { name: 'Ürün etiketi hazırla' }).click(); await dlg(p).getByLabel('Ezine tipi beyaz peynir').check(); await dlg(p).getByRole('button', { name: 'Etiketleri hazırla ve önizle' }).click(); await p.waitForURL(/qr\/etiket/);
  await expect(p.getByText('Ezine tipi beyaz peynir')).toBeVisible(); expect(await p.locator('li [role=img]').first().innerHTML()).toContain('<svg'); const tok = (await p.locator('[data-kod]').first().getAttribute('data-kod'))!; expect(tok).toMatch(/^[A-Za-z0-9_-]{24}$/);
  const anon = await (await browser.newContext()).newPage(), r = await anon.request.get(`/q/${tok}`, { maxRedirects: 0 }); expect(r.status()).toBe(302); expect(r.headers().location).toContain(`/panel/qr/k/${tok}`);
  await anon.goto(`/q/${tok}`); await expect(anon).toHaveURL(/\/giris/); expect(await anon.content()).not.toContain('Ezine tipi beyaz peynir');
  expect((await anon.request.get('/q/olmayanbirkod1234567890ab', { maxRedirects: 0 })).status()).toBe(404);
  await p.goto(`/q/${tok}`); await p.waitForURL(/panel\/qr\/k\//); await expect(p.getByRole('heading', { name: 'Ezine tipi beyaz peynir' })).toBeVisible(); await expect(p.getByText('EZ-2612').first()).toBeVisible();
  await p.getByRole('button', { name: 'Sayım' }).click(); await dlg(p).locator('[name=qty]').fill('47,5'); await dlg(p).getByRole('button', { name: 'Sayımı kaydet' }).click(); await said(p, 'Sayım kaydedildi');
  await p.goto('/panel/qr'); await p.locator('#tara input').fill(tok); await p.locator('#tara').getByRole('button', { name: 'Bul' }).click(); await p.waitForURL(/panel\/qr\/k\//);
  await p.goto('/panel/qr'); await p.locator('#tara input').fill('8690000000000'); await p.locator('#tara').getByRole('button', { name: 'Bul' }).click(); await expect(p.locator('[role=status]').filter({ hasText: /bulunamadı/ }).first()).toBeVisible();
  const card = p.locator('#musteri li', { hasText: 'Mağaza QR kodu' }); if (await card.getByRole('button', { name: 'Kodu oluştur' }).count()) await card.getByRole('button', { name: 'Kodu oluştur' }).click(); else await card.getByRole('link', { name: 'Kodu göster' }).click(); await p.waitForURL(/panel\/qr\/kod\//); await expect(p.getByRole('heading', { name: 'QR kodunuz hazır!' })).toBeVisible(); const pub = p.url().split('/').pop()!.split('?')[0];
  const x = await anon.request.get(`/q/${pub}`, { maxRedirects: 0 }); expect(x.status()).toBe(302); expect(x.headers().location).toContain('/magaza/gurme-a');
  const other = await login(browser, 'b@deneme.local'); await other.goto(`/panel/qr/k/${tok}`); await expect(other.getByText(/ait değil/).first()).toBeVisible(); await expect(other.getByText('Ezine tipi beyaz peynir')).toHaveCount(0);
});

test('tedarik ekranları telefonda açılır ve taşmaz', async ({ browser }) => {
  const p = await login(browser, 'a@deneme.local', true);
  for (const u of ['/panel/tedarik', '/panel/tedarik/tedarikciler', '/panel/tedarik/satinalma', poUrl, '/panel/tedarik/mal-kabul', '/panel/tedarik/faturalar', '/panel/tedarik/faturalar/yeni', invUrl, '/panel/tedarik/takvim', '/panel/tedarik/takvim?g=ay', '/panel/tedarik/nakit', '/panel/tedarik/fiyatlar', '/panel/tedarik/rapor', '/panel/qr', '/panel/qr/etiket?tur=urun']) {
    expect((await p.goto(u))!.status(), u).toBe(200); expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), u).toBeLessThanOrEqual(1);
  }
  await p.goto('/panel/tedarik/tedarikciler'); await p.getByText(SUP).first().click(); await p.waitForURL(/tedarikciler\//); await p.screenshot({ path: 'test-results/tedarik-telefon.png', fullPage: true });
  const x = await p.request.get('/panel/tedarik/rapor/indir?r=hepsi&f=xlsx'); expect(x.headers()['content-type']).toContain('spreadsheetml'); const csv = await p.request.get('/panel/tedarik/rapor/indir?r=odeme&f=csv'); expect(await csv.text()).toContain(SUP);
});
