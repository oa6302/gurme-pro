// Kurye ve teslimat. Kurye yalnızca kendisine atanmış işi görür ve değiştirir; her sorgu kurye kimliğiyle sınırlanır.
import { randomInt } from 'node:crypto';
import { AppError, isUuid, withPlatform, type Tx } from './db';
import { emitBusiness, emitOrder } from './notify';
import { setStatus, type Actor } from './orders';
import { needLimit, type Ent } from './tenants';
import { hashPassword, newToken, safeEqual, sha } from './crypto';
import { crow, orderStops, valid, type Cost, type Pt } from '@/lib/route';
import { addDays, fmtDay, slotInstant, today } from '@/lib/domain';

export const A_STATUS: Record<string, { name: string; tone: string }> = { atandi: { name: 'Teslimat atandı', tone: 'navy' }, bekliyor: { name: 'Teslim alınmayı bekliyor', tone: 'amber' }, yolda: { name: 'Yola çıkıldı', tone: 'navy' }, ulasti: { name: 'Müşteriye ulaşıldı', tone: 'navy' }, teslim: { name: 'Teslim edildi', tone: 'green' }, basarisiz: { name: 'Teslim edilemedi', tone: 'red' }, iptal: { name: 'Teslimat iptal edildi', tone: 'gray' } };
export const FAIL: Record<string, string> = { bulunamadi: 'Müşteri adreste bulunamadı', ulasilamadi: 'Telefonla ulaşılamadı', adres: 'Adres hatalı', kabul_etmedi: 'Müşteri teslimatı kabul etmedi', diger: 'Diğer' };
export const C_STATE: Record<string, string> = { musait: 'Çalışıyor', mola: 'Molada', izinli: 'İzinli' };
export const OPEN = ['atandi', 'bekliyor', 'yolda', 'ulasti'];
export interface Proof { alan: boolean; foto: boolean; kod: boolean; not: boolean }

export interface CourierInput { id?: string | null; name: string; phone: string; email: string; branchId: string | null; external: boolean; state: string; capacity: number; zones: string[]; costPer: number | null; active: boolean; photoId?: string | null }
export async function saveCourier(t: Tx, tenantId: string, i: CourierInput) {
  if (i.name.trim().length < 2) throw new AppError('Kuryenin adını yazın.'); const ph = i.phone.replace(/\D/g, '').replace(/^90(?=\d{10}$)/, '0').replace(/^(?=5\d{9}$)/, '0'); if (!/^0\d{10}$/.test(ph)) throw new AppError('Telefonu 05XX XXX XX XX biçiminde yazın.');
  if (!C_STATE[i.state]) throw new AppError('Çalışma durumunu seçin.'); const v = [i.name.trim(), ph, i.email.trim().toLowerCase(), i.branchId, i.external, i.state, i.capacity, i.zones, i.costPer, i.active];
  if (!i.id) return (await t.one<{ id: string }>('insert into couriers(name,phone,email,branch_id,external,state,capacity,zones,cost_per,active,photo_id,tenant_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id', [...v, i.photoId ?? null, tenantId]))!.id;
  const c = await t.one('update couriers set name=$1,phone=$2,email=$3,branch_id=$4,external=$5,state=$6,capacity=$7,zones=$8,cost_per=$9,active=$10,photo_id=coalesce($11,photo_id) where id=$12 returning id', [...v, i.photoId ?? null, i.id]); if (!c) throw new AppError('Kurye bulunamadı.');
  if (!i.active && (await t.one(`select 1 from courier_assignments where courier_id=$1 and status=any($2)`, [i.id, OPEN]))) throw new AppError('Bu kuryenin açık teslimatı var. Önce başka kuryeye aktarın.');
  return i.id;
}
/** Kurye hesabı ve tek kullanımlık giriş bağlantısı (30 dakika). E-postası olmayan kurye de telefonundan böyle girer. */
export async function courierLogin(tenantId: string, ent: Ent, courierId: string): Promise<string> {
  const hash = await hashPassword(newToken()), token = newToken();
  await withPlatform(async (t) => {
    const c = isUuid(courierId) ? await t.one('select * from couriers where id=$1 and tenant_id=$2 for update', [courierId, tenantId]) : undefined; if (!c || !c.active) throw new AppError('Etkin kurye bulunamadı.');
    let uid = c.user_id as string | null;
    if (!uid) {
      needLimit(ent, 'kullanici', (await t.one('select count(*)::int as n from tenant_memberships where tenant_id=$1 and active', [tenantId]))!.n, 'kullanıcı');
      // Kurye hesabı her zaman işletmeye özeldir; aynı kişinin başka hesabı varsa ona bağlanmaz.
      uid = (await t.one<{ id: string }>('insert into users(email,name,password_hash) values ($1,$2,$3) returning id', [`kurye-${c.id}@kurye.gurmepro`, c.name, hash]))!.id;
      await t.q(`insert into tenant_memberships(tenant_id,user_id,role_key,branch_id) values ($1,$2,'kurye',$3)`, [tenantId, uid, c.branch_id]); await t.q('update couriers set user_id=$2 where id=$1', [c.id, uid]);
    }
    await t.q(`update tenant_memberships set active=true where tenant_id=$1 and user_id=$2`, [tenantId, uid]); await t.q(`delete from auth_tokens where subject='kurye' and subject_id=$1`, [uid]);
    await t.q(`insert into auth_tokens(token_hash,subject,subject_id,tenant_id,expires_at) values ($1,'kurye',$2,$3,now()+interval '30 minutes')`, [sha(token), uid, tenantId]);
  });
  return `/giris/kurye?t=${token}`;
}
export async function courierLogout(tenantId: string, courierId: string) { await withPlatform(async (t) => { const c = await t.one('select user_id from couriers where id=$1 and tenant_id=$2', [courierId, tenantId]); if (c?.user_id) { await t.q('delete from sessions where user_id=$1', [c.user_id]); await t.q('update tenant_memberships set active=false where user_id=$1 and tenant_id=$2', [c.user_id, tenantId]); } }); }

