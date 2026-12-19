import { panel } from '@/server/web';
import { PageHead } from '@/components/ui';
import { Security } from '@/components/security';
export const metadata = { title: 'Hesabım' };
export default async function Page() { await panel(); return <><PageHead title="Hesabım" sub="Kişisel bilgileriniz, şifreniz, iki adımlı doğrulama ve açık oturumlarınız. Bu ayarlar yalnızca sizin hesabınızı etkiler." /><Security /></>; }
