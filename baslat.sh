#!/bin/sh
# GURME PRO deneme sürümü: gerekli paketleri kurar, örnek veriyi yükler, tarayıcıda açılacak adresi yazar.
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Önce Node.js 22 veya üstünü kurun: https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm ci || exit 1
export GP_DEMO=1
[ -d .data ] || npm run demo || exit 1
[ -f .next/BUILD_ID ] || npm run build || exit 1
echo; echo "Adres: http://localhost:3000   (kapatmak için Ctrl+C)"; echo
npm start
