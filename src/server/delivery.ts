import type { Tx } from './db';
import { addDays, slotInstant, today, weekday } from '@/lib/domain';

export type Method = 'delivery' | 'pickup';
export interface SlotOption { id: string; start: string; end: string; left: number }
export interface DayOption { day: string; slots: SlotOption[] }

/** Seçilebilir gün ve saatler. Dolu, kapalı veya hazırlık süresi geçmiş aralıklar listeye hiç girmez. */
export async function availableDays(t: Tx, branchId: string, method: Method, now = new Date(), excludeOrder?: string): Promise<DayOption[]> {
  const s = (await t.one('select lead_hours, max_days from tenant_settings'))!;
  const b = await t.one('select daily_capacity, delivery, pickup from branches where id=$1 and active', [branchId]);
  if (!b || !b[method]) return [];
  const first = today(now), last = addDays(first, s.max_days);
  const slots = await t.q(`select * from delivery_slots where branch_id=$1 and active and method in ('both',$2) order by start_time`, [branchId, method]);
  const closed = new Set((await t.q<{ day: string }>('select day from delivery_closures where branch_id=$1 and day between $2 and $3', [branchId, first, last])).map((r) => r.day));
  const used = await t.q(`select delivery_date as day, slot_id, count(*)::int as n from orders where branch_id=$1 and delivery_date between $2 and $3 and status<>'iptal' and id is distinct from $4::uuid group by 1,2`, [branchId, first, last, excludeOrder ?? null]);
  const perSlot = new Map<string, number>(), perDay = new Map<string, number>();
  for (const u of used) { perSlot.set(u.day + u.slot_id, u.n); perDay.set(u.day, (perDay.get(u.day) ?? 0) + u.n); }
  const out: DayOption[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    if (closed.has(d) || (b.daily_capacity != null && (perDay.get(d) ?? 0) >= b.daily_capacity)) continue;
    const open = slots.filter((x) => x.weekday === weekday(d) && slotInstant(d, x.start_time).getTime() - s.lead_hours * 3600e3 > now.getTime())
      .map((x) => ({ id: x.id, start: x.start_time, end: x.end_time, left: x.capacity - (perSlot.get(d + x.id) ?? 0) })).filter((x) => x.left > 0);
    if (open.length) out.push({ day: d, slots: open });
  }
  return out;
}
