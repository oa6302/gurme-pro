// Personel ve yetki ekranı arayüzden: özet, davet (e-posta yoksa bağlantı), özel rol, düzenleme, çıkarma, işlem geçmişi. Telefonda.
import { expect, test, type Page } from '@playwright/test';
const PW = 'GurmeDeneme2026', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test.describe.configure({ mode: 'serial' }); test.setTimeout(120_000);
const said = (p: Page, t: string | RegExp) => expect(p.locator('[role=status],[role=alert]').filter({ hasText: t }).first()).toBeVisible();
const dlg = (p: Page) => p.locator('dialog[open]');
const sudo = async (p: Page) => { const box = p.getByRole('heading', { name: 'Şifrenizi yeniden girin' }); if (await box.waitFor({ timeout: 4000 }).then(() => true, () => false)) { await p.locator('dialog[open] input[type=password]').fill(PW); await p.getByRole('button', { name: 'Doğrula' }).click(); return true; } return false; };
const item = (p: Page, _name: string) => p.locator('li').filter({ hasText: EMAIL }).filter({ has: p.getByRole('button', { name: 'Düzenle' }) }).first();
let p: Page; const NAME = `Deneme Kasiyer ${Date.now() % 100000}`, EMAIL = `kasiyer-${Date.now()}@deneme.local`;

test('özet kartları ve sahibin kendi kartı; sahip kendi hesabını düzenleyemez', async ({ browser }) => {
  p = await (await browser.newContext(TEL)).newPage(); p.on('dialog', (d) => d.accept()); await p.goto('/giris'); await p.fill('[name=email]', 'a@deneme.local'); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/personel'); await expect(p.getByRole('heading', { name: 'Personel ve yetki yönetimi' })).toBeVisible();
  for (const t of ['Kullanıcı hakkı', 'Aktif personel', 'Davet bekleyen', 'Pasif']) await expect(p.getByText(t, { exact: true }).first()).toBeVisible();
  const me = p.locator('li').filter({ hasText: '(siz)' }).first(); await expect(me.getByText('İşletme sahibi')).toBeVisible(); await expect(me.getByRole('button', { name: 'Düzenle' })).toHaveCount(0); await expect(me.getByRole('button', { name: 'İşletmeden çıkar' })).toHaveCount(0);
});

test('özel rol oluşturulur; davet edilen kişiye atanır; e-posta ayarlı değilse bağlantı ekranda verilir', async () => {
  await p.getByRole('button', { name: '+ Özel rol' }).click(); await dlg(p).locator('[name=name]').fill('Hafta sonu kasası'); for (const v of ['siparis', 'tahsilat']) await dlg(p).locator(`input[name=perm][value=${v}]`).check();
  await dlg(p).getByRole('button', { name: 'Rolü kaydet' }).click(); await sudo(p);
  await expect(p.getByText('Hafta sonu kasası', { exact: true })).toBeVisible();
  await p.getByRole('button', { name: '+ Personel ekle' }).click(); const d = dlg(p);
  await d.locator('[name=name]').fill(NAME); await d.locator('[name=email]').fill(EMAIL); await d.locator('[name=phone]').fill('0532 765 43 21'); await d.locator('[name=role]').selectOption({ label: 'Kasiyer' });
  await expect(d.locator('input[value=tahsilat]')).toBeChecked(); await expect(d.locator('input[value=finans]')).not.toBeChecked();
  await d.locator('[name=role]').selectOption({ label: 'Özel: Hafta sonu kasası' }); await expect(d.locator('input[value=siparis]')).toBeChecked();
  await d.getByRole('button', { name: 'Daveti oluştur' }).click(); await sudo(p);
  await expect(dlg(p).getByText(/giris\/yenile\?t=/)).toBeVisible(); await expect(dlg(p).getByText(/E-posta gönderimi ayarlı değil|Davet e-postası gönderiliyor/)).toBeVisible();
  await p.keyboard.press('Escape'); await p.reload(); const c = item(p, NAME); await expect(c.getByText('Davet bekliyor', { exact: true }).first()).toBeVisible(); await expect(c.getByText('Hafta sonu kasası', { exact: true }).first()).toBeVisible(); await expect(c.getByText('+905327654321').first()).toBeVisible();
});

test('düzenleme: görev değişince yetkiler otomatik işaretlenir; kişiye özel yetki kaydedilir', async () => {
  const c = item(p, NAME); await c.getByRole('button', { name: 'Düzenle' }).click(); const d = dlg(p);
  await d.locator('[name=role]').selectOption({ label: 'Sipariş personeli' }); await expect(d.locator('input[value=musteri]')).toBeChecked();
  await d.getByLabel(/Bu kişiye özel yetki ver/).check(); await d.locator('input[value=musteri]').uncheck(); await d.locator('[name=title]').fill('Kasa');
  await d.getByRole('button', { name: 'Kaydet', exact: true }).click(); await sudo(p); await expect(dlg(p)).toHaveCount(0, { timeout: 10000 });
  await p.reload(); const k = item(p, NAME); await expect(k.getByText('Kişiye özel yetki', { exact: true }).first()).toBeVisible(); await expect(k.getByText('Sipariş personeli', { exact: true }).first()).toBeVisible();
});

test('daveti iptal ve işletmeden çıkarma; işlem geçmişi süzülür', async () => {
  const c = item(p, NAME); await c.getByRole('button', { name: 'Daveti iptal et' }).click(); await sudo(p); await expect(p.locator('li').filter({ hasText: EMAIL })).toHaveCount(0, { timeout: 10000 });
  await p.goto('/panel/personel/islemler'); await expect(p.getByRole('heading', { name: 'İşlem geçmişi' })).toBeVisible(); await expect(p.getByText('Daveti iptal etti').first()).toBeVisible();
  await p.locator('[name=konu]').selectOption('Roller'); await p.waitForURL(/konu=Roller/); await expect(p.getByText('Özel rol oluşturdu').first()).toBeVisible(); await expect(p.getByText('Daveti iptal etti')).toHaveCount(0);
});
