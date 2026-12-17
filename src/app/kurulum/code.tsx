'use client';
import { useEffect, useRef } from 'react';
import { Field, Input } from '@/components/ui';
/** Kod bağlantının # bölümünden okunur; bu bölüm sunucuya ve kayıtlara gitmez. */
export function Code() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const k = location.hash.slice(1), i = box.current?.querySelector('input'); if (k && i) { i.value = k; history.replaceState(null, '', location.pathname); } }, []);
  return <div ref={box}><Field label="Kurulum kodu" hint="Bağlantıyla geldiyseniz kendiliğinden dolar"><Input name="code" required autoComplete="off" /></Field></div>;
}
