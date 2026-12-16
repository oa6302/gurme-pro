import Link from 'next/link';
import type { ReactNode } from 'react';
import { Art } from './Art';
import { statusName, STATUS } from '@/lib/domain';

export const Field = ({ label, hint, children, className = '' }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) => <label className={`block ${className}`}><span className="lbl">{label}</span>{children}{hint && <span className="hint block">{hint}</span>}</label>;
export const Input = (p: React.InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`in ${p.className ?? ''}`} />;
export const Select = ({ options, ...p }: React.SelectHTMLAttributes<HTMLSelectElement> & { options: [string, string][] | readonly (readonly [string, string])[] }) => <select {...p} className={`in ${p.className ?? ''}`}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
export const Check = ({ label, hint, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: string }) => <label className="flex gap-3 items-start py-1"><input type="checkbox" {...p} className="chk mt-0.5" /><span>{label}{hint && <span className="hint block !mt-0">{hint}</span>}</span></label>;
export function PageHead({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) { return <header className="flex flex-wrap items-end justify-between gap-3 mb-5"><div><h1>{title}</h1>{sub && <p className="text-mute mt-1">{sub}</p>}</div>{children && <div className="flex flex-wrap gap-2 no-print">{children}</div>}</header>; }
export const Card = ({ title, aside, children, className = '', id }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) => <section id={id} className={`panel min-w-0 ${className}`}>{title && <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3"><h2>{title}</h2>{aside}</div>}{children}</section>;
export const Stat = ({ label, value, note, tone, href }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'bad' | 'warn' | 'good'; href?: string }) => {
  const b = <><div className="text-mute text-[.95rem] leading-tight">{label}</div><div className={`font-display font-extrabold text-[clamp(1.45rem,6.6vw,2rem)] leading-none mt-1.5 break-words ${tone === 'bad' ? 'text-red' : tone === 'good' ? 'text-good' : 'text-navy'}`}>{value}</div>{note && <div className="text-mute text-[.93rem] mt-1 leading-snug">{note}</div>}</>;
  return href ? <Link href={href} className="panel !p-4 block hover:ring-2 ring-navy/25">{b}</Link> : <div className="panel !p-4">{b}</div>;
};
const TONE: Record<string, string> = { red: 'bg-bad-bg text-red-2', amber: 'bg-warn-bg text-gold-ink', navy: 'bg-info-bg text-navy', green: 'bg-good-bg text-good', gray: 'bg-ground text-mute' };
export const Badge = ({ tone = 'gray', children }: { tone?: string; children: ReactNode }) => <span className={`inline-block rounded px-2 py-0.5 text-[.92rem] font-semibold whitespace-nowrap ${TONE[tone] ?? TONE.gray}`}>{children}</span>;
export const Status = ({ s, method }: { s: string; method?: string }) => <Badge tone={STATUS[s]?.tone}>{statusName(s, method)}</Badge>;
export const Change = ({ pct, what }: { pct: number | null; what?: string }) => pct == null ? <span className="text-mute">karşılaştırılacak veri yok</span> : <span className={pct >= 0.5 ? 'text-good font-semibold' : pct <= -0.5 ? 'text-red font-semibold' : 'text-mute'}>{pct >= 0.5 ? '▲' : pct <= -0.5 ? '▼' : ''} %{Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0).replace('.', ',')} {what ?? ''}</span>;
export const Empty = ({ title, text, children }: { title: string; text?: ReactNode; children?: ReactNode }) => <div className="py-10 text-center"><p className="font-display font-extrabold text-2xl text-navy">{title}</p>{text && <p className="text-mute mt-1 max-w-[52ch] mx-auto">{text}</p>}{children && <div className="mt-4 flex justify-center gap-2 flex-wrap">{children}</div>}</div>;
export const Note = ({ tone = 'navy', children }: { tone?: 'navy' | 'amber' | 'red' | 'green'; children: ReactNode }) => <div className={`rounded-md px-4 py-3 ${TONE[tone]}`}>{children}</div>;
export const Thumb = ({ tenantId, image, art, size = 'size-12', alt = '' }: { tenantId: string; image: string | null; art: string; size?: string; alt?: string }) => image ? <img src={`/medya/${tenantId}/${image}`} alt={alt} loading="lazy" className={`${size} object-cover rounded-md flex-none bg-ground`} /> : <span className={`${size} rounded-md bg-ground grid place-items-center flex-none`}><Art name={art} className="size-[82%]" /></span>;
export const Tabs = ({ items, active }: { items: [string, string][]; active: string }) => <nav className="flex gap-1 mb-5 scroll-x no-bar border-b-2 no-print" aria-label="Bölümler">{items.map(([href, l]) => <Link key={href} href={href} aria-current={href === active ? 'page' : undefined} className={`px-3 py-2.5 whitespace-nowrap font-semibold -mb-0.5 border-b-[3px] ${href === active ? 'border-red text-navy' : 'border-transparent text-mute hover:text-navy'}`}>{l}</Link>)}</nav>;
export function Price({ value, unit, sale, className = '' }: { value: number; unit?: string; sale?: boolean; className?: string }) {
  const [a, b] = (value / 100).toFixed(2).split('.');
  return <span className={`etiket ${sale ? 'ind' : ''} ${className}`}><span className="p"><span className="sr-only">{`${a},${b} lira`}</span><span aria-hidden="true"><b>{Number(a).toLocaleString('tr-TR')}</b><sup>{b}</sup></span></span>{unit && <span className="u"><span className="sr-only">birim: </span>₺/{unit}</span>}</span>;
}
/** Küçük biçimlendirme dili: "## başlık", "- madde", boş satır = paragraf. HTML kabul etmez. */
export function Prose({ text }: { text: string }) {
  return <div className="prose-tr">{text.split(/\n{2,}/).map((b, i) => { const l = b.split('\n'), h = l[0].startsWith('## ') ? l.shift()!.slice(3) : null, list = l.length > 0 && l.every((x) => x.startsWith('- '));
    return <div key={i}>{h && <h2>{h}</h2>}{l.length > 0 && (list ? <ul>{l.map((x, j) => <li key={j}>{x.slice(2)}</li>)}</ul> : <p>{l.map((x, j) => <span key={j}>{j > 0 && <br />}{x}</span>)}</p>)}</div>; })}</div>;
}
