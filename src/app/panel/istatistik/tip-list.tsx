import Link from 'next/link';
import { Boxes, Clock, Coins, Link2, PauseCircle, ShoppingBasket, TrendingDown, TrendingUp } from 'lucide-react';
import type { Tip } from '@/server/analytics';
const I = { artan: TrendingUp, azalan: TrendingDown, stok: Boxes, birlikte: Link2, sepet: ShoppingBasket, saat: Clock, durgun: PauseCircle, maliyet: Coins }, T = { iyi: 'bg-good-bg text-good', uyari: 'bg-warn-bg text-gold-ink', bilgi: 'bg-info-bg text-navy' };
export const TipList = ({ tips }: { tips: Tip[] }) => <ul className="divide-y">{tips.map((t) => { const X = I[t.kind]; return <li key={t.kind + t.title} className="py-3.5 flex gap-3"><span className={`size-10 rounded-md grid place-items-center flex-none ${T[t.tone]}`}><X size={21} aria-hidden /></span><div><p className="font-bold text-[1.07rem] leading-snug">{t.title}</p><p>{t.text}</p><p className="text-mute text-[.93rem] mt-0.5">{t.basis}. <Link className="link" href={t.href}>{t.action}</Link></p></div></li>; })}</ul>;
