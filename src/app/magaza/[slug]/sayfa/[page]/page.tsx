import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { withTenant } from '@/server/db';
import { store } from '@/server/web';
import { fillTokens } from '@/server/content-defaults';
import { Prose } from '@/components/ui';
type P = { params: Promise<{ slug: string; page: string }> };
const load = async (x: P['params']) => { const q = await x, s = await store(q.slug), p = await withTenant(s.id, (t) => t.one('select * from content_pages where slug=$1 and active', [q.page])); if (!p) notFound(); return { s, p }; };
export async function generateMetadata({ params }: P): Promise<Metadata> { return { title: (await load(params)).p.title }; }
export default async function Page({ params }: P) { const { s, p } = await load(params); return <article className="max-w-[760px] mx-auto px-4 pt-10"><h1 className="mb-5">{p.title}</h1><Prose text={fillTokens(p.body, s)} /></article>; }
