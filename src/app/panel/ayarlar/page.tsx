import Link from 'next/link';
import { panel } from '@/server/web';
import { ActionButton, ActionForm, CopyButton } from '@/components/client';
import { Badge, Card, Check, Field, Input, Note, PageHead } from '@/components/ui';
import { domainAdd, domainRemove, domainVerify, settingsSave } from '../ayar-actions';
import { missing, SOCIAL } from '@/server/settings';
import { fmtTime } from '@/lib/domain';
export const metadata = { title: 'İşletme ayarları' };
const HOST: Record<string, [string, string]> = { bekliyor: ['Bağlanmayı bekliyor', 'amber'], eklendi: ['Bağlandı', 'green'], hata: ['Bağlanamadı', 'red'] };

export default async function Page() {
  const c = await panel('ayar');
  const { s, dm, last, exp } = await c.tx(async (t) => ({ s: (await t.one('select * from tenant_settings'))!, dm: await t.q('select * from tenant_domains order by created_at'),
    last: await t.one(`select actor, created_at, detail from activity_logs where action='ayar.guncellendi' order by created_at desc limit 1`), exp: await t.one(`select actor, created_at from activity_logs where action='veri.indirildi' order by created_at desc limit 1`) }));
  const l = s.legal ?? {}, miss = missing(s), host = process.env.PLATFORM_DOMAIN ? `magaza.${process.env.PLATFORM_DOMAIN}` : new URL(process.env.APP_URL ?? 'https://gurme-pro.vercel.app').host;
  const req = (k: string) => (miss.some(([m]) => m === k) ? <Badge tone="red">Yayın için gerekli</Badge> : null);
  return <>
    <PageHead title="İşletme ayarları" sub="Müşterilerinizin gördüğü iletişim bilgileri, yasal metinlerde kullanılan bilgiler, sipariş seçenekleri ve alan adınız." />
    <nav className="flex gap-2 scroll-x no-bar mb-4" aria-label="Bölümler">{[['iletisim', 'İletişim'], ['sosyal', 'Sosyal medya'], ['yasal', 'Yasal bilgiler'], ['siparis', 'Sipariş'], ['alan', 'Alan adı'], ...(c.role === 'sahip' ? [['veriler', 'Verilerim']] : [])].map(([h, l]) => <a key={h} href={`#${h}`} className="flex-none rounded-full bg-white px-4 py-2 font-semibold">{l}</a>)}</nav>
    {miss.length > 0 ? <div className="mb-4"><Note tone="amber">Mağazanızı yayına almak için şu bilgiler eksik: <b>{miss.map(([, n]) => n).join(', ')}</b>. Bu bilgiler sözleşme ve ön bilgilendirme metinlerinde de kullanılır.</Note></div> : <div className="mb-4"><Note tone="green">Yayın için gereken iletişim ve yasal bilgiler tamam.</Note></div>}
    <ActionForm action={settingsSave} submit="Ayarları kaydet" submitClass="btn !min-h-[50px] !px-8" className="space-y-6">
      <Card title="İletişim bilgileri" id="iletisim"><p className="text-mute mb-3">Mağazanızın alt kısmında, iletişim sayfasında ve sipariş bildirimlerinde görünür.</p><div className="grid sm:grid-cols-2 gap-4">
        <Field label={<>Telefon {req('phone')}</>} hint="Alan koduyla: 0414 123 45 67"><Input name="phone" type="tel" inputMode="tel" autoComplete="tel" defaultValue={s.phone} /></Field>
        <Field label="WhatsApp numarası" hint="Cep telefonu: 0532 123 45 67. Müşteri bu numaraya kendisi yazar; otomatik mesaj gönderilmez."><Input name="whatsapp" type="tel" inputMode="tel" defaultValue={s.whatsapp ? (s.whatsapp.startsWith('90') ? `0${s.whatsapp.slice(2)}` : `+${s.whatsapp}`) : ''} /></Field>
        <Field label="E-posta" hint="Müşterilere gösterilen adres"><Input name="email" type="email" autoComplete="email" defaultValue={s.email} /></Field>
        <Field label={<>Adres {req('address')}</>} hint="Mahalle, cadde, numara, ilçe ve il"><Input name="address" autoComplete="street-address" defaultValue={s.address} /></Field></div></Card>
      <Card title="Sosyal medya" id="sosyal"><p className="text-mute mb-3">Yalnızca doldurduğunuz hesaplar mağazanızda gösterilir.</p><div className="grid sm:grid-cols-2 gap-4">{SOCIAL.map(([k, , ex]) => <Field key={k} label={k} hint={ex}><Input name={`s_${k}`} inputMode="url" placeholder={`https://${ex}`} defaultValue={s.social?.[k]} /></Field>)}</div></Card>
      <Card title="Yasal bilgiler" id="yasal"><p className="text-mute mb-3">Mesafeli satış sözleşmesi, ön bilgilendirme formu ve KVKK metinlerinde kullanılır. Bu bilgileri girmeniz yasal yükümlülüklerin tamamlandığı anlamına gelmez; metinlerinizi bir uzmanla gözden geçirin.</p><div className="grid sm:grid-cols-2 gap-4">
        <Field label={<>Ticari unvan {req('unvan')}</>} hint="Vergi levhasındaki gibi"><Input name="unvan" defaultValue={l.unvan} /></Field><Field label="Vergi dairesi"><Input name="vergi_dairesi" defaultValue={l.vergi_dairesi} /></Field>
        <Field label={<>Vergi numarası veya T.C. kimlik no {req('vergi_no')}</>} hint="Şirket: 10 hane. Şahıs işletmesi: 11 hane. Rakamlar doğrulanır."><Input name="vergi_no" inputMode="numeric" defaultValue={l.vergi_no} /></Field>
        <Field label="MERSİS no" hint="Şirketler için 16 hane"><Input name="mersis" inputMode="numeric" defaultValue={l.mersis} /></Field><Field label="ETBİS kayıt no" hint="Varsa mağaza alt kısmında gösterilir"><Input name="etbis" defaultValue={l.etbis} /></Field><Field label="KEP adresi" hint="Varsa: isletme@hs01.kep.tr"><Input name="kep" type="email" defaultValue={s.kep} /></Field></div></Card>
      <Card title="Sipariş seçenekleri" id="siparis"><Check name="guest" label="Müşteriler üye olmadan sipariş verebilsin" hint="Kapalıysa müşteri sipariş vermeden önce hesap açar. Açıkken müşteri adını, telefonunu ve adresini sipariş sırasında yazar; siparişini bağlantıyla takip eder." defaultChecked={s.guest_checkout} />
        <p className="mt-3">Ödeme yöntemleri, banka hesapları ve KDV <Link className="link" href="/panel/odeme">Ödeme yöntemleri</Link>; teslimat saatleri ve bölgeler <Link className="link" href="/panel/teslimat">Teslimat</Link> sayfasındadır.</p></Card>
    </ActionForm>
    {last && <p className="text-mute text-[.93rem] mt-3">Son değişiklik: {last.actor}, {fmtTime(last.created_at)}{Array.isArray(last.detail?.alanlar) ? ` (${last.detail.alanlar.join(', ')})` : ''}. <Link className="link" href="/panel/personel/islemler?konu=Ayarlar">İşlem geçmişi</Link></p>}

    <Card title="Özel alan adı" className="mt-6" id="alan">{c.ent.alan_adi ? <>
      <p className="text-mute mb-3">Mağazanızı kendi adresinizde (ör. www.isletmeniz.com) açmak için üç adım gerekir: alan adını eklemek, alan adı firmanızda DNS kayıtlarını girmek ve doğrulamak. Doğrulama, sahipliği kanıtlar; adresin açılması için barındırma bağlantısı da tamamlanmalıdır.</p>
      {dm.map((d) => <div key={d.id} className="border rounded-lg p-4 mb-3"><div className="flex flex-wrap items-center gap-2"><b className="flex-1 break-all">{d.domain}</b>{d.verified_at ? <Badge tone="green">Sahiplik doğrulandı</Badge> : <Badge tone="amber">DNS kaydı bekleniyor</Badge>}{d.verified_at && <Badge tone={HOST[d.hosting][1]}>{HOST[d.hosting][0]}</Badge>}</div>
        {d.hosting_note && <p className="mt-2">{d.hosting_note}</p>}
        <ol className="mt-3 space-y-2 text-[.97rem]"><li><b>TXT kaydı</b>, ad: <code className="break-all">_gurmepro.{d.domain}</code> <CopyButton text={`_gurmepro.${d.domain}`}>Kopyala</CopyButton>, değer: <code className="break-all">{d.verify_token}</code> <CopyButton text={d.verify_token}>Kopyala</CopyButton></li>
          <li><b>CNAME kaydı</b>, ad: <code>{d.domain.split('.')[0] === 'www' ? 'www' : d.domain}</code>, değer: <code>cname.vercel-dns.com</code> (kök alan adı için A kaydı: <code>76.76.21.21</code>)</li></ol>
        <p className="text-mute text-[.9rem] mt-2">{d.checked_at ? `Son kontrol: ${fmtTime(d.checked_at)}.` : 'Henüz kontrol edilmedi.'} Mağazanın platform adresi ({host}) çalışmaya devam eder.</p>
        <div className="flex flex-wrap gap-2 mt-3"><ActionButton className="btn btn-2 btn-sm" action={domainVerify} hidden={{ id: d.id }}>{d.verified_at ? 'Yeniden kontrol et' : 'Kontrol et'}</ActionButton><ActionButton className="btn-text" action={domainRemove} hidden={{ id: d.id }} confirm={`${d.domain} kaldırılsın mı? Müşteriler bu adresten mağazanıza ulaşamaz.`}>Kaldır</ActionButton></div></div>)}
      {dm.length < 3 && <ActionForm action={domainAdd} reset className="flex flex-wrap gap-2 mt-2"><Input name="domain" placeholder="www.isletmeniz.com" aria-label="Alan adı" className="flex-1 min-w-[220px]" required /><button className="btn btn-2">Alan adı ekle</button></ActionForm>}
      {!dm.length && <p className="text-mute mt-2">Henüz alan adı eklemediniz. Alan adını bir alan adı firmasından (ör. kendi aldığınız firmadan) almış olmanız gerekir.</p>}
    </> : <p className="text-mute">Mağazanızı kendi alan adınızda açmak Kurumsal pakette mümkündür. <Link className="link" href="/panel/abonelik">Paketleri karşılaştır</Link></p>}</Card>
    {c.role === 'sahip' && <Card title="Verilerim" className="mt-6" id="veriler"><p className="text-mute mb-3">Ürün, sipariş, müşteri, stok ve ayarlarınızın tamamını tek dosyada (JSON) indirin. Aboneliğiniz dursa bile bu dosyayı alabilirsiniz; verileriniz abonelik nedeniyle silinmez. Dosya müşteri kişisel verileri içerir, güvenli bir yerde saklayın.</p><a className="btn btn-2" href="/api/indir?tur=hepsi">Tüm verileri indir (JSON)</a>{exp && <p className="text-mute text-[.93rem] mt-2">Son indirme: {exp.actor}, {fmtTime(exp.created_at)}.</p>}</Card>}
  </>;
}
