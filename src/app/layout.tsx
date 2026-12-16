import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Toaster } from '@/components/client';
export const metadata: Metadata = { metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3000'), title: { default: 'GURME PRO', template: '%s, GURME PRO' }, description: 'Gurme market, şarküteri ve yöresel ürün işletmeleri için online mağaza, sipariş ve depo yönetimi.', icons: { icon: '/icon-192.png' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#14264B' };
export default function Root({ children }: { children: React.ReactNode }) { return <html lang="tr"><body><Toaster>{children}</Toaster></body></html>; }
