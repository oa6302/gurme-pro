import Link from 'next/link';
import { notFound } from 'next/navigation';
import { panel } from '@/server/web';
import { shareData } from '@/server/social';
import { ShareStudio } from '@/components/share-studio';
import { Note, PageHead } from '@/components/ui';
import { postSave, shareLink } from '../modul-actions';
export const metadata = { title: 'Paylaş' };
export default async function Page({ searchParams }: { searchParams: Promise<{ urun?: string; kampanya?: string }> }) {
  const c = await panel('urun|kampanya|sosyal'), q = await searchParams, x = await c.tx(async (t) => ({ d: await shareData(t, c.tenantId, { product: q.urun, campaign: q.kampanya }), b: (await t.one('select * from tenant_branding'))!, dom: (await t.one('select domain from tenant_domains where verified_at is not null limit 1'))?.domain as string | undefined, ac: (await t.q(`select distinct platform from social_accounts where status='bagli'`)).map((a) => a.platform as string) })); if (!x.d) notFound();
  return <><PageHead title={`Paylaş: ${x.d.title}`}><Link className="btn btn-2" href={x.d.kind === 'urun' ? `/panel/urunler/${x.d.id}` : `/panel/kampanyalar/${x.d.id}`}>Geri dön</Link></PageHead>{!x.d.ok && <div className="mb-5"><Note tone="red"><b>{x.d.problem}</b> Güncel olmayan içerik paylaşılamaz.</Note></div>}<ShareStudio d={x.d} tenantId={c.tenantId} logo={x.b.logo_id ? `/medya/${c.tenantId}/${x.b.logo_id}` : null} colors={{ p: x.b.color_primary, s: x.b.color_secondary, h: x.b.color_heading }} domain={x.dom ?? (process.env.APP_URL ?? 'http://localhost:3000').replace(/^https?:\/\//, '') + `/magaza/${c.tenant.slug}`} linkAct={shareLink} save={postSave} social={!!c.ent.sosyal && c.perms.has('sosyal')} approve={c.perms.has('sosyal_onay')} schedule={!!c.ent.sosyal_zamanli} linked={x.ac} /></>;
}
