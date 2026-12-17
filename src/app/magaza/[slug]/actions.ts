'use server';
import { after } from 'next/server';
import { AppError, isUuid, withTenant } from '@/server/db';
import { setTable, tableOf, branchOf, clientIp, customer, ensureCartToken, f, rateLimit, setBranchCookie, setCustomerCookie, setTrack, storeAct, trackOf, cartToken, run } from '@/server/web';
import { addToCart, customerCancel, ensureCart, placeOrder, quote, readCart, reorder, reschedule, stockClash } from '@/server/orders';
import { anonymizeCustomer, loginCustomer, registerCustomer } from '@/server/customers';
import { CUST_PREFS, startReset, setMarketing, unsubscribeValid } from '@/server/notify';
import { sha, hashPassword, assertPassword } from '@/server/crypto';
import { saveImage } from '@/server/media';
import { beginOnline, checkOnline, sendReceipt } from '@/server/payments';
import { saveReviews } from '@/server/reviews';
import { customerMessage, openClaim } from '@/server/claims';
import { approve as approveRecurring, saveRecurring, setRecurring } from '@/server/recurring';
import { openShared } from '@/server/whatsapp';
import { trackEvent } from '@/server/social';
import { parsePoint } from '@/lib/route';
import { entitlements } from '@/server/tenants';
import { resolveStore } from '@/server/tenants';
import { qtyValid } from '@/lib/domain';