const ev = (t: Tx, tenantId: string, id: string, kind: string, actor: string, note = '') => t.q('insert into delivery_events(tenant_id,assignment_id,kind,actor,note) values ($1,$2,$3,$4,$5)', [tenantId, id, kind, actor, note.slice(0, 300)]);
const tell = async (t: Tx, tenantId: string, userId: string | null, key: string, title: string, body: string) => { if (userId) await emitBusiness(t, tenantId, { type: 'kurye', key, title, body, link: '/kurye', userId }); };
export async function assign(t: Tx, tenantId: string, orderId: string, courierId: string, a: Actor): Promise<string> {
  const o = isUuid(orderId) ? await t.one('select * from orders where id=$1 for update', [orderId]) : undefined; if (!o || (a.branchId && o.branch_id !== a.branchId)) throw new AppError('Sipariş bulunamadı.');
  if (o.method !== 'delivery') throw new AppError('Bu sipariş mağazadan teslim alınacak.'); if (!['onaylandi', 'hazirlaniyor', 'yolda'].includes(o.status)) throw new AppError(o.status === 'alindi' ? 'Önce siparişi onaylayın.' : 'Bu sipariş kuryeye verilemez.');
  const c = isUuid(courierId) ? await t.one('select * from couriers where id=$1 and active', [courierId]) : undefined; if (!c) throw new AppError('Kurye bulunamadı.'); if (c.branch_id && c.branch_id !== o.branch_id) throw new AppError(`${c.name} bu şubede çalışmıyor.`); if (c.state === 'izinli') throw new AppError(`${c.name} izinli.`);
  const old = await t.one(`select a.*, c.name, c.user_id from courier_assignments a join couriers c on c.id=a.courier_id where order_id=$1 and a.status=any($2) for update of a`, [orderId, OPEN]); if (old?.courier_id === courierId) throw new AppError(`Sipariş zaten ${c.name} üzerinde.`);
  if (old) { if (old.status === 'ulasti') throw new AppError('Kurye müşterinin kapısında. Teslimat bitmeden aktarılamaz.'); await t.q(`update courier_assignments set status='iptal', finished_at=now(), note=$2 where id=$1`, [old.id, `${c.name} adlı kuryeye aktarıldı`]); await ev(t, tenantId, old.id, 'aktarildi', a.name, c.name); await tell(t, tenantId, old.user_id, `atama:${old.id}:geri`, `#${o.order_no} sizden alındı`, `Bu teslimat ${c.name} adlı kuryeye aktarıldı.`); }
  const end = o.slot_label.split('–')[1] ?? o.slot_start, n = (await t.one<{ id: string }>('insert into courier_assignments(tenant_id,order_id,courier_id,status,assigned_by,due_at,cost) values ($1,$2,$3,$4,$5,$6,$7) returning id', [tenantId, orderId, courierId, o.status === 'onaylandi' ? 'atandi' : 'bekliyor', a.name, slotInstant(o.delivery_date, end), c.cost_per]))!;
  if (((await t.one('select proof from tenant_settings'))!.proof as Proof).kod && !o.delivery_code) await t.q('update orders set delivery_code=$2 where id=$1', [orderId, String(randomInt(0, 10000)).padStart(4, '0')]);
  await ev(t, tenantId, n.id, 'atandi', a.name, c.name); await t.q(`insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,'kurye',$3,$4)`, [tenantId, orderId, a.name, c.name]);
  await tell(t, tenantId, c.user_id, `atama:${n.id}`, `Yeni teslimat #${o.order_no}`, `${fmtDay(o.delivery_date, { day: 'numeric', month: 'long' })} ${o.slot_label}, ${o.zone_name || 'bölge belirtilmemiş'}.`);
  return n.id;
}
/** Otomatik dağıtım: aynı şube, bölge ve çalışma durumu uyan kuryelerden; önce aynı bölge ve saatte işi olan, sonra yükü en az olan. Kapasite aşılmaz. */
export async function autoAssign(t: Tx, tenantId: string, day: string, a: Actor, onlyOrder?: string) {
  const os = await t.q(`select o.* from orders o where o.method='delivery' and o.delivery_date=$1 and o.status in ('onaylandi','hazirlaniyor') and ($2::uuid is null or o.branch_id=$2::uuid) and ($3::uuid is null or o.id=$3::uuid) and not exists (select 1 from courier_assignments x where x.order_id=o.id and x.status=any($4)) order by o.slot_start, o.zone_name, o.order_no`, [day, a.branchId ?? null, onlyOrder ?? null, OPEN]);
  const cs = await t.q(`select c.*, (select coalesce(json_agg(json_build_object('z',o.zone_id,'s',o.slot_start)),'[]') from courier_assignments x join orders o on o.id=x.order_id where x.courier_id=c.id and x.status=any($2) and o.delivery_date=$1) as jobs from couriers c where c.active and c.state='musait' order by c.name`, [day, OPEN]); let n = 0; const left: number[] = [];
  for (const o of os) {
    const fit = cs.filter((c) => (!c.branch_id || c.branch_id === o.branch_id) && (!c.zones.length || c.zones.includes(o.zone_id)) && c.jobs.length < c.capacity).map((c) => ({ c, near: c.jobs.filter((j: any) => j.z === o.zone_id && j.s === o.slot_start).length })).sort((x, y) => Math.min(1, y.near) - Math.min(1, x.near) || x.c.jobs.length - y.c.jobs.length)[0];
    if (!fit) { left.push(o.order_no); continue; } await assign(t, tenantId, o.id, fit.c.id, a); fit.c.jobs.push({ z: o.zone_id, s: o.slot_start }); n++;
  }
  return { assigned: n, left };
}

