import Link from 'next/link';
import { Empty, PageHead } from './ui';
/** Pakette olmayan modül. Var olan veriler silinmez, paket yükseltilince yeniden görünür. */
export const PackLock = ({ title, text }: { title: string; text: string }) => <><PageHead title={title} /><div className="panel"><Empty title="Bu modül paketinizde yok" text={text}><Link className="btn" href="/panel/abonelik">Paketleri incele</Link></Empty></div></>;
