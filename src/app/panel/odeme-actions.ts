'use server';
// Ödeme ayarları, tahsilat, iade, yayınlama ve abonelik ödemesi.
import { revalidatePath } from 'next/cache';
import { AppError } from '@/server/db';
import { clientIp, f, panelAct, rateLimit, type Ctx } from '@/server/web';
import { log, needFeature, publishStore } from '@/server/tenants';
import * as P from '@/server/payments';
import * as B from '@/server/billing';
import { withPlatform } from '@/server/db';
import { openAccount, PROVIDERS, sealKeys, tryAccount, type Provider } from '@/server/gateway';
import { secretsReady } from '@/server/crypto';
import { PAY } from '@/lib/domain';
const L = (c: Ctx, t: any, a: string, d: object = {}) => log(t, c.tenantId, { id: c.user.id, name: c.user.name }, a, d), S = { whenSuspended: true };
const site = () => process.env.APP_URL ?? 'http://localhost:3000';

// ── Yayın ──
export const storePublish = panelAct('ayar', (c, fd) => c.tx(async (t) => { const on = f.b(fd, 'on'); await publishStore(t, c.tenantId, on); await L(c, t, on ? 'magaza.yayinlandi' : 'magaza.yayindan_kalkti'); revalidatePath('/magaza', 'layout'); return { message: on ? 'Mağazanız yayında. Müşteriler sipariş verebilir.' : 'Mağazanız yayından kalktı. Var olan siparişler sürer.' }; }));

