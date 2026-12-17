'use server';
import { clientIp, f, openStaffSession, rateLimit, run } from '@/server/web';
import { picksOf } from '@/server/sectors';
import { firstSetup } from '@/server/first-setup';
export const setup = async (fd: FormData) => run(async () => {
  await rateLimit(`kurulum:${await clientIp()}`, 10, 60);
  const r = await firstSetup({ code: f.s(fd, 'code', 100), name: f.s(fd, 'name', 100), email: f.s(fd, 'email', 150), password: String(fd.get('password') ?? ''), shop: f.s(fd, 'shop', 80), phone: f.s(fd, 'phone', 30), sectors: picksOf(fd) });
  await openStaffSession(r.userId, true); return { redirect: r.shop ? '!/panel' : '!/yonetim' };
});
