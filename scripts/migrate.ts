import './_env';
import { closeDb, driver, migrate } from '../src/server/db';
const d = await driver(); await migrate(d); console.log('Veritabanı güncel:', d.kind); await closeDb();
