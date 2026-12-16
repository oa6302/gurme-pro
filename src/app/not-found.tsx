import Link from 'next/link';
export default function NotFound() { return <main className="min-h-dvh grid place-items-center p-6 text-center"><div><div className="tente fixed top-0 inset-x-0" /><h1>Bu sayfa bulunamadı</h1><p className="text-mute mt-2 mb-5">Adres değişmiş olabilir ya da bu sayfayı görme yetkiniz yoktur.</p><Link className="btn" href="/">Ana sayfaya dön</Link></div></main>; }
