import Link from 'next/link';
import { panel } from '@/server/web';
import { Live } from '@/components/store';
import { AutoSubmit } from '@/components/client';
import { Badge, Empty, PageHead, Status } from '@/components/ui';
import { PAYS, TABS, TYPES, listOrders, orderSummary } from '@/server/order-list';
import { fmtDay, fmtTime, money, PAY_STATUS, payName, payStatusName, parseMoney } from '@/lib/domain';
export const metadata = { title: 'Siparişlerim' };
type Q = { d?: string; ara?: string; s?: string; bas?: string; bit?: string; tur?: string; odeme?: string; kurye?: string; enaz?: string; encok?: string };
const TYPE_ICON: Record<string, string> = { delivery: 'Paket servis', pickup: 'Gel-al', masa: 'Masada' };

export default async function Page({ searchParams }: { searchParams: Promise<Q> }) {
  const c = await panel('siparis'), q = await searchParams, page = Math.max(0, Number(q.s) || 0), phone = c.perms.has('musteri');
  const amount = (v?: string) => { if (!v) return null; try { return parseMoney(v); } catch { return null; } };
  const lq = { tab: q.d ?? '', q: q.ara, from: q.bas, to: q.bit, type: q.tur, pay: q.odeme, courier: q.kurye === 'yok' ? 'yok' as const : null, min: amount(q.enaz), max: amount(q.encok), page, branchId: c.branchId, canSeePhone: phone };
  const { list, sum } = await c.tx(async (t) => ({ list: await listOrders(t, lq), sum: await orderSummary(t, { branchId: c.branchId, from: q.bas, to: q.bit }) }));
  const keep = (o: Record<string, string | undefined>) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries({ ...q, s: undefined, ...o })) if (v) u.set(k, v); const s = u.toString(); return `/panel/siparisler${s ? `?${s}` : ''}`; };
  const filtered = !!(q.bas || q.bit || q.tur || q.odeme || q.kurye || q.enaz || q.encok || q.ara);
  const cards: [string, string, number, string?][] = [['', 'Açık siparişler', sum.acik], ['yeni', 'Yeni', sum.yeni, sum.yeni ? 'warn' : undefined], ['hazirlik', 'Hazırlanıyor', sum.hazirlik], ['yolda', 'Hazır / yolda', sum.yolda], ['odeme', 'Ödeme bekleyen', sum.odeme, sum.odeme ? 'warn' : undefined], ['tamam', q.bas || q.bit ? 'Tamamlanan' : 'Bugün tamamlanan', sum.tamam], ['iptal', q.bas || q.bit ? 'İptal edilen' : 'Bugün iptal', sum.iptal]];
  const tabLink = (k: string, l: string, n?: number) => <Link key={k} href={keep({ d: k || undefined, ara: undefined })} aria-current={list.tab.key === k && !list.searching ? 'page' : undefined} className={`flex-none rounded-full px-4 py-2 font-semibold ${list.tab.key === k && !list.searching ? 'bg-navy text-white' : 'bg-white'}`}>{l}{n ? ` (${n})` : ''}</Link>;
  const exp = (fmt: string) => `/api/indir?tur=siparis-liste&b=${fmt}&${new URLSearchParams(Object.entries({ d: q.d, bas: q.bas, bit: q.bit, tur: q.tur, odeme: q.odeme, kurye: q.kurye, ara: q.ara }).filter(([, v]) => v) as [string, string][])}`;
  return <><Live seconds={30} />
    <PageHead title="Siparişlerim" sub="Gelen siparişlerinizi, hazırlık süreçlerini, teslimatları ve ödemeleri tek yerden yönetin." />
    <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2.5 mb-5">{cards.map(([k, l, n, tone]) => <Link key={l} href={keep({ d: k || undefined, ara: undefined })} className={`panel !p-3 hover:ring-2 ring-navy/30 ${list.tab.key === k && !list.searching ? 'ring-2 !ring-navy' : ''}`}><span className="block text-mute text-[.93rem] font-semibold">{l}</span><span className={`block font-display font-extrabold text-3xl ${tone === 'warn' ? 'text-red-2' : 'text-navy'}`}>{n}</span></Link>)}</div>

    <AutoSubmit className="panel !p-3 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-[2fr_repeat(5,1fr)_auto] gap-2 items-end mb-4">
      {q.d && <input type="hidden" name="d" value={q.d} />}
      <label className="col-span-2 md:col-span-4 xl:col-span-1 block"><span className="lbl">Ara</span><input className="in" name="ara" defaultValue={q.ara} placeholder={`Sipariş no, müşteri adı, ${phone ? 'telefon, ' : ''}ürün veya masa`} aria-label="Sipariş ara" /></label>
      <label className="block"><span className="lbl">Başlangıç</span><input className="in" type="date" name="bas" defaultValue={q.bas} /></label>
      <label className="block"><span className="lbl">Bitiş</span><input className="in" type="date" name="bit" defaultValue={q.bit} /></label>
      <label className="block"><span className="lbl">Sipariş türü</span><select className="in" name="tur" defaultValue={q.tur ?? ''}><option value="">Hepsi</option>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="block"><span className="lbl">Ödeme durumu</span><select className="in" name="odeme" defaultValue={q.odeme ?? ''}><option value="">Hepsi</option>{Object.entries(PAYS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label className="block"><span className="lbl">Kurye</span><select className="in" name="kurye" defaultValue={q.kurye ?? ''}><option value="">Hepsi</option><option value="yok">Kurye atanmamış{sum.kuryesiz ? ` (${sum.kuryesiz})` : ''}</option></select></label>
      <div className="flex gap-2"><button className="btn btn-2">Uygula</button>{filtered && <Link href={keep({ ara: undefined, bas: undefined, bit: undefined, tur: undefined, odeme: undefined, kurye: undefined, enaz: undefined, encok: undefined })} className="btn-text">Filtreleri temizle</Link>}</div>
    </AutoSubmit>

    <nav className="flex gap-2 scroll-x no-bar mb-2" aria-label="Sipariş durumu">{TABS.filter((t) => t.group === 'ana').map((t) => tabLink(t.key, t.label, t.key === 'yeni' ? sum.yeni : undefined))}</nav>
    <nav className="flex gap-2 scroll-x no-bar mb-4 items-center" aria-label="Ödeme ve iade"><span className="text-mute font-semibold text-[.93rem] flex-none">Ödeme ve iade:</span>{TABS.filter((t) => t.group === 'odeme').map((t) => tabLink(t.key, t.label))}</nav>
    {list.searching && <p className="mb-2 text-mute">“{q.ara}” için bütün siparişlerde arama sonuçları.</p>}

    <div className="panel !p-0">{list.rows.length ? <ul className="divide-y">{list.rows.map((o) => <li key={o.id}><Link href={`/panel/siparisler/${o.id}`} className="grid grid-cols-[1fr_auto] md:grid-cols-[90px_1.3fr_1.2fr_150px_120px] gap-x-4 gap-y-1 px-4 py-3.5 hover:bg-[#f8fafd] items-center">
      <span><b className="text-lg">#{o.order_no}</b><span className="block text-mute text-[.9rem]">{fmtTime(o.created_at)}</span></span>
      <span className="order-3 md:order-none col-span-2 md:col-span-1 min-w-0"><span className="font-semibold">{o.contact_name}</span><span className="block text-mute text-[.95rem]">{o.items} ürün, {payName(o.pay_method)} <Badge tone={PAY_STATUS[o.pay_status]?.tone}>{payStatusName(o.pay_status, o.pay_method)}</Badge>{o.pay_due_at && <> <Badge tone="amber">Kart ödemesi bekleniyor</Badge></>}{o.note && <> <Badge tone="amber">Not var</Badge></>}{o.allergy_note && <> <Badge tone="red">Alerji notu</Badge></>}</span></span>
      <span className="order-4 md:order-none col-span-2 md:col-span-1"><Badge tone="navy">{TYPE_ICON[o.method] ?? o.method}</Badge> {o.method === 'masa' ? (o.table_name ?? '') : o.method === 'pickup' ? '' : o.zone_name}<span className="block text-mute text-[.95rem]">{fmtDay(o.delivery_date, { day: 'numeric', month: 'long', weekday: 'short' })}, {o.slot_label}{o.method === 'delivery' && ['alindi', 'onaylandi', 'hazirlaniyor', 'yolda'].includes(o.status) && <>{', '}{o.courier ? `kurye: ${o.courier}` : <b className="text-[#b45309]">kurye atanmadı</b>}</>}</span></span>
      <span className="order-5 md:order-none"><Status s={o.status} method={o.method} /></span>
      <span className="text-right font-bold text-lg">{money(o.total)}</span></Link></li>)}</ul>
      : <Empty title={list.searching || filtered ? 'Bu süzgece uyan sipariş yok.' : list.tab.empty[0]} text={list.searching || filtered ? 'Arama veya süzgeçleri değiştirin ya da temizleyin.' : list.tab.empty[1]} />}</div>
    <div className="flex flex-wrap gap-2 mt-4 items-center">{page > 0 && <Link className="btn btn-2 btn-sm" href={keep({ s: String(page - 1) })}>Önceki</Link>}{list.more && <Link className="btn btn-2 btn-sm" href={keep({ s: String(page + 1) })}>Sonraki</Link>}
      <span className="flex-1" /><a className="btn btn-2 btn-sm" href={exp('csv')}>Listeyi indir (CSV)</a><a className="btn btn-2 btn-sm" href={exp('xlsx')}>Excel</a></div>
    <p className="text-mute text-[.93rem] mt-2">İndirilen listede müşteri adı, telefon ve adres yer almaz. Müşteri bilgisiyle indirmek için Raporlar bölümündeki sipariş raporunu kullanın (rapor yetkisi gerekir).</p>
  </>;
}
