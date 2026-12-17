// İşletmenin iş kolları. Sektör hiçbir özelliği kilitlemez; yalnızca başlangıç kategorilerini, seçenek gruplarını ve ürün formunun ön ayarlarını belirler.
import { AppError, type Tx } from './db';
import { slugify, type Unit } from '@/lib/domain';
export interface SectorPick { key: string; subs: string[]; custom?: string }
export interface Sector { key: string; name: string; description: string; icon: string; profile: 'hizli' | 'restoran' | 'market'; unit: Unit; position: number; active: boolean; subs: string[]; cats: string[]; templates: { id: string; name: string; min: number; max: number; options: string[] }[]; used?: number }
export async function sectors(t: Tx, o: { all?: boolean } = {}): Promise<Sector[]> {
  const bs = await t.q(`select * from business_types ${o.all ? '' : 'where active'} order by position, name`), cs = await t.q('select type_key, kind, name from sector_categories order by position, name'), ts = await t.q('select * from sector_templates order by position, name');
  return bs.map((b) => ({ ...b, subs: cs.filter((c) => c.type_key === b.key && c.kind === 'alt').map((c) => c.name), cats: cs.filter((c) => c.type_key === b.key && c.kind === 'magaza').map((c) => c.name), templates: ts.filter((x) => x.type_key === b.key).map((x) => ({ id: x.id, name: x.name, min: x.min_select, max: x.max_select, options: x.options })) }) as Sector);
}
export const mySectors = (t: Tx, tenantId: string) => t.q<{ type_key: string; subs: string[]; custom: string; name: string; icon: string; profile: string; unit: Unit }>('select s.type_key, s.subs, s.custom, b.name, b.icon, b.profile, b.unit from business_type_selections s join business_types b on b.key=s.type_key where s.tenant_id=$1 order by b.position', [tenantId]);

/** Formdan gelen seçimler: "t" = sektör anahtarları, "a" = "anahtar|alt ürün". */
export const picksOf = (fd: FormData): SectorPick[] => { const subs = fd.getAll('alt').map(String); return [...new Set(fd.getAll('sektor').map(String))].slice(0, 60).map((key) => ({ key, subs: subs.filter((s) => s.startsWith(key + '|')).map((s) => s.slice(key.length + 1).slice(0, 60)), custom: key === 'diger' ? String(fd.get('diger_ad') ?? '').trim().slice(0, 200) : '' })); };

