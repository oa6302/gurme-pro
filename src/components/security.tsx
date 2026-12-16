import QR from 'qrcode';
import { newTotpSecret } from '@/server/crypto';
import { changePassword, disable2fa, enable2fa } from '@/app/giris/actions';
import { ActionForm } from './client';
import { Badge, Card, Field, Input } from './ui';
export async function Security({ email, totp }: { email: string; totp: boolean }) {
  const sec = newTotpSecret(), svg = totp ? '' : await QR.toString(`otpauth://totp/GURME%20PRO:${encodeURIComponent(email)}?secret=${sec}&issuer=GURME%20PRO`, { type: 'svg', margin: 1 });
  return <div className="grid lg:grid-cols-2 gap-6 items-start"><Card title="Şifre"><ActionForm action={changePassword} reset submit="Şifreyi değiştir" submitClass="btn mt-4" className="space-y-4"><Field label="Mevcut şifre"><Input type="password" name="old" autoComplete="current-password" required /></Field><Field label="Yeni şifre" hint="En az 10 karakter"><Input type="password" name="password" autoComplete="new-password" minLength={10} required /></Field></ActionForm></Card>
    <Card title="İki adımlı doğrulama" aside={totp ? <Badge tone="green">Açık</Badge> : <Badge tone="amber">Kapalı</Badge>}>{totp ? <ActionForm action={disable2fa} submit="Doğrulamayı kapat" submitClass="btn btn-2 mt-4"><Field label="Kapatmak için şifreniz"><Input type="password" name="password" required /></Field></ActionForm> : <ActionForm action={enable2fa} hidden={{ secret: sec }} submit="Doğrulamayı aç" submitClass="btn mt-4"><p>Google Authenticator gibi bir uygulamayla karekodu okutun, çıkan 6 haneli kodu yazın.</p><div className="w-44 my-3" role="img" aria-label="Doğrulama karekodu" dangerouslySetInnerHTML={{ __html: svg }} /><p className="text-mute text-[.95rem] mb-3">Elle girmek için: <b className="text-ink break-all">{sec}</b></p><Field label="Kod"><Input name="code" inputMode="numeric" required maxLength={7} className="max-w-[160px]" /></Field></ActionForm>}</Card></div>;
}
