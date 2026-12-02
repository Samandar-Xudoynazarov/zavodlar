#!/usr/bin/env bash
# Serverda (cPanel Terminal):  cd ~/zavodlar-repo && git pull origin main && bash deploy/server-deploy.sh
# Qiladi: frontend-next.tgz ni tekshiradi -> yangi .next ni joyiga qo'yadi (eskisini .next-old da saqlaydi)
#         -> symlinklarni yaratadi -> frontend va (kerak bo'lsa) backendni qayta ishga tushiradi -> arxivni o'chiradi.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
CONF="$HOME/.zavodlar-deploy"
say() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
die() { printf '\n\033[1;31mXATO: %s\033[0m\n' "$1"; exit 1; }

# Sozlama: frontend ilovasi papkasi (bir marta so'raladi)
FRONTEND_DIR=""; LAST_COMMIT=""
[ -f "$CONF" ] && . "$CONF"
if [ -z "$FRONTEND_DIR" ]; then
  echo "cPanel 'Setup Node.js App' dagi FRONTEND ilovasining papkasi (Application root)."
  read -rp "To'liq yo'l (masalan $HOME/zavodlar-frontend): " FRONTEND_DIR
fi
FRONTEND_DIR="${FRONTEND_DIR%/}"
[ -f "$FRONTEND_DIR/package.json" ] || die "$FRONTEND_DIR ichida package.json yo'q — papka noto'g'ri"
[ -d "$FRONTEND_DIR/node_modules" ] || die "$FRONTEND_DIR/node_modules yo'q — cPanel'da 'Run NPM Install' qiling"

# Arxivni topish
TGZ=""
for c in "$FRONTEND_DIR/frontend-next.tgz" "$HOME/frontend-next.tgz" "$REPO/frontend-next.tgz"; do [ -f "$c" ] && TGZ="$c" && break; done
[ -n "$TGZ" ] || die "frontend-next.tgz topilmadi. Uni $FRONTEND_DIR ga yuklang"
echo "Arxiv: $TGZ"
tar -tzf "$TGZ" | grep '^\.next/BUILD_ID$' >/dev/null || die "Arxiv buzilgan yoki noto'g'ri"

# Yangi build'ni vaqtinchalik papkaga ochish
say "Arxivni ochish"
TMPD="$FRONTEND_DIR/.deploy-tmp"
rm -rf "$TMPD"; mkdir -p "$TMPD"
tar -xzf "$TGZ" -C "$TMPD"
[ -f "$TMPD/.next/BUILD_ID" ] || die "Ochilgan build ichida BUILD_ID yo'q"

# Symlinklar (yangi .next ichida, joyiga qo'yishdan oldin)
mkdir -p "$TMPD/.next/node_modules"
if [ -s "$TMPD/.next/deploy-links.txt" ]; then
  while read -r name pkg; do
    [ -n "$name" ] || continue
    [ -e "$FRONTEND_DIR/node_modules/$pkg" ] || die "node_modules/$pkg serverda yo'q — cPanel'da 'Run NPM Install' qiling"
    mkdir -p "$(dirname "$TMPD/.next/node_modules/$name")"
    depth="$(printf '%s' "$name" | tr -cd '/' | wc -c)"
    up="../.."; for ((i=0;i<depth;i++)); do up="../$up"; done
    ln -sfn "$up/node_modules/$pkg" "$TMPD/.next/node_modules/$name"
    echo "symlink: .next/node_modules/$name -> node_modules/$pkg"
  done < "$TMPD/.next/deploy-links.txt"
fi

# Almashtirish: eski .next -> .next-old (orqaga qaytarish uchun)
say "Yangi versiyani qo'yish"
rm -rf "$FRONTEND_DIR/.next-old"
[ -d "$FRONTEND_DIR/.next" ] && mv "$FRONTEND_DIR/.next" "$FRONTEND_DIR/.next-old"
mv "$TMPD/.next" "$FRONTEND_DIR/.next"
rm -rf "$TMPD"

# Qayta ishga tushirish (Passenger)
restart() { mkdir -p "$1/tmp" && touch "$1/tmp/restart.txt" && echo "qayta ishga tushirildi: $1"; }
say "Qayta ishga tushirish"
restart "$FRONTEND_DIR"
NOW="$(git -C "$REPO" rev-parse HEAD)"
if [ -z "$LAST_COMMIT" ] || ! git -C "$REPO" diff --quiet "$LAST_COMMIT" "$NOW" -- backend/ 2>/dev/null; then
  restart "$REPO/backend"
else
  echo "backend o'zgarmagan — qayta ishga tushirilmadi"
fi

rm -f "$TGZ"
printf 'FRONTEND_DIR=%q\nLAST_COMMIT=%q\n' "$FRONTEND_DIR" "$NOW" > "$CONF"
say "TAYYOR ($(git -C "$REPO" log -1 --format='%h %s'))"
echo "Saytni oching va tekshiring. Biror narsa buzilsa, eski versiyaga qaytarish:"
echo "  cd $FRONTEND_DIR && rm -rf .next && mv .next-old .next && touch tmp/restart.txt"
