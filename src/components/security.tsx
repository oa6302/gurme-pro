import QR from 'qrcode';
import { redirect } from 'next/navigation';
import { staffSession } from '@/server/web';
import { accountView, SETUP_MINUTES, type Me } from '@/server/account';
import { fmtDate, fmtTime } from '@/lib/domain';
import { cancel2fa, changePassword, disable2fa, endOthers, endSession, logout, saveProfile, start2fa } from '@/app/giris/actions';
import { ActionButton, ActionForm } from './client';
import { EnableTotp, NewCodes, PasswordField, TotpPanel } from './security-client';
import { Badge, Card, Field, Input, Note } from './ui';

const ago = (d: Date) => { const m = Math.round((Date.now() - new Date(d).getTime()) / 60000); return m < 5 ? 'şu an' : m < 60 ? `${m} dakika önce` : m < 1440 ? `${Math.round(m / 60)} saat önce` : fmtTime(d); };

/** Panel ve yönetim için ortak Hesabım ve hesap güvenliği. Her kullanıcı yalnızca kendi hesabını görür ve yönetir. */
export async function Security({ admin = false }: { admin?: boolean }) {
  const s = (await staffSession()) as Me | null; if (!s) redirect('/giris');
  const v = await accountView(s);
  const issuer = 'GURME PRO', label = `${issuer}:${v.email}`;
  const svg = v.setup ? await QR.toString(`otpauth://totp/${encodeURIComponent(label)}?secret=${v.setup}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) : '';
  const others = v.sessions.filter((x) => !x.current).length;
  const key = v.setup?.match(/.{1,4}/g)?.join(' ');
  return <div className="grid lg:grid-cols-2 gap-6 items-start">
    <Card title="Hesap bilgilerim">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 mb-4">
        <dt className="text-mute">Giriş e-postası</dt><dd className="font-semibold break-all">{v.email}</dd>
        {v.roles.length ? <><dt className="text-mute">{v.roles.length > 1 ? 'İşletmeler' : 'İşletme'}</dt><dd>{v.roles.map((r) => <span key={r.name} className="block">{r.name} <span className="text-mute">({r.role})</span></span>)}</dd></> : null}
        {admin && <><dt className="text-mute">Hesap türü</dt><dd>Platform yöneticisi</dd></>}
        <dt className="text-mute">Hesap açılışı</dt><dd>{fmtDate(v.createdAt)}</dd>
        {v.lastLogin && <><dt className="text-mute">Son giriş</dt><dd>{fmtTime(v.lastLogin)}</dd></>}
      </dl>
      <ActionForm action={saveProfile} submit="Bilgilerimi kaydet" submitClass="btn btn-2 mt-3"><Field label="Ad soyad"><Input name="name" defaultValue={v.name} autoComplete="name" required minLength={2} maxLength={80} /></Field></ActionForm>
      <p className="text-mute text-[.93rem] mt-3">Giriş e-postanız, işletmenin müşterilere görünen iletişim e-postasından ayrıdır. Giriş e-postasını değiştirmek için destek talebi açın.</p>
    </Card>

    <Card title="Şifre ve giriş güvenliği" aside={v.pwChanged ? <span className="text-mute text-[.93rem]">Son değişiklik: {fmtDate(v.pwChanged)}</span> : undefined}>
      <ActionForm action={changePassword} reset submit="Şifreyi değiştir" submitClass="btn mt-4" className="space-y-4">
        <PasswordField label="Mevcut şifre" name="old" auto="current-password" />
        <PasswordField label="Yeni şifre" name="password" auto="new-password" meter hint="En az 10 karakter. Kolay tahmin edilen şifreler ve e-posta adınızı içeren şifreler kabul edilmez." />
        <PasswordField label="Yeni şifre (tekrar)" name="password2" auto="new-password" />
      </ActionForm>
      <p className="text-mute text-[.93rem] mt-3">Şifre değişince diğer cihazlardaki oturumlarınız kapanır.</p>
    </Card>

    <Card title="İki adımlı doğrulama" aside={v.totp ? <Badge tone="green">Açık</Badge> : v.setup ? <Badge tone="amber">Kuruluyor</Badge> : <Badge tone="gray">Kapalı</Badge>}>
      <TotpPanel>
        <p className="mb-3">Giriş yaparken şifrenize ek olarak telefonunuzdaki doğrulama uygulamasının ürettiği tek kullanımlık kodu girersiniz. Şifreniz ele geçse bile hesabınız korunur.</p>
        {v.setup ? <div className="rounded-lg bg-ground p-4">
          <p className="font-bold">{v.totp ? 'Yeni doğrulama uygulamasını kurun' : 'Kurulum'}</p>
          <ol className="list-decimal pl-5 space-y-1 mt-2 text-[.97rem]"><li>Telefonunuzda Google Authenticator, Microsoft Authenticator veya benzeri bir uygulamayı açın.</li><li>Karekodu okutun. Okutamıyorsanız aşağıdaki anahtarı elle girin.</li><li>Uygulamada görünen 6 haneli kodu yazıp doğrulayın.</li></ol>
          <div className="w-48 my-3 bg-white p-2 rounded" role="img" aria-label="Doğrulama uygulaması için karekod" dangerouslySetInnerHTML={{ __html: svg }} />
          <details><summary className="cursor-pointer font-semibold">Karekodu okutamıyorum, anahtarı göster</summary><p className="mt-2 text-[.95rem]">Hesap: <b>{label}</b><br />Anahtar (boşluksuz da yazabilirsiniz): <b className="font-mono break-all select-all">{key}</b></p></details>
          <Note tone="amber"><span className="text-[.95rem]">Bu karekod ve anahtar hesabınızın gizli bilgisidir: ekran görüntüsünü kimseyle paylaşmayın. Kurulum {SETUP_MINUTES} dakika içinde tamamlanmazsa geçersiz olur{v.totp ? '; tamamlanana kadar mevcut uygulamanız çalışmaya devam eder' : ''}.</span></Note>
          <EnableTotp><Field label="Uygulamadaki 6 haneli kod" className="mt-3"><Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required maxLength={7} className="max-w-[170px] font-mono tracking-widest" /></Field></EnableTotp>
          <ActionForm action={cancel2fa} submit="Kurulumu iptal et" submitClass="btn-text !px-0 mt-2" />
        </div> : v.totp ? <div className="space-y-4">
          <div><p className="font-semibold">Kurtarma kodları</p><p className="text-[.97rem]">{v.codes.total ? <>Kullanılmamış <b>{v.codes.left}</b> kod kaldı ({v.codes.total} koddan).</> : 'Kurtarma kodunuz yok.'} Telefonunuza ulaşamadığınızda girişte bu kodlardan birini kullanırsınız.</p>{v.codes.left <= 3 && <Note tone="amber"><span className="text-[.95rem]">Az kod kaldı. Yeni kodlar oluşturun.</span></Note>}<div className="mt-2"><NewCodes /></div></div>
          <div><p className="font-semibold">Telefonumu değiştirdim veya anahtar başkasının eline geçmiş olabilir</p><p className="text-[.97rem]">Yeni bir anahtar oluşturun. Yeni uygulamadaki kod doğrulandığında eski anahtar geçersiz olur ve diğer oturumlar kapanır.</p><ActionForm action={start2fa} submit="Yeni anahtarla yeniden kur" submitClass="btn btn-2 btn-sm mt-2" /></div>
          <details className="border-t pt-3"><summary className="cursor-pointer font-semibold">İki adımlı doğrulamayı kapat</summary>
            <ActionForm action={disable2fa} submit="Doğrulamayı kapat" submitClass="btn btn-2 mt-3" confirm="İki adımlı doğrulama kapatılınca hesabınıza yalnızca şifreyle girilebilir. Kapatılsın mı?" className="space-y-3 mt-3">
              <PasswordField label="Şifreniz" name="password" auto="current-password" />
              <Field label="Uygulamadaki kod veya bir kurtarma kodu"><Input name="code" autoComplete="one-time-code" required maxLength={14} className="max-w-[220px] font-mono" /></Field>
            </ActionForm></details>
        </div> : <div>
          {admin && <Note tone="amber"><span className="text-[.95rem]">Platform yöneticisi hesapları bütün işletmelere erişir. İki adımlı doğrulamayı açmanızı öneririz.</span></Note>}
          <ActionForm action={start2fa} submit="Kurulumu başlat" submitClass="btn mt-3" />
          <p className="text-mute text-[.93rem] mt-2">Başlatmak için şifrenizi yeniden girmeniz istenebilir. Karekod yalnızca kurulum sırasında, size gösterilir.</p>
        </div>}
      </TotpPanel>
    </Card>

    <Card title="Açık oturumlarım" aside={others ? <ActionButton action={endOthers} className="btn btn-2 btn-sm" confirm="Bu cihaz dışındaki bütün oturumlar kapatılsın mı?">Diğer cihazlardan çıkış yap</ActionButton> : undefined}>
      <ul className="divide-y">{v.sessions.map((x) => <li key={x.id} className="py-3 flex gap-3 items-start justify-between">
        <div className="min-w-0"><p className="font-semibold">{x.device}{x.current && <> <Badge tone="green">Bu cihaz</Badge></>}</p><p className="text-mute text-[.93rem]">Giriş: {fmtTime(x.createdAt)}, son etkinlik {ago(x.lastSeen)}{!x.verified && v.totp ? ', doğrulama kodu girilmedi' : ''}</p></div>
        {x.current ? <ActionButton action={logout} className="btn-text">Çıkış yap</ActionButton> : <ActionButton action={endSession} hidden={{ id: x.id }} className="btn-text" confirm={`${x.device} oturumu kapatılsın mı?`}>Oturumu kapat</ActionButton>}
      </li>)}</ul>
      <p className="text-mute text-[.93rem] mt-2">Tanımadığınız bir cihaz görürseniz oturumu kapatın ve şifrenizi değiştirin. Yeni bir cihazdan giriş yapıldığında size bildirim gelir.</p>
    </Card>
  </div>;
}
