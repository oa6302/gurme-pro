'use client';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { wireNative } from '@/lib/native';
import { confirmMe } from '@/app/giris/actions';
import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from 'react';

export type Result = { ok: boolean; message?: string; redirect?: string; data?: any; sudo?: boolean };
type Action = (fd: FormData) => Promise<Result>;

// ── Kısa bildirim ──
const ToastCtx = createContext<(m: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toaster({ children }: { children: ReactNode }) {
  const [t, set] = useState<{ m: string; bad?: boolean; k: number } | null>(null);
  useEffect(wireNative, []);
  const box = useRef<HTMLDivElement>(null);
  // Açık bir pencerenin (dialog) üstünde de görünsün diye tarayıcının en üst katmanına alınır.
  useEffect(() => { const b = box.current; if (!t || !b?.showPopover) return; try { if (b.matches(':popover-open')) b.hidePopover(); b.showPopover(); } catch { /* eski tarayıcı */ } }, [t]);
  useEffect(() => { if (!t) return; const x = setTimeout(() => set(null), t.bad ? 7000 : 3500); return () => clearTimeout(x); }, [t]);
  return <ToastCtx.Provider value={(m, bad) => set({ m, bad, k: Date.now() })}>{children}<div ref={box} popover="manual" role="status" aria-live="polite" className="toaster fixed z-[90] inset-x-3 top-auto bottom-20 md:bottom-6 w-auto h-auto m-0 p-0 border-0 bg-transparent overflow-visible justify-center pointer-events-none">{t && <div key={t.k} className={`toast pointer-events-auto rounded-md px-4 py-3 font-semibold max-w-[560px] shadow-lg ${t.bad ? 'bg-red text-white' : 'bg-navy text-white'}`}>{t.m}</div>}</div></ToastCtx.Provider>;
}

/** Sunucu işlemini çağıran form. Hata hâlinde girilenler silinmez; mesaj formun içinde görünür. */
export function ActionForm({ action, children, className, submit, confirm, reset, onDone, hidden, submitClass = 'btn', inline, keepOpen }: { action: Action; children?: ReactNode; className?: string; submit?: ReactNode; confirm?: string; reset?: boolean; onDone?: (r: Result) => void; hidden?: Record<string, string | number | null | undefined>; submitClass?: string; inline?: boolean; /** Başarıdan sonra içinde bulunduğu pencereyi kapatma (sonuç pencerede gösterilecekse). */ keepOpen?: boolean }) {
  const [pending, start] = useTransition(), [err, setErr] = useState(''), router = useRouter(), toast = useToast(), errRef = useRef<HTMLParagraphElement>(null), [ask, setAsk] = useState<(() => void) | null>(null);
  return <form className={className} onSubmit={(e) => {
    e.preventDefault(); if (pending || (confirm && !window.confirm(confirm))) return;
    if (!navigator.onLine) { const m = 'İnternet bağlantınız yok. İşlem yapılmadı; bağlantı gelince yeniden deneyin.'; if (inline) toast(m, true); else setErr(m); return; }
    const form = e.currentTarget, fd = new FormData(form, (e.nativeEvent as SubmitEvent).submitter); setErr('');
    const go = () => start(async () => {
      let r: Result; try { r = await action(fd); } catch { r = { ok: false, message: 'Bağlantı kurulamadı. İnternetinizi kontrol edip yeniden deneyin.' }; }
      if (!r) return;
      if (r.sudo) { setAsk(() => go); return; }
      if (!r.ok) { if (inline) toast(r.message ?? 'İşlem yapılamadı.', true); else { setErr(r.message ?? 'İşlem yapılamadı.'); setTimeout(() => errRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 30); } return; }
      if (r.message) toast(r.message); if (reset) form.reset(); onDone?.(r); if (!r.redirect && !keepOpen) form.closest('dialog')?.close();
      if (r.redirect) { if (r.redirect.startsWith('!')) window.location.href = r.redirect.slice(1); else router.push(r.redirect); } router.refresh();
    });
    go();
  }}>
    {ask && <Confirm onOk={() => { const g = ask; setAsk(null); g(); }} onClose={() => setAsk(null)} />}
    {hidden && Object.entries(hidden).map(([k, v]) => v != null && <input key={k} type="hidden" name={k} value={v} />)}
    {children}
    {err && <p ref={errRef} role="alert" className="rounded-md bg-bad-bg text-red-2 font-semibold px-3 py-2 my-3">{err}</p>}
    {submit && <button className={submitClass} disabled={pending} aria-busy={pending}>{pending ? 'Bekleyin…' : submit}</button>}
  </form>;
}
/** Hassas işlemde kimlik doğrulama. */
function Confirm({ onOk, onClose }: { onOk: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null), [err, set] = useState(''), [busy, setBusy] = useState(false), [pw, setPw] = useState(''); useEffect(() => { ref.current?.showModal(); }, []);
  const go = async () => { setBusy(true); const fd = new FormData(); fd.set('password', pw); const r = await confirmMe(fd).catch(() => ({ ok: false, message: 'Bağlantı kurulamadı.' })); setBusy(false); if (r.ok) onOk(); else set(r.message ?? 'Şifre hatalı.'); };
  return createPortal(<dialog ref={ref} onClose={onClose} className="m-auto w-[calc(100%-1.5rem)] max-w-sm rounded-xl p-5 backdrop:bg-navy-3/60"><h2>Şifrenizi yeniden girin</h2><p className="text-mute mt-1 mb-4">Bu işlem hassas olduğu için kimliğinizi doğruluyoruz.</p><input className="in" type="password" autoComplete="current-password" autoFocus aria-label="Şifre" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void go(); } }} />{err && <p role="alert" className="text-red-2 font-semibold mt-2">{err}</p>}<div className="flex gap-2 mt-4"><button type="button" className="btn btn-2 flex-1" onClick={onClose}>Vazgeç</button><button type="button" className="btn flex-1" disabled={busy || !pw} onClick={() => void go()}>Doğrula</button></div></dialog>, document.body);
}
export const ActionButton = ({ className = 'btn btn-2 btn-sm', children, ...p }: { action: Action; children: ReactNode; className?: string; confirm?: string; hidden?: Record<string, string | number | null | undefined> }) => <ActionForm {...p} submit={children} submitClass={className} inline className="inline-block" />;

