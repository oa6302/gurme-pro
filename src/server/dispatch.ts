// Bildirim motoru – gönderim tarafı. Kuyruktaki gönderimleri öncelik sırasıyla alır, sağlayıcıya iletir, sonucu kaydeder.
import { withPlatform } from './db';
import { CHANNEL_NAMES, providerFor, SendError, type Channel } from './channels';
import { alertPlatform, unsubscribeKey } from './notify';
import { sendQueued } from './whatsapp';
import { readable } from '@/lib/domain';

const BACKOFF_MIN = [1, 5, 30, 120], MAX_TRIES = BACKOFF_MIN.length + 1;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Aynı satırı iki işçi alamaz (skip locked). Yarıda kalan gönderim 10 dakika sonra yeniden kuyruğa girer. */
export async function dispatch(limit = 50, now = new Date()) {
  const rows = await withPlatform(async (t) => {
    await t.q(`update notification_deliveries set status='kuyrukta' where status='gonderiliyor' and claimed_at < $1::timestamptz - interval '10 minutes'`, [now]);
    await t.q(`update notification_deliveries set status='hata', error=case when error='' then 'Süresi içinde gönderilemedi' else error end where status='kuyrukta' and expires_at < $1`, [now]);
    return t.q(`with d as (update notification_deliveries set status='gonderiliyor', claimed_at=$2, attempts=attempts+1 where id in (select id from notification_deliveries where status='kuyrukta' and scheduled_at<=$2 order by priority, scheduled_at limit $1 for update skip locked) returning *)
      select d.*, n.link, n.audience, n.type, n.event_key, n.id as nid, n.order_id as oid, n.customer_id, n.priority as prio, te.name as store, te.slug, b.color_primary, b.color_heading, b.logo_id, s.endpoint, s.p256dh, s.auth, c.marketing_ok
      from d join notifications n on n.id=d.notification_id left join tenants te on te.id=d.tenant_id left join tenant_branding b on b.tenant_id=d.tenant_id left join push_subscriptions s on s.id=d.subscription_id left join customers c on c.id=n.customer_id order by d.priority, d.scheduled_at`, [limit, now]);
  });
  const out = { sent: 0, failed: 0, retry: 0, skipped: 0 }, app = process.env.APP_URL ?? 'http://localhost:3000';
  for (const r of rows) {
    const end = (status: string, error = '', extra: { ref?: string; provider?: string; retryMin?: number } = {}) => withPlatform((t) => t.q(`update notification_deliveries set status=$2, error=$3, provider=$4, provider_ref=$5, sent_at=case when $2='gonderildi' then now() end, scheduled_at=case when $6::int is null then scheduled_at else $7::timestamptz + make_interval(mins => $6::int) end where id=$1`, [r.id, status, error.slice(0, 400), extra.provider ?? '', extra.ref ?? '', extra.retryMin ?? null, now]));
    const ch = r.channel as Channel, p = ch === 'whatsapp' ? { name: 'whatsapp-cloud', send: () => sendQueued({ ...(r as any), type: r.marketing ? 'kampanya' : r.type, order_id: r.oid }) } : providerFor(ch);
    if (!p) { await end('atlandi', `${CHANNEL_NAMES[ch]} sağlayıcısı ayarlanmamış`); out.skipped++; continue; }
    // İzin, kuyrukta beklerken geri alınmış olabilir.
    if (r.marketing && !r.marketing_ok) { await end('atlandi', 'Pazarlama izni geri alındı'); out.skipped++; continue; }
    if (ch.endsWith('push') && !r.endpoint) { await end('atlandi', 'Cihaz kaydı silinmiş'); out.skipped++; continue; }
    const store = r.audience === 'musteri' && r.store, name = store || 'GURME PRO', url = app + (r.audience === 'musteri' ? r.link : `/bildirim/${r.nid}`);
    try {
      const ref = await p.send({ to: r.target, title: r.title, text: ch === 'email' ? `${r.body}\n\n${url}` : r.body, url, fromName: name, urgent: r.prio === 1, tag: r.event_key,
        icon: store ? `${app}/magaza/${r.slug}/icon/192` : `${app}/icon-192.png`, subscription: r.endpoint ? { endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth } : undefined,
        unsubscribe: r.marketing ? `${app}/magaza/${r.slug}/izin-iptal?m=${r.customer_id}&k=${unsubscribeKey(r.tenant_id, r.customer_id)}` : undefined,
        html: ch === 'email' ? emailHtml({ name, color: store ? r.color_primary : '#C8202F', heading: store ? r.color_heading : '#14264B', logo: store && r.logo_id ? `${app}/medya/${r.tenant_id}/${r.logo_id}` : '', title: r.title, body: r.body, url }) : '' });
      await end('gonderildi', '', { ref: ref || '', provider: p.name }); out.sent++;
    } catch (e) {
      const x = e as SendError, msg = x.message || 'Bilinmeyen hata';
      if (x.gone && r.subscription_id) await withPlatform((t) => t.q('delete from push_subscriptions where id=$1', [r.subscription_id]));
      if (x.gone || x.permanent || r.attempts >= MAX_TRIES) {
        await end('hata', msg, { provider: p.name }); out.failed++;
        // Aynı kanalda son bir saatte art arda hata, sağlayıcı kesintisi demektir: platforma saatte en fazla bir kez haber verilir.
        const bad = await withPlatform((t) => t.one(`select count(*) filter (where status='hata')::int as bad, count(*) filter (where status='gonderildi')::int as ok from notification_deliveries where channel=$1 and claimed_at > now() - interval '1 hour'`, [ch]));
        if (bad!.bad >= 5 && !bad!.ok) await alertPlatform({ type: 'kesinti', key: `kesinti:${ch}:${now.toISOString().slice(0, 13)}`, title: `${CHANNEL_NAMES[ch]} gönderimi çalışmıyor`, body: `Son bir saatte ${bad!.bad} gönderim başarısız oldu.`, link: '/yonetim/bildirimler', priority: 1 });
      } else { await end('kuyrukta', msg, { provider: p.name, retryMin: BACKOFF_MIN[r.attempts - 1] }); out.retry++; }
    }
  }
  return out;
}
function emailHtml(m: { name: string; color: string; heading: string; logo: string; title: string; body: string; url: string }) {
  return `<!doctype html><html lang="tr"><body style="margin:0;background:#f3f5f9;padding:24px 12px"><div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;background:#fff;color:#1c2436;border-top:8px solid ${m.color}"><div style="padding:24px">${m.logo ? `<img src="${m.logo}" alt="${esc(m.name)}" height="48">` : `<b style="font-size:20px;color:${m.heading}">${esc(m.name)}</b>`}<h1 style="font-size:22px;color:${m.heading};margin:20px 0 8px">${esc(m.title)}</h1><p style="font-size:16px;line-height:1.55;white-space:pre-line;margin:0 0 20px">${esc(m.body)}</p><a href="${esc(m.url)}" style="display:inline-block;background:${readable(m.color)};color:#fff;padding:12px 20px;text-decoration:none;font-weight:bold">Ayrıntıları aç</a></div></div></body></html>`;
}

// ───────── İstatistik ─────────
/** Okundu bilgisi yalnızca uygulama içi bildirimler için vardır. E-posta ve push için "görüldü" ölçülemez, gösterilmez. */
export async function notificationStats(t: import('./db').Tx, days = 30) {
  const ch = await t.q<{ channel: string; status: string; n: number }>(`select channel, status, count(*)::int as n from notification_deliveries where created_at > now() - make_interval(days => $1::int) group by 1,2`, [days]);
  const inapp = (await t.one(`select count(*)::int as total, count(read_at)::int as read, count(*) filter (where audience='musteri')::int as customer, count(*) filter (where audience='isletme')::int as business from notifications where created_at > now() - make_interval(days => $1::int)`, [days]))!;
  const errors = await t.q(`select channel, error, count(*)::int as n, max(created_at) as last from notification_deliveries where status in ('hata','atlandi') and created_at > now() - make_interval(days => $1::int) group by 1,2 order by n desc limit 10`, [days]);
  return { channels: ch, inapp, errors };
}
