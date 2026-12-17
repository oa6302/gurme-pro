import { withPlatform, withTenant } from '@/server/db';
import { finishCharge } from '@/server/billing';
import { openAccount, ptCallback } from '@/server/gateway';
import { finishOnline, ownerOf } from '@/server/payments';
/** PayTR'nin sunucudan sunucuya bildirimi. Özeti tutmayan istek hiçbir şeyi değiştirmez; işlenen bildirime yalnızca "OK" döner. */
export async function POST(req: Request) {
  const no = (s: number) => new Response('gecersiz', { status: s }); let f: Record<string, string>; try { f = Object.fromEntries([...(await req.formData())].map(([k, v]) => [k, String(v)])); } catch { return no(400); }
  const p = f.merchant_oid && f.merchant_oid.length < 80 ? await ownerOf(f.merchant_oid) : undefined; if (!p) return no(404);
  const row = p.scope === 'platform' ? await withPlatform((t) => t.one(`select a.* from platform_payment_account a where a.provider='paytr'`)) : await withTenant(p.tenant_id, (t) => t.one(`select a.* from payment_accounts a where a.provider='paytr'`)); if (!row) return no(404);
  const r = ptCallback(openAccount(row as any), f); if (!r) return no(403);
  try { await (p.scope === 'platform' ? finishCharge(p.oid, r) : finishOnline(p.tenant_id, p.oid, r)); } catch (e) { console.error('[paytr]', (e as Error).message); return no(500); } return new Response('OK', { headers: { 'content-type': 'text/plain' } });
}
