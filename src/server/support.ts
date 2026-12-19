import { AppError, withPlatform, type Tx } from './db';
import { emitBusiness, alertPlatform } from './notify';
import { log, type Ent } from './tenants';
import { saveDocument } from './media';

export const STATUS: Record<string, [string, string, string]> = {
  yeni: ['Yeni', 'navy', 'Talebiniz alındı; destek ekibi inceleyecek.'],
  inceleniyor: ['İnceleniyor', 'amber', 'Destek ekibi talebinizi inceliyor.'],
  bilgi_bekleniyor: ['Sizden yanıt bekleniyor', 'red', 'Destek ekibi yanıt verdi veya ek bilgi istedi.'],
  yanit_bekleniyor: ['Destek ekibinden yanıt bekleniyor', 'amber', 'Mesajınız iletildi; destek ekibi yanıtlayacak.'],
  cozumlendi: ['Çözümlendi', 'green', 'Talep çözümlendi. Sorun sürüyorsa yazarak yeniden açabilirsiniz.'],
  kapali: ['Kapatıldı', 'gray', 'Talep kapatıldı. Yazarsanız yeniden açılır.'],
};
export const PRIORITY: Record<string, [string, string]> = { normal: ['Normal', 'gray'], onemli: ['Önemli', 'amber'], acil: ['Acil', 'red'] };
export const OPEN = ['yeni', 'inceleniyor', 'bilgi_bekleniyor', 'yanit_bekleniyor'];
export const ticketNo = (n: number | string) => `D-${String(n).padStart(6, '0')}`;
type Who = { id: string; name: string };
type File = { name: string; size: number; type?: string; arrayBuffer(): Promise<ArrayBuffer> } | null;
const clean = (v: string) => v.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
/** Anlamsız içerik: hep aynı harf, yalnızca noktalama veya çok kısa metin. */
const meaningless = (v: string) => v.replace(/[^\p{L}\p{N}]/gu, '').length < 3 || /^(.)\1+$/.test(v.replace(/\s/g, ''));
async function attach(t: Tx, tenantId: string, ent: Ent, file: File) {
  if (!file || !file.size) return null;
  const ok = /\.(png|jpe?g|webp|pdf)$/i.test(file.name) || /^(image\/(png|jpeg|webp)|application\/pdf)$/.test(file.type ?? '');
  if (!ok) throw new AppError('Yalnızca PNG, JPG, WebP görsel veya PDF ekleyebilirsiniz.');
  return saveDocument(t, tenantId, ent, file);
}

