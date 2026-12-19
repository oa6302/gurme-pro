// Hesabım: iki adımlı doğrulama kurulumu, tek seferlik kurtarma kodları, kodla ve kurtarma koduyla giriş, oturumlar, kapatma. Telefonda.
import { createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
const PW = 'GurmeDeneme2026', EMAIL = 'b@deneme.local', TEL = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
test.describe.configure({ mode: 'serial' }); test.setTimeout(120_000);

/** Testin kendi TOTP hesabı (RFC 6238); uygulamanın koduna bağlı değildir. */
const b32 = (s: string) => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const ch of s.replace(/\s/g, '')) bits += A.indexOf(ch).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g)!.map((x) => parseInt(x, 2))); };
const code = (sec: string, at = Date.now()) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(at / 30000))); const h = createHmac('sha1', b32(sec)).update(c).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
const said = (p: Page, t: string | RegExp) => expect(p.locator('[role=status],[role=alert]').filter({ hasText: t }).first()).toBeVisible();
const sudo = async (p: Page) => { const box = p.getByRole('heading', { name: 'Şifrenizi yeniden girin' }); if (await box.isVisible({ timeout: 3000 }).catch(() => false)) { await p.locator('dialog[open] input[type=password]').fill(PW); await p.getByRole('button', { name: 'Doğrula' }).click(); } };
let p: Page, secret = '', codes: string[] = [];

test('hesap bilgileri görünür; kurulum başlamadan karekod ve anahtar sayfada yok', async ({ browser }) => {
  p = await (await browser.newContext(TEL)).newPage(); p.on('dialog', (d) => d.accept()); await p.goto('/giris'); await p.fill('[name=email]', EMAIL); await p.fill('[name=password]', PW); await p.getByRole('button', { name: 'Giriş yap' }).click(); await p.waitForURL(/\/panel/);
  await p.goto('/panel/hesap'); await expect(p.getByRole('heading', { name: 'Hesabım' })).toBeVisible(); await expect(p.getByText(EMAIL).first()).toBeVisible();
  await expect(p.getByText('Kapalı', { exact: true })).toBeVisible(); expect(await p.content()).not.toMatch(/secret=|[A-Z2-7]{4} [A-Z2-7]{4} [A-Z2-7]{4}/);
  await expect(p.getByText('Bu cihaz')).toBeVisible();
});

test('kurulum: karekod ve anahtar yalnızca kurulumda; yanlış kod reddedilir, doğru kod açar; kurtarma kodları bir kez gösterilir', async () => {
  await p.getByRole('button', { name: 'Kurulumu başlat' }).click(); await sudo(p);
  if (!(await p.getByText('Kuruluyor', { exact: true }).waitFor({ timeout: 5000 }).then(() => true, () => false))) await p.getByRole('button', { name: 'Kurulumu başlat' }).click();
  await expect(p.getByText('Kuruluyor', { exact: true })).toBeVisible(); await expect(p.getByRole('img', { name: 'Doğrulama uygulaması için karekod' })).toBeVisible();
  await p.getByText('Karekodu okutamıyorum, anahtarı göster').click(); secret = (await p.locator('b.font-mono').first().innerText()).replace(/\s/g, ''); expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  await p.locator('[name=code]').fill(code(secret) === '000000' ? '111111' : '000000'); await p.getByRole('button', { name: 'Kodu doğrula ve aç' }).click(); await said(p, /Kod hatalı/);
  await p.locator('[name=code]').fill(code(secret)); await p.getByRole('button', { name: 'Kodu doğrula ve aç' }).click();
  const box = p.getByRole('region', { name: 'Kurtarma kodlarınız' }); await expect(box).toBeVisible(); codes = (await box.locator('li').allInnerTexts()).map((x) => x.trim()); expect(codes).toHaveLength(10);
  await expect(box.getByRole('button', { name: 'Tamam' })).toBeDisabled(); await box.getByLabel('Kodları güvenli bir yere kaydettim').check(); await box.getByRole('button', { name: 'Tamam' }).click();
  await p.reload(); await expect(p.getByText('Açık', { exact: true })).toBeVisible(); await expect(p.getByText(/Kullanılmamış 10 kod kaldı/)).toBeVisible();
  const html = await p.content(); expect(html).not.toContain(secret); expect(html).not.toContain(codes[0]);
  await p.goto('/panel/bildirimler'); await expect(p.getByText('İki adımlı doğrulama açıldı').first()).toBeVisible();
});

