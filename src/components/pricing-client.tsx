'use client';
// Toplu fiyat değiştirme sihirbazı. Bütün alanlar tek formdadır; adımlar yalnızca görünümü böler. Fiyat, önizleme onaylanmadan değişmez.
import { useState } from 'react';
import { ActionForm } from './client';

type Opt = { id: string; name: string; category: string; price: string };
const HOW: [string, string, string][] = [['artir', 'Fiyatları yüzde olarak artır', 'Örnek: 10 yazarsanız 350 ₺ → 385 ₺'], ['dusur', 'Fiyatları yüzde olarak düşür', 'Örnek: 10 yazarsanız 350 ₺ → 315 ₺'], ['ekle', 'Bütün fiyatlara sabit tutar ekle', 'Örnek: 5 yazarsanız 350 ₺ → 355 ₺'], ['cikar', 'Bütün fiyatlardan sabit tutar çıkar', 'Örnek: 5 yazarsanız 350 ₺ → 345 ₺']];
export function BulkWizard({ action, cats, prods, initialCats = [] }: { action: any; cats: { id: string; name: string; n: number }[]; prods: Opt[]; initialCats?: string[] }) {
  const [step, setStep] = useState(1), [scope, setScope] = useState(initialCats.length ? 'kategori' : 'tum'), [how, setHow] = useState('artir'), [q, setQ] = useState(''), [sel, setSel] = useState<string[]>([]), [cs, setCs] = useState<string[]>(initialCats), [val, setVal] = useState('');
  const unit = how === 'artir' || how === 'dusur' ? '%' : how === 'marj' ? '% kâr marjı' : '₺', ok1 = scope === 'tum' || (scope === 'kategori' ? cs.length > 0 : sel.length > 0), ok3 = how === 'marj' || Number(val.replace(',', '.')) > 0;
  const Step = (n: number, title: string, children: React.ReactNode) => <fieldset key={n} hidden={step !== n} className="space-y-3"><legend className="text-lg font-bold mb-2">Adım {n} / 3: {title}</legend>{children}</fieldset>;
  const Radio = (name: string, value: string, cur: string, set: (v: string) => void, label: string, hint?: string) => <label key={value} className={`flex gap-3 items-start rounded-md border-2 p-3 cursor-pointer ${cur === value ? 'border-navy bg-info-bg' : ''}`}><input type="radio" className="mt-1" name={name} value={value} checked={cur === value} onChange={() => set(value)} /><span><b>{label}</b>{hint && <span className="block text-mute text-[.93rem]">{hint}</span>}</span></label>;
  const shown = prods.filter((p) => !q || p.name.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')));
  return <ActionForm action={action} className="space-y-4">
    <ol className="flex gap-2 text-[.9rem]" aria-label="Adımlar">{['Hangi ürünler?', 'Nasıl?', 'Ne kadar?'].map((s, i) => <li key={s} aria-current={step === i + 1 ? 'step' : undefined} className={`rounded px-2 py-1 ${step === i + 1 ? 'bg-navy text-white font-semibold' : step > i + 1 ? 'bg-good-bg text-good' : 'bg-ground text-mute'}`}>{i + 1}. {s}</li>)}<li className="rounded px-2 py-1 bg-ground text-mute">4. Önizleme</li></ol>
    {Step(1, "Hangi ürünlerin fiyatı değişsin?", <>
      {Radio("scope", "tum", scope, setScope, "Bütün ürünler", `${prods.length} ürün`)}
      {Radio("scope", "kategori", scope, setScope, "Seçtiğim kategoriler")}
      {scope === 'kategori' && <div className="grid sm:grid-cols-2 gap-1 ps-3">{cats.map((k) => <label key={k.id} className="flex gap-2 items-center py-1"><input type="checkbox" className="chk" name="cats" value={k.id} checked={cs.includes(k.id)} onChange={(e) => setCs(e.target.checked ? [...cs, k.id] : cs.filter((x) => x !== k.id))} />{k.name} <span className="text-mute">({k.n})</span></label>)}</div>}
      {Radio("scope", "secili", scope, setScope, "Seçtiğim ürünler", sel.length ? `${sel.length} ürün seçildi` : undefined)}
      {scope === 'secili' && <div className="ps-3"><input className="in mb-2" placeholder="Ürün ara" aria-label="Ürün ara" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /><div className="max-h-64 overflow-y-auto">{shown.map((p) => <label key={p.id} className="flex gap-2 items-center py-1"><input type="checkbox" className="chk" checked={sel.includes(p.id)} onChange={(e) => setSel(e.target.checked ? [...sel, p.id] : sel.filter((x) => x !== p.id))} /><span className="flex-1">{p.name} <span className="text-mute">{p.category}</span></span><span className="text-mute">{p.price}</span></label>)}</div></div>}
      {scope === 'secili' && sel.map((id) => <input key={id} type="hidden" name="ids" value={id} />)}
    </>)}
    {Step(2, "Fiyatları nasıl değiştirmek istiyorsunuz?", <>
      {HOW.map(([k, l, h]) => Radio("mode", k, how, setHow, l, h))}
      <details><summary className="link">Gelişmiş: hedef kâr marjına göre hesapla</summary><div className="mt-2">{Radio("mode", "marj", how, setHow, "Maliyete göre hedef kâr marjı", "Alış fiyatı girilmiş ürünlerde satış fiyatı = maliyet ÷ (1 − marj). Alış fiyatı olmayanlar değişmez.")}</div></details>
    </>)}
    {Step(3, "Ne kadar değişsin?", <>
      <label className="block"><span className="lbl">{how === 'marj' ? 'Hedef kâr marjı (%) — boş bırakırsanız kategori hedefiniz kullanılır' : `Değer (${unit})`}</span><span className="flex items-center gap-2"><input className="in !w-40 text-lg" name="value" inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} placeholder={how === 'marj' ? '25' : '10'} required={how !== 'marj'} /><b>{unit}</b></span></label>
      <details><summary className="link">Gelişmiş: yeni fiyatı yuvarla</summary><select name="round" className="in mt-2 !w-auto" aria-label="Yuvarlama" defaultValue="yok"><option value="yok">Yuvarlama yok</option><option value="lira">Tam liraya (385,40 → 386)</option><option value="bes">5 liranın katına (383 → 385)</option><option value="doksan">,90 ile biten (383 → 383,90)</option></select></details>
      <p className="text-mute">Bir sonraki ekranda her ürünün eski ve yeni fiyatını görürsünüz. Siz onaylamadan hiçbir fiyat değişmez.</p>
    </>)}
    <div className="flex flex-wrap gap-2 pt-2">{step > 1 && <button type="button" className="btn btn-2" onClick={() => setStep(step - 1)}>Geri</button>}{step < 3 ? <button type="button" className="btn" disabled={step === 1 && !ok1} onClick={() => setStep(step + 1)}>İleri</button> : <button className="btn" disabled={!ok3}>Önizlemeyi göster</button>}{step === 1 && !ok1 && <span className="text-mute self-center">{scope === 'kategori' ? 'En az bir kategori seçin.' : 'En az bir ürün seçin.'}</span>}</div>
  </ActionForm>;
}
