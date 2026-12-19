/** Tarayıcı bilgisinden okunur cihaz etiketi: "Chrome, Windows". IP veya tam tarayıcı dizesi saklanmaz. */
export function deviceLabel(ua: string | null | undefined): string {
  const u = ua ?? '';
  if (!u) return 'Bilinmeyen cihaz';
  if (/GurmePro|Capacitor/i.test(u)) return `GURME PRO uygulaması, ${/iPhone|iPad/.test(u) ? 'iOS' : 'Android'}`;
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /CrOS/.test(u) ? 'Chromebook' : /Linux/.test(u) ? 'Linux' : 'Bilinmeyen sistem';
  const br = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /SamsungBrowser/.test(u) ? 'Samsung Internet' : /YaBrowser/.test(u) ? 'Yandex' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\/|CriOS/.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Tarayıcı';
  return `${br}, ${os}`;
}
