'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { ActionForm, type Result } from './client';
import { enable2fa, newRecovery } from '@/app/giris/actions';

/** Şifre alanı: göster/gizle düğmesi ve istenirse güç göstergesi. Şifre sunucuya yalnızca formla gider. */
export function PasswordField({ label, name, auto, hint, meter }: { label: string; name: string; auto: string; hint?: string; meter?: boolean }) {
  const [show, setShow] = useState(false), [v, setV] = useState(''), id = `pw-${name}`;
  const lvl = strength(v), txt = ['', 'Zayıf', 'Orta', 'İyi', 'Güçlü'][lvl], col = ['', 'bg-red', 'bg-[#d97706]', 'bg-[#2563eb]', 'bg-good'][lvl];
  return <div><label htmlFor={id} className="lbl">{label}</label>
    <div className="relative"><input id={id} className="in !pr-12" type={show ? 'text' : 'password'} name={name} autoComplete={auto} required minLength={auto === 'new-password' ? 10 : undefined} maxLength={200} value={v} onChange={(e) => setV(e.target.value)} aria-describedby={hint || meter ? `${id}-h` : undefined} />
      <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 size-10 grid place-items-center rounded-md hover:bg-ground" aria-label={show ? 'Şifreyi gizle' : 'Şifreyi göster'} aria-pressed={show} onClick={() => setShow(!show)}>{show ? <EyeOff size={19} aria-hidden /> : <Eye size={19} aria-hidden />}</button></div>
    {(hint || meter) && <div id={`${id}-h`} className="mt-1.5">{meter && v && <div className="flex items-center gap-2 mb-1"><div className="flex-1 h-1.5 rounded bg-line overflow-hidden"><div className={`h-full ${col}`} style={{ width: `${lvl * 25}%` }} /></div><span className="text-[.9rem] font-semibold">{txt}</span></div>}{hint && <p className="text-mute text-[.93rem]">{hint}</p>}</div>}</div>;
}
/** Kabaca bir tahmin; asıl kontrol sunucuda yapılır. */
function strength(p: string) {
  if (!p) return 0; if (p.length < 10) return 1;
  const kinds = [/[a-zçğıöşü]/, /[A-ZÇĞİÖŞÜ]/, /\d/, /[^\wçğıöşüÇĞİÖŞÜ]/].filter((r) => r.test(p)).length;
  return Math.min(4, (p.length >= 14 ? 2 : 1) + (kinds >= 3 ? 2 : kinds >= 2 ? 1 : 0)) as 1 | 2 | 3 | 4;
}

/** Kurtarma kodları yalnızca bir kez, oluşturuldukları anda gösterilir. Sayfa yenilenince bir daha görünmez. */
function Codes({ codes, onClose }: { codes: string[]; onClose: () => void }) {
  const [ok, setOk] = useState(false), text = `GURME PRO kurtarma kodları\nHer kod yalnızca bir kez kullanılabilir.\n\n${codes.join('\n')}\n`;
  const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = 'gurme-pro-kurtarma-kodlari.txt'; a.click(); URL.revokeObjectURL(a.href); };
  return <div className="rounded-lg border-2 border-navy p-4 mt-3" role="region" aria-label="Kurtarma kodlarınız">
    <p className="font-bold text-navy">Kurtarma kodlarınızı şimdi kaydedin</p>
    <p className="text-[.95rem] mt-1">Telefonunuza ulaşamazsanız bu kodlardan biriyle giriş yaparsınız. Her kod bir kez çalışır. Bu kodları bir daha gösteremeyiz; kaybederseniz yeni kodlar oluşturmanız gerekir.</p>
    <ul className="grid grid-cols-2 gap-x-6 gap-y-1 my-3 font-mono text-[1.05rem] tracking-wide">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
    <div className="flex flex-wrap gap-2"><button type="button" className="btn btn-2 btn-sm" onClick={save}>Dosya olarak indir</button><button type="button" className="btn btn-2 btn-sm" onClick={() => navigator.clipboard.writeText(text)}>Kopyala</button><button type="button" className="btn btn-2 btn-sm" onClick={() => window.print()}>Yazdır</button></div>
    <label className="flex gap-2 items-center mt-3"><input type="checkbox" className="size-5" checked={ok} onChange={(e) => setOk(e.target.checked)} />Kodları güvenli bir yere kaydettim</label>
    <button type="button" className="btn mt-3" disabled={!ok} onClick={onClose}>Tamam</button></div>;
}

const Show = createContext<(c: string[]) => void>(() => {});
/** Kartın gövdesi. Kodlar burada tutulur; doğrulama sonrası sayfa yenilense de kaybolmaz. */
export function TotpPanel({ children }: { children: ReactNode }) {
  const [codes, setCodes] = useState<string[] | null>(null);
  return <Show.Provider value={setCodes}>{codes ? <Codes codes={codes} onClose={() => setCodes(null)} /> : children}</Show.Provider>;
}
export function EnableTotp({ children }: { children: ReactNode }) {
  const show = useContext(Show);
  return <ActionForm action={enable2fa} onDone={(r: Result) => r.data?.codes && show(r.data.codes)} submit="Kodu doğrula ve aç" submitClass="btn mt-4">{children}</ActionForm>;
}
export function NewCodes() {
  const show = useContext(Show);
  return <ActionForm action={newRecovery} confirm="Yeni kodlar oluşturulunca eski kurtarma kodlarının hiçbiri çalışmaz. Devam edilsin mi?" onDone={(r: Result) => r.data?.codes && show(r.data.codes)} submit="Yeni kurtarma kodları oluştur" submitClass="btn btn-2 btn-sm" />;
}
