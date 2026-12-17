import type { Tx } from './db';

export interface Range { from: string; to: string; branchId?: string | null }
const DAY = `(o.created_at at time zone 'Europe/Istanbul')::date`;
const W = `${DAY} between $1 and $2 and ($3::uuid is null or o.branch_id=$3::uuid)`;
const args = (r: Range) => [r.from, r.to, r.branchId ?? null];

export async function summary(t: Tx, r: Range) {
  return (await t.one(`select count(*) filter (where status<>'iptal')::int as orders, count(*) filter (where status='iptal')::int as cancelled,
    coalesce(sum(total) filter (where status<>'iptal'),0)::float8 as revenue, coalesce(avg(total) filter (where status<>'iptal'),0)::float8 as basket,
    coalesce(sum(total) filter (where status='iptal'),0)::float8 as cancelled_total, coalesce(sum(discount) filter (where status<>'iptal'),0)::float8 as discount from orders o where ${W}`, args(r)))!;
}
export const series = (t: Tx, r: Range, unit: 'day' | 'week' | 'month') => t.q<{ d: string; n: number; total: number }>(
  `with g as (select generate_series(date_trunc('${unit === 'day' ? 'day' : unit === 'week' ? 'week' : 'month'}', $1::date), $2::date, interval '1 ${unit === 'day' ? 'day' : unit === 'week' ? 'week' : 'month'}')::date as d)
   select g.d, count(o.id)::int as n, coalesce(sum(o.total),0)::float8 as total from g left join orders o on date_trunc('${unit === 'day' ? 'day' : unit === 'week' ? 'week' : 'month'}', ${DAY})::date=g.d and o.status<>'iptal' and ${W} group by 1 order by 1`, args(r));
export const topProducts = (t: Tx, r: Range, limit = 1000) => t.q<{ name: string; variant_name: string; unit: string; qty: number; n: number; total: number }>(
  `select i.name, i.variant_name, i.unit, sum(coalesce(i.actual_qty,i.qty))::float8 as qty, count(distinct o.id)::int as n, sum(i.line_total)::float8 as total from order_items i join orders o on o.tenant_id=i.tenant_id and o.id=i.order_id
   where o.status<>'iptal' and ${W} group by 1,2,3 order by total desc limit ${limit}`, args(r));
export const orderRows = (t: Tx, r: Range) => t.q(`select o.order_no, o.created_at, o.delivery_date, o.slot_label, o.status, o.method, b.name as branch, o.contact_name, o.subtotal, o.discount, o.delivery_fee, o.total, o.pay_method, o.pay_status from orders o join branches b on b.id=o.branch_id where ${W} order by o.created_at`, args(r));
/** Hazırlık listesi: bir günün siparişlerindeki ürünlerin toplam miktarı. */
export const prepList = (t: Tx, day: string, branchId?: string | null) => t.q(`select i.name, concat_ws('. ', nullif(i.variant_name,''), nullif(i.options_text,'')) as variant_name, i.unit, i.unit_label, sum(i.qty)::float8 as qty, count(*)::int as n, json_agg(json_build_object('no',o.order_no,'qty',i.qty,'id',o.id) order by o.slot_start, o.order_no) as parts
  from order_items i join orders o on o.tenant_id=i.tenant_id and o.id=i.order_id where o.delivery_date=$1 and o.pay_due_at is null and o.status in ('alindi','onaylandi','hazirlaniyor') and o.method<>'masa' and ($2::uuid is null or o.branch_id=$2::uuid) group by 1,2,3,4 order by 1,2`, [day, branchId ?? null]);

/** Türkçe Excel'in doğrudan açtığı CSV. Formül gibi başlayan hücreler zararsız hâle getirilir. */
export function csv(head: string[], rows: unknown[][]) {
  const cell = (v: unknown) => { let s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
}