// ── Ayarlar ──
export const methodsSave = panelAct('odeme_ayar', (c, fd) => c.tx(async (t) => {
  const pays = fd.getAll('pay').map(String).filter((k) => k in PAY); if (!pays.length) throw new AppError('En az bir ödeme yöntemi seçin.'); if (pays.includes('havale') && !(await P.banks(t)).length) throw new AppError('Havaleyi açmak için önce banka hesabınızı ekleyin.'); if (pays.includes('online') && !(await P.onlineReady(t, c.ent))) throw new AppError('Online kartı açmak için önce ödeme kuruluşu hesabınızı bağlayın.');
  const raw = f.s(fd, 'vat', 5), vat = raw === '' ? null : Number(raw.replace(',', '.')); if (vat != null && (!Number.isInteger(vat) || vat < 0 || vat > 50)) throw new AppError('KDV oranını 0 ile 50 arasında tam sayı yazın.');
  await t.q('update tenant_settings set pay_methods=$1, vat_rate=$2', [JSON.stringify(Object.keys(PAY).filter((k) => pays.includes(k))), vat]); await L(c, t, 'odeme.yontemler', { acik: pays }); revalidatePath('/magaza', 'layout'); return { message: 'Ödeme yöntemleri kaydedildi.' };
}));
export const bankAdd = panelAct('odeme_ayar', (c, fd) => c.tx(async (t) => { await P.addBank(t, c.tenantId, { bank: f.s(fd, 'bank', 60), holder: f.s(fd, 'holder', 120), iban: f.s(fd, 'iban', 40) }); await L(c, t, 'odeme.banka_eklendi'); return { message: 'Banka hesabı eklendi.' }; }), { sudo: true });
export const bankRemove = panelAct('odeme_ayar', (c, fd) => c.tx(async (t) => { await t.q('delete from bank_accounts where id=$1', [f.id(fd, 'id')]); if (!(await P.banks(t)).length) await t.q(`update tenant_settings set pay_methods=pay_methods - 'havale'`); await L(c, t, 'odeme.banka_silindi'); return { message: 'Banka hesabı kaldırıldı.' }; }));
/** Anahtarlar önce kuruluşta denenir; çalışmayan hesap bağlı görünmez. */
export const accountSave = panelAct('odeme_ayar', async (c, fd) => {
  needFeature(c.ent, 'online_odeme', 'Online kart ödemesi'); if (!secretsReady()) throw new AppError('Platformun güvenlik anahtarı tanımlanmadığı için anahtarlarınız saklanamıyor. Platform yönetimine yazın.'); await rateLimit(`odeme-hesap:${c.tenantId}`, 10, 30);
  const provider = f.s(fd, 'provider') as Provider, d = PROVIDERS[provider]; if (!d) throw new AppError('Ödeme kuruluşunu seçin.'); const mode = f.s(fd, 'mode') === 'canli' ? 'canli' as const : 'test' as const, keys = Object.fromEntries(d.fields.map(([k, n]) => { const v = f.s(fd, k, 200); if (v.length < 3) throw new AppError(`${n} alanını doldurun.`); return [k, v]; }));
  const busy = await c.tx((t) => t.one(`select 1 from online_payments where status in ('bekliyor','inceleme') and created_at > now()-interval '40 minutes'`)); if (busy) throw new AppError('Şu an ödemesi süren sipariş var. Yarım saat sonra yeniden deneyin.');
  await tryAccount({ provider, mode, keys }, site());
  await c.tx(async (t) => { await t.q(`insert into payment_accounts(tenant_id,provider,mode,secret_enc,hint,status,checked_at,last_error) values ($1,$2,$3,$4,$5,'bagli',now(),'') on conflict (tenant_id) do update set provider=excluded.provider, mode=excluded.mode, secret_enc=excluded.secret_enc, hint=excluded.hint, status='bagli', checked_at=now(), last_error='', updated_at=now()`, [c.tenantId, provider, mode, sealKeys(keys), keys[d.fields[0][0]].slice(-4)]); await L(c, t, 'odeme.hesap_baglandi', { kurulus: provider, ortam: mode }); }); return { message: `${d.name} hesabınız bağlandı.` };
}, { sudo: true });
export const accountTest = panelAct('odeme_ayar', async (c) => { const r = await c.tx((t) => t.one('select * from payment_accounts')); if (!r) throw new AppError('Bağlı hesap yok.'); let err = ''; try { await tryAccount(openAccount(r as any), site()); } catch (e) { err = (e as Error).message; } await c.tx((t) => t.q('update payment_accounts set status=$1, last_error=$2, checked_at=now()', [err ? 'hata' : 'bagli', err.slice(0, 200)])); if (err) throw new AppError(err); return { message: 'Bağlantı çalışıyor.' }; });
export const accountRemove = panelAct('odeme_ayar', (c) => c.tx(async (t) => { await t.q('delete from payment_accounts'); await t.q(`update tenant_settings set pay_methods=pay_methods - 'online'`); await L(c, t, 'odeme.hesap_kaldirildi'); return { message: 'Hesap kaldırıldı, mağazada kartla ödeme kapandı.' }; }), { sudo: true });

