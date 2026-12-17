// Sık zamanlayıcısı olmayan barındırmada (ör. Vercel ücretsiz plan) kısa aralıklı işler site trafiğiyle tetiklenir. TRAFFIC_CRON=1 ile açılır.
import { after } from 'next/server';
import { onVercel } from '@/lib/setup';
import { withPlatform } from './db';
let seen = 0;
export function trafficTick() {
  if (!(process.env.TRAFFIC_CRON === '1' || (onVercel() && process.env.TRAFFIC_CRON !== '0')) || Date.now() - seen < 60_000) return; seen = Date.now();
  after(async () => {
    try {
      // Aynı anda açık birçok sunucu kopyasından yalnızca biri çalıştırır.
      const won = await withPlatform((t) => t.one(`insert into rate_limits(key,hits,reset_at) values ('zamanlayici',1,now()+interval '5 minutes') on conflict (key) do update set hits=rate_limits.hits+1, reset_at=excluded.reset_at where rate_limits.reset_at<now() returning key`));
      if (!won) return; const jobs = await import('./jobs'); await jobs.runTick();
      // CRON_SECRET yoksa dış zamanlayıcı günlük işi çalıştıramaz; o zaman günlük iş de trafikle, yirmi saatte bir yapılır.
      if (!process.env.CRON_SECRET && await withPlatform((t) => t.one(`insert into rate_limits(key,hits,reset_at) values ('zamanlayici-gunluk',1,now()+interval '20 hours') on conflict (key) do update set hits=rate_limits.hits+1, reset_at=excluded.reset_at where rate_limits.reset_at<now() returning key`))) await jobs.runDaily();
    } catch (e) { console.error('[zamanlayici]', (e as Error).message); }
  });
}
