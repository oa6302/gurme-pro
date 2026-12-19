// Fatura fotoğrafı veya PDF'inden alan okuma. Yalnızca kullanıcı "Belgeden oku" dediğinde ve paket izin veriyorsa çalışır;
// belge dışında hiçbir işletme verisi gönderilmez. Okunan değerler taslağı doldurur, kesin kayıt yetkili onayıyla oluşur.
import { AppError, type Tx } from './db';
import { aiReady } from './advisor';

export interface ReadResult { supplier: string; taxNo: string; invoiceNo: string; date: string; dueDate: string; currency: string; lines: { description: string; qty: number; unit: string; unitPrice: number; taxRate: number; total: number }[]; subtotal: number | null; tax: number | null; total: number | null; warnings: string[] }
const PROMPT = `Bu bir Türkiye'de düzenlenmiş alış faturası, irsaliyeli fatura veya fiş görüntüsüdür. Yalnızca belgede açıkça okunan değerleri yaz; okuyamadığın alanı boş bırak, tahmin etme.
Sadece şu JSON'u döndür, başka metin yazma:
{"supplier":"satıcı firma adı","taxNo":"satıcının VKN veya TCKN","invoiceNo":"fatura numarası","date":"YYYY-AA-GG","dueDate":"YYYY-AA-GG veya boş","currency":"TRY",
"lines":[{"description":"mal/hizmet adı","qty":0,"unit":"kg|adet|litre|koli|...","unitPrice":0,"taxRate":0,"total":0}],"subtotal":0,"tax":0,"total":0,"warnings":["okunamayan veya şüpheli alanlar"]}
Tutarlar TL cinsinden ondalık sayıdır (ör. 1250.5). taxRate yüzde olarak KDV oranıdır (ör. 1, 10, 20).`;
const num = (v: unknown) => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

export async function readInvoice(t: Tx, tenantId: string, mediaId: string, actor: string): Promise<{ ok: true; result: ReadResult; logId: number } | { ok: false; why: string }> {
  const m = await t.one<{ mime: string; data: Buffer; private: boolean }>('select mime, data, private from media where id=$1', [mediaId]); if (!m) throw new AppError('Belge bulunamadı.');
  if (!aiReady()) { await t.q(`insert into document_processing_logs(tenant_id,media_id,status,engine,actor) values ($1,$2,'hizmet_yok','',$3)`, [tenantId, mediaId, actor]); return { ok: false, why: 'Belge okuma hizmeti bu sunucuda yapılandırılmamış (yapay zekâ anahtarı yok). Fatura bilgilerini elle girin; belge kayda eklenir.' }; }
  const b64 = Buffer.from(m.data).toString('base64'), block = m.mime === 'application/pdf' ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } } : { type: 'image', source: { type: 'base64', media_type: m.mime, data: b64 } };
  const model = process.env.AI_DOC_MODEL ?? process.env.AI_MODEL ?? 'claude-haiku-5-5';
  let text = '';
  try {
    const r = await fetch(`${process.env.ANTHROPIC_API_URL ?? 'https://api.anthropic.com'}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: 2000, messages: [{ role: 'user', content: [block, { type: 'text', text: PROMPT }] }] }), signal: AbortSignal.timeout(60_000) });
    const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error?.message ?? `durum ${r.status}`); text = (j.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
  } catch (e) { await t.q(`insert into document_processing_logs(tenant_id,media_id,status,engine,result,actor) values ($1,$2,'okunamadi',$3,$4,$5)`, [tenantId, mediaId, model, JSON.stringify({ hata: String((e as Error).message).slice(0, 200) }), actor]); return { ok: false, why: 'Belge okunamadı. Bilgileri elle girin.' }; }
  let raw: any; try { raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { raw = null; }
  if (!raw || typeof raw !== 'object') { await t.q(`insert into document_processing_logs(tenant_id,media_id,status,engine,actor) values ($1,$2,'okunamadi',$3,$4)`, [tenantId, mediaId, model, actor]); return { ok: false, why: 'Belgede fatura alanları bulunamadı. Bilgileri elle girin.' }; }
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).slice(0, 60).map((l: any) => ({ description: String(l?.description ?? '').slice(0, 200), qty: num(l?.qty) ?? 0, unit: String(l?.unit ?? '').slice(0, 20), unitPrice: num(l?.unitPrice) ?? 0, taxRate: Math.min(100, Math.max(0, num(l?.taxRate) ?? 0)), total: num(l?.total) ?? 0 })).filter((l: any) => l.description);
  const result: ReadResult = { supplier: String(raw.supplier ?? '').slice(0, 200), taxNo: String(raw.taxNo ?? '').replace(/\D/g, '').slice(0, 11), invoiceNo: String(raw.invoiceNo ?? '').slice(0, 40), date: day(raw.date), dueDate: day(raw.dueDate), currency: String(raw.currency ?? 'TRY').slice(0, 3), lines, subtotal: num(raw.subtotal), tax: num(raw.tax), total: num(raw.total), warnings: (Array.isArray(raw.warnings) ? raw.warnings : []).map(String).slice(0, 10) };
  if (result.currency && result.currency !== 'TRY') result.warnings.push(`Belgenin para birimi ${result.currency}; tutarları TL'ye çevirip girin.`);
  const log = (await t.one<{ id: number }>(`insert into document_processing_logs(tenant_id,media_id,status,engine,result,actor) values ($1,$2,'okundu',$3,$4,$5) returning id`, [tenantId, mediaId, model, JSON.stringify(result), actor]))!;
  return { ok: true, result, logId: log.id };
}
