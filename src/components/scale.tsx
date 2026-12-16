'use client';
import { useState } from 'react';
import { Art } from './Art';
import { Price } from './ui';
import { fmtQty, lineTotal, money } from '@/lib/domain';
const P = [['peynir', 'Beyaz peynir', 48000], ['zeytin', 'Siyah zeytin', 32000], ['sucuk', 'Kangal sucuk', 89000]] as const;
/** Açılış sayfasındaki denenebilir terazi: tartılı satışın nasıl çalıştığını gösterir. Fiyatlar örnektir. */
export function Scale() {
  const [i, set] = useState(0), [g, setG] = useState(350), [a, n, p] = P[i];
  return <div className="w-full max-w-[460px] mx-auto select-none"><div className="flex justify-center items-end h-[190px]"><Art name={a} className="w-[230px] -mb-[38px]" /></div><div className="h-3.5 bg-white rounded-full mx-6" /><div className="h-5 w-16 mx-auto bg-white/75" />
    <div className="bg-white text-ink rounded-xl p-5"><div className="flex justify-between items-center gap-3 mb-3"><div><b className="text-lg">{n}</b><span className="block text-mute text-[.95rem]">örnek fiyat</span></div><span className="text-[1.2rem]"><Price value={p} unit="kg" /></span></div>
      <div className="grid grid-cols-2 gap-3 rounded-lg bg-navy-3 text-gold p-3 font-display font-extrabold text-4xl leading-none" aria-live="polite"><span>{fmtQty(g / 1000, 'kg')}</span><span className="text-right">{money(lineTotal(p, g / 1000, 'kg'))}</span></div>
      <label className="block mt-4"><span className="sr-only">Gramaj</span><input type="range" min={100} max={2000} step={50} value={g} onChange={(e) => setG(+e.target.value)} className="w-full accent-[#C8202F] h-8" /></label>
      <div className="flex gap-2">{P.map(([k, l], j) => <button type="button" key={k} aria-pressed={i === j} aria-label={l} onClick={() => set(j)} className={`flex-1 rounded-md border-2 p-1.5 ${i === j ? 'border-navy bg-ground' : 'border-line'}`}><Art name={k} className="h-11 mx-auto" /></button>)}</div></div></div>;
}
