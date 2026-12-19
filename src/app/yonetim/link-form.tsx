'use client';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ActionForm, CopyButton, type Result } from '@/components/client';
/** İşlem sonucunda tek kullanımlık şifre bağlantısı dönerse formun yerine onu gösterir. */
export function LinkForm({ action, children, submit, hidden, className, submitClass }: { action: (fd: FormData) => Promise<Result>; children?: ReactNode; submit: string; hidden?: Record<string, string>; className?: string; submitClass?: string }) {
  const [d, set] = useState<any>(null); const url = d?.link && typeof window !== 'undefined' ? location.origin + d.link : '';
  if (d) return <div className="space-y-3">{url ? <><p>Şifre belirleme bağlantısı bir saat geçerlidir ve bir kez kullanılır. İşletme sahibine iletin.</p><p className="break-all bg-ground rounded-md p-3">{url}</p><CopyButton text={url}>Bağlantıyı kopyala</CopyButton></> : <p>İşletme açıldı. Sahibi mevcut hesabıyla giriş yapabilir.</p>}{d.id && <p><Link className="link" href={`/yonetim/isletmeler/${d.id}`}>İşletmeyi aç</Link></p>}</div>;
  return <ActionForm action={action} keepOpen hidden={hidden} submit={submit} submitClass={submitClass ?? 'btn mt-4'} className={className} onDone={(r) => r.data && set(r.data)}>{children}</ActionForm>;
}
