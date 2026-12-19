import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Bot, CalendarPlus, ChevronRight, ClipboardList, PackagePlus, PackageSearch, Percent, QrCode, Wallet } from 'lucide-react';
import { panel } from '@/server/web';
import { onboarding } from '@/server/tenants';
import { briefing, comparison, dailySeries, greeting, refresh, tips } from '@/server/analytics';
import { dayOps, everSold, RANGES, rangeOf, todos } from '@/server/dashboard';
import { Badge, Card, Change, Empty, Stat, Status } from '@/components/ui';
import { ActionButton } from '@/components/client';
import { TimeChart } from '@/components/charts';
import { extraBrief } from '@/server/advisor';
import { PushOptIn } from '@/components/store';
import { TipList } from './istatistik/tip-list';
import { orderStatus } from './actions';
import { fmtDay, money, PAY_STATUS, payStatusName, today } from '@/lib/domain';

const APP: Record<string, [string, string, string]> = {
  pending: ['Başvurunuz inceleniyor', 'amber', 'Bu sırada ürünlerinizi ekleyebilir, mağazanızı hazırlayabilirsiniz. Onay tamamlandığında size bildirim gelir; mağazanızı siz yayına alırsınız.'],
  stopped: ['Mağazanız durduruldu', 'red', 'Mağazanız platform yönetimi tarafından durduruldu. Bilgi için destek talebi açın.'],
  ready: ['Başvurunuz onaylandı', 'navy', 'Zorunlu adımlar tamamlandığında mağazanızı Yayın bölümünden açabilirsiniz.'],
  live: ['Mağazanız yayında', 'green', 'Müşterileriniz mağazanızdan sipariş verebilir.'],
};
const TYPE: Record<string, string> = { delivery: 'Paket servis', pickup: 'Gel-al', masa: 'Masada' };

