'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
/** Ödeme kuruluşunun kendi çerçevesi. Kart bilgisi bu sayfaya hiç gelmez. */
export const PayFrame = ({ url }: { url: string }) => <iframe src={url} title="Güvenli kart ödemesi" allow="payment" className="w-full border-2 border-line rounded-lg bg-white" style={{ height: 720 }} />;
/** Ödeme kuruluşu çerçevenin içinde bizim sayfamıza dönerse tüm pencere siparişe geçer. */
export function TopOnly({ to }: { to: string }) { const r = useRouter(); useEffect(() => { if (window.top && window.top !== window.self) { try { window.top.location.href = to; } catch { /* başka kaynak: olduğu yerde kalır */ } } }, [to, r]); return null; }