// ───────── Kuryenin kendi işlemleri ─────────
export const courierOf = (t: Tx, userId: string) => t.one('select * from couriers where user_id=$1 and active', [userId]);
/** Teslimat kodu bilerek seçilmez: kurye kodu müşteriden almak zorundadır. Biten işlerde telefon ve adres gösterilmez. */
export const myJobs = (t: Tx, courierId: string, day = today()) => t.q(`select a.id, a.status, a.seq, a.due_at, a.finished_at, a.fail_reason, o.id as order_id, o.order_no, o.delivery_date, o.slot_label, o.slot_start, o.zone_name, o.status as order_status, o.contact_name, case when a.status=any($3) then o.contact_phone end as contact_phone, case when a.status=any($3) then o.address end as address, case when a.status=any($3) then o.address_note end as address_note, case when a.status=any($3) then o.note end as note, o.lat, o.lng, case when o.pay_method like 'kapida%' and o.total > o.paid_amount then o.total-o.paid_amount end as collect, o.pay_method, (select count(*)::int from order_items i where i.order_id=o.id) as items
  from courier_assignments a join orders o on o.id=a.order_id where a.courier_id=$1 and ((a.status=any($3)) or (a.status in ('teslim','basarisiz') and ist_day(a.finished_at)=$2)) order by (a.status=any($3)) desc, o.delivery_date, a.seq nulls last, o.slot_start, o.order_no`, [courierId, day, OPEN]);
