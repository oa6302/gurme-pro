import { ActionForm } from '@/components/client';
import { courierEnter } from '../actions';
import { AuthShell } from '../shell';
export const metadata = { title: 'Kurye girişi', robots: { index: false }, referrer: 'no-referrer' };
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string }> }) { const t = (await searchParams).t ?? ''; return <AuthShell title="Kurye girişi"><p className="mb-5">Teslimat listenizi bu telefonda açmak için devam edin.</p><ActionForm action={courierEnter} hidden={{ token: t }} submit="Teslimatlarımı aç" submitClass="btn w-full !min-h-[56px] text-lg" /></AuthShell>; }