export function Dialog({ label, title, children, className = 'btn', wide }: { label: ReactNode; title: string; children: ReactNode; className?: string; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  return <><button type="button" className={className} onClick={() => ref.current?.showModal()}>{label}</button>
    <dialog ref={ref} onClick={(e) => { if (e.target === ref.current) ref.current.close(); }} onSubmit={() => {}} className={`m-auto w-[calc(100%-1.5rem)] ${wide ? 'max-w-3xl' : 'max-w-lg'} rounded-xl p-0 backdrop:bg-navy-3/60 max-h-[92dvh]`}><div className="p-5"><div className="flex justify-between gap-4 items-start mb-4"><h2>{title}</h2><button type="button" aria-label="Kapat" className="btn btn-2 btn-sm !px-3" onClick={() => ref.current?.close()}>Kapat</button></div>{children}</div></dialog></>;
}
export const PrintButton = ({ children = 'PDF olarak kaydet veya yazdır' }: { children?: ReactNode }) => <button type="button" className="btn btn-2 no-print" onClick={() => window.print()}>{children}</button>;
export function CopyButton({ text, children }: { text: string; children: ReactNode }) { const toast = useToast(); return <button type="button" className="btn btn-2 btn-sm" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Kopyalandı.'), () => toast('Kopyalanamadı.', true))}>{children}</button>; }
/** Seçim değişince formu (GET) gönderir: filtre satırları için. */
export const AutoSubmit = ({ children, className }: { children: ReactNode; className?: string }) => <form className={className} onChange={(e) => { const x = e.target as unknown as HTMLInputElement; if (x.tagName === 'SELECT' || ['date', 'checkbox', 'radio'].includes(x.type)) e.currentTarget.requestSubmit(); }}>{children}</form>;
export function ImageInput({ name, current, label = 'Fotoğraf seç', multiple }: { name: string; current?: string | null; label?: string; multiple?: boolean }) {
  const [urls, set] = useState<string[]>([]);
  return <div><label className="btn btn-2 cursor-pointer">{label}<input type="file" name={name} accept="image/*" multiple={multiple} className="sr-only" onChange={(e) => set(Array.from(e.target.files ?? []).map((f) => URL.createObjectURL(f)))} /></label>
    <div className="flex gap-2 mt-2 flex-wrap">{(urls.length ? urls : current ? [current] : []).map((u) => <img key={u} src={u} alt="Seçilen görsel" className="h-24 rounded-md object-contain bg-ground" />)}</div></div>;
}
/** İçindeki form değişip kaydedilmeden sayfadan çıkılırsa uyarır (yenileme, kapatma ve panel içi bağlantılar). */
export function DirtyGuard({ children, message = 'Kaydedilmemiş değişiklikleriniz var. Sayfadan çıkılsın mı?' }: { children: ReactNode; message?: string }) {
  const dirty = useRef(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current; if (!el) return; const mark = () => { dirty.current = true; el.dataset.dirty = '1'; }, clear = () => { dirty.current = false; delete el.dataset.dirty; };
    const unload = (e: BeforeUnloadEvent) => { if (dirty.current) { e.preventDefault(); e.returnValue = ''; } };
    const click = (e: MouseEvent) => { const a = (e.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null; if (!a || !dirty.current || el.contains(a) || a.target === '_blank' || a.getAttribute('href')?.startsWith('#')) return; if (!window.confirm(message)) { e.preventDefault(); e.stopPropagation(); } else clear(); };
    el.addEventListener('input', mark); el.addEventListener('change', mark); el.addEventListener('submit', clear); window.addEventListener('beforeunload', unload); document.addEventListener('click', click, true);
    return () => { el.removeEventListener('input', mark); el.removeEventListener('change', mark); el.removeEventListener('submit', clear); window.removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true); };
  }, [message]);
  return <div ref={box}>{children}</div>;
}
