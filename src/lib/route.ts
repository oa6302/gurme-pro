// Rota sıralama: önce teslimat saatleri, aynı saat içinde en kısa yol (en yakın komşu + 2-opt). Saf hesap, ağ erişimi yok.
export interface Pt { lat: number; lng: number }
export interface Stop extends Partial<Pt> { id: string; slot: string }
export const valid = (p: Partial<Pt> | null | undefined): p is Pt => p?.lat != null && p?.lng != null && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);
export function km(a: Pt, b: Pt) { const R = Math.PI / 180, s = Math.sin(((b.lat - a.lat) * R) / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin(((b.lng - a.lng) * R) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(s)); }
/** Sokak yolu kuş uçuşundan uzundur; sağlayıcı yokken 1,3 katsayı ve saatte 25 km kullanılır. */
export const ROAD = 1.3, KMH = 25, SERVICE_MIN = 5;
export type Cost = (a: Pt, b: Pt) => { km: number; min: number };
export const crow: Cost = (a, b) => { const d = km(a, b) * ROAD; return { km: d, min: (d / KMH) * 60 }; };
const len = (start: Pt | null, p: Pt[], c: Cost) => { let t = 0, at = start; for (const x of p) { if (at) t += c(at, x).min; at = x; } return t; };
export function orderStops(depot: Pt | null, stops: Stop[], cost: Cost = crow) {
  const out: { id: string; km: number | null; min: number; located: boolean; slot: string }[] = []; let at = depot;
  for (const slot of [...new Set(stops.map((s) => s.slot))].sort()) {
    const g = stops.filter((s) => s.slot === slot), yes = g.filter((s) => valid(s)) as (Stop & Pt)[], no = g.filter((s) => !valid(s)); let path: (Stop & Pt)[] = []; const rest = [...yes]; let cur = at;
    while (rest.length) { let k = 0; if (cur) rest.forEach((r, i) => { if (cost(cur!, r).min < cost(cur!, rest[k]).min) k = i; }); const [n] = rest.splice(k, 1); path.push(n); cur = n; }
    for (let better = true, n = 0; better && n < 60; n++) { better = false; const base = len(at, path, cost); outer: for (let i = 0; i < path.length - 1; i++) for (let j = i + 1; j < path.length; j++) { const p = [...path.slice(0, i), ...path.slice(i, j + 1).reverse(), ...path.slice(j + 1)]; if (len(at, p, cost) < base - 1e-6) { path = p; better = true; break outer; } } }
    for (const s of path) { const c = at ? cost(at, s) : null; out.push({ id: s.id, km: c?.km ?? null, min: c?.min ?? 0, located: true, slot }); at = s; }
    for (const s of no) out.push({ id: s.id, km: null, min: 10, located: false, slot });
  }
  return out;
}
/** Google/Apple harita bağlantısından veya "37.15, 38.79" metninden konum okur. */
export function parsePoint(v: string): Pt | null { const m = /@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/.exec(v) ?? /[?&](?:q|query|ll|destination)=(-?\d{1,2}\.\d{3,})(?:,|%2C)(-?\d{1,3}\.\d{3,})/i.exec(v) ?? /^\s*(-?\d{1,2}\.\d{3,})\s*[,; ]\s*(-?\d{1,3}\.\d{3,})\s*$/.exec(v); const p = m ? { lat: Number(m[1]), lng: Number(m[2]) } : null; return valid(p) ? p : null; }
export const mapsLink = (from: Pt | null, pts: (Pt | string)[]) => { const s = (p: Pt | string) => (typeof p === 'string' ? p : `${p.lat},${p.lng}`), d = pts.at(-1); if (!d) return ''; return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', ...(from ? { origin: s(from) } : {}), destination: s(d), ...(pts.length > 1 ? { waypoints: pts.slice(0, -1).slice(0, 9).map(s).join('|') } : {}), travelmode: 'driving' })}`; };