export default async function Page({ searchParams }: { searchParams: Promise<{ grafik?: string }> }) {
  const c = await panel(), f = { branchId: c.branchId }, rap = c.perms.has('rapor'), sip = c.perms.has('siparis'), d = today(), g = (await searchParams).grafik ?? '30', range = RANGES[g] ? g : '30';
  if (c.role === 'mutfak_personeli') redirect('/panel/mutfak'); if (c.role === 'garson') redirect('/panel/masalar');
  const [from, to] = rangeOf(range, d);
  const x = await c.tx(async (t) => { await refresh(t, c.tenantId); return {
    ob: c.role === 'sahip' || c.role === 'yonetici' ? await onboarding(t) : null, b: rap ? await briefing(t, f) : [], day: rap ? await comparison(t, 'bugun', new Date(), f) : null, mon: rap ? await comparison(t, 'ay', new Date(), f) : null,
    s: rap ? await dailySeries(t, from, to, f) : [], sold: rap || sip ? await everSold(t, c.branchId) : false, ex: await extraBrief(t, c.perms, c.branchId), ops: await dayOps(t, c.perms, c.branchId),
    wa: c.perms.has('iletisim') ? (await t.one('select coalesce(sum(unread),0)::int as n from whatsapp_conversations'))!.n : 0, tips: rap ? (await tips(t, f)).slice(0, 3) : [],
    wait: sip ? await t.q(`select o.id, o.order_no, o.contact_name, o.status, o.method, o.delivery_date, o.slot_label, o.total, o.pay_status, o.pay_method, o.created_at, (select count(*)::int from order_items i where i.order_id=o.id) as items from orders o where o.status in ('alindi','onaylandi','hazirlaniyor','yolda') and o.pay_due_at is null and ($1::uuid is null or o.branch_id=$1::uuid) order by o.status='alindi' desc, o.delivery_date, o.slot_start limit 6`, [c.branchId]) : [],
    next: sip ? await t.q(`select delivery_date as d, count(*)::int as n from orders where status in ('alindi','onaylandi','hazirlaniyor') and delivery_date between $1 and $2 and ($3::uuid is null or branch_id=$3::uuid) group by 1 order by 1`, [d, (() => { const z = new Date(Date.parse(`${d}T12:00:00Z`) + 6 * 864e5); return z.toISOString().slice(0, 10); })(), c.branchId]) : [] }; });
  const ob = x.ob?.steps ?? [], need = ob.filter((o) => o.need), doneN = ob.filter((o) => o.done).length, nextStep = ob.find((o) => o.need && !o.done) ?? ob.find((o) => !o.done);
  const app = x.ob ? (x.ob.status === 'pending' ? APP.pending : x.ob.status === 'stopped' ? APP.stopped : x.ob.live ? APP.live : APP.ready) : null, setupDone = !!x.ob && ob.every((o) => o.done || !o.need) && x.ob.live;
  const todo = todos(x.ops), o = x.ops.o, first = c.user.name.trim().split(/\s+/)[0] ?? '';
  const quick = ([[c.perms.has('urun'), 'Ürün ekle', '/panel/urunler/yeni', PackagePlus], [sip, 'Siparişler', '/panel/siparisler', ClipboardList], [c.perms.has('stok'), 'Stok ekle', '/panel/depo/giris', PackageSearch], [c.perms.has('finans'), 'Gelir veya gider ekle', '/panel/finans', Wallet],
    [c.perms.has('kampanya'), 'Kampanya oluştur', '/panel/kampanyalar/yeni', Percent], [c.perms.has('qr') && !!c.ent.qr, 'QR kod oluştur', '/panel/qr', QrCode], [!!x.ops.masa, 'Rezervasyon ekle', '/panel/masalar/rezervasyon', CalendarPlus], [c.perms.has('danisman'), 'Danışmana sor', '/panel/danisman', Bot]] as [boolean, string, string, typeof Bot][]).filter((q) => q[0]);
  const ops = ([[!!o, 'Onay bekleyen', o?.yeni, '/panel/siparisler?d=yeni'], [!!o, 'Hazırlanan', o?.hazirlik, '/panel/siparisler?d=hazirlik'], [!!o, 'Hazır / yolda', o?.hazir, '/panel/siparisler?d=yolda'], [!!o, 'Bugün teslim', o?.bugun, c.perms.has('kurye_yonetim') ? '/panel/kurye' : '/panel/hazirlik'], [!!o, 'İleri tarihli', o?.ileri, '/panel/hazirlik'],
    [!!x.ops.pay, 'Dekont onayı', x.ops.pay?.dekont, '/panel/siparisler?d=dekont'], [!!x.ops.pay, 'İade bekleyen', x.ops.pay?.para_iade, '/panel/siparisler?d=paraiade'], [x.ops.talep != null, 'Müşteri talebi', x.ops.talep, '/panel/talepler'], [x.ops.stok != null, 'Kritik stok', x.ops.stok, '/panel/depo/stok'],
    [x.ops.kampanya != null, 'Aktif kampanya', x.ops.kampanya, '/panel/kampanyalar'], [!!x.ops.masa, 'Bekleyen rezervasyon', x.ops.masa?.bekleyen, '/panel/masalar/rezervasyon'], [c.perms.has('iletisim') && !!c.ent.whatsapp, 'Okunmamış mesaj', x.wa, '/panel/whatsapp']] as [boolean, string, number | undefined, string][]).filter((y) => y[0]);
  const salesNote = (n: number, when: string) => !x.sold ? 'Henüz satış yok' : n ? undefined : `${when} henüz satış gerçekleşmedi.`;

  return <div className="space-y-6">
    <section className="bg-navy text-white rounded-[10px] px-5 sm:px-7 py-6"><h1 className="!text-white">{greeting()}{first ? ` ${first}` : ''}</h1><p className="mt-1 text-white/85">İşletmenizin bugünkü durumunu ve yapılması gereken işlemleri buradan takip edebilirsiniz.</p>{(rap ? [...x.b, ...x.ex] : x.ex).length > 0 && <p className="mt-3 text-lg max-w-[75ch] leading-relaxed">{(rap ? [...x.b, ...x.ex] : x.ex).join(' ')}</p>}</section>
    <PushOptIn vapid={process.env.VAPID_PUBLIC_KEY ?? ''} scope="/panel/" body={{ audience: 'isletme' }} text="Yeni sipariş gelince bu cihazda haber verelim mi?" />

    {x.ob && app && !setupDone && <Card title="Mağazanızı açmaya hazırlanın" aside={<Badge tone={app[1]}>{app[0]}</Badge>}>
      <p>{app[2]}</p>
      <div className="flex items-center gap-3 mt-4"><div className="flex-1 h-2.5 rounded bg-line overflow-hidden" role="progressbar" aria-label="Kurulum ilerlemesi" aria-valuenow={doneN} aria-valuemin={0} aria-valuemax={ob.length}><div className="h-full bg-good" style={{ width: `${(doneN / Math.max(1, ob.length)) * 100}%` }} /></div><b className="font-display text-2xl text-navy">{doneN}/{ob.length}</b></div>
      <p className="text-mute text-[.95rem] mt-1">{need.filter((s) => !s.done).length ? `${need.filter((s) => !s.done).length} zorunlu adım kaldı.` : 'Zorunlu adımların hepsi tamam.'}{nextStep && <> Sıradaki: <Link className="link font-semibold" href={nextStep.href}>{nextStep.text}</Link></>}</p>
      <ul className="mt-3 divide-y">{ob.map((s) => <li key={s.key}><Link href={s.href} className="flex items-center gap-3 py-2.5 hover:bg-ground -mx-2 px-2 rounded"><span aria-hidden className={`size-6 rounded-full grid place-items-center text-[.85rem] font-bold ${s.done ? 'bg-good text-white' : s === nextStep ? 'bg-navy text-white' : 'bg-line text-mute'}`}>{s.done ? '✓' : ''}</span><span className={`flex-1 ${s.done ? 'text-mute' : ''}`}>{s.text}</span><Badge tone={s.need ? 'navy' : 'gray'}>{s.need ? 'Zorunlu' : 'İsteğe bağlı'}</Badge><Badge tone={s.done ? 'green' : 'amber'}>{s.done ? 'Tamamlandı' : 'Eksik'}</Badge><ChevronRight size={18} aria-hidden className="text-mute" /></Link></li>)}</ul>
      {x.ob.status === 'active' && !x.ob.live && <div className="flex flex-wrap gap-2 mt-3"><Link className="btn" href="/panel/yayin">Yayınlamaya geç</Link><Link className="btn btn-2" href={`/magaza/${c.tenant.slug}`} target="_blank">Mağazamı önizle</Link></div>}
    </Card>}
    {setupDone && <p className="rounded-md bg-good-bg text-good px-4 py-2.5 font-semibold">✓ Mağazanız yayında ve kurulum adımları tamam. <Link className="link" href="/panel/yayin">Yayın ayarları</Link></p>}

    {x.day && x.mon && <section aria-label="Satış özeti"><h2 className="sr-only">Satış özeti</h2><div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      <Stat label="Bugünkü satış" value={money(x.day.cur.revenue)} note={salesNote(x.day.cur.orders, 'Bugün') ?? <Change pct={x.day.prev.orders ? x.day.pct : null} what="dün aynı saate göre" />} />
      <Stat label="Bugünkü sipariş" value={x.day.cur.orders} note={!x.sold ? 'Henüz sipariş yok' : x.day.cur.orders ? undefined : 'Bugün henüz sipariş gelmedi.'} />
      <Stat label="Bu ayki satış" value={money(x.mon.cur.revenue)} note={salesNote(x.mon.cur.orders, 'Bu ay') ?? <Change pct={x.mon.prev.orders ? x.mon.pct : null} what="geçen ay aynı güne göre" />} />
      <Stat label="Ortalama sepet, bu ay" value={x.mon.cur.orders ? money(Math.round(x.mon.cur.basket)) : '–'} note={x.mon.cur.orders ? undefined : 'Ortalama sepet için henüz yeterli sipariş bulunmuyor.'} />
    </div><p className="text-mute text-[.93rem] mt-1.5">Satış tutarları iptal edilen siparişleri içermez. Tahsil edilen para Finans bölümünde ayrıca görünür.</p></section>}

    {ops.length > 0 && <nav aria-label="Günlük işletme durumu" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-px rounded-[10px] overflow-hidden bg-line">{ops.map(([, l, n, h]) => <Link key={l} href={h} className="bg-white px-4 py-3 flex items-center justify-between gap-2 hover:bg-ground min-h-[60px]"><span>{l}</span><b className={`font-display font-extrabold text-3xl ${n ? 'text-navy' : 'text-mute/60'}`}>{n ?? 0}</b></Link>)}</nav>}

    <div className="grid xl:grid-cols-[1.4fr_1fr] gap-6 items-start">
      <div className="space-y-6">
        {sip && <Card title="Bekleyen siparişler" aside={<Link className="link" href="/panel/siparisler">Tüm siparişleri gör</Link>}>{x.wait.length ? <ul className="divide-y">{x.wait.map((w) => <li key={w.id} className="py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href={`/panel/siparisler/${w.id}`} className="flex-1 min-w-[220px] hover:underline"><b>#{w.order_no}</b> {w.contact_name}<span className="block text-mute text-[.95rem]">{TYPE[w.method] ?? w.method}, {w.items} ürün, {fmtDay(w.delivery_date, { day: 'numeric', month: 'long', weekday: 'short' })} {w.slot_label}</span></Link>
          <span className="flex flex-wrap gap-1.5 items-center"><Status s={w.status} method={w.method} /><span title="Ödeme durumu"><Badge tone={PAY_STATUS[w.pay_status]?.tone}>{payStatusName(w.pay_status, w.pay_method)}</Badge></span><b className="w-24 text-right">{money(w.total)}</b></span>
          {w.status === 'alindi' && <ActionButton action={orderStatus} hidden={{ id: w.id, status: 'onaylandi' }} className="btn btn-sm">Onayla</ActionButton>}
          {w.status === 'onaylandi' && <ActionButton action={orderStatus} hidden={{ id: w.id, status: 'hazirlaniyor' }} className="btn btn-2 btn-sm">Hazırlığa al</ActionButton>}
        </li>)}</ul> : <Empty title="Henüz bekleyen sipariş yok" text="Yeni siparişleriniz geldiğinde burada görüntülenecek." />}</Card>}
        {rap && <Card title="Satışlarım" aside={<nav aria-label="Grafik aralığı" className="flex flex-wrap gap-1">{Object.entries(RANGES).map(([k, l]) => <Link key={k} href={`/panel?grafik=${k}`} scroll={false} aria-current={range === k ? 'true' : undefined} className={`rounded-full px-3 py-1 text-[.93rem] font-semibold ${range === k ? 'bg-navy text-white' : 'bg-ground'}`}>{l}</Link>)}</nav>}>
          {!x.sold ? <Empty title="Henüz satış verisi bulunmuyor." text="İlk siparişlerinizi aldığınızda satış grafiğiniz burada oluşacaktır." /> : x.s.some((p) => p.revenue > 0) ? <><TimeChart data={x.s} kind={x.s.length > 40 ? 'line' : 'bar'} name={`${RANGES[range]} günlük satış tutarı`} /><p className="text-mute text-[.93rem] mt-1">{RANGES[range]}: {x.s.reduce((a, p) => a + (p.orders ?? 0), 0)} sipariş, {money(Math.round(x.s.reduce((a, p) => a + p.revenue, 0)))} satış.</p></> : <Empty title="Bu dönemde satış gerçekleşmedi." text="Başka bir tarih aralığı seçebilirsiniz." />}
        </Card>}
      </div>
      <div className="space-y-6">
        {quick.length > 0 && <Card title="Hızlı işlemler"><div className="grid grid-cols-2 gap-2">{quick.map(([, l, h, I]) => <Link key={l} href={h} className="flex items-center gap-2 rounded-md border px-3 py-3 font-semibold hover:bg-ground min-h-[52px]"><I size={20} aria-hidden className="text-navy shrink-0" />{l}</Link>)}</div></Card>}
        <Card title="Bugün yapılacaklar">{todo.length ? <ul className="divide-y">{todo.map((t) => <li key={t.text}><Link href={t.href} className="flex items-center gap-3 py-2.5 hover:underline"><b className={`min-w-8 text-center rounded px-1.5 ${t.urgent ? 'bg-bad-bg text-red-2' : 'bg-ground text-navy'}`}>{t.n}</b><span className="flex-1">{t.text}</span><ChevronRight size={18} aria-hidden className="text-mute" /></Link></li>)}</ul> : <p className="text-mute">Şu an bekleyen bir işiniz yok.</p>}</Card>
        {x.next.length > 0 && <Card title="Önümüzdeki teslimatlar"><ul className="divide-y">{x.next.map((n) => <li key={n.d}><Link href={`/panel/hazirlik?gun=${n.d}`} className="flex justify-between py-2.5 hover:underline"><span>{n.d === d ? 'Bugün' : fmtDay(n.d)}</span><b>{n.n} sipariş</b></Link></li>)}</ul></Card>}
        {x.tips.length > 0 && <Card title="İşletmeniz için öneriler" aside={<Link className="link" href="/panel/istatistik#oneriler">Tümü</Link>}><TipList tips={x.tips} /><p className="text-mute text-[.93rem] mt-2">Öneriler gerçek satış ve stok kayıtlarınızdan hesaplanır; kesin sonuç değildir.</p></Card>}
      </div>
    </div>
  </div>;
}
