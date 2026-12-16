import { ActionForm } from '@/components/client';
import { Field, Input } from '@/components/ui';
import { AuthShell } from '../shell';
import { reset } from '../actions';
export const metadata = { title: 'Şifre belirle', referrer: 'no-referrer' as const };
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string }> }) { const q = await searchParams; return <AuthShell title="Şifrenizi belirleyin"><ActionForm action={reset} hidden={{ token: q.t }} submit="Şifreyi kaydet" submitClass="btn w-full mt-5"><Field label="Yeni şifre" hint="En az 10 karakter"><Input type="password" name="password" autoComplete="new-password" minLength={10} required /></Field></ActionForm></AuthShell>; }
