import { redirect } from 'next/navigation';
/** Satın alma "Tedarik ve ödemeler" bölümüne taşındı. */
export default async function Page({ searchParams }: { searchParams: Promise<{ oneri?: string }> }) { redirect((await searchParams).oneri === '1' ? '/panel/tedarik/satinalma?yeni=1' : '/panel/tedarik/satinalma'); }
