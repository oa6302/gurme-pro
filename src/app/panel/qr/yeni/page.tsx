import Link from 'next/link';
import { panel } from '@/server/web';
import { PUBLIC } from '@/server/qr';
import { ActionForm } from '@/components/client';
import { Empty, Field, PageHead, Select } from '@/components/ui';
import { PackLock } from '@/components/pack-lock';
import { qrMake } from '../../tedarik-actions';
import { Steps, WHAT } from '../parts';
export const metadata = { title: 'Yeni QR kod' };
/** Sihirbazın 2. adımı: kaydı seç. Mağaza ve menü kodunda seçilecek kayıt yoktur. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tur?: string; hedef?: string }> }) {
  const c = await panel('qr|ayar'); if (!c.ent.qr) return <PackLock title="QR kodlarım ve etiketlerim" text="Mağaza, ürün ve depo QR kodları bu bölümdedir." />;
  const q = await searchParams, kind = q.tur && q.tur in PUBLIC ? q.tur : 'magaza', w = WHAT[kind];
  const opts = await c.tx(async (t) => kind === 'vitrin' ? t.q(`select id, name from products where status='active' and kind<>'malzeme' order by name`) : kind === 'kampanya' ? t.q(`select id, name from campaigns where status='aktif' and not coupon_only and (ends_at is null or ends_at > now()) order by name`) : kind === 'sube' ? t.q('select id, name from branches where active order by is_main desc, name') : Promise.resolve(null));
  const empty = opts && !opts.length ? (kind === 'vitrin' ? { t: 'Henüz ürün eklemediniz.', x: 'Önce ürünlerinizi ekleyin. Daha sonra her ürün için QR kod oluşturabilirsiniz.', href: '/panel/urunler/yeni', b: 'Ürün ekle' } : kind === 'kampanya' ? { t: 'Henüz kampanyanız yok.', x: 'Kampanya oluşturduğunuzda müşterileriniz için özel QR kod hazırlayabilirsiniz. Süresi bitmiş kampanyalar listelenmez.', href: '/panel/kampanyalar', b: 'Kampanyalarım' } : { t: 'Şube yok.', x: '', href: '/panel/subeler', b: 'Şubeler' }) : null;
  return <><PageHead title={w.title} sub={w.text}><Link className="btn btn-2" href="/panel/qr#musteri">Geri</Link></PageHead><Steps at={2} />
    <div className="panel max-w-xl">{empty ? <Empty title={empty.t} text={empty.x}><Link className="btn" href={empty.href}>{empty.b}</Link></Empty>
      : <ActionForm action={qrMake} hidden={{ kind }} submit="QR kodu oluştur" submitClass="btn mt-4" className="space-y-4">{opts ? <Field label={kind === 'vitrin' ? 'Hangi ürün?' : kind === 'kampanya' ? 'Hangi kampanya?' : 'Hangi şube?'}><Select name="target" defaultValue={q.hedef} options={opts.map((o) => [o.id, o.name] as [string, string])} /></Field> : <p>Bu kod için seçilecek bir kayıt yok; kod doğrudan {kind === 'menu' ? 'menünüzü' : 'mağazanızı'} açar.</p>}<p className="text-mute text-[.93rem]">Aynı kayıt için daha önce kod oluşturduysanız aynı kod gösterilir; basılı kodlarınız çalışmaya devam eder.</p></ActionForm>}</div></>;
}
