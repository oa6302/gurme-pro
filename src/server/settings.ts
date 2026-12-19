import { AppError, type Tx } from './db';
import { log } from './tenants';

/** Türkiye numaraları 0532 123 45 67 biçiminde saklanır (mağazada böyle görünür); yurt dışı numaralar + ile. */
export function phoneNorm(v: string, label = 'Telefon') {
  const d = v.replace(/[\s().-]/g, ''); if (!d) return '';
  if (!/^\+?\d{10,15}$/.test(d)) throw new AppError(`${label} numarasını rakamlarla yazın, ör. 0532 123 45 67.`);
  const tr = d.startsWith('+90') ? d.slice(3) : d.startsWith('90') && d.length === 12 ? d.slice(2) : d.startsWith('0') && d.length === 11 ? d.slice(1) : !d.startsWith('+') && d.length === 10 ? d : null;
  if (tr) { if (!/^[2-5]\d{9}$/.test(tr)) throw new AppError(`${label} numarası geçersiz görünüyor. Alan koduyla birlikte yazın, ör. 0414 123 45 67.`); return `0${tr.slice(0, 3)} ${tr.slice(3, 6)} ${tr.slice(6, 8)} ${tr.slice(8)}`; }
  if (!d.startsWith('+')) throw new AppError(`Yurt dışı ${label.toLocaleLowerCase('tr')} numarasını ülke koduyla, + ile yazın.`); return d;
}
/** WhatsApp bağlantısı (wa.me) ülke kodlu, yalnızca rakam ister: 905321234567. */
export function waNorm(v: string) { const p = phoneNorm(v, 'WhatsApp'); if (!p) return ''; if (p.startsWith('+')) return p.slice(1); const d = p.replace(/\D/g, ''); if (!/^05/.test(d)) throw new AppError('WhatsApp için cep telefonu numarası yazın (05 ile başlar).'); return `9${d}`; }
export const emailOk = (v: string) => /^[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}$/i.test(v);
export const vknOk = (v: string) => { if (!/^\d{10}$/.test(v)) return false; let s = 0; for (let i = 0; i < 9; i++) { const t = (+v[i] + 9 - i) % 10; let x = (t * 2 ** (9 - i)) % 9; if (t && !x) x = 9; s += x; } return (10 - (s % 10)) % 10 === +v[9]; };
export const tcknOk = (v: string) => { if (!/^[1-9]\d{10}$/.test(v)) return false; const d = [...v].map(Number), o = d[0] + d[2] + d[4] + d[6] + d[8], e = d[1] + d[3] + d[5] + d[7]; return (((o * 7 - e) % 10) + 10) % 10 === d[9] && d.slice(0, 10).reduce((a, b) => a + b) % 10 === d[10]; };
export const SOCIAL: [string, RegExp, string][] = [['Instagram', /^(www\.)?instagram\.com$/, 'instagram.com/isletmeniz'], ['Facebook', /^((www|m)\.)?(facebook\.com|fb\.com)$/, 'facebook.com/isletmeniz'], ['TikTok', /^(www\.)?tiktok\.com$/, 'tiktok.com/@isletmeniz'], ['YouTube', /^((www|m)\.)?(youtube\.com|youtu\.be)$/, 'youtube.com/@isletmeniz'], ['X', /^(www\.)?(x\.com|twitter\.com)$/, 'x.com/isletmeniz']];
export const FIELDS: Record<string, string> = { phone: 'Telefon', whatsapp: 'WhatsApp', email: 'E-posta', address: 'Adres', social: 'Sosyal medya', unvan: 'Ticari unvan', vergi_dairesi: 'Vergi dairesi', vergi_no: 'Vergi / T.C. kimlik no', mersis: 'MERSİS no', etbis: 'ETBİS no', kep: 'KEP adresi', guest_checkout: 'Üyeliksiz sipariş' };

