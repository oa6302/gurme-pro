import Link from 'next/link';
import { notFound } from 'next/navigation';
import { panel } from '@/server/web';
import { DESIGNS, PUBLIC, publicPath, qrUrl } from '@/server/qr';
import { ActionButton, CopyButton, PrintButton } from '@/components/client';
import { PageHead } from '@/components/ui';
import { qrMake, qrRevoke } from '../../../tedarik-actions';
import { Steps, WHAT } from '../../parts';
export const metadata = { title: 'QR kodunuz hazır' };
export default async function Page({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ tasarim?: string }> }) {
  const c = await panel('qr|ayar'), { token } = await params, q = await searchParams, design = DESIGNS[q.tasarim ?? ''] ? q.tasarim! : 'renkli'; if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) notFound();
  const d = await c.tx(async (t) => { const k = await t.one('select * from qr_codes where token=$1', [token]); if (!k || !(k.kind in PUBLIC)) return null; return { k, path: await publicPath(t, c.tenant.slug, k.kind, k.target_id), logo: !!(await t.one('select logo_id from tenant_branding where logo_id is not null')) }; });
  if (!d) notFound(); const k = d.k, url = qrUrl(token), img = `/panel/qr/indir/${token}?tasarim=${design}`;
  return <><PageHead title={k.active ? 'QR kodunuz hazır!' : 'Bu kod iptal edilmiş'} sub={`${PUBLIC[k.kind]}${k.label && k.label !== PUBLIC[k.kind] ? `: ${k.label}` : ''}`}><Link className="btn btn-2 no-print" href="/panel/qr">QR kodlarım</Link></PageHead>
    <div className="no-print"><Steps at={3} /></div>
    <div className="grid lg:grid-cols-[minmax(0,380px)_1fr] gap-6 items-start">
      <section className="panel text-center print:shadow-none print:border-2" aria-label="Yazdırılacak kart"><p className="font-display font-extrabold text-2xl text-navy">{c.tenant.name}</p>{k.active ? <img src={`${img}&goster=1`} alt={`${PUBLIC[k.kind]} QR kodu`} className="mx-auto w-full max-w-[300px] my-3" /> : <p className="my-10 text-red font-bold">İptal edildi; okutulunca açılmaz.</p>}<p className="font-semibold text-lg">{WHAT[k.kind]?.title ?? PUBLIC[k.kind]}{k.label && k.label !== PUBLIC[k.kind] ? `: ${k.label}` : ''}</p><p className="text-mute">{WHAT[k.kind]?.scan ?? 'Telefonunuzun kamerasıyla okutun.'}</p></section>
      {k.active && <div className="space-y-5 no-print"><section className="panel"><h2 className="!text-xl mb-2">Tasarım</h2><div className="flex flex-wrap gap-2">{Object.entries(DESIGNS).map(([v, l]) => <Link key={v} href={`?tasarim=${v}`} aria-current={design === v ? 'page' : undefined} className={`rounded-full px-4 py-2 font-semibold ${design === v ? 'bg-navy text-white' : 'bg-ground'}`}>{l}</Link>)}</div>{design === 'logolu' && !d.logo && <p className="text-mute mt-2">Logonuz yüklü değil; kod logosuz üretilir. <Link className="link" href="/panel/marka">Logo yükle</Link></p>}<p className="text-mute text-[.93rem] mt-2">Açık renkler okunmayı zorlaştırdığı için işletme renginiz yeterince koyu değilse lacivert kullanılır. Yazdırmadan önce telefonunuzla deneyin.</p></section>
        <section className="panel"><h2 className="!text-xl mb-2">Kodu kullanın</h2><div className="flex flex-wrap gap-2"><a className="btn" href={`${img}&b=png`} download>Görsel olarak indir (PNG)</a><a className="btn btn-2" href={`${img}&b=svg`} download>Baskı için indir (SVG)</a><PrintButton>PDF olarak yazdır</PrintButton><CopyButton text={url}>Bağlantıyı kopyala</CopyButton></div>
          <p className="mt-3">Okutan kişi şuraya gider: <a className="link break-all" href={d.path} target="_blank" rel="noopener">{d.path}</a></p><p className="text-mute text-[.93rem]">Kısa bağlantı: <span className="break-all">{url}</span> · {k.scans} kez okutuldu</p></section>
        <section className="panel flex flex-wrap gap-2"><Link className="btn btn-2" href="/panel/qr#musteri">Yeni kod oluştur</Link><ActionButton action={qrMake} hidden={{ kind: k.kind, target: k.target_id, renew: '1' }} confirm="Yeni kod üretilsin mi? Basılı eski kod çalışmaz.">Kodu yenile</ActionButton><ActionButton className="btn-text" action={qrRevoke} hidden={{ id: k.id }} confirm="Kod iptal edilsin mi? Okutulunca açılmaz.">İptal et</ActionButton></section></div>}
    </div></>;
}
