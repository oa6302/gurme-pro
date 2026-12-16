'use client';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/client';
import { chooseBranch } from './actions';
export function BranchForm({ m, current, branches }: { m: string; current: string; branches: [string, string][] }) {
  const r = useRouter(), toast = useToast();
  return <select aria-label="Şube seçin" className="in !w-auto !min-h-[40px] max-w-[130px] md:max-w-none" value={current} onChange={async (e) => { const fd = new FormData(); fd.set('_m', m); fd.set('branch', e.target.value); const x = await chooseBranch(fd); toast(x.message ?? '', !x.ok); r.refresh(); }}>{branches.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}
