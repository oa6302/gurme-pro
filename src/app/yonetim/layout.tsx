import type { Metadata } from 'next';
import Link from 'next/link';
import { UtensilsCrossed, Bell, CreditCard, History, LayoutDashboard, Library, LifeBuoy, Megaphone, Plug, Settings, ShieldCheck, Smartphone, Star, Store } from 'lucide-react';
import { admin } from '@/server/web';
import { withPlatform } from '@/server/db';
import { Shell } from '@/components/panel-client';
import { ActionForm } from '@/components/client';
import { logout } from '../giris/actions';
export const metadata: Metadata = { title: { default: 'Platform yönetimi', template: '%s, Platform' }, robots: { index: false } };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const a = await admin(), n = (await withPlatform((t) => t.one(`select (select count(*)::int from tenants where status='pending') as p, (select count(*)::int from support_tickets where status='acik') as s, (select count(*)::int from app_configs where approved_at is null) as u, (select count(*)::int from review_reports where status='acik') as r`)))!, I = (href: string, label: string, X: any, k?: number) => ({ href, label, icon: <X size={20} aria-hidden />, n: k });
  return <Shell bell="/yonetim/bildirimler" feed="/api/ozet?k=platform" groups={[{ items: [I('/yonetim', 'Genel bakış', LayoutDashboard), I('/yonetim/isletmeler', 'İşletmeler', Store, n.p), I('/yonetim/destek', 'Destek', LifeBuoy, n.s), I('/yonetim/bildirimler', 'Bildirimler', Bell)] }, { title: 'Platform', items: [I('/yonetim/paketler', 'Abonelik paketleri', CreditCard), I('/yonetim/sektorler', 'İş kolları', UtensilsCrossed), I('/yonetim/kutuphane', 'Ürün kütüphanesi', Library), I('/yonetim/uygulamalar', 'Mobil uygulamalar', Smartphone, n.u), I('/yonetim/yorumlar', 'Bildirilen yorumlar', Star, n.r), I('/yonetim/entegrasyonlar', 'Bağlantılar ve kullanım', Plug), I('/yonetim/duyurular', 'Duyurular', Megaphone), I('/yonetim/kayitlar', 'İşlem kayıtları', History), I('/yonetim/ayarlar', 'Ayarlar', Settings), I('/yonetim/hesap', 'Hesap güvenliği', ShieldCheck)] }]}
    quick={[I('/yonetim', 'Bakış', LayoutDashboard), I('/yonetim/isletmeler', 'İşletme', Store, n.p), I('/yonetim/destek', 'Destek', LifeBuoy, n.s), I('/yonetim/paketler', 'Paket', CreditCard)]}
    brand={<div><p className="font-display font-extrabold text-[1.7rem] leading-none">GURME PRO</p><p className="text-gold font-semibold">Platform yönetimi</p></div>} foot={<div className="space-y-2"><b>{a.name}</b><ActionForm action={logout} submit="Çıkış yap" submitClass="underline text-[.95rem]" inline /></div>}>{!a.totp && <p className="rounded-md bg-warn-bg px-4 py-3 mb-5">Platform yönetimi tüm işletmelere erişir. Hesabınızı korumak için <Link className="link" href="/yonetim/hesap">iki adımlı doğrulamayı açın</Link>.</p>}{children}</Shell>;
}
