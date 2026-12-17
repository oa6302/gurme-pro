import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ActionForm } from '@/components/client';
import { withPlatform } from '@/server/db';
import { sectors } from '@/server/sectors';
import { SectorPicker } from '@/components/sector-picker';
import { Field, Input } from '@/components/ui';
import { setupOpen } from '@/server/first-setup';
import { AuthShell } from '../giris/shell';
import { setup } from './actions';
import { Code } from './code';
export const metadata: Metadata = { title: 'İlk kurulum', robots: { index: false }, referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';
export default async function Page() {
  if (!(await setupOpen())) notFound();
  return <AuthShell title="Sitenizi kurun" sub="Yönetici hesabınız ve mağazanız birlikte açılır"><ActionForm action={setup} submit="Kur ve panele geç" submitClass="btn w-full mt-5" className="space-y-4">
    <p className="rounded-md bg-info-bg px-4 py-3"><b>Mağazanızı daha önce açtıysanız</b> aynı e-posta ve aynı şifreyi yazın. Yeni mağaza açılmaz, bekleyen mağazanız onaylanır.</p>
    <Field label="Adınız soyadınız"><Input name="name" required autoComplete="name" /></Field>
    <Field label="E-posta"><Input type="email" name="email" required autoComplete="username" /></Field>
    <Field label="Şifre" hint="Kendiniz belirleyin, en az 10 karakter"><Input type="password" name="password" required minLength={10} autoComplete="new-password" /></Field>
    <Field label="İşletme adı" hint="Müşterinin göreceği mağaza adı"><Input name="shop" required minLength={2} autoComplete="organization" /></Field>
    <Field label="Telefon"><Input type="tel" name="phone" autoComplete="tel" /></Field>
    <SectorPicker items={await withPlatform((t) => sectors(t))} />
    <Code /></ActionForm></AuthShell>;
}
