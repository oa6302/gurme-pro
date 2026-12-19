import { panelCtx } from '@/server/web';
import { log } from '@/server/tenants';
import { csv } from '@/server/reports';
import { xlsx, type Sheet } from '@/server/xlsx';
import { LEDGER, PAY_METHODS, reports } from '@/server/procurement';
import { addDays, today, unitLabel } from '@/lib/domain';
const D = /^\d{4}-\d\d-\d\d$/, tl = (k: number | null | undefined) => (k == null ? null : Math.round(k) / 100);
/** Tedarik raporu: tedarikçi, fatura, ödeme, cari hareket ve ürün alışları. Excel veya CSV. */
export async function GET(req: Request) {
  const c = await panelCtx(); if (!c) return new Response('Giriş yapın.', { status: 401 });
  const q = new URL(req.url).searchParams, m = c.perms.has('cari'), cost = c.perms.has('maliyet'); if (!c.perms.has('satinalma') && !m) return new Response('Yetkiniz yok.', { status: 403 });
  const to = D.test(q.get('bit') ?? '') ? q.get('bit')! : today(), from = D.test(q.get('bas') ?? '') ? q.get('bas')! : addDays(to, -89), r = q.get('r') ?? 'hepsi';
  const data = await c.tx(async (t) => ({ rep: await reports(t, from, to), inv: await t.q(`select v.no, v.invoice_no, s.name, v.invoice_date, v.due_date, v.kind, v.status, v.subtotal, v.discount, v.tax, v.total, coalesce((select sum(amount) from payment_allocations a where a.invoice_id=v.id and not a.void),0)::int as paid, v.match_status from purchase_invoices v join suppliers s on s.id=v.supplier_id where v.invoice_date between $1 and $2 order by v.invoice_date`, [from, to]),
    led: m ? await t.q(`select x.day, s.name, x.kind, x.amount, x.note, x.actor from supplier_account_transactions x join suppliers s on s.id=x.supplier_id where x.day between $1 and $2 order by x.day, x.id`, [from, to]) : [] }));
  const sheets: Sheet[] = [
    { name: 'Tedarikçiler', head: ['Tedarikçi', 'Alış (TL)', 'Fatura sayısı', ...(m ? ['Borç (TL)', 'Ort. gecikme (gün)'] : [])], rows: data.rep.bySupplier.map((s) => [s.name, tl(s.bought), s.n, ...(m ? [tl(s.balance), s.late_days == null ? null : Math.round(s.late_days)] : [])]) },
    { name: 'Faturalar', head: ['Kayıt', 'Fatura no', 'Tedarikçi', 'Tarih', 'Son ödeme', 'Tür', 'Durum', 'Ara toplam', 'İndirim', 'KDV', 'Toplam', 'Ödenen', 'Kalan', 'Karşılaştırma'], rows: data.inv.map((v) => [v.no, v.invoice_no, v.name, v.invoice_date, v.due_date, v.kind, v.status, tl(v.subtotal), tl(v.discount), tl(v.tax), tl(v.total), tl(v.paid), tl(v.kind === 'iade' ? 0 : v.total - v.paid), v.match_status]) },
    ...(m ? [{ name: 'Ödemeler', head: ['Tarih', 'No', 'Tedarikçi', 'Yöntem', 'Tutar (TL)', 'Durum'], rows: data.rep.payments.map((p) => [p.day, p.no, p.name, PAY_METHODS[p.method], tl(p.amount), p.void_at ? 'İptal' : 'Geçerli']) }, { name: 'Cari hareketler', head: ['Tarih', 'Tedarikçi', 'İşlem', 'Tutar (TL, + borç)', 'Açıklama', 'Kaydeden'], rows: data.led.map((x) => [x.day, x.name, LEDGER[x.kind], tl(x.amount), x.note, x.actor]) }] : []),
    { name: 'Ürün alışları', head: ['Ürün', 'Miktar', 'Birim', ...(cost ? ['Maliyet (TL)', 'Son alış fiyatı (TL)'] : [])], rows: data.rep.byProduct.map((p) => [p.name, p.qty, p.unit === 'gram' ? 'g' : p.unit === 'ml' ? 'ml' : unitLabel(p.unit, p.unit_label), ...(cost ? [tl(p.cost), tl(p.last_price)] : [])]) },
  ];
  await c.tx((t) => log(t, c.tenantId, { id: c.user.id, name: c.user.name }, 'rapor.indirildi', { tur: `tedarik-${r}`, from, to }));
  const pick = r === 'tedarikci' ? sheets[0] : r === 'fatura' ? sheets[1] : r === 'odeme' && m ? sheets[2] : null, name = `${c.tenant.slug}-tedarik-${r}-${from}-${to}`;
  const H = (type: string, ext: string) => ({ 'content-type': type, 'content-disposition': `attachment; filename="${name}.${ext}"`, 'cache-control': 'no-store' });
  if (q.get('f') === 'csv' && pick) return new Response(csv(pick.head, pick.rows), { headers: H('text/csv; charset=utf-8', 'csv') });
  return new Response(new Uint8Array(xlsx(pick ? [pick] : sheets)), { headers: H('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx') });
}
