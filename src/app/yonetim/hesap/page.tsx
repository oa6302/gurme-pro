import { admin } from '@/server/web';
import { PageHead } from '@/components/ui';
import { Security } from '@/components/security';
export const metadata = { title: 'Hesap güvenliği' };
export default async function Page() { const a = await admin(); return <><PageHead title="Hesap güvenliği" sub={`${a.name}, ${a.email}`} /><Security email={a.email} totp={a.totp} /></>; }
