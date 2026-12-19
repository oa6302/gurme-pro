import Link from 'next/link';
import QR from 'qrcode';
import { panel } from '@/server/web';
import { INTERNAL } from '@/server/qr';
import { PrintButton } from '@/components/client';
import { Empty, PageHead } from '@/components/ui';
import { fmtDay } from '@/lib/domain';
export const metadata = { title: 'Etiket yazdır' };
const U = /^[0-9a-f-]{36}$/;
/** Yazdırılabilir etiket: ad, QR, ürün kodu ve kısa bilgi. QR yalnızca anahtar taşır. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tur?: string; id?: string | string[] }> }) {
  const c = await panel('qr|stok'), q = await searchParams, kind = INTERNAL[q.tur ?? ''] ? q.tur! : 'urun', ids = (Array.isArray(q.id) ? q.id : [q.id ?? '']).filter((x) => U.test(x)).slice(0, 200);
  const rows = await c.tx((t) => t.q(`select q.token, q.label, q.target_id, p.slug, p.barcode, p.unit, b.lot, b.expires_on from qr_codes q left join products p on p.id=q.target_id left join stock_batches b on b.id=q.target_id where q.active and q.kind=$1 and q.target_id=any($2::uuid[]) order by q.label`, [kind, ids]));
  const svgs = await Promise.all(rows.map((r) => QR.toString(`${process.env.APP_URL ?? 'http://localhost:3000'}/q/${r.token}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' })));
  return <><PageHead title={`${INTERNAL[kind]} etiketleri`} sub="Etiket yazıcısında veya A4 kâğıtta yazdırabilirsiniz."><div className="flex gap-2 no-print"><PrintButton>Yazdır</PrintButton><Link className="btn btn-2" href="/panel/qr">QR sayfası</Link></div></PageHead>
    {rows.length ? <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 print:grid-cols-3">{rows.map((r, i) => <li key={r.token} className="border-2 border-navy rounded-md p-2 flex gap-2 items-center break-inside-avoid bg-white"><div className="w-24 shrink-0 [&_svg]:w-full" role="img" aria-label="Karekod" dangerouslySetInnerHTML={{ __html: svgs[i] }} /><div className="min-w-0 text-[.85rem] leading-tight"><b className="block text-[.95rem] break-words">{r.label}</b>{r.slug && <span className="block">Kod: {r.slug}</span>}{r.barcode && <span className="block">Barkod: {r.barcode}</span>}{r.lot && <span className="block">Parti: {r.lot}</span>}{r.expires_on && <span className="block">SKT: {fmtDay(r.expires_on, { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>}<span className="block text-mute">{c.tenant.name}</span><span className="block text-mute text-[.7rem] break-all" data-kod={r.token}>{r.token}</span></div></li>)}</ul> : <div className="panel"><Empty title="Yazdırılacak etiket yok" text="QR sayfasından kayıt seçip etiket hazırlayın." /></div>}</>;
}
