import { panel } from '@/server/web';
import { PageHead } from '@/components/ui';
import { Security } from '@/components/security';
export const metadata = { title: 'Hesabım' };
export default async function Page() { const c = await panel(); return <><PageHead title="Hesabım" sub={`${c.user.name}, ${c.user.email}`} /><Security email={c.user.email} totp={c.user.totp} /></>; }
