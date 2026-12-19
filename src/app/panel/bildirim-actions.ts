'use server';
import { AppError, withPlatform } from '@/server/db';
import { f, panelAct } from '@/server/web';
import { CATS } from '@/server/notify';
import { channelReady, type Channel } from '@/server/channels';

/** Okundu / okunmadı / arşiv. Yalnızca kişinin kendi bildirimleri değişir; başka personelin okuma durumu etkilenmez. */
export const noteMark = panelAct(null, (c, fd) => c.tx(async (t) => {
  const id = f.id(fd, 'id'), op = f.s(fd, 'op', 20);
  const set = op === 'okunmadi' ? 'read_at=null' : op === 'arsiv' ? 'read_at=coalesce(read_at,now()), hidden_at=now()' : op === 'geri' ? 'hidden_at=null' : 'read_at=coalesce(read_at,now())';
  const n = (await t.q(`update notifications set ${set} where user_id=$1 and ($2::uuid is null or id=$2::uuid) and ($3 or hidden_at is null) returning 1`, [c.user.id, id, op === 'geri'])).length;
  if (id && !n) throw new AppError('Bildirim bulunamadı.');
  return { message: op === 'okunmadi' ? 'Okunmadı olarak işaretlendi.' : op === 'arsiv' ? 'Arşive taşındı.' : op === 'geri' ? 'Arşivden çıkarıldı.' : id ? undefined : `${n} bildirim okundu olarak işaretlendi.` };
}), { whenSuspended: true });

/** Kişisel tercih: her kategori için e-posta ve telefon bildirimi. Zorunlu kategoriler kapatılamaz; panel bildirimi her zaman oluşur. */
export const notePrefs = panelAct(null, (c, fd) => c.tx(async (t) => {
  const kapat: Record<string, string[]> = {};
  for (const k of CATS) if (!k.zorunlu) { const off = (['email', 'push'] as const).filter((ch) => !fd.has(`${k.key}:${ch}`)); if (off.length) kapat[k.key] = off; }
  await t.q('update tenant_memberships set notify=$2 where user_id=$1', [c.user.id, JSON.stringify({ eposta: f.b(fd, 'eposta'), push: f.b(fd, 'push'), kapat })]);
  return { message: 'Bildirim tercihleriniz kaydedildi.' };
}), { whenSuspended: true });

/** Başarısız dış gönderimi yeniden kuyruğa alır. Aynı kayıt kullanılır; yeni ileti oluşmaz, mükerrer gönderim olmaz. Kanal ayarlı değilse denenmez. */
export const deliveryRetry = panelAct('ayar', async (c, fd) => {
  const id = f.id(fd, 'id'); if (!id) throw new AppError('Gönderim bulunamadı.');
  return withPlatform(async (t) => {
    const d = await t.one(`select id, channel, status, attempts from notification_deliveries where id=$1 and tenant_id=$2 for update`, [id, c.tenantId]);
    if (!d) throw new AppError('Gönderim bulunamadı.'); if (d.status !== 'hata') throw new AppError('Yalnızca başarısız gönderimler yeniden denenebilir.');
    const why = d.channel === 'whatsapp' ? '' : channelReady(d.channel as Channel); if (why) throw new AppError(`Bu kanal henüz ayarlı değil: ${why}`);
    if (d.attempts >= 8) throw new AppError('Bu gönderim çok kez denendi. Alıcı bilgisini kontrol edin.');
    await t.q(`update notification_deliveries set status='kuyrukta', error='', claimed_at=null, scheduled_at=now(), expires_at=now()+interval '6 hours' where id=$1`, [id]);
    return { message: 'Gönderim yeniden kuyruğa alındı.' };
  });
});
