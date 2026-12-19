import Link from 'next/link';
import { notFound } from 'next/navigation';
import { isUuid } from '@/server/db';
import { panel } from '@/server/web';
import type { PLine } from '@/server/pricing';
import { ActionButton, ActionForm } from '@/components/client';
import { Badge, Card, Note, PageHead } from '@/components/ui';
import { priceApply, priceDrop, priceRevert } from '../../modul-actions';
import { fmtTime, money } from '@/lib/domain';
export const metadata = { title: 'Fiyat değişikliği önizlemesi' };
/** Adım 4 ve 5: eski ve yeni fiyatlar, uyarılar ve onay. Uygulanmış değişiklik geri alınabilir (yeni bir önizleme açılır). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const c = await panel('fiyat'), { id } = await params, r = isUuid(id) ? await c.tx((t) => t.one('select * from pricing_recommendations where id=$1', [id])) : undefined; if (!r) notFound();
  const ls = r.lines as PLine[], wait = r.status === 'onay_bekliyor', P = (n: number) => `${n > 0 ? '+' : '−'}%${Math.abs(Math.round(n * 10) / 10).toString().replace('.', ',')}`, loss = ls.filter((l) => /zarar eder/.test(l.note)), lowm = ls.filter((l) => /en düşük sınırın/.test(l.note));
  return <><PageHead title={wait ? 'Değişikliği kontrol edin' : r.title} sub={wait ? `${r.title}: ${ls.length} ürünün fiyatı değişecek. Onaylamadan hiçbir fiyat değişmez.` : `${ls.length} ürün, ${r.status === 'uygulandi' ? `${r.decided_by} uyguladı, ${fmtTime(r.decided_at)}` : 'vazgeçildi'}`}><Link className="btn btn-2" href="/panel/fiyatlar">Ürün fiyatlarım</Link></PageHead>
    {wait && <ol className="flex flex-wrap gap-2 text-[.9rem] mb-4" aria-label="Adımlar"><li className="rounded px-2 py-1 bg-good-bg text-good">1-3. Seçim</li><li aria-current="step" className="rounded px-2 py-1 bg-navy text-white font-semibold">4. Önizleme</li><li className="rounded px-2 py-1 bg-ground text-mute">5. Onay</li></ol>}
    {wait && loss.length > 0 && <div className="mb-4"><Note tone="red"><b>{loss.length} ürün maliyetinin altına düşüyor</b> ve her satışta zarar ettirir: {loss.map((l) => l.name).join(', ')}. İsterseniz bu ürünlerin işaretini kaldırın.</Note></div>}
    {wait && lowm.length > 0 && <div className="mb-4"><Note tone="amber">{lowm.length} üründe kâr marjı en düşük sınırınızın altına iniyor.</Note></div>}
    <Card><ActionForm action={priceApply} hidden={{ id }} submit={wait ? 'Fiyatları güncelle' : undefined} submitClass="btn btn-lg mt-5" confirm="İşaretli ürünlerin satış fiyatı değişecek ve mağazada hemen görünecek. Onaylıyor musunuz?">
      <div className="scroll-x"><table className="tbl"><thead><tr>{wait && <th><span className="sr-only">Dahil</span></th>}<th>Ürün</th><th className="r">Eski fiyat</th><th className="r">Yeni fiyat</th><th className="r">Değişim</th><th className="r">Yeni kâr oranı</th></tr></thead><tbody>{ls.map((l) => <tr key={l.id}>{wait && <td><input type="checkbox" className="chk" name="keep" value={l.id} defaultChecked={!/zarar eder/.test(l.note)} aria-label={`${l.name} dahil`} /></td>}<td><b>{l.name}</b>{l.note && <span className={`block text-[.93rem] ${/zarar|sınırın/.test(l.note) ? 'text-red-2' : 'text-mute'}`}>{l.note}</span>}</td><td className="r">{money(l.old)}</td><td className="r font-bold">{money(l.next)}</td><td className="r">{P(l.pct)}</td><td className="r">{l.margin == null ? <span className="text-mute">alış fiyatı yok</span> : `%${(Math.round(l.margin * 10) / 10).toString().replace('.', ',')}`}</td></tr>)}</tbody></table></div></ActionForm>
      {wait ? <div className="mt-3 flex flex-wrap gap-4"><Link className="btn-text" href="/panel/fiyatlar/toplu">Geri dön, ayarları değiştir</Link><ActionButton className="btn-text" action={priceDrop} hidden={{ id }}>Vazgeç</ActionButton></div>
        : r.status === 'uygulandi' && <div className="mt-4 flex flex-wrap items-center gap-3"><Badge tone="green">Uygulandı</Badge><ActionForm action={priceRevert} hidden={{ id }} submit="Önceki fiyatlara geri dön" submitClass="btn btn-2" inline /><span className="text-mute text-[.95rem]">Eski fiyatlar önce önizlenir; onaylarsanız geri döner.</span></div>}
      <div className="mt-4"><Note>Verilmiş siparişlerin fiyatı değişmez. Kampanyalı ürünlerde indirimli fiyat ayrı tutulur. Her değişiklik, yapan kişi ve tarihle birlikte fiyat geçmişine yazılır.</Note></div></Card></>;
}
