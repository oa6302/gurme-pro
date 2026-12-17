import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { Home, LayoutGrid, Search, ShoppingBasket, UserRound } from 'lucide-react';
import { withTenant } from '@/server/db';
import { canPreview, tableOf, branchOf, cartToken, customer, store } from '@/server/web';
import { readCart } from '@/server/orders';
import { Pwa } from '@/components/store';
import { trafficTick } from '@/server/traffic-cron';
import { TrackConsent } from '@/components/track-consent';
import { ActionForm } from '@/components/client';
import { leaveTable, trackOk } from './actions';
import { BranchForm } from './branch-form';
import { SAMPLES } from '@/server/sample-store';
import { inkOn, money, readable } from '@/lib/domain';

type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const s = await store((await params).slug), icon = s.branding.favicon_id ? `/medya/${s.id}/${s.branding.favicon_id}` : `${s.base}/icon/192`;
  return { title: { default: s.name, template: `%s, ${s.name}` }, description: s.settings.home_intro || s.branding.slogan || `${s.name} online mağazası`, manifest: `${s.base}/manifest.webmanifest`, icons: { icon, apple: `${s.base}/icon/192` }, appleWebApp: { capable: true, title: s.name }, robots: s.status === 'active' ? undefined : { index: false } };
}
export async function generateViewport({ params }: P): Promise<Viewport> { const s = await store((await params).slug); return { themeColor: s.branding.color_primary, viewportFit: 'cover' }; }

