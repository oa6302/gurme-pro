import type { Metadata } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { BadgePercent, BarChart3, Bell, Bike, Bot, Boxes, CalendarDays, MessageCircle, MessageSquareWarning, RefreshCw, Share2, Star, Tags, Wallet, ClipboardList, CreditCard, FileText, LayoutDashboard, LifeBuoy, Palette, Package, Settings, Smartphone, Store, Truck, UserCog, Users } from 'lucide-react';
import { panel } from '@/server/web';
import { withPlatform } from '@/server/db';
import { Shell, type NavItem } from '@/components/panel-client';
import { ActionForm } from '@/components/client';
import { fmtDate } from '@/lib/domain';
import { logout } from '../giris/actions';
import { switchTenant } from './actions';
export const metadata: Metadata = { title: { default: 'Panel', template: '%s, Panel' }, robots: { index: false }, manifest: '/isletme.webmanifest', appleWebApp: { capable: true, title: 'GURME İşletme', statusBarStyle: 'black-translucent' } };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const c = await panel(), k = (p: string) => c.perms.has(p), I = (ok: boolean, href: string, label: string, Ic: any, n?: number): NavItem[] => (ok ? [{ href, label, icon: <Ic size={20} aria-hidden />, n }] : []);
  if (c.role === 'kurye') redirect('/kurye'); const dark = (await cookies()).get('gp_tema')?.value === 'koyu';
  const r = await c.tx((t) => t.one(`select (select count(*)::int from orders where status='alindi' and ($1::uuid is null or branch_id=$1::uuid)) as o, (select count(*)::int from stock_alerts where resolved_at is null) as a, (select count(*)::int from return_requests where status='yeni') as cl, (select coalesce(sum(unread),0)::int from whatsapp_conversations) as w, (select count(*)::int from social_posts where status='onay_bekliyor') as sp`, [c.branchId]));
  const others = await withPlatform((t) => t.q('select t.id, t.name from tenant_memberships m join tenants t on t.id=m.tenant_id where m.user_id=$1 and m.active and t.id<>$2', [c.user.id, c.tenantId]));
  const ann = await c.tx((t) => t.q('select id, title, body from announcements order by created_at desc limit 1'));
  const depo = k('stok') || k('satinalma') || k('depo_onay');
  const groups = [{ items: [...I(true, '/panel', 'Genel bakış', LayoutDashboard), ...I(k('siparis'), '/panel/siparisler', 'Siparişler', ClipboardList, r!.o), ...I(k('siparis'), '/panel/hazirlik', 'Hazırlık listesi', CalendarDays), ...I(k('urun'), '/panel/urunler', 'Ürünler', Package), ...I(depo, '/panel/depo', 'Depo yönetimi', Boxes, r!.a), ...I(k('rapor'), '/panel/istatistik', 'Satış ve istatistikler', BarChart3), ...I(k('danisman'), '/panel/danisman', 'Yapay zekâ danışmanı', Bot)] },
    { title: 'Satış ve teslimat', items: [...I(k('kurye_yonetim'), '/panel/kurye', 'Kurye ve dağıtım', Bike), ...I(k('siparis') && !!c.ent.tekrar_siparis, '/panel/duzenli', 'Düzenli siparişler', RefreshCw), ...I(k('kampanya'), '/panel/kampanyalar', 'Kampanyalar', BadgePercent), ...I(k('fiyat'), '/panel/fiyatlar', 'Fiyatlandırma', Tags), ...I(k('finans'), '/panel/finans', 'Gelir, gider, kasa', Wallet)] },
    { title: 'Müşteri ve tanıtım', items: [...I(k('musteri'), '/panel/musteriler', 'Müşteriler', Users), ...I(k('yorum'), '/panel/yorumlar', 'Müşteri yorumları', Star), ...I(k('talep') || k('para_iade'), '/panel/talepler', 'İade ve şikâyetler', MessageSquareWarning, r!.cl), ...I(k('iletisim'), '/panel/whatsapp', 'WhatsApp', MessageCircle, r!.w), ...I(k('sosyal'), '/panel/sosyal', 'Sosyal medya', Share2, k('sosyal_onay') ? r!.sp : 0)] },
    { title: 'Mağaza', items: [...I(k('icerik'), '/panel/icerik', 'İçerik', FileText), ...I(k('marka'), '/panel/marka', 'Marka ve tasarım', Palette), ...I(k('teslimat'), '/panel/teslimat', 'Teslimat', Truck), ...I(k('uygulama'), '/panel/uygulama', 'Mobil uygulama', Smartphone)] },
    { title: 'İşletme', items: [...I(k('sube'), '/panel/subeler', 'Şubeler', Store), ...I(k('personel'), '/panel/personel', 'Personel', UserCog), ...I(true, '/panel/bildirimler', 'Bildirimler', Bell), ...I(k('ayar'), '/panel/ayarlar', 'Ayarlar', Settings), ...I(k('abonelik'), '/panel/abonelik', 'Abonelik', CreditCard), ...I(k('destek'), '/panel/destek', 'Destek', LifeBuoy)] }];
  const quick = [...I(true, '/panel', 'Bakış', LayoutDashboard), ...I(k('siparis'), '/panel/siparisler', 'Sipariş', ClipboardList, r!.o), ...I(k('urun'), '/panel/urunler', 'Ürün', Package), ...I(depo, '/panel/depo', 'Depo', Boxes), ...I(!depo && k('rapor'), '/panel/istatistik', 'Satış', BarChart3)].slice(0, 4);
  const { status } = c.sub;
  return <Shell groups={groups} quick={quick} dark={dark} search="/panel/ara" bell="/panel/bildirimler" feed="/api/ozet?k=isletme" brand={<div className="min-w-0"><p className="font-display font-extrabold text-[1.7rem] leading-none break-words">{c.tenant.name}</p><Link className="underline text-white/80 text-[.95rem]" href={`/magaza/${c.tenant.slug}`} target="_blank">Mağazayı gör</Link></div>}
    foot={<div className="space-y-2"><Link href="/panel/hesap" className="block leading-tight hover:underline"><b>{c.user.name}</b><span className="block text-white/70 text-[.95rem]">{c.roleName}</span></Link>{others.map((o) => <ActionForm key={o.id} action={switchTenant} hidden={{ tenant: o.id }} submit={`${o.name} paneline geç`} submitClass="underline text-left text-[.95rem]" inline />)}{c.user.admin && <Link href="/yonetim" className="block underline text-[.95rem]">Platform yönetimi</Link>}<ActionForm action={logout} submit="Çıkış yap" submitClass="underline text-[.95rem]" inline /></div>}>
    {c.tenant.status === 'pending' && <p className="rounded-md bg-warn-bg px-4 py-3 mb-5">Başvurunuz inceleniyor. Bu sırada ürünlerinizi ekleyip mağazanızı hazırlayabilirsiniz; onaydan sonra mağazanız açılır.</p>}
    {c.tenant.status === 'stopped' && <p className="rounded-md bg-bad-bg text-red-2 px-4 py-3 mb-5">Mağazanız platform yönetimi tarafından durduruldu. {c.tenant.status_note} Bilgi için destek talebi açın.</p>}
    {status === 'past_due' && <p className="rounded-md bg-warn-bg px-4 py-3 mb-5">Abonelik süreniz {fmtDate(c.sub.current_end)} tarihinde doldu. Mağazanız ek süre boyunca çalışır. {k('abonelik') && <Link className="link" href="/panel/abonelik">Aboneliği gör</Link>}</p>}
    {status === 'suspended' && <p className="rounded-md bg-bad-bg text-red-2 px-4 py-3 mb-5">Aboneliğiniz durduruldu. Mağazanız yeni sipariş almıyor, panel salt okunur. Verileriniz duruyor; var olan siparişleri yönetebilir ve verilerinizi indirebilirsiniz.</p>}
    {ann.map((a) => <p key={a.id} className="rounded-md bg-info-bg px-4 py-3 mb-5 no-print"><b>{a.title}.</b> {a.body}</p>)}
    {children}</Shell>;
}