/** İşletme yeni talep açar. Aynı kişinin aynı içerikle bir dakika içindeki ikinci gönderimi yeni talep açmaz. */
export async function openTicket(t: Tx, tenantId: string, ent: Ent, who: Who, i: { subject: string; body: string; category: string; priority?: string; page?: string; file?: File }) {
  const subject = clean(i.subject).slice(0, 120), body = clean(i.body).slice(0, 4000);
  if (subject.length < 3 || meaningless(subject)) throw new AppError('Talebinizi birkaç kelimeyle anlatan bir konu yazın.');
  if (body.length < 10 || meaningless(body)) throw new AppError('Sorunu biraz daha ayrıntılı anlatın (en az 10 karakter).');
  const cat = await t.one('select key from support_categories where key=$1 and active', [i.category]); if (!cat) throw new AppError('Bir kategori seçin.');
  const priority = PRIORITY[i.priority ?? ''] ? i.priority! : 'normal', page = (i.page ?? '').startsWith('/panel') ? i.page!.slice(0, 200) : '';
  const dup = await t.one(`select k.id from support_tickets k join support_messages m on m.ticket_id=k.id where k.user_id=$1 and k.subject=$2 and m.body=$3 and k.created_at > now() - interval '1 minute' limit 1`, [who.id, subject, body]);
  if (dup) return { id: dup.id as string, duplicate: true };
  const media = await attach(t, tenantId, ent, i.file ?? null);
  const k = (await t.one(`insert into support_tickets(tenant_id,subject,created_by,user_id,category,priority,page,tenant_seen_at) values ($1,$2,$3,$4,$5,$6,$7,now()) returning id, no`, [tenantId, subject, who.name, who.id, cat.key, priority, page]))!;
  await t.q('insert into support_messages(tenant_id,ticket_id,author,body,media_id) values ($1,$2,$3,$4,$5)', [tenantId, k.id, who.name, body, media]);
  await log(t, tenantId, who, 'destek.acildi', { no: ticketNo(k.no), kategori: cat.key });
  return { id: k.id as string, no: Number(k.no), duplicate: false };
}
/** İşletme yazar: kapanmış veya çözümlenmiş talep yeniden açılır. Eski mesajlar değişmez. */
export async function tenantReply(t: Tx, tenantId: string, ent: Ent, who: Who, id: string, body: string, file: File) {
  const k = await t.one('select id, status, no from support_tickets where id=$1', [id]); if (!k) throw new AppError('Talep bulunamadı.');
  const b = clean(body).slice(0, 4000); if (b.length < 2 || meaningless(b)) throw new AppError('Mesajınızı yazın.');
  const media = await attach(t, tenantId, ent, file);
  const m = (await t.one('insert into support_messages(tenant_id,ticket_id,author,body,media_id) values ($1,$2,$3,$4,$5) returning id', [tenantId, id, who.name, b, media]))!;
  await t.q(`update support_tickets set status='yanit_bekleniyor', updated_at=now(), tenant_seen_at=now(), resolved_at=null, closed_at=null where id=$1`, [id]);
  if (['cozumlendi', 'kapali'].includes(k.status)) await log(t, tenantId, who, 'destek.yeniden_acildi', { no: ticketNo(k.no) });
  return { messageId: m.id as number, reopened: ['cozumlendi', 'kapali'].includes(k.status) };
}
export async function tenantClose(t: Tx, tenantId: string, who: Who, id: string) {
  const k = await t.one(`update support_tickets set status='kapali', closed_at=now(), updated_at=now() where id=$1 and status<>'kapali' returning no`, [id]); if (!k) throw new AppError('Talep zaten kapalı.');
  await log(t, tenantId, who, 'destek.kapatildi', { no: ticketNo(k.no) });
}
export const markSeen = (t: Tx, id: string) => t.q('update support_tickets set tenant_seen_at=now() where id=$1', [id]);

/** İşletme listesi ve sayaçlar (yalnızca kendi talepleri, RLS ile). */
export async function tenantTickets(t: Tx, view: string) {
  const where = view === 'acik' ? `k.status in ('yeni','inceleniyor','yanit_bekleniyor')` : view === 'bekleyen' ? `k.status='bilgi_bekleniyor'` : view === 'cozulen' ? `k.status in ('cozumlendi','kapali')` : 'true';
  const rows = await t.q(`select k.*, c.name as category_name, (select count(*)::int from support_messages m where m.ticket_id=k.id) as messages,
      (select json_build_object('body', left(m.body, 140), 'at', m.created_at, 'platform', m.from_platform) from support_messages m where m.ticket_id=k.id order by m.id desc limit 1) as last,
      (select max(m.created_at) from support_messages m where m.ticket_id=k.id and m.from_platform) as last_reply_at
    from support_tickets k left join support_categories c on c.key=k.category where ${where} order by (k.status='bilgi_bekleniyor') desc, k.updated_at desc limit 200`);
  const sum = (await t.one<Record<string, number>>(`select count(*) filter (where status in ('yeni','inceleniyor','yanit_bekleniyor'))::int as acik, count(*) filter (where status='bilgi_bekleniyor')::int as bekleyen, count(*) filter (where status in ('cozumlendi','kapali'))::int as cozulen, count(*)::int as hepsi from support_tickets`))!;
  return { rows: rows as Record<string, any>[], sum };
}

