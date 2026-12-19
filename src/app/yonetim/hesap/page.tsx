import { admin } from '@/server/web';
import { PageHead } from '@/components/ui';
import { Security } from '@/components/security';
export const metadata = { title: 'Hesap güvenliği' };
export default async function Page() { await admin(); return <><PageHead title="Hesap güvenliği" sub="Kişisel bilgileriniz, şifreniz, iki adımlı doğrulama ve açık oturumlarınız." /><Security admin /></>; }