export default async function Layout({ children, params }: P & { children: React.ReactNode }) {
  trafficTick(); const s = await store((await params).slug), b = s.branding, c = await customer(s), br = await branchOf(s), masa = await tableOf(s);
  const vars = { '--brand': b.color_primary, '--brand-ink': inkOn(b.color_primary), '--brand-text': readable(b.color_primary), '--brand2': b.color_secondary, '--brand2-ink': inkOn(b.color_secondary), '--heading': readable(b.color_heading), '--btn': b.color_button, '--btn-ink': inkOn(b.color_button) } as React.CSSProperties;
  const { cart, pages, unread } = await withTenant(s.id, async (t) => ({ cart: br ? await readCart(t, await cartToken(s), br.id) : null, pages: await t.q(`select slug, title from content_pages where active and (body<>'') order by position`), unread: c ? (await t.one('select count(*)::int as n from notifications where customer_id=$1 and read_at is null and hidden_at is null', [c.id]))!.n : 0 }));
  const preview = s.closedReason === 'taslak' && (await canPreview(s.id));
  if (s.closedReason === 'kapali' || (s.closedReason === 'taslak' && !preview)) return <div style={vars} className="min-h-dvh grid place-items-center p-6 text-center"><div><div className="tente fixed top-0 inset-x-0" /><h1>{s.name}</h1><p className="mt-3 text-lg text-mute">{s.closedReason === 'taslak' ? 'Mağazamız hazırlanıyor, yakında açılacak.' : 'Mağazamız şu anda kapalı.'} {s.settings.phone && `Bize ${s.settings.phone} numarasından ulaşabilirsiniz.`}</p></div></div>;
  const n = cart?.lines.length ?? 0, B = s.base || '', home = B || '/';
  const tab = 'flex flex-col items-center justify-center gap-0.5 min-h-[58px] text-[.85rem] font-semibold relative';
  return <div style={vars} className="min-h-dvh flex flex-col pb-[60px] md:pb-0">
    <a href="#icerik" className="sr-only focus:not-sr-only focus:fixed focus:z-[99] focus:bg-white focus:p-3">İçeriğe geç</a>
    <header className="sticky top-0 z-40 bg-white">
      {preview && <p className="bg-[#F5A11A] text-[#14264B] text-center px-4 py-2 font-semibold">Önizleme: mağazanız henüz yayında değil, bunu yalnızca siz görüyorsunuz. <Link className="underline" href="/panel/yayin">Yayınla</Link></p>}
      {s.settings.notice && <p className="bg-[var(--heading)] text-white text-center px-4 py-1.5 text-[.98rem]">{s.settings.notice}</p>}
      <div className="max-w-[1200px] mx-auto px-4 h-[68px] flex items-center gap-4">
        <Link href={home} className="flex items-center gap-3 min-w-0 mr-auto md:mr-4">{b.logo_id && <img src={`/medya/${s.id}/${b.logo_id}`} alt="" className="h-11 max-w-[120px] object-contain" />}<span className="font-display font-extrabold text-[1.75rem] leading-[1.2] text-[var(--heading)] truncate">{s.name}</span></Link>
        <form action={`${B}/urunler`} className="hidden md:flex flex-1 max-w-[440px] relative" role="search"><input name="ara" className="in !pr-12" placeholder={s.food ? 'Menüde ara' : 'Peynir, zeytin, sucuk ara'} aria-label="Ürün ara" /><button className="absolute right-0 inset-y-0 w-12 grid place-items-center" aria-label="Ara"><Search size={20} /></button></form>
        {s.branches.length > 1 && <BranchForm m={s.key} current={br.id} branches={s.branches.map((x) => [x.id, x.name])} />}
        <nav className="hidden md:flex items-center gap-1 ml-auto"><Link className="btn btn-sm btn-2 !shadow-none" href={`${B}/urunler`}>{s.food ? 'Menü' : 'Ürünler'}</Link>{s.booking && <Link className="btn btn-sm btn-2 !shadow-none" href={`${B}/rezervasyon`}>Masa ayırt</Link>}<Link className="btn btn-sm btn-2 !shadow-none" href={`${B}/hesap`}>{c ? c.name.split(' ')[0] : 'Hesabım'}{unread > 0 && <span className="bg-[var(--brand)] text-[var(--brand-ink)] rounded-full px-1.5 text-sm" aria-label={`${unread} okunmamış bildirim`}>{unread}</span>}</Link><Link className="btn" href={`${B}/sepet`}><ShoppingBasket size={20} aria-hidden />{n ? money(cart!.subtotal) : 'Sepet'}<span className="sr-only">{n} ürün</span></Link></nav>
      </div>
      <div className="tente tente-in absolute inset-x-0 top-full" aria-hidden="true" />
    </header>
    <TrackConsent act={trackOk} m={s.key} privacy={`${B}/sayfa/kvkk`} />
    <main id="icerik" className="flex-1 pt-[34px]">
      {masa && s.accepting && <div className="max-w-[1200px] mx-auto mt-6 px-4"><div className="rounded-md bg-[var(--brand2)] text-[var(--brand2-ink)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-4"><b className="text-lg">{masa.name} için sipariş veriyorsunuz</b><ActionForm action={leaveTable} hidden={{ _m: s.key }} submit="Masada değilim" submitClass="underline font-semibold min-h-[36px]" inline /></div></div>}
      {s.closedReason === 'siparise_kapali' && !SAMPLES.includes(s.slug) && <p className="max-w-[1200px] mx-auto mt-6 px-4"><span className="block rounded-md bg-warn-bg px-4 py-3">Mağazamız kısa bir süre sipariş alamıyor. Ürünlere göz atabilirsiniz.</span></p>}
      {children}
    </main>
    <footer className="mt-16 bg-[var(--heading)] text-white"><div className="max-w-[1200px] mx-auto px-4 py-10 grid md:grid-cols-3 gap-8">
      <div><p className="font-display font-extrabold text-3xl leading-none">{s.name}</p>{b.slogan && <p className="mt-2 opacity-85">{b.slogan}</p>}<div className="mt-4"><Pwa scope={`${B}/`} name={s.name} /></div></div>
      <address className="not-italic space-y-1">{s.settings.address && <p>{s.settings.address}</p>}{s.settings.phone && <p><a className="underline" href={`tel:${s.settings.phone.replace(/\s/g, '')}`}>{s.settings.phone}</a></p>}{s.settings.email && <p><a className="underline" href={`mailto:${s.settings.email}`}>{s.settings.email}</a></p>}<p><Link className="underline" href={`${B}/iletisim`}>Çalışma saatleri ve şubeler</Link></p>{s.booking && <p><Link className="underline" href={`${B}/rezervasyon`}>Masa ayırt</Link></p>}{Object.entries(s.settings.social ?? {}).filter(([, v]) => v).map(([k, v]) => <a key={k} className="underline mr-3" href={String(v)} rel="noopener nofollow" target="_blank">{k}</a>)}</address>
      <ul className="space-y-1">{pages.map((p) => <li key={p.slug}><Link className="underline" href={`${B}/sayfa/${p.slug}`}>{p.title}</Link></li>)}{s.settings.legal?.etbis && <li>ETBİS: {s.settings.legal.etbis}</li>}</ul></div>
      {s.showPlatform && <p className="border-t border-white/20 text-center py-3 text-[.95rem] opacity-80">{s.platformName} altyapısıyla çalışır</p>}</footer>
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t-2 grid grid-cols-4 safe-b" aria-label="Mağaza"><Link href={home} className={tab}><Home size={22} aria-hidden />Mağaza</Link><Link href={`${B}/urunler`} className={tab}><LayoutGrid size={22} aria-hidden />{s.food ? 'Menü' : 'Ürünler'}</Link><Link href={`${B}/sepet`} className={tab}><ShoppingBasket size={22} aria-hidden />{n ? money(cart!.subtotal) : 'Sepet'}{n > 0 && <span className="absolute top-1 left-1/2 ml-2 bg-[var(--brand)] text-[var(--brand-ink)] rounded-full min-w-5 px-1 text-center text-[.8rem]" aria-label={`${n} ürün`}>{n}</span>}</Link><Link href={`${B}/hesap`} className={tab}><UserRound size={22} aria-hidden />Hesabım{unread > 0 && <span className="absolute top-1 left-1/2 ml-2 bg-[var(--brand)] text-[var(--brand-ink)] rounded-full min-w-5 px-1 text-center text-[.8rem]" aria-label={`${unread} okunmamış bildirim`}>{unread}</span>}</Link></nav>
  </div>;
}
