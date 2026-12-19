import Link from 'next/link';
import { Check, Lock, Plug } from 'lucide-react';
import { panel } from '@/server/web';
import { BILLING, CHARGE, PERIOD } from '@/server/billing';
import { FEATURE_GROUPS, NEEDS_PROVIDER, usageOf, type Usage } from '@/server/subscription';
import { ActionForm } from '@/components/client';
import { Badge, Card, Info, Input, Note, PageHead } from '@/components/ui';
import { addonBuy, planBuy } from '../odeme-actions';
import { FEATURES, fmtDate, fmtDay, money, payName } from '@/lib/domain';
export const metadata = { title: 'Aboneliğim ve paketim' };

const ST: Record<string, [string, string, string]> = {
  trialing: ['Deneme süresi', 'navy', 'Bütün paket özellikleri açık. Deneme bitmeden paketinizi seçip ödemenizi yaparsanız kesinti olmaz.'],
  active: ['Etkin', 'green', 'Aboneliğiniz etkin, paketinizdeki bütün özellikler kullanılabilir.'],
  past_due: ['Ek süre', 'amber', 'Süreniz doldu; ek süre boyunca mağazanız ve paneliniz çalışır. Ek süre bitmeden ödeme yapın.'],
  suspended: ['Durduruldu', 'red', 'Mağazanız yeni sipariş almıyor, panel salt okunur. Verileriniz silinmedi; ödeme işlenince her şey kaldığı yerden sürer.'],
};
const USE: Record<Usage['state'], [string, string]> = { sinirsiz: ['Sınırsız', 'text-good'], normal: ['Normal kullanım', 'text-good'], yakin: ['Sınıra yaklaşıyor', 'text-[#b45309]'], dolu: ['Sınır doldu', 'text-red-2'], asim: ['Sınır aşıldı', 'text-red-2'] };
const BAR: Record<Usage['state'], string> = { sinirsiz: 'bg-good', normal: 'bg-good', yakin: 'bg-[#d97706]', dolu: 'bg-red', asim: 'bg-red' };
const lim = (n: number) => (n === -1 ? 'Sınırsız' : String(n));
const day = 864e5;