const canon = (o: Record<string, unknown>) => JSON.stringify(Object.fromEntries(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b))));
export type SettingsInput = { phone: string; whatsapp: string; email: string; address: string; social: Record<string, string>; unvan: string; vergi_dairesi: string; vergi_no: string; mersis: string; etbis: string; kep: string; guest: boolean };
/** Doğrular, biçimlendirir, kaydeder ve değişen alanların adlarını (değerlerini değil) işlem geçmişine yazar. */
export async function saveSettings(t: Tx, tenantId: string, actor: { id: string; name: string }, i: SettingsInput) {
  const errs: string[] = [], tryIt = <T,>(fn: () => T, d: T) => { try { return fn(); } catch (e) { errs.push((e as Error).message); return d; } };
  const phone = tryIt(() => phoneNorm(i.phone), i.phone), whatsapp = tryIt(() => waNorm(i.whatsapp), i.whatsapp), email = i.email.trim().toLowerCase(), address = i.address.trim().replace(/\s+/g, ' ');
  if (email && !emailOk(email)) errs.push('E-posta adresini ornek@isletme.com biçiminde yazın.');
  if (address && address.length < 10) errs.push('Adresi mahalle, cadde ve numarayla birlikte yazın.');
  const social: Record<string, string> = {};
  for (const [k, re, ex] of SOCIAL) { let v = (i.social[k] ?? '').trim(); if (!v) continue; if (!/^https?:\/\//i.test(v)) v = `https://${v}`; let u: URL | null = null; try { u = new URL(v); } catch { /* aşağıda */ } if (!u || !re.test(u.hostname.toLowerCase()) || u.pathname.length < 2) { errs.push(`${k} bağlantısı ${ex} biçiminde olmalı.`); continue; } u.protocol = 'https:'; social[k] = u.toString().replace(/\/$/, ''); }
  const vno = i.vergi_no.replace(/\s/g, ''), mersis = i.mersis.replace(/\s/g, ''), kep = i.kep.trim().toLowerCase(), unvan = i.unvan.trim().replace(/\s+/g, ' ');
  if (unvan && unvan.length < 3) errs.push('Ticari unvanı tam yazın.');
  if (vno && !(vno.length === 10 ? vknOk(vno) : vno.length === 11 ? tcknOk(vno) : false)) errs.push('Vergi numarası (10 hane) veya şahıs işletmesi için T.C. kimlik numarası (11 hane) geçersiz. Rakamları kontrol edin.');
  if (mersis && !/^\d{16}$/.test(mersis)) errs.push('MERSİS numarası 16 haneli olmalı.');
  if (kep && !(emailOk(kep) && /\.kep\.tr$/.test(kep))) errs.push('KEP adresi ...@hs01.kep.tr biçiminde olmalı.');
  if (i.etbis && !/^[A-Za-z0-9-]{4,40}$/.test(i.etbis.trim())) errs.push('ETBİS kayıt numarasını harf ve rakamla yazın.');
  if (errs.length) throw new AppError(errs.join(' '));
  const legal = { unvan, vergi_dairesi: i.vergi_dairesi.trim(), vergi_no: vno, mersis, etbis: i.etbis.trim() };
  const old = (await t.one('select phone, whatsapp, email, address, social, legal, kep, guest_checkout from tenant_settings'))!;
  const next: Record<string, unknown> = { phone, whatsapp, email, address, social: canon(social), ...legal, kep, guest_checkout: i.guest };
  const prev: Record<string, unknown> = { phone: old.phone, whatsapp: old.whatsapp, email: old.email, address: old.address, social: canon(old.social ?? {}), unvan: old.legal?.unvan ?? '', vergi_dairesi: old.legal?.vergi_dairesi ?? '', vergi_no: old.legal?.vergi_no ?? '', mersis: old.legal?.mersis ?? '', etbis: old.legal?.etbis ?? '', kep: old.kep, guest_checkout: old.guest_checkout };
  const changed = Object.keys(next).filter((k) => String(next[k] ?? '') !== String(prev[k] ?? ''));
  if (!changed.length) return { changed: [] as string[] };
  // Yasal alanlar dışındaki eski anahtarlar (ör. diğer modüllerin eklediği) korunur.
  await t.q('update tenant_settings set phone=$1, whatsapp=$2, email=$3, address=$4, social=$5, legal=legal || $6::jsonb, kep=$7, guest_checkout=$8', [phone, whatsapp, email, address, JSON.stringify(social), JSON.stringify(legal), kep, i.guest]);
  await log(t, tenantId, actor, 'ayar.guncellendi', { alanlar: changed.map((k) => FIELDS[k] ?? k) });
  return { changed };
}

/** Mağaza yayını ve yasal metinler için eksik bilgiler. Yayın denetimiyle aynı kurallar. */
export function missing(s: Record<string, any>) {
  const l = s.legal ?? {}, m: [string, string][] = [];
  if (s.phone.replace(/\D/g, '').length < 10) m.push(['phone', 'Telefon']); if ((s.address ?? '').trim().length < 10) m.push(['address', 'Adres']);
  if ((l.unvan ?? '').trim().length < 3) m.push(['unvan', 'Ticari unvan']); if (!/^\d{10,11}$/.test(l.vergi_no ?? '')) m.push(['vergi_no', 'Vergi / T.C. kimlik no']);
  return m;
}

/** Alan adını barındırmaya bağlama. Vercel erişim bilgisi sunucu ortam değişkenlerinde yoksa hiçbir şey yapılmaz ve bu açıkça söylenir. */
export async function attachHosting(domain: string): Promise<{ status: 'eklendi' | 'bekliyor' | 'hata'; note: string }> {
  const token = process.env.VERCEL_API_TOKEN, project = process.env.VERCEL_PROJECT_ID, team = process.env.VERCEL_TEAM_ID;
  if (!token || !project) return { status: 'bekliyor', note: 'Barındırma bağlantısı platform ekibi tarafından yapılacak.' };
  try {
    const r = await fetch(`https://api.vercel.com/v10/projects/${encodeURIComponent(project)}/domains${team ? `?teamId=${encodeURIComponent(team)}` : ''}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: domain }), signal: AbortSignal.timeout(10000) });
    if (r.ok) return { status: 'eklendi', note: '' };
    const j = (await r.json().catch(() => ({}))) as { error?: { code?: string } };
    if (j.error?.code === 'domain_already_in_use' || r.status === 409) return { status: 'hata', note: 'Bu alan adı başka bir hesapta kullanılıyor. Platform ekibiyle görüşün.' };
    return { status: 'hata', note: 'Barındırma sağlayıcısı alan adını kabul etmedi. Platform ekibine iletildi.' };
  } catch { return { status: 'hata', note: 'Barındırma sağlayıcısına ulaşılamadı. Daha sonra yeniden deneyin.' }; }
}
