import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { withTenant } from '@/server/db';
import { store } from '@/server/web';
import { inkOn } from '@/lib/domain';
/** Uygulama simgesi: logo varsa beyaz zeminde logo, yoksa marka renginde tenteli baş harf. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string; size: string }> }) {
  const p = await params, n = [192, 512, 1024].includes(Number(p.size)) ? Number(p.size) : 192, s = await store(p.slug), b = s.branding, mask = new URL(req.url).searchParams.has('maske'), H = { 'cache-control': 'public, max-age=3600' };
  const logo = b.logo_id ? await withTenant(s.id, (t) => t.one('select data from media where id=$1', [b.logo_id])) : null;
  if (logo) { const k = Math.round(n * (mask ? 0.6 : 0.8)), inner = await sharp(Buffer.from(logo.data)).resize(k, k, { fit: 'contain', background: '#fff' }).flatten({ background: '#fff' }).toBuffer(); return new Response(new Uint8Array(await sharp({ create: { width: n, height: n, channels: 3, background: '#fff' } }).composite([{ input: inner, gravity: 'centre' }]).png().toBuffer()), { headers: { ...H, 'content-type': 'image/png' } }); }
  const w = n / 6;
  return new ImageResponse(<div style={{ width: n, height: n, display: 'flex', flexDirection: 'column', background: b.color_primary, color: inkOn(b.color_primary) }}><div style={{ display: 'flex', height: n * 0.24 }}>{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} style={{ width: w, height: n * 0.24, background: i % 2 ? '#fff' : b.color_heading, borderBottomLeftRadius: w / 2, borderBottomRightRadius: w / 2 }} />)}</div><div style={{ display: 'flex', flex: 1, alignItems: 'center', justifyContent: 'center', fontSize: n * 0.56, fontWeight: 700, marginTop: -n * 0.03 }}>{s.name.trim()[0].toLocaleUpperCase('tr-TR')}</div></div>, { width: n, height: n, headers: H });
}