// ── Siparişte tahsilat ve iade ──
export const payTake = panelAct('tahsilat', (c, fd) => c.tx(async (t) => { await P.collect(t, c.tenantId, f.s(fd, 'id'), c.who, { amount: f.money(fd, 'amount', 'Tutar', true), method: f.s(fd, 'method') || null, note: f.s(fd, 'note', 200) }); await L(c, t, 'odeme.alindi', { id: f.s(fd, 'id') }); return { message: 'Ödeme kaydedildi.' }; }), S);
export const payMissed = panelAct('tahsilat', (c, fd) => c.tx(async (t) => { await P.uncollected(t, c.tenantId, f.s(fd, 'id'), c.who, f.s(fd, 'note', 200)); return { message: 'Tahsil edilemedi olarak işaretlendi.' }; }), S);
export const receiptDecide = panelAct('tahsilat', (c, fd) => c.tx(async (t) => { const ok = f.s(fd, 'k') === 'onay'; await P.decideReceipt(t, c.tenantId, f.s(fd, 'receipt'), c.who, { ok, amount: ok ? f.money(fd, 'amount', 'Tutar', true) : null, reason: f.s(fd, 'reason', 300) }); await L(c, t, ok ? 'dekont.onaylandi' : 'dekont.reddedildi', { id: f.s(fd, 'receipt') }); return { message: ok ? 'Havale onaylandı.' : 'Dekont reddedildi, müşteri sipariş sayfasında görecek.' }; }), S);
export const payRefund = panelAct('para_iade', async (c, fd) => {
  const id = f.s(fd, 'id'), amount = f.money(fd, 'amount', 'İade tutarı')!, method = f.s(fd, 'method');
  if (method === 'saglayici') await P.refundOnline(c.tenantId, id, c.who, amount); else await c.tx((t) => P.refundByHand(t, c.tenantId, id, c.who, { amount, method, reference: f.s(fd, 'ref', 100) }));
  await c.tx((t) => L(c, t, 'iade.yapildi', { id, tutar: amount, yontem: method })); return { message: method === 'saglayici' ? 'İade ödeme kuruluşuna iletildi ve kaydedildi.' : 'Para iadesi kaydedildi.' };
}, { ...S, sudo: true });
export const refundSettle = panelAct('para_iade', (c, fd) => c.tx(async (t) => { const done = f.s(fd, 'k') === 'oldu'; await P.resolveRefund(t, c.tenantId, f.s(fd, 'refund'), c.who, done, f.s(fd, 'ref', 100)); await L(c, t, 'iade.sonuc', { id: f.s(fd, 'refund'), oldu: done }); return { message: done ? 'İade yapıldı olarak kaydedildi.' : 'İade yapılmadı olarak işaretlendi. Yeniden deneyebilirsiniz.' }; }), { ...S, sudo: true });
export const refundSend = panelAct('para_iade', async (c, fd) => { const r = await c.tx((t) => t.one(`select order_id from refund_records where id=$1`, [f.id(fd, 'refund')])); if (!r) throw new AppError('Bekleyen iade bulunamadı.'); await P.refundOnline(c.tenantId, r.order_id, c.who, 0, f.s(fd, 'refund')); return { message: 'İade ödeme kuruluşuna iletildi ve kaydedildi.' }; }, { ...S, sudo: true });

// ── GURME PRO aboneliği ──
const who = (c: Ctx) => ({ id: c.user.id, name: c.user.name }), pay = (id: string) => ({ redirect: `/panel/abonelik/ode/${id}` });
export const planBuy = panelAct('abonelik', async (c, fd) => pay(await withPlatform((t) => B.orderPlan(t, c.tenantId, who(c), { planId: f.s(fd, 'plan'), period: f.s(fd, 'period') }))), S);
export const addonBuy = panelAct('abonelik', async (c, fd) => pay(await withPlatform((t) => B.orderAddon(t, c.tenantId, who(c), { addonId: f.s(fd, 'addon'), qty: Number(fd.get('qty')) || 1 }))), S);
export const chargeCancel = panelAct('abonelik', async (c, fd) => { await withPlatform((t) => B.cancelCharge(t, f.s(fd, 'id'), c.tenantId, who(c))); return { message: 'Ödeme isteği iptal edildi.', redirect: '/panel/abonelik' }; }, S);
export const chargeNote = panelAct('abonelik', async (c, fd) => { await withPlatform((t) => B.bankNote(t, f.s(fd, 'id'), c.tenantId, f.s(fd, 'note', 300))); return { message: 'Bildiriminiz iletildi. Havale onaylanınca hizmetiniz açılır.' }; }, S);
export const chargePay = panelAct('abonelik', async (c, fd) => { await rateLimit(`abonelik-odeme:${c.tenantId}`, 10, 30); const st = (await c.tx((t) => t.one('select phone, address from tenant_settings')))!, r = await B.beginCharge(c.tenantId, f.s(fd, 'id'), { ip: await clientIp(), origin: site(), buyer: { name: c.user.name, email: c.user.email, phone: st.phone, address: st.address } }); return { redirect: r.pageUrl ? `!${r.pageUrl}` : `/panel/abonelik/ode/${f.s(fd, 'id')}?kart=1` }; }, S);