async function mine(t: Tx, courierId: string, id: string) { const a = isUuid(id) ? await t.one('select a.*, o.order_no, o.status as order_status, o.branch_id, o.delivery_code, o.contact_name from courier_assignments a join orders o on o.id=a.order_id where a.id=$1 and a.courier_id=$2 for update of a', [id, courierId]) : undefined; if (!a) throw new AppError('Teslimat bulunamadı.'); if (!OPEN.includes(a.status)) throw new AppError('Bu teslimat kapanmış.'); return a; }
export async function startJob(t: Tx, tenantId: string, courier: any, id: string) {
  const a = await mine(t, courier.id, id), who = { name: courier.name }; if (!['atandi', 'bekliyor'].includes(a.status)) throw new AppError('Bu teslimat zaten yolda.'); if (a.order_status === 'onaylandi') throw new AppError('Sipariş henüz hazırlanmadı.');
  await t.q(`update courier_assignments set status='yolda', started_at=now() where id=$1`, [id]); await ev(t, tenantId, id, 'yolda', courier.name); if (a.order_status === 'hazirlaniyor') await setStatus(t, tenantId, a.order_id, 'yolda', who);
}
export async function arriveJob(t: Tx, tenantId: string, courier: any, id: string) { const a = await mine(t, courier.id, id); if (a.status !== 'yolda') throw new AppError('Önce yola çıktığınızı işaretleyin.'); await t.q(`update courier_assignments set status='ulasti', arrived_at=now() where id=$1`, [id]); await ev(t, tenantId, id, 'ulasti', courier.name); }
export async function deliverJob(t: Tx, tenantId: string, courier: any, id: string, p: { receiver: string; code: string; note: string; mediaId: string | null; pay?: string }): Promise<string | void> {
  const a = await mine(t, courier.id, id); if (!['yolda', 'ulasti'].includes(a.status)) throw new AppError('Önce yola çıktığınızı işaretleyin.'); const need = (await t.one('select proof from tenant_settings'))!.proof as Proof;
  if (need.alan && p.receiver.trim().length < 2) throw new AppError('Teslim alan kişinin adını yazın.'); if (need.foto && !p.mediaId) throw new AppError('Teslimat fotoğrafı çekin.'); if (need.not && p.note.trim().length < 2) throw new AppError('Teslimat notu yazın.');
  if (need.kod && a.delivery_code) {
    if (a.code_tries >= 5) throw new AppError('Kod 5 kez yanlış girildi. Mağazayı arayın.');
    // Hatalı deneme sayısı geri alınmasın diye hata fırlatmak yerine metin döner; işlem kaydedilir.
    if (!safeEqual(p.code.replace(/\D/g, ''), a.delivery_code)) { await t.q('update courier_assignments set code_tries=code_tries+1 where id=$1', [id]); return `Kod hatalı. ${4 - a.code_tries} deneme hakkınız kaldı.`; }
  }
  await t.q('insert into delivery_proofs(assignment_id,tenant_id,receiver,media_id,code_ok,note) values ($1,$2,$3,$4,$5,$6)', [id, tenantId, p.receiver.trim().slice(0, 100), p.mediaId, need.kod && !!a.delivery_code, p.note.trim().slice(0, 300)]);
  await t.q(`update courier_assignments set status='teslim', finished_at=now() where id=$1`, [id]); await ev(t, tenantId, id, 'teslim', courier.name, p.receiver); await setStatus(t, tenantId, a.order_id, 'tamamlandi', { name: courier.name }, '', p.pay);
}
/** Sipariş kaybolmaz: hazırlık aşamasına döner, yeniden atanabilir; işletmeye ve müşteriye bildirilir. */
export async function failJob(t: Tx, tenantId: string, courier: any, id: string, reason: string, note: string) {
  if (!FAIL[reason]) throw new AppError('Teslim edilememe nedenini seçin.'); if (reason === 'diger' && note.trim().length < 3) throw new AppError('Nedeni kısaca yazın.'); const a = await mine(t, courier.id, id); if (!['yolda', 'ulasti'].includes(a.status)) throw new AppError('Önce yola çıktığınızı işaretleyin.');
  const why = FAIL[reason] + (note.trim() ? `: ${note.trim().slice(0, 200)}` : ''); await t.q(`update courier_assignments set status='basarisiz', finished_at=now(), fail_reason=$2, note=$3 where id=$1`, [id, reason, note.trim().slice(0, 300)]); await ev(t, tenantId, id, 'basarisiz', courier.name, why);
  await t.q(`update orders set status='hazirlaniyor', attempts=attempts+1, updated_at=now() where id=$1 and status='yolda'`, [a.order_id]); await t.q(`insert into order_events(tenant_id,order_id,kind,actor,note) values ($1,$2,'teslim_edilemedi',$3,$4)`, [tenantId, a.order_id, courier.name, why]);
  await emitOrder(t, tenantId, a.order_id, 'teslim_edilemedi', `teslim-yok:${id}`); await emitBusiness(t, tenantId, { type: 'siparis_degisti', key: `teslim-yok:${id}`, title: `#${a.order_no} teslim edilemedi`, body: `${a.contact_name}: ${why}. Yeni teslimat planlayın.`, safe: 'Bir sipariş teslim edilemedi. Yeni teslimat planlayın.', link: `/panel/siparisler/${a.order_id}`, branchId: a.branch_id, orderId: a.order_id });
}
/** Sipariş panelden ilerletilir veya iptal edilirse kurye kaydı da uyumlu kalır. */
export async function syncAssignment(t: Tx, tenantId: string, orderId: string, status: string, actor: string) {
  const a = await t.one('select a.*, c.user_id from courier_assignments a join couriers c on c.id=a.courier_id where a.order_id=$1 and a.status=any($2) for update of a', [orderId, OPEN]); if (!a) return; const go = async (s: string, set: string) => { await t.q(`update courier_assignments set status=$2${set} where id=$1`, [a.id, s]); await ev(t, tenantId, a.id, s, actor); };
  if (status === 'hazirlaniyor' && a.status === 'atandi') await go('bekliyor', ''); else if (status === 'yolda' && ['atandi', 'bekliyor'].includes(a.status)) await go('yolda', ', started_at=now()'); else if (status === 'tamamlandi') await go('teslim', ', finished_at=now()');
  else if (status === 'iptal') { await go('iptal', ', finished_at=now()'); await tell(t, tenantId, a.user_id, `atama:${a.id}:iptal`, 'Teslimat iptal edildi', 'Üzerinizdeki bir teslimat iptal edildi. Listenizi kontrol edin.'); }
}