/** Seçimi kaydeder; yeni seçilen iş kolunun kategorilerini ve seçenek gruplarını örnek olarak açar. Çıkarılan iş kolunun ürünleri, kategorileri ve siparişleri olduğu gibi kalır. */
export async function saveSectors(t: Tx, tenantId: string, picks: SectorPick[]) {
  if (!picks.length) throw new AppError('Ne sattığınızı seçin. Birden çok seçebilirsiniz.');
  const all = new Map((await sectors(t, { all: true })).map((s) => [s.key, s])), old = new Map((await t.q('select * from business_type_selections where tenant_id=$1', [tenantId])).map((o) => [o.type_key, o])), added: Sector[] = [];
  for (const p of picks) { const s = all.get(p.key); if (!s || (!s.active && !old.has(p.key))) throw new AppError('Seçilen iş kolu bulunamadı. Sayfayı yenileyin.'); if (p.key === 'diger' && !p.custom) throw new AppError('“Diğer” için ne sattığınızı yazın.'); if (!old.has(p.key)) added.push(s); }
  await t.q('delete from business_type_selections where tenant_id=$1 and not (type_key = any($2::text[]))', [tenantId, picks.map((p) => p.key)]);
  for (const p of picks) await t.q('insert into business_type_selections(tenant_id,type_key,subs,custom) values ($1,$2,$3,$4) on conflict (tenant_id,type_key) do update set subs=excluded.subs, custom=excluded.custom', [tenantId, p.key, JSON.stringify(p.subs.filter((x) => all.get(p.key)!.subs.includes(x))), p.custom ?? '']);
  await t.q('update tenants set sector=$2 where id=$1', [tenantId, picks.map((p) => (p.key === 'diger' && p.custom ? p.custom : all.get(p.key)!.name)).join(', ').slice(0, 200)]);
  const made = { categories: 0, groups: 0 }, cats = added.flatMap((s) => (s.key === 'diger' ? customList(picks.find((p) => p.key === 'diger')!.custom!) : s.cats));
  for (const name of cats) { // aynı adlı kategori (ör. İçecekler) ikinci kez açılmaz
    if (await t.one('select 1 from categories where tenant_id=$1 and tr_fold(name)=tr_fold($2)', [tenantId, name])) continue;
    const root = slugify(name) || 'kategori'; let slug = root; for (let n = 2; await t.one('select 1 from categories where tenant_id=$1 and slug=$2', [tenantId, slug]); n++) slug = `${root}-${n}`;
    await t.q('insert into categories(tenant_id,name,slug,art,position) values ($1,$2,$3,$4,(select count(*) from categories where tenant_id=$1))', [tenantId, name, slug, artFor(name)]); made.categories++;
  }
  for (const s of added) for (const g of s.templates) {
    if (await t.one('select 1 from product_option_groups where tenant_id=$1 and type_key=$2 and name=$3', [tenantId, s.key, g.name])) continue;
    const same = await t.one('select 1 from product_option_groups where tenant_id=$1 and name=$2', [tenantId, g.name]), id = (await t.one('insert into product_option_groups(tenant_id,name,min_select,max_select,type_key,position) values ($1,$2,$3,$4,$5,(select count(*) from product_option_groups where tenant_id=$1)) returning id', [tenantId, same ? `${g.name} (${s.name})`.slice(0, 60) : g.name, g.min, g.max, s.key]))!.id;
    for (const [i, o] of g.options.entries()) await t.q('insert into product_options(tenant_id,group_id,name,position) values ($1,$2,$3,$4)', [tenantId, id, o, i]); made.groups++;
  }
  return made;
}
const customList = (v: string) => v.split(',').map((x) => x.trim()).filter((x) => x.length > 1).map((x) => x[0].toLocaleUpperCase('tr') + x.slice(1, 60)).slice(0, 12);
const ART: [RegExp, string][] = [[/peynir|kahvalt/i, 'peynir'], [/zeytin ?ya|yağ|salça/i, 'zeytinyagi'], [/zeytin/i, 'zeytin'], [/bal |reçel/i, 'bal'], [/sıcak içecek|çay|kahve/i, 'cay'], [/içecek/i, 'bardak'], [/pide|lahmacun/i, 'pide'], [/pizza/i, 'pizza'], [/burger|sandviç|tost|ekmek arası/i, 'burger'], [/çiğ köfte|dürüm|döner|tantuni|iskender|kokoreç/i, 'durum'], [/kebap|ızgara|köfte|dana|kuzu|kıyma|tavuk|sakatat/i, 'et'], [/çorba|yemek|pilav|makarna|menü|tabldot/i, 'tabak'], [/tatlı|pasta|kek|kurabiye|lokum/i, 'tatli'], [/dondurma/i, 'dondurma'], [/ekmek|simit|poğaça|börek/i, 'ekmek'], [/salata|sebze|meyve|meze/i, 'domates'], [/balık|deniz|midye/i, 'balik'], [/patates|atıştır/i, 'patates'], [/yumurta/i, 'yumurta'], [/kuruyemiş|kuru meyve/i, 'ceviz'], [/baharat/i, 'baharat'], [/bakliyat|temel gıda/i, 'bakliyat'], [/süt/i, 'sut'], [/şarküteri/i, 'sucuk']];
export const artFor = (name: string) => ART.find(([r]) => r.test(name))?.[1] ?? 'sepet';

