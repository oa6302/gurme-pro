'use client';
// Satın alma ve fatura kalemleri, ödeme planı satırları ve kamerayla kod okutma. Toplamlar yalnızca gösterim içindir; kesin hesap sunucudadır.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { ProductPick, Scanner, type PickItem } from './panel-client';
import { useToast } from './client';
import { UNITS, unitLabel } from '@/lib/domain';

const num = (s: string) => { const v = Number(String(s ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(v) ? v : 0; };
const tl = (k: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(k);
export interface MRow { k: number; free: boolean; productId: string; variantId: string; description: string; qty: string; unit: string; price: string; discount: string; tax: string }
type Init = Partial<Omit<MRow, 'k' | 'free'>>;
/** free: ürünü olmayan kalem (nakliye, hizmet) girilebilir. */
export function MoneyLines({ items, free, initial, priceLabel = 'Birim fiyat' }: { items: PickItem[]; free?: boolean; initial?: Init[]; priceLabel?: string }) {
  const blank = (x: Init = {}): MRow => ({ k: Math.random(), free: !x.productId && !!x.description, productId: '', description: '', qty: '', unit: '', price: '', discount: '', tax: '', ...x, variantId: x.variantId ?? items.find((i) => i.id === x.productId)?.variants[0]?.id ?? '' });
  const [rows, set] = useState<MRow[]>(initial?.length ? initial.map(blank) : [blank()]), [scan, setScan] = useState(false), toast = useToast();
  const up = (k: number, v: Partial<MRow>) => set((r) => r.map((x) => (x.k === k ? { ...x, ...v } : x)));
  const calc = (r: MRow) => { const p = items.find((i) => i.id === r.productId), per = p ? UNITS[p.unit].per : 1, net = Math.max(0, (num(r.qty) * num(r.price)) / per - num(r.discount)); return { net, tax: (net * num(r.tax)) / 100 }; };
  const sum = rows.reduce((a, r) => { const c = calc(r); return { net: a.net + c.net, tax: a.tax + c.tax }; }, { net: 0, tax: 0 });
  const add = (code: string) => { const p = items.find((x) => x.barcode && x.barcode === code); if (!p) return toast(`${code} barkodlu ürün yok. Listeden arayabilirsiniz.`, true); toast(p.name); set((r) => [...r.filter((x) => x.productId || x.description), blank({ productId: p.id })]); setScan(false); };
  return <div><input type="hidden" name="lines" value={JSON.stringify(rows.map(({ k, free: _f, ...x }) => x))} />
    <div className="flex justify-between items-center mb-2"><h2>Kalemler</h2><button type="button" className="btn btn-2 btn-sm" onClick={() => setScan(!scan)}><Camera size={18} aria-hidden />Barkod okut</button></div>{scan && <Scanner onCode={add} />}
    <ul className="space-y-3">{rows.map((r) => { const p = items.find((x) => x.id === r.productId), c = calc(r); return <li key={r.k} className="rounded-md border-2 p-3">
      <div className="flex gap-2 items-start">{r.free ? <input className="in flex-1" aria-label="Kalem açıklaması" placeholder="Açıklama: nakliye, hizmet, ambalaj..." required value={r.description} onChange={(e) => up(r.k, { description: e.target.value })} /> : <ProductPick items={items} value={r.productId} onChange={(id) => up(r.k, { productId: id, description: '', variantId: items.find((x) => x.id === id)?.variants[0]?.id ?? '' })} />}
        {rows.length > 1 && <button type="button" className="btn btn-2 btn-sm !px-2" aria-label="Satırı sil" onClick={() => set(rows.filter((x) => x.k !== r.k))}><Trash2 size={18} aria-hidden /></button>}</div>
      {(p || r.free) && <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3">
        {p && p.variants.length > 0 && <label><span className="lbl">Seçenek</span><select className="in" value={r.variantId} onChange={(e) => up(r.k, { variantId: e.target.value })}>{p.variants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></label>}
        <label><span className="lbl">Miktar{p ? ` (${p.unit === 'gram' ? 'g' : p.unit === 'ml' ? 'ml' : unitLabel(p.unit, p.unit_label)})` : ''}</span><input className="in" inputMode="decimal" required value={r.qty} onChange={(e) => up(r.k, { qty: e.target.value })} /></label>
        <label><span className="lbl">{priceLabel}{p ? ` / ${UNITS[p.unit].label}` : ''} (₺)</span><input className="in" inputMode="decimal" required value={r.price} onChange={(e) => up(r.k, { price: e.target.value })} /></label>
        <label><span className="lbl">İndirim (₺)</span><input className="in" inputMode="decimal" value={r.discount} onChange={(e) => up(r.k, { discount: e.target.value })} /></label>
        <label><span className="lbl">KDV %</span><input className="in" inputMode="decimal" list="kdv" value={r.tax} onChange={(e) => up(r.k, { tax: e.target.value })} /></label>
        <p className="self-end pb-2 text-right"><span className="text-mute text-[.9rem] block">Satır toplamı</span><b>{tl(c.net + c.tax)}</b></p></div>}
    </li>; })}</ul>
    <datalist id="kdv"><option value="0" /><option value="1" /><option value="10" /><option value="20" /></datalist>
    <div className="flex flex-wrap justify-between items-center gap-3 mt-3"><span className="flex gap-2"><button type="button" className="btn btn-2 btn-sm" onClick={() => set([...rows, blank()])}><Plus size={18} aria-hidden />Kalem ekle</button>{free && <button type="button" className="btn btn-2 btn-sm" onClick={() => set([...rows.filter((x) => x.productId || x.free), { ...blank(), free: true, description: 'Nakliye' }])}><Plus size={18} aria-hidden />Nakliye veya hizmet</button>}</span>
      <p className="text-right">Ara toplam <b>{tl(sum.net)}</b>, KDV <b>{tl(sum.tax)}</b><span className="block text-lg">Toplam <b>{tl(sum.net + sum.tax)}</b></span></p></div></div>;
}
/** Ödeme planı satırları: tarih, tutar, isteğe bağlı hatırlatma günü. Toplam, ödenmemiş kalana eşit olmalı. */
export function PlanRows({ total, min, initial }: { total: number; min: string; initial?: { due: string; amount: string; remind?: string }[] }) {
  const [rows, set] = useState(initial?.length ? initial.map((r) => ({ ...r, remind: r.remind ?? '', k: Math.random() })) : [{ k: Math.random(), due: '', amount: (total / 100).toFixed(2).replace('.', ','), remind: '' }]);
  const up = (k: number, v: object) => set((r) => r.map((x) => (x.k === k ? { ...x, ...v } : x))), s = Math.round(rows.reduce((a, r) => a + num(r.amount), 0) * 100), diff = total - s;
  return <div><input type="hidden" name="rows" value={JSON.stringify(rows.map(({ k, ...x }) => x))} /><input type="hidden" name="mode" value="elle" />
    <ul className="space-y-2">{rows.map((r, i) => <li key={r.k} className="grid grid-cols-[auto_1fr_1fr_1fr_auto] gap-2 items-end"><b className="pb-2.5 w-6">{i + 1}.</b><label><span className="lbl">Ödeme tarihi</span><input className="in" type="date" min={min} required value={r.due} onChange={(e) => up(r.k, { due: e.target.value })} /></label><label><span className="lbl">Tutar (₺)</span><input className="in" inputMode="decimal" required value={r.amount} onChange={(e) => up(r.k, { amount: e.target.value })} /></label><label><span className="lbl">Hatırlat</span><input className="in" type="date" value={r.remind} max={r.due || undefined} onChange={(e) => up(r.k, { remind: e.target.value })} /></label>{rows.length > 1 ? <button type="button" className="btn btn-2 btn-sm !px-2 mb-1" aria-label={`${i + 1}. taksiti sil`} onClick={() => set(rows.filter((x) => x.k !== r.k))}><Trash2 size={18} aria-hidden /></button> : <span />}</li>)}</ul>
    <div className="flex flex-wrap justify-between items-center gap-3 mt-3"><button type="button" className="btn btn-2 btn-sm" onClick={() => set([...rows, { k: Math.random(), due: '', amount: diff > 0 ? (diff / 100).toFixed(2).replace('.', ',') : '', remind: '' }])}><Plus size={18} aria-hidden />Ödeme tarihi ekle</button>
      <p className={diff === 0 ? 'text-good font-semibold' : 'text-red font-semibold'} role="status">{diff === 0 ? `Toplam ${tl(s / 100)}, kalan borca eşit` : diff > 0 ? `${tl(diff / 100)} planlanmadı` : `${tl(-diff / 100)} fazla planlandı`}</p></div>
    <p className="hint mt-2">Hatırlatma boş kalırsa ayarlardaki gün sayısı kadar önce bildirim gider.</p></div>;
}
/** Kamera ile QR veya barkod okutur; sunucu bu işletmeye ait kaydı bulursa açar. */
export function ScanBox() {
  const [on, setOn] = useState(false), [code, setCode] = useState(''), [busy, setBusy] = useState(false), r = useRouter(), toast = useToast();
  const go = async (v: string) => { if (busy || !v.trim()) return; setBusy(true); setOn(false); try { const res = await fetch(`/panel/qr/bul?kod=${encodeURIComponent(v.trim())}`, { headers: { accept: 'application/json' } }); const j = await res.json(); if (j.url) r.push(j.url); else toast(j.why ?? 'Kod tanınmadı.', true); } catch { toast('Bağlantı yok; okutma sunucuda doğrulanamadı.', true); } finally { setBusy(false); } };
  return <div><div className="flex flex-wrap gap-2"><button type="button" className="btn" onClick={() => setOn(!on)}><Camera size={20} aria-hidden />{on ? 'Kamerayı kapat' : 'Kamerayla okut'}</button><form className="flex gap-2 flex-1 min-w-[240px]" onSubmit={(e) => { e.preventDefault(); go(code); }}><input className="in" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Barkod veya kod yazın" aria-label="Barkod veya QR kodu" /><button className="btn btn-2" disabled={busy}>Bul</button></form></div>{on && <div className="mt-3"><Scanner onCode={go} /></div>}</div>;
}