// ───────── Rota ─────────
/** Sağlayıcı: OSRM uyumlu bir sunucu (ROUTING_URL) varsa gerçek yol süresi, yoksa kuş uçuşu yaklaşık hesap. */
export async function costMatrix(pts: Pt[]): Promise<{ cost: Cost; basis: 'yol' | 'kus' }> {
  const url = process.env.ROUTING_URL; if (!url || pts.length < 2 || pts.length > 80) return { cost: crow, basis: 'kus' };
  try { const r = await fetch(`${url.replace(/\/$/, '')}/table/v1/driving/${pts.map((p) => `${p.lng},${p.lat}`).join(';')}?annotations=duration,distance`, { signal: AbortSignal.timeout(6000) }); const j: any = await r.json(); if (j.code !== 'Ok') throw new Error(j.code); const k = (p: Pt) => pts.findIndex((x) => x.lat === p.lat && x.lng === p.lng); return { basis: 'yol', cost: (a, b) => { const d = j.durations[k(a)]?.[k(b)], m = j.distances[k(a)]?.[k(b)]; return d == null ? crow(a, b) : { km: m / 1000, min: d / 60 }; } }; } catch (e) { console.error('[rota] sağlayıcı yanıt vermedi:', (e as Error).message); return { cost: crow, basis: 'kus' }; }
}
export async function planRoute(t: Tx, tenantId: string, courierId: string, day: string, now = new Date()) {
  const rows = await t.q(`select a.id, o.lat, o.lng, o.slot_start as slot, o.delivery_date, b.lat as blat, b.lng as blng from courier_assignments a join orders o on o.id=a.order_id join branches b on b.id=o.branch_id where a.courier_id=$1 and a.status=any($2) and o.delivery_date=$3`, [courierId, OPEN, day]); if (!rows.length) throw new AppError('Bu gün için açık teslimat yok.');
  const d0 = { lat: rows[0].blat, lng: rows[0].blng }, depot = valid(d0) ? d0 : null, { cost, basis } = await costMatrix([...(depot ? [depot] : []), ...(rows.filter((r) => valid(r as any)) as any)]), seq = orderStops(depot, rows as any, cost);
  await t.q('delete from delivery_routes where courier_id=$1 and day=$2', [courierId, day]); const total = seq.reduce((a, s) => a + (s.km ?? 0), 0), r = (await t.one<{ id: string }>('insert into delivery_routes(tenant_id,courier_id,day,km,minutes,basis) values ($1,$2,$3,$4,$5,$6) returning id', [tenantId, courierId, day, total, Math.round(seq.reduce((a, s) => a + s.min + 5, 0)), basis]))!; let at = Math.max(now.getTime(), slotInstant(day, seq[0].slot).getTime());
  for (const [i, s] of seq.entries()) { at = Math.max(at + s.min * 6e4, slotInstant(day, s.slot).getTime()); await t.q('insert into delivery_route_stops(route_id,tenant_id,assignment_id,seq,km,eta,located) values ($1,$2,$3,$4,$5,$6,$7)', [r.id, tenantId, s.id, i + 1, s.km, s.located ? new Date(at) : null, s.located]); await t.q('update courier_assignments set seq=$2 where id=$1', [s.id, i + 1]); at += 5 * 6e4; }
  return { stops: seq.length, unlocated: seq.filter((s) => !s.located).length, km: total, basis };
}
/** Adres → konum. Google veya Nominatim uyumlu sağlayıcı ayarlıysa çalışır; değilse konum elle girilir. */
export const geocoderReady = () => !!(process.env.GOOGLE_MAPS_KEY || process.env.GEOCODER_URL);
export async function geocode(address: string): Promise<Pt | null> {
  const g = process.env.GOOGLE_MAPS_KEY, n = process.env.GEOCODER_URL; if (!g && !n) return null;
  const r = await fetch(g ? `https://maps.googleapis.com/maps/api/geocode/json?${new URLSearchParams({ address, region: 'tr', language: 'tr', key: g })}` : `${n!.replace(/\/$/, '')}/search?${new URLSearchParams({ q: address, format: 'json', limit: '1', countrycodes: 'tr' })}`, { signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'GurmePro/1.0' } }), j: any = await r.json();
  const p = g ? j.results?.[0]?.geometry?.location : j[0] ? { lat: Number(j[0].lat), lng: Number(j[0].lon) } : null; return valid(p) ? { lat: p.lat, lng: p.lng } : null;
}

