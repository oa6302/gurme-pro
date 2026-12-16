// Android uygulaması (Capacitor) köprüsü. Tarayıcıda hiçbir şey yapmaz; eklentiler yalnızca mobile/ projesinde bulunur.
import { Capacitor, registerPlugin } from '@capacitor/core';
export const isNative = () => typeof window !== 'undefined' && Capacitor.isNativePlatform();
export const Push = registerPlugin<any>('PushNotifications'), Files = registerPlugin<any>('Filesystem'), Share = registerPlugin<any>('Share');
const base64 = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
/** Android WebView navigator.share ve dosya indirmeyi desteklemez; görsel önbelleğe yazılıp sistemin paylaşım menüsü açılır. */
export async function nativeShare(o: { title: string; text?: string; url?: string; file?: File }) { const files = o.file ? [(await Files.writeFile({ path: o.file.name, data: await base64(o.file), directory: 'CACHE' })).uri] : undefined; await Share.share({ title: o.title, text: o.text, url: o.url, files, dialogTitle: o.title }).catch(() => {}); }
let wired = false;
/** Bildirime dokununca ilgili ekranı açar. Yalnızca aynı siteye giden bağlantı kabul edilir. */
export function wireNative() { if (wired || !isNative()) return; wired = true; void Push.addListener('pushNotificationActionPerformed', (a: any) => { try { const u = new URL(a.notification?.data?.url ?? '', location.origin); if (u.origin === location.origin) location.href = u.href; } catch { /* yok say */ } }); }
