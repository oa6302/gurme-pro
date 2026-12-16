import sharp, { type OutputInfo } from 'sharp';
import { AppError, type Tx } from './db';
import type { Ent } from './tenants';

const MAX = 10 * 1024 * 1024;
/** Görseli doğrular, konum dahil gizli bilgilerini (EXIF) temizler, küçültür ve WebP olarak işletmenin kendi alanına yazar.
    Dosyalar veritabanında RLS altında durur. Hacim büyüdüğünde yalnızca bu dosya ve /medya yolu nesne depolamaya taşınır. */
export async function saveImage(t: Tx, tenantId: string, ent: Ent, file: { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> }, o: { max?: number; png?: boolean } = {}): Promise<string> {
  if (!file.size) throw new AppError('Bir görsel seçin.');
  if (file.size > MAX) throw new AppError('Görsel 10 MB sınırını aşıyor. Daha küçük bir dosya seçin.');
  let out: { data: Buffer; info: OutputInfo };
  try {
    const img = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50_000_000, failOn: 'error' });
    const meta = await img.metadata();
    if (!['jpeg', 'png', 'webp', 'heif', 'gif'].includes(meta.format ?? '')) throw new Error('format');
    const r = img.rotate().resize({ width: o.max ?? 1400, height: o.max ?? 1400, fit: 'inside', withoutEnlargement: true });
    out = await (o.png ? r.png() : r.webp({ quality: 82 })).toBuffer({ resolveWithObject: true });
  } catch { throw new AppError('Bu dosya okunamadı. JPG, PNG veya WebP görsel yükleyin.'); }
  await t.q('select pg_advisory_xact_lock(hashtext($1))', ['medya:' + tenantId]);
  const used = (await t.one('select coalesce(sum(bytes),0)::float8 as n from media'))!.n;
  if (ent.depolama_mb !== -1 && used + out.data.length > (ent.depolama_mb ?? 0) * 1048576) throw new AppError('Paketinizin depolama alanı doldu. Kullanmadığınız fotoğrafları silin veya paketinizi yükseltin.');
  return (await t.one<{ id: string }>('insert into media(tenant_id,name,mime,bytes,width,height,data) values ($1,$2,$3,$4,$5,$6,$7) returning id',
    [tenantId, file.name.slice(0, 120), o.png ? 'image/png' : 'image/webp', out.data.length, out.info.width, out.info.height, out.data]))!.id;
}
