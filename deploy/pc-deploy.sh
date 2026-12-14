#!/usr/bin/env bash
# Kompyuterda (Git Bash) ishga tushiriladi:  bash deploy/pc-deploy.sh
# Qiladi: git commit + push -> frontend build -> frontend-next.tgz tayyorlaydi.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
say() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
die() { printf '\n\033[1;31mXATO: %s\033[0m\n' "$1"; exit 1; }

# 1) Serverdagi backend manzili (bir marta so'raladi, frontend/.env.production.local ga yoziladi, git'ga tushmaydi)
ENVP="frontend/.env.production.local"
# "/" — API sayt bilan bir domenda (zavodlar.uz/api), frontend so'rovni backendga o'zi uzatadi (BACKEND_URL).
# Bu hostingning bot-tekshiruvi (Imunify360) API so'rovlarini to'smasligi uchun. Standart qiymat shu.
if ! grep -qE '^NEXT_PUBLIC_API_URL=(https://|/$)' "$ENVP" 2>/dev/null; then
  printf 'NEXT_PUBLIC_API_URL=/\n' > "$ENVP"
fi
API_URL="$(grep '^NEXT_PUBLIC_API_URL=' "$ENVP" | cut -d= -f2-)"
echo "Backend manzili: $API_URL"

# Faqat arxivni qayta yaratish:  bash deploy/pc-deploy.sh arxiv   (git va build o'tkazib yuboriladi)
ONLY_ARCHIVE=0; [ "${1:-}" = "arxiv" ] && ONLY_ARCHIVE=1
if [ "$ONLY_ARCHIVE" = 0 ]; then
# 2) Git: o'zgarishlarni ko'rsatish, tasdiq bilan commit va push
say "Git holati"
git rev-parse --abbrev-ref HEAD | grep -qx main || die "main branch'da emassiz"
if [ -n "$(git status --porcelain)" ]; then
  git status --short
  if git status --porcelain | grep -E '(^|/)\.env($|\.)' | grep -v '\.env\.example' >/dev/null; then
    die ".env fayli ro'yxatda bor — commit qilinmaydi. Menga yozing."
  fi
  read -rp "Shu fayllarni commit qilaymi? (h/y): " ok
  [[ "$ok" == h* || "$ok" == H* ]] || die "To'xtatildi, hech narsa commit qilinmadi"
  read -rp "Commit izohi: " msg
  [ -n "$msg" ] || msg="Yangilanish $(date +%Y-%m-%d)"
  git add -A
  git commit -m "$msg"
else
  echo "Yangi o'zgarish yo'q."
fi
say "GitHub'ga push"
git push origin main

# 3) Build
say "Frontend build"
rm -f "$ROOT/frontend-next.tgz"
cd "$ROOT/frontend"
# Git Bash "/" kabi qiymatni Windows yo'liga (C:/Program Files/Git/) aylantirmasin
export MSYS2_ENV_CONV_EXCL='NEXT_PUBLIC_API_URL' MSYS_NO_PATHCONV=1
NEXT_PUBLIC_API_URL="$API_URL" npm run build || die "Build xato bilan tugadi — xatoni menga yuboring"
! grep -rqs "Program Files/Git" .next/static || die "Build ichida noto'g'ri API manzili (Program Files/Git) — menga yozing"
else
  cd "$ROOT/frontend"; rm -f "$ROOT/frontend-next.tgz"
  echo "Faqat arxiv: oxirgi build ishlatiladi."
fi
[ -f .next/BUILD_ID ] || die ".next/BUILD_ID topilmadi — avval build qiling"

# 4) .next/node_modules dagi symlinklar ro'yxati (serverda qayta yaratiladi)
: > .next/deploy-links.txt
if [ -d .next/node_modules ]; then
  for e in .next/node_modules/* .next/node_modules/@*/*; do
    [ -e "$e" ] || [ -L "$e" ] || continue
    name="${e#.next/node_modules/}"
    case "$name" in @*) [[ "$name" == */* ]] || continue ;; esac
    pkg="$(printf '%s' "$name" | sed -E 's/-[0-9a-f]{8,}$//')"
    printf '%s %s\n' "$name" "$pkg" >> .next/deploy-links.txt
  done
fi
echo "Symlinklar:"; cat .next/deploy-links.txt

# 5) Arxiv
say "Arxiv"
tar -czf "$ROOT/frontend-next.tgz" --exclude=.next/dev --exclude=.next/trace --exclude=.next/cache --exclude=.next/node_modules .next
tar -tzf "$ROOT/frontend-next.tgz" | grep '^\.next/BUILD_ID$' >/dev/null || die "Arxiv noto'g'ri"
say "TAYYOR"
echo "Fayl: $ROOT/frontend-next.tgz ($(du -h "$ROOT/frontend-next.tgz" | cut -f1))"
echo "1) Shu faylni cPanel File Manager orqali serverdagi FRONTEND papkasiga yuklang."
echo "2) cPanel Terminal'da bitta buyruq:"
echo "   cd ~/zavodlar-repo && git pull origin main && bash deploy/server-deploy.sh"
