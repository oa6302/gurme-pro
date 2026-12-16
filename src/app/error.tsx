'use client';
export default function Err({ reset }: { error: Error; reset: () => void }) { return <main className="min-h-[60vh] grid place-items-center p-6 text-center"><div><h1>Sayfa açılamadı</h1><p className="text-mute mt-2 mb-5">Sorun kaydedildi. Yeniden deneyebilirsiniz.</p><button className="btn" onClick={reset}>Yeniden dene</button></div></main>; }
