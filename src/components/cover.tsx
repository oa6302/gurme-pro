'use client';
import { useRef } from 'react';
import { ActionButton, ActionForm, type Result } from './client';
import { shrink } from './photos';
/** Kategori, kampanya veya duyuru görseli: yükle, değiştir, kaldır. */
export function Cover({ action, what, id, src }: { action: (fd: FormData) => Promise<Result>; what: string; id: string; src: string | null }) { const form = useRef<HTMLDivElement>(null); return <div ref={form} className="flex flex-wrap items-center gap-2">{src && <img src={src} alt="" className="h-14 w-20 object-cover rounded-md" />}<ActionForm action={async (fd) => { const x = fd.get('file'); if (x instanceof File && x.size) fd.set('file', await shrink(x)); return action(fd); }} hidden={{ what, id }} className="inline-block"><label className="btn btn-2 btn-sm cursor-pointer">{src ? 'Görseli değiştir' : 'Görsel ekle'}<input type="file" name="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.length && e.target.form?.requestSubmit()} /></label></ActionForm>{src && <ActionButton className="btn-text" action={action} hidden={{ what, id }}>Kaldır</ActionButton>}</div>; }