/** İlk kuruluşta bir kez: yemek işletmesi gün boyu ve hemen sipariş alır, market ileri tarihli çalışır. Hepsi ayarlardan değişir. */
export async function sectorDefaults(t: Tx, tenantId: string, branchId: string) {
  const ps = (await mySectors(t, tenantId)).map((s) => s.profile); if (!ps.some((p) => p !== 'market')) return;
  await t.q('update tenant_settings set asap=true, lead_hours=1, change_hours=0, cancel_hours=0 where tenant_id=$1', [tenantId]);
  await t.q('delete from delivery_slots where tenant_id=$1 and branch_id=$2', [tenantId, branchId]);
  await t.q(`insert into delivery_slots(tenant_id,branch_id,weekday,start_time,end_time,capacity) select $1,$2,d,s.a,s.b,30 from generate_series(1,7) d cross join (values ('10:00','14:00'),('14:00','18:00'),('18:00','22:00')) s(a,b)`, [tenantId, branchId]);
  if (ps.includes('restoran')) await t.q('update branches set dine_in=true where id=$1 and tenant_id=$2', [branchId, tenantId]);
  for (const [i, n] of ['Çatal, peçete istiyorum', 'Sosları ayrı koyun', 'İçecekleri soğuk gönderin'].entries()) await t.q('insert into packaging_options(tenant_id,name,position) values ($1,$2,$3)', [tenantId, n, i]);
}

// ───────── Platform yöneticisi ─────────
/** Yeni iş kolu kod değişmeden eklenir. Seçenek şablonu satırı: "Acı seviyesi (1-1): Acısız, Az acılı". Parantez yazılmazsa 0-1 sayılır. */
export function parseTemplates(v: string) {
  return v.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(.{2,60}?)\s*(?:\((\d+)\s*-\s*(\d+)\))?\s*:\s*(.+)$/); if (!m) throw new AppError(`Seçenek satırı anlaşılamadı: "${l.slice(0, 60)}". Örnek: Acı seviyesi (1-1): Acısız, Az acılı`); const options = [...new Set(m[4].split(',').map((x) => x.trim().slice(0, 60)).filter(Boolean))], min = Number(m[2] ?? 0), max = Number(m[3] ?? 1); if (max < 1 || max > 30 || min > max || min > options.length) throw new AppError(`"${m[1]}" için seçim sayılarını kontrol edin.`); return { name: m[1].trim(), min, max, options }; });
}
export const templateText = (s: Sector) => s.templates.map((g) => `${g.name} (${g.min}-${g.max}): ${g.options.join(', ')}`).join('\n');
export async function saveSector(t: Tx, i: { key?: string; name: string; description: string; icon: string; profile: string; unit: string; position: number; active: boolean; subs: string[]; cats: string[]; templates: ReturnType<typeof parseTemplates> }) {
  if (i.name.trim().length < 2) throw new AppError('İş kolunun adını yazın.'); if (!['hizli', 'restoran', 'market'].includes(i.profile)) throw new AppError('Çalışma biçimini seçin.'); let key = i.key;
  if (!key) { key = slugify(i.name).slice(0, 40); if (key.length < 2 || (await t.one('select 1 from business_types where key=$1', [key]))) throw new AppError('Bu adla bir iş kolu zaten var.'); await t.q('insert into business_types(key,name) values ($1,$2)', [key, i.name.trim()]); }
  else if (!(await t.one('select 1 from business_types where key=$1', [key]))) throw new AppError('İş kolu bulunamadı.');
  await t.q('update business_types set name=$2,description=$3,icon=$4,profile=$5,unit=$6,position=$7,active=$8 where key=$1', [key, i.name.trim(), i.description, i.icon || '🍽️', i.profile, i.unit, i.position, i.active]);
  await t.q('delete from sector_categories where type_key=$1', [key]); await t.q('delete from sector_templates where type_key=$1', [key]);
  for (const [kind, l] of [['alt', i.subs], ['magaza', i.cats]] as const) for (const [n, x] of [...new Set(l.map((y) => y.trim()).filter((y) => y.length > 1))].entries()) await t.q('insert into sector_categories(type_key,kind,name,position) values ($1,$2,$3,$4)', [key, kind, x.slice(0, 60), n]);
  for (const [n, g] of i.templates.entries()) await t.q('insert into sector_templates(type_key,name,min_select,max_select,options,position) values ($1,$2,$3,$4,$5,$6)', [key, g.name, g.min, g.max, JSON.stringify(g.options), n]);
  return key;
}
