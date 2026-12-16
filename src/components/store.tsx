'use client';
import { isNative, Push } from '@/lib/native';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { Minus, Plus, Trash2, BellRing } from 'lucide-react';
import { ActionForm, useToast, type Result } from './client';
import { fmtDay, fmtQty, lineTotal, money, type Unit } from '@/lib/domain';

type Act = (fd: FormData) => Promise<Result>;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const fdOf = (o: Record<string, any>) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) if (v != null) fd.set(k, String(v)); return fd; };

/** Miktar seçici. Tartılı üründe hazır porsiyonlar ve anlık tutar gösterir. */
export function Buy({ m, p, add, disabled }: { m: string; add: Act; disabled?: string; p: { id: string; unit: Unit; unit_label: string; price: number; min_qty: number; step: number; stock: number | null; variants: { id: string; name: string; price: number; ok: boolean; stock: number | null }[] } }) {
  const [v, setV] = useState(p.variants.find((x) => x.ok)?.id ?? ''), sel = p.variants.find((x) => x.id === v), price = sel?.price ?? p.price, stock = sel ? sel.stock : p.stock;
  const [q, setQ] = useState(p.min_qty), [pending, start] = useTransition(), toast = useToast(), router = useRouter();
  const max = stock ?? Infinity, weighed = p.unit === 'kg' || p.unit === 'gram';
  const portions = (p.unit === 'kg' ? [0.25, 0.5, 1, 2] : p.unit === 'gram' ? [100, 200, 300, 500] : []).filter((x) => x >= p.min_qty && x <= max && Math.abs(((x - p.min_qty) / p.step) % 1) < 1e-6 || Math.abs(((x - p.min_qty) / p.step) % 1 - 1) < 1e-6 && x >= p.min_qty && x <= max);
  return <div className="space-y-5">
    {p.variants.length > 0 && <fieldset><legend className="lbl">Seçenek</legend><div className="flex flex-wrap gap-2">{p.variants.map((x) => <label key={x.id} className={`border-2 rounded-md px-4 py-2 ${!x.ok ? 'opacity-50' : ''} ${v === x.id ? 'border-[var(--heading)] bg-ground font-bold' : 'border-line'}`}><input type="radio" className="sr-only" name="v" disabled={!x.ok} checked={v === x.id} onChange={() => { setV(x.id); setQ(p.min_qty); }} />{x.name} <span className="text-mute font-normal">{x.ok ? money(x.price) : 'tükendi'}</span></label>)}</div></fieldset>}
    {portions.length > 1 && <div><span className="lbl">Ne kadar olsun?</span><div className="grid grid-cols-4 gap-2">{portions.map((x) => <button key={x} type="button" aria-pressed={q === x} onClick={() => setQ(x)} className={`rounded-md border-2 py-2 px-1 leading-tight ${q === x ? 'border-[var(--heading)] bg-ground' : 'border-line'}`}><span className="block font-bold">{fmtQty(x, p.unit)}</span><span className="text-mute text-[.95rem]">{money(lineTotal(price, x, p.unit))}</span></button>)}</div></div>}
    <div className="flex flex-wrap items-center gap-4"><Stepper q={q} set={setQ} min={p.min_qty} step={p.step} max={max} unit={p.unit} label={p.unit_label} />
      <div><div className="text-mute text-[.95rem]">{weighed ? 'Yaklaşık tutar' : 'Tutar'}</div><div className="font-display font-extrabold text-3xl leading-none" aria-live="polite">{money(lineTotal(price, q, p.unit))}</div></div></div>
    <button className="btn w-full !min-h-[54px] text-lg" disabled={pending || !!disabled || (p.variants.length > 0 && !v)} onClick={() => start(async () => { const r = await add(fdOf({ _m: m, product: p.id, variant: v || null, qty: q })).catch(() => ({ ok: false, message: 'Bağlantı kurulamadı.' }) as Result); toast(r.message ?? 'Eklenemedi.', !r.ok); if (r.ok) router.refresh(); })}>{disabled || (pending ? 'Ekleniyor…' : 'Sepete ekle')}</button>
    {weighed && <p className="text-mute text-[.95rem]">Ürün hazırlanırken tartılır. Kesin tutar gerçek gramaja göre belirlenir.</p>}
  </div>;
}
function Stepper({ q, set, min, step, max, unit, label, small }: { q: number; set: (n: number) => void; min: number; step: number; max: number; unit: Unit; label: string; small?: boolean }) {
  const b = `grid place-items-center ${small ? 'size-10' : 'size-12'} disabled:opacity-30`;
  return <div className="inline-flex items-center border-2 border-[var(--heading,#14264b)] rounded-md" role="group" aria-label="Miktar"><button type="button" className={b} aria-label="Azalt" disabled={q - step < min - 1e-9} onClick={() => set(r3(q - step))}><Minus size={18} /></button><span className="min-w-[4.6rem] text-center font-bold" aria-live="polite">{fmtQty(q, unit, label)}</span><button type="button" className={b} aria-label="Artır" disabled={q + step > max + 1e-9} onClick={() => set(r3(q + step))}><Plus size={18} /></button></div>;
}
export function QuickAdd({ m, id, qty, name, add, text }: { m: string; id: string; qty: number; name: string; add: Act; text: string }) {
  const [pending, start] = useTransition(), toast = useToast(), router = useRouter();
  return <button className="btn btn-sm w-full" disabled={pending} aria-label={`${name}, ${text} sepete ekle`} onClick={() => start(async () => { const r = await add(fdOf({ _m: m, product: id, qty })).catch(() => ({ ok: false }) as Result); toast(r.ok ? `${name} (${text}) sepette.` : r.message ?? 'Eklenemedi.', !r.ok); if (r.ok) router.refresh(); })}><Plus size={17} aria-hidden />{text}</button>;
}
export function CartQty({ m, line, set }: { m: string; set: Act; line: { id: string; name: string; qty: number; min: number; step: number; max: number; unit: Unit; label: string } }) {
  const [pending, start] = useTransition(), toast = useToast(), router = useRouter();
  const go = (q: number) => start(async () => { const r = await set(fdOf({ _m: m, line: line.id, qty: q })).catch(() => ({ ok: false, message: 'Bağlantı kurulamadı.' }) as Result); if (!r.ok) toast(r.message!, true); router.refresh(); });
  return <div className={`flex items-center gap-2 ${pending ? 'opacity-50' : ''}`}><Stepper small q={line.qty} set={go} min={line.min} step={line.step} max={Math.max(line.max, line.qty)} unit={line.unit} label={line.label} /><button type="button" className="size-10 grid place-items-center text-mute hover:text-red" aria-label={`${line.name} ürününü sepetten çıkar`} onClick={() => go(0)}><Trash2 size={19} /></button></div>;
}

