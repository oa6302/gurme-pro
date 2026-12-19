import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { Ctx } from '@/server/web';
import { userWarehouses } from '@/server/warehouse';
import { Tabs } from '@/components/ui';
import type { PickItem } from '@/components/panel-client';
export function DepoTabs({ c, active }: { c: Ctx; active: string }) {
  const s = c.perms.has('stok'), b = c.perms.has('satinalma') && !!c.ent.depo, x = !!c.ent.depo, o = c.perms.has('depo_onay');
  return <Tabs active={`/panel/depo${active}`} items={[...([['', 'Özet', s || o], ['/stok', 'Stok durumu', s], ['/hareketler', 'Hareketler', s], ['/skt', 'Son kullanma', s], ['/transfer', 'Transfer', s && x], ['/sayim', 'Sayım', s && x], ['/rapor', 'Raporlar', s || b], ['/depolar', 'Depolar', o]] as [string, string, boolean][]).filter((x) => x[2]).map(([h, l]) => [`/panel/depo${h}`, l] as [string, string]), ...((b || (s && x)) ? [['/panel/tedarik/satinalma', 'Satın alma'] as [string, string]] : []), ...(b ? [['/panel/tedarik/tedarikciler', 'Tedarikçiler'] as [string, string]] : [])]} />;
}
export const houses = (c: Ctx) => c.tx((t) => userWarehouses(t, c.who));
export const pickItems = (c: Ctx) => c.tx((t) => t.q<PickItem>(`select p.id, p.name, p.unit, p.unit_label, p.barcode, coalesce((select json_agg(json_build_object('id',v.id,'name',v.name) order by v.position) from product_variants v where v.product_id=p.id and v.active),'[]') as variants, coalesce((select json_agg(json_build_object('id',k.id,'name',k.name,'factor',k.factor) order by k.factor) from product_packs k where k.product_id=p.id),'[]') as packs from products p where p.status<>'archived' and p.kind<>'menu' and p.track_stock order by p.name`));
export const Actions = ({ c }: { c: Ctx }) => c.perms.has('stok') ? <><Link className="btn" href="/panel/depo/giris">Ürün girişi</Link><Link className="btn btn-2" href="/panel/depo/cikis">Ürün çıkışı</Link></> : null;
export const go = (u: string): never => redirect(u);