// ───────── Performans ─────────
export async function deliveryStats(t: Tx, from: string, to: string, branchId: string | null = null) {
  const base = `from courier_assignments a join orders o on o.id=a.order_id join couriers c on c.id=a.courier_id where a.status in ('teslim','basarisiz') and ist_day(a.finished_at) between $1 and $2 and ($3::uuid is null or o.branch_id=$3::uuid)`, agg = `count(*)::int as n, count(*) filter (where a.status='teslim')::int as ok, count(*) filter (where a.status='basarisiz')::int as bad, count(*) filter (where a.status='teslim' and a.finished_at > a.due_at)::int as late, avg(extract(epoch from a.finished_at-a.started_at)/60) filter (where a.status='teslim' and a.started_at is not null)::float8 as mins, sum(a.cost)::float8 as cost, count(*) filter (where a.cost is null)::int as nocost`;
  return { all: (await t.one(`select ${agg} ${base}`, [from, to, branchId]))!, by: await t.q(`select c.id, c.name, ${agg} ${base} group by 1,2 order by n desc`, [from, to, branchId]), fails: await t.q(`select a.fail_reason as k, count(*)::int as n ${base} and a.status='basarisiz' group by 1 order by 2 desc`, [from, to, branchId]), days: await t.q(`select to_char(d,'YYYY-MM-DD') as d, (select count(*)::int ${base} and ist_day(a.finished_at)=d::date) as n from generate_series($1::date,$2::date,'1 day') d`, [from, to, branchId]), open: (await t.one(`select count(*)::int as n from courier_assignments a join orders o on o.id=a.order_id where a.status=any($1) and a.due_at < now() and ($2::uuid is null or o.branch_id=$2::uuid)`, [OPEN, branchId]))!.n as number };
}
export const lastDays = (n: number) => ({ from: addDays(today(), 1 - n), to: today() });
