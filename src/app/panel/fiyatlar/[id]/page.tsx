import { notFound } from 'next/navigation';
import { isUuid } from '@/server/db';
import { panel } from '@/server/web';
import type { PLine } from '@/server/pricing';
import { ActionButton, ActionForm } from '@/components/client';
import { Card, Note, PageHead } from '@/components/ui';
import { priceApply, priceDrop } from '../../modul-actions';
import { money } from '@/lib/domain';
export const metadata = { title: 'Fiyat değişikliği önizlemesi' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const c = await panel('fiyat'), { id } = await params, r = isUuid(id) ? await c.tx((t) => t.one('select * from pricing_recommendations where id=$1', [id])) : undefined; if (!r) notFound(); const ls = r.lines as PLine[], wait = r.status === 'onay_bekliyor', P = (n: number) => `${n > 0 ? '+' : '−'}%${Math.abs(Math.round(n * 10) / 10).toString().replace('.', ',')}`;
  return <><PageHead title={r.title} sub={`${ls.length} ürün etkileniyor`} /><Card><ActionForm action={priceApply} hidden={{ id }} submit={wait ? 'Onayla ve fiyatları güncelle' : undefined} submitClass="btn btn-lg mt-5" confirm="Seçili ürünlerin satış fiyatı değişecek. Onaylıyor musunuz?"><div className="scroll-x"><table className="tbl"><thead><tr>{wait && <th></th>}<th>Ürün</th><th className="r">Eski fiyat</th><th className="r">Yeni fiyat</th><th className="r">Değişim</th><th className="r">Yeni marj</th></tr></thead><tbody>{ls.map((l) => <tr key={l.id}>{wait && <td><input type="checkbox" className="chk" name="keep" value={l.id} defaultChecked aria-label={`${l.name} dahil`} /></td>}<td><b>{l.name}</b>{l.note && <span className="block text-red-2 text-[.93rem]">{l.note}</span>}</td><td className="r">{money(l.old)}</td><td className="r font-bold">{money(l.next)}</td><td className="r">{P(l.pct)}</td><td className="r">{l.margin == null ? '-' : `%${Math.round(l.margin * 10) / 10}`.replace('.', ',')}</td></tr>)}</tbody></table></div></ActionForm>{wait ? <ActionButton className="btn-text" action={priceDrop} hidden={{ id }}>Vazgeç</ActionButton> : <p className="mt-4 text-mute">{r.status === 'uygulandi' ? `${r.decided_by} onayladı.` : 'Vazgeçildi.'}</p>}<div className="mt-4"><Note>Geçmiş siparişlerin fiyatı değişmez. Değişiklik fiyat geçmişine yazılır.</Note></div></Card></>;
}