export default async function Page() {
  const c = await panel('abonelik'), x = await c.tx(async (t) => ({
    s: (await t.one('select * from subscriptions'))!, ten: (await t.one('select status, published_at, created_at from tenants'))!,
    plans: await t.q(`select p.*, (select json_object_agg(key,value) from subscription_features f where f.plan_id=p.id) as f from subscription_plans p where active order by position`),
    open: await t.q(`select * from platform_charges where status in ('bekliyor','basarisiz') order by created_at desc`), pay: await t.q('select * from subscription_payments order by paid_at desc limit 48'),
    addons: await t.q(`select a.*, m.qty, m.status as st, m.ends_at from platform_addons a left join tenant_addons m on m.addon_id=a.id where (a.active and a.price>0) or m.id is not null order by a.position`),
    use: (await t.one(`select (select count(*)::int from products where status<>'archived' and kind<>'malzeme') as urun, (select count(*)::int from tenant_memberships where active) as kullanici, (select count(*)::int from branches where active) as sube, (select coalesce(sum(bytes),0)::float8/1048576 from media) as depolama_mb`))!,
  }));
  const [st, tone, stText] = ST[c.sub.status], last = x.pay[0], bad = x.open.find((o) => o.status === 'basarisiz'), waiting = x.open.some((o) => o.status === 'bekliyor');
  const end = new Date(c.sub.current_end), left = Math.ceil((end.getTime() - Date.now()) / day), names = new Map(FEATURES.map((f) => [f.key, f]));
  const usage: [string, string, Usage, string][] = [['urun', 'Ürünler', usageOf(x.use.urun, c.ent.urun ?? -1), 'Arşivlenen ürünler ve hammaddeler sayılmaz.'], ['kullanici', 'Kullanıcılar', usageOf(x.use.kullanici, c.ent.kullanici ?? -1), 'Aktif ve davet bekleyen personel sayılır; pasif yapılanlar sayılmaz.'], ['sube', 'Şubeler', usageOf(x.use.sube, c.ent.sube ?? -1), 'Kapatılan şubeler sayılmaz.'], ['depolama_mb', 'Dosya ve depolama (MB)', usageOf(Math.round(x.use.depolama_mb), c.ent.depolama_mb ?? -1), 'Ürün fotoğrafları, belgeler ve faturalar.']];
  const over = usage.filter((u) => u[2].state === 'asim'), mine = x.plans.find((p) => p.name === c.sub.plan), myPos = mine?.position ?? 0;
  const groups = [...FEATURE_GROUPS, ['Diğer', FEATURES.map((f) => f.key).filter((k) => !FEATURE_GROUPS.some((g) => g[1].includes(k)))] as [string, string[]]].filter((g) => g[1].some((k) => names.has(k)));
  const cell = (p: any, k: string) => { const f = names.get(k)!, v = p.f?.[k] ?? 0; if (f.kind === 'limit') return <span className={v ? 'font-semibold' : 'text-mute'}>{v === -1 ? 'Sınırsız' : v || '—'}</span>; if (!v) return <span className="text-mute inline-flex items-center gap-1"><Lock size={15} aria-hidden />Bu pakette yok</span>; return NEEDS_PROVIDER[k] ? <span className="inline-flex items-center gap-1"><Plug size={15} aria-hidden className="text-[#b45309]" />Sağlayıcı bağlantısı gerekir</span> : <span className="inline-flex items-center gap-1 text-good font-semibold"><Check size={16} aria-hidden />Kullanılabilir</span>; };
  const Buy = ({ p, period, price }: { p: any; period: string; price: number }) => price ? <ActionForm action={planBuy} hidden={{ plan: p.id, period }} submit={`${PERIOD[period]}: ${money(price)}`} submitClass={`btn w-full ${period === 'year' ? 'btn-2' : ''}`} inline /> : null;
  const action = (p: any) => { const me = p.id === mine?.id, up = p.position > myPos, label = me ? (c.sub.status === 'active' ? 'Süreyi uzat' : 'Paketinizi seçin ve ödeyin') : up ? `${p.name} pakete geç` : `${p.name} pakete geç (alt paket)`;
    return p.price_month || p.price_year ? <div className="space-y-2"><p className="font-semibold">{label}</p><Buy p={p} period="month" price={p.price_month} /><Buy p={p} period="year" price={p.price_year} /></div> : <Link className="btn btn-2 w-full" href={`/panel/destek?konu=${encodeURIComponent(`${p.name} paketi hakkında`)}&kategori=abonelik`}>{p.key === 'kurumsal' ? 'Kurumsal paket için görüşün' : 'Fiyat iste'}</Link>; };
  const appSt = x.ten.status === 'pending' ? ['İnceleniyor', 'amber', 'Başvurunuz ekibimiz tarafından inceleniyor. Abonelik ödemesi başvuruyu onaylamaz ve mağazayı kendiliğinden açmaz.'] : x.ten.status === 'stopped' ? ['Durduruldu', 'red', 'Mağazanız platform yönetimi tarafından durduruldu.'] : x.ten.published_at ? ['Onaylandı, mağaza yayında', 'green', 'Başvurunuz onaylandı ve mağazanız müşterilere açık.'] : ['Onaylandı, yayın bekliyor', 'navy', 'Başvurunuz onaylandı. Mağazanızı Yayın bölümünden siz açarsınız.'];

  return <>
    <PageHead title="Aboneliğim ve paketim" sub="GURME PRO işletme hesabınızın paketini, kullanım sınırlarını ve abonelik durumunu buradan takip edebilirsiniz." />
    <p className="rounded-md bg-info-bg px-4 py-3 mb-5"><b>GURME PRO’ya ödediğiniz yazılım ücreti, müşterilerinizin sipariş ödemelerinden tamamen ayrıdır.</b> Müşterilerinizin ödemeleri Siparişler ve Finans bölümlerinde görünür; bu sayfada yalnızca abonelik ödemeleriniz yer alır.</p>

    <div className="grid lg:grid-cols-3 gap-4 items-start">
      <Card title="Abonelik durumu" className="lg:col-span-2" aside={<Badge tone={waiting ? 'amber' : tone}>{waiting && c.sub.status !== 'suspended' ? 'Ödeme bekleniyor' : st}</Badge>}>
        <p className="font-display font-extrabold text-3xl text-navy">{c.sub.plan}</p><p className="mt-1">{stText}</p>
        <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2 mt-4">
          <div><dt className="text-mute text-[.93rem]">{c.sub.status === 'trialing' ? 'Deneme başlangıcı' : 'Abonelik başlangıcı'}</dt><dd className="font-semibold">{fmtDate(x.s.started_at)}</dd></div>
          <div><dt className="text-mute text-[.93rem]">{c.sub.status === 'trialing' ? 'Deneme bitişi' : c.sub.status === 'active' ? 'Sonraki yenileme' : 'Süre bitişi'}</dt><dd className="font-semibold">{fmtDate(end)} {left > 0 ? <span className={left <= 7 ? 'text-red-2' : 'text-mute'}>({left} gün kaldı)</span> : <span className="text-red-2">(süre doldu)</span>}</dd></div>
          <div><dt className="text-mute text-[.93rem]">Ödeme dönemi</dt><dd className="font-semibold">{PERIOD[c.sub.period] ?? c.sub.period}</dd></div>
          <div><dt className="text-mute text-[.93rem]">Son ödeme</dt><dd className="font-semibold">{last ? `${money(last.amount)}, ${fmtDate(last.paid_at)}` : 'Henüz ödeme yapılmadı'}{bad && <> <Badge tone="red">Son deneme başarısız</Badge></>}</dd></div>
        </dl>
        {c.sub.status === 'trialing' && left > 0 && <p className="text-mute text-[.93rem] mt-3">Deneme bitmeden 7, 3 ve 1 gün kala size hatırlatma gönderilir. Deneme bittiğinde önce ek süre başlar; verileriniz silinmez.</p>}
        {x.s.period === 'ozel' && <p className="mt-3 rounded-md bg-info-bg px-4 py-3"><b>Özel anlaşma{x.s.custom_price ? `, ${money(x.s.custom_price)}` : ''}.</b> {x.s.custom_note}</p>}
      </Card>
      <Card title="Başvuru ve mağaza" aside={<Badge tone={appSt[1]}>{appSt[0]}</Badge>}><p>{appSt[2]}</p><Link className="btn btn-2 mt-3" href="/panel/yayin">Başvuru durumunu gör</Link><p className="text-mute text-[.93rem] mt-2">Başvuru onayı, abonelik ve mağazanın yayında olması birbirinden bağımsızdır.</p></Card>
    </div>

    {x.open.length > 0 && <Card title="Bekleyen ödemeler" className="mt-5"><ul className="divide-y">{x.open.map((o) => <li key={o.id} className="py-3 flex flex-wrap items-center gap-3"><span className="flex-1 min-w-[200px]"><b>{o.title}</b><span className="block text-mute">{o.due_on ? `Son gün ${fmtDay(o.due_on, { day: 'numeric', month: 'long', year: 'numeric' })}` : fmtDate(o.created_at)}{o.bank_note && ', havale bildirimi onay bekliyor'}</span></span><Badge tone={CHARGE[o.status].tone}>{CHARGE[o.status].name}</Badge><b className="text-lg">{money(o.amount)}</b><Link className="btn" href={`/panel/abonelik/ode/${o.id}`}>Öde</Link></li>)}</ul></Card>}

    <h2 className="!text-3xl mt-8 mb-3">Paket kullanımım</h2>
    {over.length > 0 && <div className="mb-3"><Note tone="red">{over.map((u) => u[1]).join(', ')} paketinizin sınırını aşıyor. Hiçbir kayıt silinmedi; ancak bu alanlarda yeni kayıt eklenemez. Fazla kayıtları arşivleyin, pasif yapın veya paketinizi yükseltin.</Note></div>}
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{usage.map(([k, label, u, hint]) => <section key={k} className="panel" aria-label={label}>
      <p className="text-mute font-semibold flex items-center gap-1">{label} <Info text={hint} label={`${label}: nasıl sayılır?`} /></p>
      <p className="font-display font-extrabold text-3xl text-navy mt-1">{u.used}<span className="text-mute text-xl"> / {lim(u.limit)}</span></p>
      {u.pct != null && <div className="h-2 rounded bg-line overflow-hidden mt-2" role="progressbar" aria-label={`${label} kullanımı`} aria-valuenow={u.pct} aria-valuemin={0} aria-valuemax={100}><div className={`h-full ${BAR[u.state]}`} style={{ width: `${u.pct}%` }} /></div>}
      <p className={`mt-2 font-semibold ${USE[u.state][1]}`}>{USE[u.state][0]}{u.left != null && u.state !== 'asim' && <span className="text-mute font-normal">, {u.left} kaldı</span>}</p>
      {(u.state === 'dolu' || u.state === 'asim') && <p className="text-[.93rem] mt-1">{k === 'urun' ? 'Yeni ürün eklemek için paketinizi yükseltebilirsiniz.' : 'Yeni kayıt için paketinizi yükseltebilirsiniz.'} <a href="#paketler" className="link">Paketleri incele</a></p>}
    </section>)}</div>
    <p className="text-mute text-[.93rem] mt-2">Danışmana aylık soru hakkınız: {lim(c.ent.yapay_zeka ?? 0)}. Bu hak yalnızca yapay zekâ danışmanı içindir; destek talepleri bu haktan düşülmez.</p>

    <h2 id="paketler" className="!text-3xl mt-8 mb-3 scroll-mt-20">Paketleri karşılaştır</h2>
    <div className="grid lg:grid-cols-3 gap-4">{x.plans.map((p) => { const me = p.id === mine?.id; return <Card key={p.id} className={`flex flex-col ${me ? 'ring-[3px] ring-navy' : ''}`}>
      <h3 className="!text-2xl">{p.name} {me && <Badge tone="navy">Mevcut paketiniz</Badge>}</h3><p className="text-mute min-h-[3em]">{p.description}</p>
      <p className="my-3">{p.price_month ? <><span className="font-display font-extrabold text-3xl">{money(p.price_month)}</span> / ay{p.price_year ? <span className="block text-mute">Yıllık: {money(p.price_year)}</span> : null}</> : 'Fiyat için platformla görüşün'}</p>
      <div className="flex-1 space-y-3">{groups.map(([g, keys]) => <details key={g} open={g === 'Kullanım sınırları'}><summary className="cursor-pointer font-bold text-navy">{g}</summary><ul className="mt-1.5 space-y-1.5">{keys.filter((k) => names.has(k)).map((k) => <li key={k} className="flex justify-between gap-3 text-[.97rem]"><span>{names.get(k)!.name}{NEEDS_PROVIDER[k] && (p.f?.[k] ?? 0) ? <Info text={NEEDS_PROVIDER[k]} label={`${names.get(k)!.name}: ne gerekir?`} /> : null}</span><span className="text-right shrink-0">{cell(p, k)}</span></li>)}</ul></details>)}</div>
      <div className="mt-4">{action(p)}</div></Card>; })}</div>
    <ul className="text-mute mt-3 space-y-1 text-[.95rem] list-disc pl-5"><li>Paket, ödemeniz doğrulanınca değişir; ödeme tamamlanmadan paket değişmez.</li><li>Etkin aboneliğinizde kalan günlerin değeri yeni pakete aktarılır.</li><li>Kartınızdan kendiliğinden para çekilmez; yenileme zamanı gelince size haber verilir.</li><li>Alt pakete geçerseniz sınırı aşan kayıtlarınız silinmez; yalnızca yeni kayıt eklenemez.</li></ul>

    {x.addons.length > 0 && <><h2 className="!text-3xl mt-8 mb-3">Ek hizmetler</h2><div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{x.addons.map((a) => { const on = a.st === 'aktif' && (!a.ends_at || new Date(a.ends_at) > new Date()), count = 'kullanici' in a.grants || 'depolama_mb' in a.grants || 'yapay_zeka' in a.grants; return <Card key={a.id} className="flex flex-col"><h3>{a.name}</h3><p className="text-mute flex-1 mt-1">{a.description}</p><p className="mt-3"><b className="text-xl">{a.price ? money(a.price) : ''}</b> {a.price ? BILLING[a.billing] : ''}</p>{on && <p className="mt-2 text-good font-semibold">Açık{a.qty > 1 && `, ${a.qty} adet`}{a.ends_at && `, ${fmtDate(a.ends_at)} tarihine kadar`}</p>}{a.st === 'bekliyor' && <p className="mt-2 font-semibold">Satın alındı, ekibimiz sizinle iletişime geçecek</p>}{a.st === 'tamam' && <p className="mt-2 text-good font-semibold">Tamamlandı</p>}{a.active && a.price > 0 && (!on || count) && a.st !== 'bekliyor' && <ActionForm action={addonBuy} hidden={{ addon: a.id }} className="mt-3 flex gap-2">{count && <Input type="number" name="qty" min={1} max={100} defaultValue={1} aria-label={`${a.name} adedi`} className="!w-20" />}<button className="btn btn-2">{on ? 'Daha fazla ekle' : 'Satın al'}</button></ActionForm>}</Card>; })}</div></>}

    <div className="grid xl:grid-cols-2 gap-6 mt-8 items-start">
      <Card title="Ödeme geçmişi">{x.pay.length ? <ul className="divide-y">{x.pay.map((p) => { const s = p.kind === 'iade' ? ['İade edildi', 'gray'] : ['Ödendi', 'green']; return <li key={p.id} className="py-2.5 flex justify-between gap-3"><span>{p.title || `${p.plan_name} paketi`} <Badge tone={s[1]}>{s[0]}</Badge><span className="block text-mute text-[.95rem]">{fmtDate(p.paid_at)}, {payName(p.method)}{p.invoice_no && `, fatura ${p.invoice_no}`}{`, işlem no ${p.doc_no}`}</span></span><span className="text-right"><b>{money(p.amount)}</b><Link className="link block" href={`/panel/abonelik/makbuz/${p.id}`}>Makbuz</Link></span></li>; })}</ul> : <p className="text-mute">Henüz GURME PRO aboneliğiniz için tamamlanmış bir ödeme bulunmuyor.</p>}</Card>
      <Card title="Abonelik durursa ne olur?"><ol className="space-y-3"><li><b>1. Ek süre.</b> Süre dolunca önce ek süre başlar. Mağaza çalışır, panel kullanılabilir, siparişler yönetilir; ödeme için bilgilendirilirsiniz.</li><li><b>2. Ek süre biterse.</b> Mağaza görünür kalır ama yeni sipariş almaz. Panel salt okunur olur; var olan siparişleri yönetebilir, verilerinizi <Link className="link" href="/panel/ayarlar#veriler">indirebilirsiniz</Link>.</li><li><b>3. Ödeme sonrası.</b> Ödeme doğrulanınca paket haklarınız hemen geri açılır. Başvurunuz onaylı ve mağazanız yayındaysa sipariş almaya devam eder.</li></ol><p className="mt-3 font-semibold">Hiçbir aşamada verileriniz silinmez.</p></Card>
    </div>
  </>;
}
