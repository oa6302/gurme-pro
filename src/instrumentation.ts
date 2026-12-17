// Tek sunuculu kurulumda zamanlanmış işleri uygulamanın kendisi çalıştırır (INTERNAL_CRON=1). Çok sunuculu kurulumda dış zamanlayıcı /api/cron adresini çağırır.
export async function register() {
  // Vercel'de APP_URL girilmediyse projenin yayın adresi kullanılır; kendi alan adı bağlanınca APP_URL yazılmalı.
  if (!process.env.APP_URL && process.env.VERCEL_PROJECT_PRODUCTION_URL) process.env.APP_URL = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.NEXT_RUNTIME === 'nodejs') { const { firstAdmin } = await import('./server/first-admin'); await firstAdmin().catch((e) => console.error('[kurulum]', (e as Error).message)); const { ensureSample } = await import('./server/sample-store'); await ensureSample().catch((e) => console.error('[ornek magaza]', (e as Error).message)); }
  if (process.env.NEXT_RUNTIME !== 'nodejs' || (process.env.INTERNAL_CRON !== '1' && process.env.GP_DEMO !== '1')) return;
  const { runDaily, runTick } = await import('./server/jobs'), { today } = await import('./lib/domain'); let day = '', busy = false;
  setInterval(async () => { if (busy) return; busy = true; try { await runTick(); if (day !== today()) { await runDaily(); day = today(); } } catch (e) { console.error('[zamanlayici]', (e as Error).message); } finally { busy = false; } }, 60_000).unref();
}
export async function onRequestError(err: unknown, req: { path: string }) {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { alertPlatform } = await import('./server/notify'), { sha } = await import('./server/crypto'), m = String((err as Error)?.message ?? err);
  await alertPlatform({ type: 'hata', key: `hata:${sha(m).slice(0, 12)}:${new Date().toISOString().slice(0, 13)}`, title: 'Sayfa hatası', body: `${req.path.split('?')[0].replace(/siparis\/[^/]+/, 'siparis/…')}: ${m.slice(0, 160)}`, link: '/yonetim/bildirimler', priority: 1 });
}
