import type { Metadata } from 'next';
import { store } from '@/server/web';
export const metadata: Metadata = { title: 'İletişim' };
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const s = await store((await params).slug), st = s.settings, wa = st.whatsapp?.replace(/\D/g, ''), l = st.legal ?? {};
  return <div className="max-w-[900px] mx-auto px-4 pt-10"><h1 className="mb-6">İletişim</h1><p className="text-lg flex flex-wrap gap-x-6 gap-y-2">{st.phone && <a className="link" href={`tel:${st.phone.replace(/\s/g, '')}`}>{st.phone}</a>}{st.email && <a className="link" href={`mailto:${st.email}`}>{st.email}</a>}{wa && <a className="link" href={`https://wa.me/${wa}`}>WhatsApp</a>}</p>
    <ul className="grid sm:grid-cols-2 gap-6 mt-8">{s.branches.map((b) => <li key={b.id} className="rounded-lg bg-ground p-5"><h2>{b.name}</h2><p className="mt-1">{b.address || st.address}</p>{b.phone && <p>{b.phone}</p>}<dl className="mt-3">{[['hafta', 'Hafta içi'], ['cumartesi', 'Cumartesi'], ['pazar', 'Pazar']].map(([k, n]) => b.hours?.[k] && <div key={k} className="flex justify-between max-w-[260px]"><dt className="text-mute">{n}</dt><dd>{b.hours[k]}</dd></div>)}</dl>{(b.address || st.address) && <a className="link inline-block mt-3" target="_blank" rel="noopener" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.address || st.address)}`}>Haritada aç</a>}</li>)}</ul>
    {l.unvan && <section className="mt-8 text-mute"><h2>İşletme bilgileri</h2><p>{l.unvan}</p><p>{[l.vergi_dairesi && `${l.vergi_dairesi} vergi dairesi`, l.vergi_no, l.mersis && `MERSİS ${l.mersis}`].filter(Boolean).join(', ')}</p></section>}</div>;
}