test('girişte kod istenir; kurtarma koduyla girilir, aynı kurtarma kodu ikinci kez çalışmaz', async ({ browser }) => {
  const q = await (await browser.newContext()).newPage(); await q.goto('/giris'); await q.fill('[name=email]', EMAIL); await q.fill('[name=password]', PW); await q.getByRole('button', { name: 'Giriş yap' }).click();
  await q.waitForURL(/giris\/dogrula/); await q.goto('/panel'); await expect(q).toHaveURL(/giris/);
  await q.goto('/giris/dogrula'); await q.locator('[name=code]').fill(codes[0].toLowerCase()); await q.getByRole('button', { name: 'Doğrula' }).click(); await q.waitForURL(/\/panel/);
  await q.goto('/panel/hesap'); await expect(q.getByText(/Kullanılmamış 9 kod kaldı/)).toBeVisible();
  const r = await (await browser.newContext()).newPage(); await r.goto('/giris'); await r.fill('[name=email]', EMAIL); await r.fill('[name=password]', PW); await r.getByRole('button', { name: 'Giriş yap' }).click(); await r.waitForURL(/giris\/dogrula/);
  await r.locator('[name=code]').fill(codes[0]); await r.getByRole('button', { name: 'Doğrula' }).click(); await said(r, /daha önce kullanılmış/); await expect(r).toHaveURL(/giris\/dogrula/);
  await r.locator('[name=code]').fill(code(secret, Date.now() + 30000)); await r.getByRole('button', { name: 'Doğrula' }).click(); await r.waitForURL(/\/panel/);
});

test('açık oturumlar listelenir; diğer cihazlardan çıkış yapılınca o cihazın oturumu düşer', async ({ browser }) => {
  await p.goto('/panel/hesap'); await expect(p.getByRole('button', { name: 'Oturumu kapat' }).first()).toBeVisible();
  await p.getByRole('button', { name: 'Diğer cihazlardan çıkış yap' }).click(); await sudo(p);
  if (!(await p.locator('[role=status]').filter({ hasText: /oturum kapatıldı/ }).first().waitFor({ timeout: 5000 }).then(() => true, () => false))) await p.getByRole('button', { name: 'Diğer cihazlardan çıkış yap' }).click();
  await said(p, /oturum kapatıldı/); await expect(p.getByRole('button', { name: 'Oturumu kapat' })).toHaveCount(0); void browser;
});

test('kapatma şifre ve kod ister; yanlış kodla kapanmaz, doğru kodla kapanır', async () => {
  await p.goto('/panel/hesap'); await p.getByText('İki adımlı doğrulamayı kapat').click();
  const f = p.locator('form').filter({ has: p.getByRole('button', { name: 'Doğrulamayı kapat' }) }); await f.locator('input[type=password]').fill(PW); await f.locator('[name=code]').fill('123456'); await f.getByRole('button', { name: 'Doğrulamayı kapat' }).click(); await said(p, /hatalı|az önce/);
  await f.locator('[name=code]').fill(codes[5]); await f.getByRole('button', { name: 'Doğrulamayı kapat' }).click();
  await expect(p.getByText('Kapalı', { exact: true })).toBeVisible(); await p.reload(); await expect(p.getByText('Kapalı', { exact: true })).toBeVisible();
  await p.goto('/panel/bildirimler'); await expect(p.getByText('İki adımlı doğrulama kapatıldı').first()).toBeVisible();
});
