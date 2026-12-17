import type { Metadata } from 'next';
import Link from 'next/link';
import { withPlatform } from '@/server/db';
import { ActionForm } from '@/components/client';
import { Check, Field, Input, Select } from '@/components/ui';
import { sectors } from '@/server/sectors';
import { SectorPicker } from '@/components/sector-picker';
import { apply } from '../giris/actions';
export const metadata: Metadata = { title: 'Mağaza aç' };
export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: Promise<{ paket?: string }> }) {
  const q = await searchParams, { plans, auto, list } = await withPlatform(async (t) => ({ list: await sectors(t), plans: await t.q('select key, name, trial_days from subscription_plans where active order by position'), auto: (await t.one('select auto_approve from platform_settings'))!.auto_approve }));
  return <div className="min-h-dvh bg-ground"><header className="bg-white relative"><div className="max-w-5xl mx-auto px-4 h-[68px] flex items-center justify-between"><Link href="/" className="font-display font-extrabold text-[1.9rem] text-navy">GURME PRO</Link><Link className="btn btn-2 btn-sm" href="/giris">Giriş</Link></div><div className="tente absolute inset-x-0 top-full" aria-hidden /></header>
    <main className="max-w-3xl mx-auto px-4 pt-20 pb-14"><h1>Mağazanızı açın</h1><p className="text-lg mt-2 mb-6">{auto ? 'Formu gönderdiğinizde mağazanız hemen açılır.' : 'Formu gönderdiğinizde paneliniz açılır. Başvurunuz onaylanınca mağazanız müşterilere görünür.'}</p>
      <ActionForm action={apply} submit="Mağazamı oluştur" submitClass="btn w-full !min-h-[54px] text-lg mt-6" className="panel !p-6"><SectorPicker items={list} /><h2 className="mt-8 mb-3">İşletmeniz ve siz</h2><div className="grid sm:grid-cols-2 gap-4"><Field label="İşletme adı"><Input name="name" required autoComplete="organization" /></Field><Field label="Mağaza adresi (isteğe bağlı)" hint="Boş bırakırsanız işletme adından oluşur"><Input name="slug" placeholder="isletme-adi" /></Field><Field label="Paket"><Select name="plan" defaultValue={q.paket} options={plans.map((p) => [p.key, `${p.name}, ${p.trial_days} gün deneme`] as [string, string])} /></Field><Field label="Adınız soyadınız"><Input name="owner" required autoComplete="name" /></Field><Field label="Telefon"><Input name="phone" type="tel" required autoComplete="tel" /></Field><Field label="E-posta"><Input name="email" type="email" required autoComplete="email" /></Field><Field label="Şifre" hint="En az 10 karakter"><Input name="password" type="password" required minLength={10} autoComplete="new-password" /></Field></div><input name="web_sitesi" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px]" /><div className="mt-4"><Check name="kosul" required label="Girdiğim bilgilerin doğru olduğunu ve işletme adına başvurmaya yetkili olduğumu onaylıyorum." /></div></ActionForm></main></div>;
}
