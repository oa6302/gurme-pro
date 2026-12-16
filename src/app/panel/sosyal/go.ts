'use server';
import { f, panelAct } from '@/server/web';
export const openShare = panelAct('sosyal', async (_, fd) => { const [k, id] = f.s(fd, 'what').split(':'); return { redirect: `/panel/paylas?${k === 'k' ? 'kampanya' : 'urun'}=${id}` }; });
