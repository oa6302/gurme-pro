import { defineConfig } from '@playwright/test';
import path from 'node:path'; import os from 'node:os';
const dir = path.join(os.tmpdir(), 'gurme-e2e', 'pg');
// Her koşuda temiz deneme verisiyle kendi sunucusunu açar. Önce "npm run build" gerekir.
export default defineConfig({
  testDir: 'tests/e2e', workers: 1, timeout: 60_000, reporter: [['list']],
  use: { baseURL: 'http://localhost:3100', locale: 'tr-TR', timezoneId: 'Europe/Istanbul', permissions: ['clipboard-read', 'clipboard-write'], launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }, screenshot: 'only-on-failure' },
  webServer: [{ command: 'npx tsx tests/mock/run.ts 3199', url: 'http://127.0.0.1:3199/', timeout: 30_000 }, { command: `node -e "require('fs').rmSync('${path.dirname(dir)}',{recursive:true,force:true})" && npx tsx scripts/demo.ts && npx next start -p 3100`, url: 'http://localhost:3100/api/saglik', timeout: 180_000, env: { GP_DEMO: '1', PGLITE_DIR: dir, CRON_SECRET: 'e2e-cron', APP_URL: 'http://localhost:3100', AUTO_MIGRATE: '1', CONFIRM_MINUTES: '0.1', IYZICO_URL: 'http://127.0.0.1:3199', PAYTR_URL: 'http://127.0.0.1:3199' } }],
});