// ── Ödeme adımı ──
interface Zone { id: string; name: string; areas: string; fee: number; min: number; left: number }
export function Checkout({ m, base, act, methods, days, zones, net, applied, subtotal, me, addresses, pays, guest, weighed, branch, iban, wa }: { m: string; base: string; act: Act; methods: ('delivery' | 'pickup')[]; days: Record<string, { day: string; slots: { id: string; start: string; end: string; left: number }[] }[]>; zones: Zone[]; net: number; discount: number; applied: { id: string; name: string; amount: number }[]; subtotal: number; me: { name: string; phone: string; email: string } | null; addresses: { id: string; title: string; line: string; note: string }[]; pays: [string, string][]; guest: boolean; weighed: boolean; branch: string; iban: string; wa: boolean }) {
  const [method, setM] = useState(methods[0]), [zone, setZ] = useState(zones.length === 1 ? zones[0].id : ''), list = days[method] ?? [], [day, setD] = useState(list[0]?.day ?? ''), [slot, setS] = useState(''), [addr, setA] = useState(addresses[0]?.line ?? ''), [pay, setPay] = useState(pays[0]?.[0] ?? '');
  const key = useMemo(() => crypto.randomUUID(), []), z = zones.find((x) => x.id === zone), fee = method === 'delivery' ? z?.fee ?? 0 : 0, total = net + fee, d = list.find((x) => x.day === day) ?? list[0], short = method === 'delivery' && z && net < z.min;
  const opt = (on: boolean) => `block border-2 rounded-md p-3 ${on ? 'border-[var(--heading)] bg-ground' : 'border-line'}`;
  if (!methods.length || methods.every((x) => !days[x]?.length)) return <p className="rounded-md bg-warn-bg px-4 py-3">Şu an uygun teslimat günü yok. Mağazayla iletişime geçebilirsiniz.</p>;
  return <ActionForm action={act} hidden={{ _m: m, key, expected: total, day: d?.day, slot }} className="grid lg:grid-cols-[1fr_360px] gap-8 items-start">
    <div className="space-y-9 min-w-0">
      <section><h2 className="mb-3">Nasıl teslim alacaksınız?</h2>
        <div className="grid sm:grid-cols-2 gap-3">{methods.map((x) => <label key={x} className={opt(method === x)}><input type="radio" name="method" value={x} checked={method === x} onChange={() => { setM(x); setS(''); setD(days[x]?.[0]?.day ?? ''); }} className="sr-only" /><b>{x === 'delivery' ? 'Adrese teslim' : 'Mağazadan alacağım'}</b><span className="block text-mute">{x === 'delivery' ? 'Seçtiğiniz gün ve saatte kapınızda' : branch}</span></label>)}</div>
        {method === 'delivery' && <div className="mt-4 space-y-4"><label className="block"><span className="lbl">Teslimat bölgeniz</span><select className="in" name="zone" required value={zone} onChange={(e) => setZ(e.target.value)}><option value="">Bölge seçin</option>{zones.map((x) => <option key={x.id} value={x.id}>{x.name}{x.areas && ` (${x.areas})`}, {x.fee ? money(x.fee) : 'ücretsiz teslimat'}</option>)}</select></label>
          {z && z.left > 0 && !short && <p className="text-mute">{money(z.left)} daha eklerseniz teslimat ücretsiz olur.</p>}{short && <p className="rounded-md bg-warn-bg px-3 py-2">{z!.name} için en düşük sipariş {money(z!.min)}. Sepetinize {money(z!.min - net)} tutarında ürün ekleyin. <a className="link" href={`${base}/urunler`}>Ürünlere dön</a></p>}
          {addresses.length > 0 && <div className="flex flex-wrap gap-2">{addresses.map((a) => <button type="button" key={a.id} className={`btn btn-sm btn-2 ${addr === a.line ? '!bg-ground' : ''}`} onClick={() => setA(a.line)}>{a.title}: {a.line.slice(0, 28)}…</button>)}</div>}
          <label className="block"><span className="lbl">Açık adres</span><textarea className="in" name="address" autoComplete="street-address" required minLength={10} value={addr} onChange={(e) => setA(e.target.value)} placeholder="Mahalle, sokak, kapı ve daire numarası" /></label><label className="block"><span className="lbl">Adres tarifi (isteğe bağlı)</span><input className="in" name="addressNote" maxLength={300} /></label><p className="text-mute text-[.95rem]">Mahalleniz listede yoksa bu adrese teslimat yapılmıyor{methods.includes('pickup') && '; siparişi mağazadan teslim alabilirsiniz'}.</p><Here />{me && <label className="flex gap-3"><input type="checkbox" className="chk" name="saveAddress" />Bu adresi hesabıma kaydet</label>}</div>}</section>
      <section><h2 className="mb-3">Gün ve saat</h2>
        <div className="flex gap-2 overflow-x-auto no-bar pb-2 -mx-4 px-4 sm:mx-0 sm:px-0" role="radiogroup" aria-label="Teslimat günü">{list.map((x) => <button type="button" role="radio" aria-checked={d?.day === x.day} key={x.day} onClick={() => { setD(x.day); setS(''); }} className={`flex-none w-[84px] rounded-md border-2 py-2 text-center leading-tight ${d?.day === x.day ? 'border-[var(--heading)] bg-[var(--heading)] text-white' : 'border-line'}`}><span className="block text-[.93rem]">{fmtDay(x.day, { weekday: 'short' })}</span><span className="block font-display font-extrabold text-2xl">{fmtDay(x.day, { day: 'numeric' })}</span><span className="block text-[.93rem]">{fmtDay(x.day, { month: 'short' })}</span></button>)}</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2" role="radiogroup" aria-label="Teslimat saati">{d?.slots.map((x) => <button type="button" role="radio" aria-checked={slot === x.id} key={x.id} onClick={() => setS(x.id)} className={opt(slot === x.id) + ' text-left'}><b>{x.start}–{x.end}</b>{x.left <= 3 && <span className="block text-mute text-[.95rem]">Son {x.left} yer</span>}</button>)}</div></section>
      <section><h2 className="mb-3">İletişim</h2>{!me && guest && <p className="text-mute mb-3">Üye olmadan devam edebilirsiniz. <a className="link" href={`${base}/hesap?sonra=/odeme`}>Hesabım var</a></p>}
        <div className="grid sm:grid-cols-2 gap-4"><label><span className="lbl">Ad soyad</span><input className="in" name="name" autoComplete="name" required defaultValue={me?.name} /></label><label><span className="lbl">Telefon</span><input className="in" name="phone" type="tel" autoComplete="tel" inputMode="tel" required defaultValue={me?.phone} placeholder="0532 123 45 67" /></label><label className="sm:col-span-2"><span className="lbl">E-posta (isteğe bağlı)</span><input className="in" name="email" type="email" autoComplete="email" defaultValue={me?.email} /><span className="hint block">Yazarsanız sipariş durumunu e-postayla da bildiririz.</span></label>{wa && <label className="sm:col-span-2 flex gap-3"><input type="checkbox" className="chk" name="wa" />Sipariş durumumu WhatsApp’tan da bildirin.</label>}<label className="sm:col-span-2"><span className="lbl">Sipariş notu (isteğe bağlı)</span><textarea className="in !min-h-[76px]" name="note" maxLength={500} /></label></div></section>
      <section><h2 className="mb-3">Ödeme</h2><div className="grid sm:grid-cols-3 gap-3">{pays.map(([k, l]) => <label key={k} className={opt(pay === k)}><input type="radio" name="pay" value={k} checked={pay === k} onChange={() => setPay(k)} className="sr-only" /><b>{l}</b></label>)}</div>{pay === 'havale' && iban && <p className="mt-3 text-mute">Hesap numarası: <b className="text-ink">{iban}</b>. Açıklamaya sipariş numaranızı yazın.</p>}</section>
    </div>
    <aside className="lg:sticky lg:top-28 rounded-lg bg-ground p-5 space-y-3"><h2>Özet</h2>
      <dl className="space-y-1.5"><Row k="Ürünler" v={money(subtotal)} />{applied.map((a) => <Row key={a.id} k={a.name} v={`−${money(a.amount)}`} />)}{method === 'delivery' && <Row k="Teslimat" v={z ? (fee ? money(fee) : 'Ücretsiz') : 'Bölge seçin'} />}<div className="flex justify-between items-end border-t-2 pt-3"><dt className="font-bold">{weighed ? 'Yaklaşık toplam' : 'Toplam'}</dt><dd className="font-display font-extrabold text-4xl leading-none">{money(total)}</dd></div></dl>
      {d && slot && <p>{fmtDay(d.day)}, {d.slots.find((x) => x.id === slot)?.start}–{d.slots.find((x) => x.id === slot)?.end}</p>}
      {weighed && <p className="text-mute text-[.95rem]">Tartılı ürünlerde kesin tutar, hazırlık sırasında belirlenir ve sipariş sayfanızda görünür.</p>}
      <label className="flex gap-3 items-start"><input type="checkbox" className="chk mt-0.5" name="consent" required /><span><a className="link" target="_blank" href={`${base}/sayfa/on-bilgilendirme`}>Ön bilgilendirme formunu</a> ve <a className="link" target="_blank" href={`${base}/sayfa/mesafeli-satis`}>mesafeli satış sözleşmesini</a> okudum, onaylıyorum.</span></label>
      <p className="text-mute text-[.95rem]">Bilgileriniz <a className="link" target="_blank" href={`${base}/sayfa/kvkk`}>aydınlatma metnine</a> göre işlenir.</p>
      <button className="btn w-full !min-h-[54px] text-lg" disabled={!slot || !!short || (method === 'delivery' && !zone)}>{!slot ? 'Önce saat seçin' : 'Siparişi ver'}</button></aside>
  </ActionForm>;
}
/** İsteğe bağlı konum: kuryenin adresi kolay bulması için. Yalnızca kişi düğmeye basınca istenir. */
function Here() { const [p, set] = useState(''), [st, setSt] = useState(''); return <div><input type="hidden" name="point" value={p} /><button type="button" className="btn btn-2 btn-sm" onClick={() => { setSt('Konum alınıyor…'); navigator.geolocation?.getCurrentPosition((g) => { set(`${g.coords.latitude.toFixed(6)}, ${g.coords.longitude.toFixed(6)}`); setSt('Konumunuz kurye için eklendi.'); }, () => setSt('Konum alınamadı. Adresiniz yeterli.'), { enableHighAccuracy: true, timeout: 10000 }); }}>{p ? 'Konumu yenile' : 'Teslimat noktası olarak konumumu ekle'}</button>{st && <span className="ml-3 text-mute">{st}</span>}</div>; }
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4"><dt className="text-mute">{k}</dt><dd>{v}</dd></div>;

