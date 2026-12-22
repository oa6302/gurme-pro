import { Tabs } from '@/components/ui';
import type { Ctx } from '@/server/web';
import { AutoSubmit } from '@/components/client';
import { addDays, fmtDay, today, weekday } from '@/lib/domain';
export const StatTabs = ({ active, c }: { active: string; c: Ctx }) => <Tabs active={`/panel/istatistik${active}`} items={[['/panel/istatistik', 'Genel bakış'], ['/panel/istatistik/urunler', 'Ürünlerim ve kategorilerim'], ['/panel/istatistik/karlilik', 'Kazancım ve kârlılık'], ...(c.perms.has('musteri') ? [['/panel/istatistik/musteriler', 'Müşterilerim'] as [string, string]] : []), ['/panel/istatistik/tahmin', 'Gelecek satış beklentisi'], ['/panel/istatistik/rapor', 'Günlük ve haftalık raporlar']]} />;
const D = /^\d{4}-\d\d-\d\d$/;
export const PRESETS: [string, string][] = [['bugun', 'Bugün'], ['dun', 'Dün'], ['7', 'Son 7 gün'], ['30', 'Son 30 gün'], ['hafta', 'Bu hafta'], ['gecenhafta', 'Geçen hafta'], ['ay', 'Bu ay'], ['gecenay', 'Geçen ay'], ['yil', 'Bu yıl'], ['gecenyil', 'Geçen yıl']];
/** Dönem: hazır seçenek (d) veya özel tarih aralığı (bas, son). Günler İstanbul saatine göredir. Hiçbiri yoksa son "days" gün. */
export const range = (s: { bas?: string; son?: string; d?: string }, days = 30) => {
  const t = today(), ms = t.slice(0, 8) + '01', y = t.slice(0, 4), wk = addDays(t, 1 - weekday(t)), lm = addDays(ms, -1);
  const p: Record<string, [string, string]> = { bugun: [t, t], dun: [addDays(t, -1), addDays(t, -1)], '7': [addDays(t, -6), t], '30': [addDays(t, -29), t], hafta: [wk, t], gecenhafta: [addDays(wk, -7), addDays(wk, -1)], ay: [ms, t], gecenay: [lm.slice(0, 8) + '01', lm], yil: [`${y}-01-01`, t], gecenyil: [`${Number(y) - 1}-01-01`, `${Number(y) - 1}-12-31`] };
  if (s.d && p[s.d]) return { from: p[s.d][0], to: p[s.d][1], preset: s.d };
  const to = D.test(s.son ?? '') && s.son! <= t ? s.son! : t, from = D.test(s.bas ?? '') && s.bas! <= to ? s.bas! : addDays(to, 1 - days);
  return { from, to, preset: s.bas || s.son ? 'ozel' : days === 30 ? '30' : 'ozel' };
};
export const rangeText = (from: string, to: string) => from === to ? fmtDay(from, { day: 'numeric', month: 'long', year: 'numeric' }) : `${fmtDay(from, { day: 'numeric', month: 'long' })} – ${fmtDay(to, { day: 'numeric', month: 'long', year: 'numeric' })}`;
/** Hazır dönemler bağlantıdır (JavaScript gerekmez); özel aralık tarih alanlarıyla seçilir. Diğer süzgeçler (kategori, sıralama) korunur. */
export const RangeForm = ({ from, to, preset, keep = {}, keepInForm = true, cats, cat, children }: { from: string; to: string; preset?: string; keep?: Record<string, string | undefined>; keepInForm?: boolean; cats?: { id: string; name: string }[]; cat?: string; children?: React.ReactNode }) => {
  const qs = (extra: Record<string, string>) => '?' + new URLSearchParams(Object.entries({ ...keep, ...(cat ? { kategori: cat } : {}), ...extra }).filter(([, v]) => v) as [string, string][]).toString();
  return <div className="mb-5 no-print">
    {preset !== undefined && <nav className="flex gap-2 scroll-x no-bar mb-2" aria-label="Dönem">{PRESETS.map(([k, l]) => <a key={k} href={qs({ d: k })} aria-current={preset === k ? 'page' : undefined} className={`flex-none rounded-full px-3.5 py-1.5 font-semibold text-[.95rem] ${preset === k ? 'bg-navy text-white' : 'bg-white'}`}>{l}</a>)}</nav>}
    <AutoSubmit className="flex flex-wrap gap-2 items-center">{keepInForm && Object.entries(keep).map(([k, v]) => v ? <input key={k} type="hidden" name={k} value={v} /> : null)}<span className="text-mute">{preset !== undefined ? 'Özel tarih:' : 'Tarih:'}</span><input type="date" className="in !w-auto" name="bas" defaultValue={from} max={today()} aria-label="Başlangıç" /><input type="date" className="in !w-auto" name="son" defaultValue={to} max={today()} aria-label="Bitiş" />{cats && <select className="in !w-auto max-w-full" name="kategori" defaultValue={cat ?? ''} aria-label="Kategori"><option value="">Tüm kategoriler</option>{cats.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>}{children}</AutoSubmit>
    <p className="text-mute text-[.93rem] mt-2">İncelenen dönem: <b>{rangeText(from, to)}</b> (Türkiye saati)</p></div>;
};
