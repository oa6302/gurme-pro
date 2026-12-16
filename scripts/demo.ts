import './_env';
import { closeDb } from '../src/server/db';
import { DEMO_PW, seedDemo } from '../src/server/demo-seed';
const fresh = await seedDemo();
console.log(fresh ? 'Deneme verisi yüklendi.' : 'Deneme verisi zaten yüklü.', '\nTüm deneme hesaplarının şifresi:', DEMO_PW);
await closeDb();