/** Sayfayı belirli aralıkla tazeler; sekme görünmüyorsa beklemez, sorgu da atmaz. */
export function Live({ seconds }: { seconds: number }) { const r = useRouter(); useEffect(() => { const i = setInterval(() => { if (document.visibilityState === 'visible') r.refresh(); }, seconds * 1000); return () => clearInterval(i); }, [r, seconds]); return null; }

const b64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
/** Tarayıcı veya Android uygulaması bildirim izni. İzin verilmediyse verilmiş gibi göstermez. */
export function PushOptIn({ vapid, scope, body, text }: { vapid: string; scope: string; body: Record<string, string>; text: string }) {
  const [st, set] = useState<'bilinmiyor' | 'yok' | 'kapali' | 'acik' | 'engelli' | 'bekle'>('bilinmiyor'), toast = useToast();
  const native = () => (isNative() ? Push : null);
  useEffect(() => { (async () => {
    if (native()) { const p = await native().checkPermissions(); return set(p.receive === 'granted' && localStorage.getItem('gp-push') ? 'acik' : p.receive === 'denied' ? 'engelli' : 'kapali'); }
    if (!vapid || !('serviceWorker' in navigator) || !('PushManager' in window)) return set('yok');
    if (Notification.permission === 'denied') return set('engelli');
    const reg = await navigator.serviceWorker.getRegistration(scope); set((await reg?.pushManager.getSubscription()) && Notification.permission === 'granted' ? 'acik' : 'kapali');
  })().catch(() => set('yok')); }, [vapid, scope]);
  const save = async (kind: string, sub: object) => { const r = await fetch('/api/push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, ...sub, ...body }) }); if (!r.ok) throw new Error(); };
  const on = async () => {
    set('bekle');
    try {
      const n = native();
      if (n) { if ((await n.requestPermissions()).receive !== 'granted') return set('engelli'); const token = await new Promise<string>((ok, no) => { void n.createChannel?.({ id: 'siparis', name: 'Siparişler', importance: 5, vibration: true }).catch(() => {}); n.addListener('registration', (x: any) => ok(x.value)); n.addListener('registrationError', no); n.register(); setTimeout(no, 15000); }); await save('android', { endpoint: token }); localStorage.setItem('gp-push', '1'); }
      else { if ((await Notification.requestPermission()) !== 'granted') return set(Notification.permission === 'denied' ? 'engelli' : 'kapali'); const reg = await navigator.serviceWorker.register('/sw.js', { scope }); await navigator.serviceWorker.ready.catch(() => {}); const s = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(vapid) })).toJSON(); await save('web', { endpoint: s.endpoint, p256dh: s.keys!.p256dh, auth: s.keys!.auth }); }
      set('acik'); toast('Bildirimler açıldı.');
    } catch { set('kapali'); toast('Bildirim açılamadı. Tarayıcınızın bildirim ayarını kontrol edip yeniden deneyin.', true); }
  };
  if (st === 'bilinmiyor' || st === 'yok') return null;
  return <div className="flex flex-wrap items-center gap-3 rounded-md bg-info-bg px-4 py-3"><BellRing size={20} aria-hidden className="text-navy" /><span className="flex-1 min-w-[200px]">{st === 'acik' ? 'Bu cihazda bildirimler açık.' : st === 'engelli' ? 'Bildirimler engellenmiş. Cihazınızın veya tarayıcınızın site ayarlarından izin verebilirsiniz.' : text}</span>{(st === 'kapali' || st === 'bekle') && <button type="button" className="btn btn-sm btn-navy" disabled={st === 'bekle'} onClick={on}>Bildirimleri aç</button>}</div>;
}
export function Pwa({ scope, name }: { scope: string; name: string }) {
  const [ev, set] = useState<any>(null);
  useEffect(() => { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { scope }).catch(() => {}); const h = (e: Event) => { e.preventDefault(); set(e); }; window.addEventListener('beforeinstallprompt', h); return () => window.removeEventListener('beforeinstallprompt', h); }, [scope]);
  return ev ? <button type="button" className="btn btn-2 btn-sm" onClick={async () => { ev.prompt(); await ev.userChoice; set(null); }}>{name} uygulamasını ana ekrana ekle</button> : null;
}
/** Kampanya görüntülenmesini oturum başına bir kez sayar. */
export function Seen({ m, ids }: { m: string; ids: string[] }) {
  useEffect(() => { try { const k = 'gp-g', old: string[] = JSON.parse(sessionStorage.getItem(k) || '[]'), fresh = ids.filter((x) => !old.includes(x)); if (!fresh.length) return; sessionStorage.setItem(k, JSON.stringify([...old, ...fresh].slice(-200))); navigator.sendBeacon('/api/goruldu', JSON.stringify({ m, ids: fresh })); } catch { /* sayaç zorunlu değildir */ } }, [m, ids]);
  return null;
}