const tx = withTenant;
export const addItem = storeAct(async (s, fd) => {
  const tk = await ensureCartToken(s), b = await branchOf(s);
  await tx(s.id, async (t) => addToCart(t, s.id, await ensureCart(t, s.id, tk, b.id), { productId: f.s(fd, 'product'), variantId: f.id(fd, 'variant'), qty: Number(fd.get('qty')), options: fd.has('options') ? f.json<string[]>(fd, 'options').filter(isUuid).slice(0, 60) : undefined, note: f.s(fd, 'note', 200) }));
  const k = await trackOf(s); if (k) await tx(s.id, (t) => trackEvent(t, s.id, k, 'sepet'));
  return { message: 'Sepete eklendi.' };
});
export const setQty = storeAct(async (s, fd) => {
  const tk = await cartToken(s), q = Number(fd.get('qty')), id = f.id(fd, 'line'); if (!tk || !id) throw new AppError('Sepetiniz boş.');
  await tx(s.id, async (t) => {
    if (!(q > 0)) { await t.q('delete from cart_items i using carts c where c.id=i.cart_id and c.token_hash=$1 and i.id=$2', [sha(tk), id]); return; }
    const l = (await readCart(t, tk, '')).lines.find((x) => x.id === id); if (!l) throw new AppError('Ürün sepetinizde yok.');
    if (!qtyValid(q, l.product.min_qty, l.product.step)) throw new AppError('Bu miktar seçilemez.');
    await t.q('update cart_items set qty=$2 where id=$1', [id, q]); const c = q > l.qty ? stockClash((await readCart(t, tk, '')).lines, id) : ''; if (c) throw new AppError(c);
  });
});
export const setNote = storeAct(async (s, fd) => { const tk = await cartToken(s), id = f.id(fd, 'line'); if (tk && id) await tx(s.id, (t) => t.q('update cart_items i set note=$3 from carts c where c.id=i.cart_id and c.token_hash=$1 and i.id=$2', [sha(tk), id, f.s(fd, 'note', 200)])); return { message: 'Notunuz kaydedildi.' }; });
export const applyCoupon = storeAct(async (s, fd) => {
  const tk = await cartToken(s), code = f.s(fd, 'code', 30).toLocaleUpperCase('tr-TR').replace(/İ/g, 'I'); if (!tk) throw new AppError('Sepetiniz boş.');
  await rateLimit(`kupon:${s.id}:${await clientIp()}`, 20, 15);
  const me = await customer(s); await tx(s.id, async (t) => { await t.q('update carts set coupon_code=$2 where token_hash=$1', [sha(tk), code]); if (code) { const q = await quote(t, await readCart(t, tk, ''), 'pickup', null, { customerId: me?.id }); if (q.couponError) throw new AppError(q.couponError); } });
  return { message: code ? 'Kupon uygulandı.' : 'Kupon kaldırıldı.' };
});
export const chooseBranch = storeAct(async (s, fd) => {
  const id = f.id(fd, 'branch'); if (!s.branches.some((b) => b.id === id)) throw new AppError('Şube bulunamadı.');
  await setBranchCookie(s, id!); const tk = await cartToken(s); if (tk) await tx(s.id, (t) => t.q('update carts set branch_id=$2 where token_hash=$1', [sha(tk), id]));
  return { message: 'Şube değiştirildi. Stok ve fiyatlar bu şubeye göre gösteriliyor.' };
});
export const checkout = storeAct(async (s, fd) => {
  await rateLimit(`siparis:${s.id}:${await clientIp()}`, 15, 60);
  const tk = await cartToken(s), c = await customer(s); if (!tk) throw new AppError('Sepetiniz boş.'); const masa = f.b(fd, 'masa') ? await tableOf(s) : null; if (f.b(fd, 'masa') && !masa) throw new AppError('Masa bilgisi düştü. Masadaki karekodu yeniden okutun.');
  const o = await placeOrder(s.id, { cartToken: tk, idempotencyKey: f.s(fd, 'key', 80), expectedTotal: Number(fd.get('expected')), method: masa ? 'masa' : (f.s(fd, 'method') as any), tableId: masa?.id, people: Number(fd.get('people')) || null, asap: f.b(fd, 'asap'), allergyNote: f.s(fd, 'allergy', 300), packaging: fd.getAll('pack').map(String), zoneId: f.id(fd, 'zone'), day: f.s(fd, 'day'), slotId: f.s(fd, 'slot'), name: f.s(fd, 'name', 100), phone: f.s(fd, 'phone', 30), email: f.s(fd, 'email', 150), address: f.s(fd, 'address', 400), addressNote: f.s(fd, 'addressNote', 300), note: f.s(fd, 'note', 500), payMethod: f.s(fd, 'pay'), consent: f.b(fd, 'consent'), customerId: c?.id, whatsapp: f.b(fd, 'wa'), point: parsePoint(f.s(fd, 'point', 60)), link: await trackOf(s) });
  if (c && f.b(fd, 'saveAddress') && f.s(fd, 'address')) await tx(s.id, async (t) => { if (!(await t.one('select 1 from customer_addresses where customer_id=$1 and line=$2', [c.id, f.s(fd, 'address', 400)]))) await t.q('insert into customer_addresses(tenant_id,customer_id,title,line,note) values ($1,$2,$3,$4,$5)', [s.id, c.id, 'Adres', f.s(fd, 'address', 400), f.s(fd, 'addressNote', 300)]); });
  return { redirect: !masa && f.s(fd, 'pay') === 'online' ? `${s.base}/siparis/${o.token}/ode` : `${s.base}/siparis/${o.token}?yeni=1` };
});
// ── Ödeme ──
export const payOnline = storeAct(async (s, fd) => { await rateLimit(`kart:${s.id}:${await clientIp()}`, 12, 30); const tk = f.s(fd, 'token', 80), path = `${s.base}/siparis/${tk}`, r = await beginOnline(s.id, tk, { ip: await clientIp(), origin: s.origin, path }); return { redirect: r.pageUrl ? `!${r.pageUrl}` : `${path}/ode?kart=1` }; });
export const payCheck = storeAct(async (s, fd) => { await rateLimit(`kart-sor:${s.id}:${await clientIp()}`, 20, 10); const p = await tx(s.id, (t) => t.one(`select p.oid from online_payments p join orders o on o.id=p.order_id where o.track_token=$1 and p.status in ('bekliyor','inceleme') order by p.created_at desc limit 1`, [f.s(fd, 'token', 80)])); const r = p ? await checkOnline(s.id, p.oid) : ''; return { message: r === 'odendi' ? 'Ödemeniz alındı.' : r === 'basarisiz' ? 'Ödeme alınamadı. Yeniden deneyebilirsiniz.' : 'Ödeme henüz tamamlanmamış.' }; });
export const receiptSend = storeAct(async (s, fd) => { await rateLimit(`dekont:${s.id}:${await clientIp()}`, 10, 60); await tx(s.id, async (t) => { const x = f.file(fd, 'photo'); let m: string | null = null; if (x) { m = await saveImage(t, s.id, await entitlements(t, s.id), x, { max: 1600 }); await t.q('update media set private=true where id=$1', [m]); } await sendReceipt(t, s.id, f.s(fd, 'token', 80), m, f.s(fd, 'note', 300)); }); return { message: 'Bildiriminiz mağazaya iletildi.' }; });
export const leaveTable = storeAct(async (s) => { await setTable(s, null); return { message: 'Masa siparişinden çıktınız.' }; });
export const bookTable = storeAct(async (s, fd) => { await rateLimit(`rezervasyon:${s.id}:${await clientIp()}`, 6, 60); const { book } = await import('@/server/kitchen'), k = await tx(s.id, (t) => book(t, s.id, { branchId: f.s(fd, 'branch'), name: f.s(fd, 'name', 100), phone: f.s(fd, 'phone', 30), day: f.s(fd, 'day', 10), time: f.s(fd, 'time', 5), people: Number(fd.get('people')), note: f.s(fd, 'note', 300) })); return { redirect: `${s.base}/rezervasyon?r=${k}` }; });
export const cancelOrder = storeAct(async (s, fd) => { await tx(s.id, (t) => customerCancel(t, s.id, f.s(fd, 'token'))); return { message: 'Siparişiniz iptal edildi.' }; });
export const moveOrder = storeAct(async (s, fd) => { const [day, slot] = f.s(fd, 'when').split('|'); await tx(s.id, (t) => reschedule(t, s.id, f.s(fd, 'token'), day, slot)); return { message: 'Teslimat zamanınız değiştirildi.' }; });
export const orderAgain = storeAct(async (s, fd) => {
  const c = await customer(s); if (!c) throw new AppError('Giriş yapın.'); const tk = await ensureCartToken(s), b = await branchOf(s);
  const n = await tx(s.id, async (t) => reorder(t, s.id, await ensureCart(t, s.id, tk, b.id), f.s(fd, 'order'), c.id)); return { redirect: `${s.base}/sepet`, message: n ? `${n} ürün şu an satışta olmadığı için eklenmedi.` : 'Ürünler sepetinize eklendi.' };
});
// ── Hesap ──
export const register = storeAct(async (s, fd) => {
  await rateLimit(`uye:${s.id}:${await clientIp()}`, 10, 60); if (!f.b(fd, 'kvkk')) throw new AppError('Aydınlatma metnini okuduğunuzu işaretleyin.');
  await setCustomerCookie(s, await tx(s.id, (t) => registerCustomer(t, s.id, { name: f.s(fd, 'name', 100), email: f.s(fd, 'email', 150), phone: f.s(fd, 'phone', 30), password: String(fd.get('password') ?? ''), marketing: f.b(fd, 'marketing') }))); return { redirect: `${s.base}/hesap`, message: 'Hesabınız açıldı.' };
});
export const login = storeAct(async (s, fd) => {
  const email = f.s(fd, 'email', 150).toLowerCase(); await rateLimit(`giris:${s.id}:${email}`, 8, 15); await rateLimit(`giris:${await clientIp()}`, 40, 15);
  await setCustomerCookie(s, await tx(s.id, (t) => loginCustomer(t, s.id, email, String(fd.get('password') ?? '')))); const next = f.s(fd, 'next'); return { redirect: `${s.base}${/^\/[a-z]/.test(next) ? next : '/hesap'}` };
});
export const logout = storeAct(async (s) => { await setCustomerCookie(s, null); return { redirect: `${s.base || '/'}` }; });
export const forgot = storeAct(async (s, fd) => {
  const email = f.s(fd, 'email', 150).toLowerCase(); await rateLimit(`sifre:${s.id}:${email}`, 3, 60);
  const c = await tx(s.id, (t) => t.one('select id from customers where email=$1 and password_hash is not null', [email]));
  if (c) after((await startReset({ tenantId: s.id, subject: 'customer', id: c.id, email, store: s })).send);
  return { message: 'Bu e-posta kayıtlıysa şifre yenileme bağlantısı gönderildi.' };
});
export const resetPassword = storeAct(async (s, fd) => {
  const pw = String(fd.get('password') ?? ''); assertPassword(pw); const h = await hashPassword(pw), { withPlatform } = await import('@/server/db');
  const c = await withPlatform((t) => t.one(`update auth_tokens set used_at=now() where token_hash=$1 and subject='customer' and tenant_id=$2 and used_at is null and expires_at>now() returning subject_id`, [sha(f.s(fd, 'token')), s.id])); if (!c) throw new AppError('Bağlantının süresi dolmuş. Yeni bir bağlantı isteyin.');
  await tx(s.id, async (t) => { await t.q('update customers set password_hash=$2 where id=$1', [c.subject_id, h]); await t.q('delete from customer_sessions where customer_id=$1', [c.subject_id]); }); return { redirect: `${s.base}/hesap`, message: 'Şifreniz değişti. Giriş yapabilirsiniz.' };
});
const mine = async (s: any) => { const c = await customer(s); if (!c) throw new AppError('Oturumunuz kapanmış. Yeniden giriş yapın.'); return c; };
export const savePrefs = storeAct(async (s, fd) => {
  const c = await mine(s), n = { ...Object.fromEntries(CUST_PREFS.map(([k]) => [k, f.b(fd, k)])), kampanya: f.b(fd, 'kampanya'), yeni_urun: f.b(fd, 'yeni_urun') };
  const wa = f.b(fd, 'wa_marketing'); await tx(s.id, async (t) => { const old = (await t.one('select wa_marketing from customers where id=$1', [c.id]))!.wa_marketing; await t.q('update customers set notify=$2, wa_marketing=$3 where id=$1', [c.id, JSON.stringify(n), wa]); if (wa !== old) await t.q(`insert into communication_consents(tenant_id,channel,purpose,address,customer_id,granted,source) values ($1,'whatsapp','pazarlama',$2,$3,$4,'hesap sayfası')`, [s.id, c.phone, c.id, wa]); await setMarketing(t, s.id, c.id, n.kampanya || n.yeni_urun, 'hesap sayfası'); }); return { message: 'Tercihleriniz kaydedildi.' };
});
export const removeAddress = storeAct(async (s, fd) => { const c = await mine(s); await tx(s.id, (t) => t.q('delete from customer_addresses where id=$1 and customer_id=$2', [f.id(fd, 'id'), c.id])); });
export const deleteAccount = storeAct(async (s) => { const c = await mine(s); await tx(s.id, (t) => anonymizeCustomer(t, c.id)); await setCustomerCookie(s, null); return { redirect: s.base || '/', message: 'Hesabınız ve kişisel bilgileriniz silindi.' }; });
export const readNotes = storeAct(async (s, fd) => { const c = await mine(s), id = f.id(fd, 'id'), hide = f.b(fd, 'hide'); await tx(s.id, (t) => t.q(`update notifications set read_at=coalesce(read_at,now())${hide ? ', hidden_at=now()' : ''} where customer_id=$1 and ($2::uuid is null or id=$2::uuid)`, [c.id, id])); });
export const notifyWhenBack = storeAct(async (s, fd) => { const c = await customer(s); if (!c) return { redirect: `${s.base}/hesap` }; await tx(s.id, (t) => t.q('insert into back_in_stock_requests(tenant_id,product_id,customer_id) values ($1,$2,$3) on conflict do nothing', [s.id, f.id(fd, 'product'), c.id])); return { message: 'Ürün stoğa girince haber vereceğiz.' }; });
export const unsubscribe = async (fd: FormData) => run(async () => { const s = await resolveStore(f.s(fd, '_m')), id = f.s(fd, 'm'); if (!s || !isUuid(id) || !unsubscribeValid(s.id, id, f.s(fd, 'k'))) throw new AppError('Bağlantı geçerli değil.'); await tx(s.id, (t) => setMarketing(t, s.id, id, false, 'e-posta bağlantısı')); return { message: 'Kampanya iletileri durduruldu.' }; });
export const addBundle = storeAct(async (s, fd) => {
  const { getCampaign, inWindow } = await import('@/server/campaigns'), tk = await ensureCartToken(s), b = await branchOf(s);
  await tx(s.id, async (t) => { const c = await getCampaign(t, f.s(fd, 'id')); if (!c || c.kind !== 'birlikte' || c.status !== 'aktif' || c.coupon_only || !inWindow(c.windows, new Date())) throw new AppError('Bu paket artık geçerli değil.'); const cart = await ensureCart(t, s.id, tk, b.id); for (const p of c.products) await addToCart(t, s.id, cart, { productId: p.id, qty: Number(p.qty) }); });
  return { message: 'Paket sepetinizde, indirimi uygulandı.' };
});
// ── Yorum, talep, düzenli sipariş, paylaşım ölçümü ──
export const trackOk = storeAct(async (s, fd) => { const k = f.s(fd, 'k', 16); if (!/^\w{6,16}$/.test(k)) return; await setTrack(s, k); if (f.s(fd, 'path').includes('/urun/')) await tx(s.id, (t) => trackEvent(t, s.id, k, 'urun')); });
export const sendReview = storeAct(async (s, fd) => {
  await rateLimit(`yorum:${s.id}:${await clientIp()}`, 15, 60); const items = [...fd.keys()].filter((k) => k.startsWith('r_')).map((k) => ({ itemId: k.slice(2), rating: Number(fd.get(k)), body: f.s(fd, 'b_' + k.slice(2), 1500) }));
  await tx(s.id, async (t) => { const ent = await entitlements(t, s.id), out: { itemId: string; rating: number; body: string; mediaId: string | null }[] = []; for (const i of items) { const x = f.file(fd, 'p_' + i.itemId); out.push({ ...i, mediaId: x && i.rating ? await saveImage(t, s.id, ent, x, { max: 1200 }) : null }); } const n = (k: string) => Number(fd.get(k)) || undefined; await saveReviews(t, s.id, { token: f.s(fd, 'token'), items: out, store: { quality: n('quality'), packaging: n('packaging'), service: n('service'), speed: n('speed'), manner: n('manner'), body: f.s(fd, 'storeBody', 1500) } }); }); return { message: 'Değerlendirmeniz için teşekkür ederiz.' };
});
export const newClaim = storeAct(async (s, fd) => { await rateLimit(`talep:${s.id}:${await clientIp()}`, 10, 60); const r = await tx(s.id, async (t) => { const x = f.file(fd, 'photo'); let m: string | null = null; if (x) { m = await saveImage(t, s.id, await entitlements(t, s.id), x, { max: 1400 }); await t.q('update media set private=true where id=$1', [m]); } return openClaim(t, s.id, { token: f.s(fd, 'token'), kind: f.s(fd, 'kind'), wanted: f.s(fd, 'wanted'), body: f.s(fd, 'body', 2000), mediaId: m, items: fd.getAll('item').map(String).filter(isUuid).map((id) => ({ itemId: id, qty: Number(f.s(fd, 'q_' + id).replace(',', '.')) })) }); }); return { message: `Talebiniz alındı. Talep numaranız ${r.no}.` }; });
export const claimReply = storeAct(async (s, fd) => { await rateLimit(`talepm:${s.id}:${await clientIp()}`, 30, 60); await tx(s.id, (t) => customerMessage(t, s.id, f.s(fd, 'token'), f.s(fd, 'id'), f.s(fd, 'body', 2000))); return { message: 'Mesajınız iletildi.' }; });
export const recurringSave = storeAct(async (s, fd) => { const c = await mine(s); if (!s.recurring) throw new AppError('Bu mağazada düzenli sipariş kapalı.'); const fr = f.s(fd, 'freq'), id = await tx(s.id, (t) => saveRecurring(t, s.id, { id: f.id(fd, 'id'), customerId: c.id, branchId: f.id(fd, 'branch') ?? s.branches[0].id, name: f.s(fd, 'name', 60), method: f.s(fd, 'method') === 'pickup' ? 'pickup' : 'delivery', zoneId: f.id(fd, 'zone'), address: f.s(fd, 'address', 400), note: f.s(fd, 'note', 300), pay: f.s(fd, 'pay'), mode: f.s(fd, 'mode'), monthly: fr === 'ay', every: fr === 'ozel' ? Number(fd.get('every')) : Number(fr) || 0, nextDay: f.date(fd, 'next') ?? '', slotStart: f.s(fd, 'slot', 5), items: f.json<{ productId: string; variantId: string | null; qty: number }[]>(fd, 'items').filter((x) => isUuid(x.productId)).map((x) => ({ productId: x.productId, variantId: isUuid(x.variantId) ? x.variantId : null, qty: Number(x.qty) })), consent: f.b(fd, 'consent') })); return { redirect: `${s.base}/hesap/duzenli/${id}`, message: 'Düzenli siparişiniz kaydedildi.' }; });
export const recurringChange = storeAct(async (s, fd) => { const c = await mine(s), a = f.s(fd, 'act'); if (!['duraklat', 'surdur', 'iptal', 'atla'].includes(a)) throw new AppError('Bilinmeyen işlem.'); await tx(s.id, (t) => setRecurring(t, s.id, f.s(fd, 'id'), c.id, a as 'atla', 'müşteri')); return { message: { duraklat: 'Duraklatıldı.', surdur: 'Yeniden başladı.', iptal: 'İptal edildi.', atla: 'Bu seferki atlandı.' }[a] }; });
export const recurringApprove = storeAct(async (s, fd) => { const c = await mine(s), o = await approveRecurring(s.id, f.s(fd, 'schedule'), c.id); return { redirect: `${s.base}/siparis/${o.token}?yeni=1` }; });
export const takeCart = storeAct(async (s, fd) => { const tk = await ensureCartToken(s), b = await branchOf(s), n = await tx(s.id, async (t) => openShared(t, s.id, f.s(fd, 'token'), await ensureCart(t, s.id, tk, b.id) as any)); return { redirect: `${s.base}/sepet`, message: n ? `${n} ürün şu an satışta olmadığı için eklenmedi.` : 'Ürünler sepetinizde. Kontrol edip siparişi tamamlayın.' }; });
