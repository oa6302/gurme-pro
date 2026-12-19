import { ActionForm } from '@/components/client';
import { Field, Input } from '@/components/ui';
import { AuthShell } from '../shell';
import { logout, verify2fa } from '../actions';
export const metadata = { title: 'Doğrulama' };
export default async function Page({ searchParams }: { searchParams: Promise<{ sonra?: string }> }) { const q = await searchParams; return <AuthShell title="Doğrulama kodu" sub="Doğrulama uygulamanızdaki 6 haneli kodu yazın."><ActionForm action={verify2fa} hidden={{ sonra: q.sonra }} submit="Doğrula" submitClass="btn w-full mt-5"><Field label="Kod" hint="Telefonunuza ulaşamıyorsanız kurtarma kodlarınızdan birini yazın (ör. ABCDE-FGH23). Her kurtarma kodu bir kez çalışır."><Input name="code" autoComplete="one-time-code" required autoFocus maxLength={14} className="font-mono tracking-wider" /></Field></ActionForm><ActionForm action={logout} submit="Başka hesapla giriş yap" submitClass="btn-text !px-0 mt-3" /></AuthShell>; }
