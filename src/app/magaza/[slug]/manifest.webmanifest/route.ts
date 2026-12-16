import { store } from '@/server/web';
export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const s = await store((await params).slug), B = s.base;
  return Response.json({ id: `${B}/`, name: s.name, short_name: s.name.slice(0, 14), description: s.branding.slogan, lang: 'tr', start_url: `${B}/?kaynak=uygulama`, scope: `${B}/`, display: 'standalone', background_color: '#ffffff', theme_color: s.branding.color_primary,
    icons: [192, 512].flatMap((n) => [{ src: `${B}/icon/${n}`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' }, { src: `${B}/icon/${n}?maske=1`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'maskable' }]),
    shortcuts: [{ name: 'Sepetim', url: `${B}/sepet` }, { name: 'Siparişlerim', url: `${B}/hesap` }] }, { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'public, max-age=300' } });
}