// ───────── Platform ─────────
/** Platform yanıtı veya dahili not. Dahili not işletmeye gösterilmez ve bildirim göndermez. */
export async function platformMessage(a: Who, id: string, i: { body: string; internal: boolean; status?: string; file?: File }) {
  return withPlatform(async (t) => {
    const k = await t.one('select k.*, s.plan_id from support_tickets k join subscriptions s on s.tenant_id=k.tenant_id where k.id=$1 for update of k', [id]); if (!k) throw new AppError('Talep bulunamadı.');
    const b = clean(i.body).slice(0, 4000); if (b.length < 2) throw new AppError(i.internal ? 'Notunuzu yazın.' : 'Yanıtınızı yazın.');
    const ent: Ent = { depolama_mb: -1 } as Ent, media = i.file && i.file.size ? await attach(t, k.tenant_id, ent, i.file) : null;
    const m = (await t.one('insert into support_messages(tenant_id,ticket_id,from_platform,internal,author,body,media_id) values ($1,$2,true,$3,$4,$5,$6) returning id', [k.tenant_id, id, i.internal, a.name, b, media]))!;
    if (i.internal) { await t.q('update support_tickets set platform_seen_at=now() where id=$1', [id]); return { internal: true }; }
    const status = i.status && STATUS[i.status] ? i.status : 'bilgi_bekleniyor';
    await t.q(`update support_tickets set status=$2, updated_at=now(), platform_seen_at=now(), first_response_at=coalesce(first_response_at, now()), resolved_at=case when $2='cozumlendi' then now() else resolved_at end, closed_at=case when $2='kapali' then now() else null end where id=$1`, [id, status]);
    const title = status === 'cozumlendi' ? 'Destek talebiniz çözümlendi' : status === 'kapali' ? 'Destek talebiniz kapatıldı' : 'Destek talebiniz yanıtlandı';
    await emitBusiness(t, k.tenant_id, { type: 'destek', key: `destek:${id}:${m.id}`, title, body: `${ticketNo(k.no)}: ${k.subject}`, link: `/panel/destek/${id}` });
    return { internal: false };
  });
}
/** Durum, öncelik ve atama. Her değişiklik işletmenin işlem geçmişine değil platform kaydına yazılır. */
export async function platformUpdate(a: Who, id: string, i: { status?: string; priority?: string; assign?: 'ben' | 'birak' | null; category?: string }) {
  return withPlatform(async (t) => {
    const k = await t.one('select * from support_tickets where id=$1 for update', [id]); if (!k) throw new AppError('Talep bulunamadı.');
    const set: string[] = [], p: unknown[] = [id], add = (sql: string, v: unknown) => { p.push(v); set.push(sql.replace('?', `$${p.length}`)); };
    const changes: Record<string, string> = {};
    if (i.status && STATUS[i.status] && i.status !== k.status) { add('status=?', i.status); changes.durum = i.status; if (i.status === 'cozumlendi') set.push('resolved_at=now()'); if (i.status === 'kapali') set.push('closed_at=now()'); if (OPEN.includes(i.status)) set.push('closed_at=null, resolved_at=null'); }
    if (i.priority && PRIORITY[i.priority] && i.priority !== k.priority) { add('priority=?', i.priority); changes.oncelik = `${k.priority} → ${i.priority}`; }
    if (i.category && i.category !== k.category && (await t.one('select 1 from support_categories where key=$1', [i.category]))) { add('category=?', i.category); changes.kategori = i.category; }
    if (i.assign === 'ben') { add('assigned_to=?', a.id); add('assigned_name=?', a.name); changes.atama = a.name; } else if (i.assign === 'birak') { set.push(`assigned_to=null, assigned_name=''`); changes.atama = 'kaldırıldı'; }
    if (!set.length) return false;
    await t.q(`update support_tickets set ${set.join(', ')}, updated_at=now() where id=$1`, p);
    await log(t, null, a, 'destek.guncellendi', { no: ticketNo(k.no), ...changes });
    if (changes.durum && ['cozumlendi', 'kapali', 'bilgi_bekleniyor'].includes(changes.durum)) await emitBusiness(t, k.tenant_id, { type: 'destek', key: `destek:${id}:durum:${changes.durum}:${Date.now()}`, title: `Destek talebiniz: ${STATUS[changes.durum][0].toLocaleLowerCase('tr')}`, body: `${ticketNo(k.no)}: ${k.subject}`, link: `/panel/destek/${id}` });
    return true;
  });
}
/** Platform listesi: kategori, durum, öncelik süzgeci; işletme adı veya talep numarasıyla arama. */
export async function platformTickets(q: { status?: string | null; category?: string | null; priority?: string | null; mine?: string | null; search?: string | null }) {
  return withPlatform(async (t) => {
    const p: unknown[] = [], w: string[] = ['true'], add = (v: unknown) => (p.push(v), `$${p.length}`);
    if (q.status === 'acik') w.push(`k.status in ('yeni','inceleniyor','yanit_bekleniyor')`); else if (q.status && STATUS[q.status]) w.push(`k.status=${add(q.status)}`);
    if (q.category) w.push(`k.category=${add(q.category)}`); if (q.priority && PRIORITY[q.priority]) w.push(`k.priority=${add(q.priority)}`); if (q.mine) w.push(`k.assigned_to=${add(q.mine)}`);
    const s = (q.search ?? '').trim().replace(/^D-?0*/i, ''); if (s) { const v = add(s); w.push(`(k.no::text=${v} or position(tr_fold(${v}) in tr_fold(t.name))>0 or position(tr_fold(${v}) in tr_fold(k.subject))>0)`); }
    return t.q(`select k.*, t.name as tenant, c.name as category_name, coalesce(o.value,f.value,0) as vip from support_tickets k join tenants t on t.id=k.tenant_id join subscriptions s on s.tenant_id=t.id left join support_categories c on c.key=k.category
      left join subscription_features f on f.plan_id=s.plan_id and f.key='oncelikli_destek' left join tenant_limit_overrides o on o.tenant_id=t.id and o.key='oncelikli_destek'
      where ${w.join(' and ')} order by (k.status in ('yeni','yanit_bekleniyor')) desc, (k.priority='acil') desc, (k.priority='onemli') desc, vip desc, k.updated_at desc limit 200`, p);
  });
}
/** Destek performansı. Yalnızca gerçek kayıtlardan; veri yoksa süre hesaplanmaz. */
export async function supportStats(days = 30) {
  return withPlatform(async (t) => ({
    sum: (await t.one<Record<string, number>>(`select count(*)::int as hepsi, count(*) filter (where status in ('yeni','inceleniyor','yanit_bekleniyor'))::int as acik, count(*) filter (where status='bilgi_bekleniyor')::int as bekleyen, count(*) filter (where status in ('cozumlendi','kapali'))::int as cozulen,
      count(*) filter (where priority='acil' and status in ('yeni','inceleniyor','yanit_bekleniyor'))::int as acil,
      (extract(epoch from avg(first_response_at - created_at)) / 3600)::float8 as ilk_yanit_saat, (extract(epoch from avg(resolved_at - created_at)) / 3600)::float8 as cozum_saat from support_tickets where created_at > now() - make_interval(days => $1::int)`, [days]))!,
    cats: await t.q(`select coalesce(c.name, k.category) as name, count(*)::int as n from support_tickets k left join support_categories c on c.key=k.category where k.created_at > now() - make_interval(days => $1::int) group by 1 order by n desc`, [days]),
    staff: await t.q(`select author as name, count(*)::int as n from support_messages where from_platform and created_at > now() - make_interval(days => $1::int) group by 1 order by n desc limit 10`, [days]),
  }));
}
export { alertPlatform };
