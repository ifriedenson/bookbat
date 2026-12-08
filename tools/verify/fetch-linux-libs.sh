#!/usr/bin/env bash
# BookBat verification helper.
#
# Obsidian is an Electron app and needs GTK 3, NSS, X11/Xvfb, fonts and friends.
# This VM has no root and no apt lists, so this script asks apt (as a normal user,
# with all of its state redirected into a scratch directory) which packages would
# satisfy the requested names, downloads those .debs and unpacks them into a
# private prefix. Nothing outside the prefix and the scratch directory is touched.
#
# Usage: tools/verify/fetch-linux-libs.sh [prefix] [extra package ...]
set -euo pipefail

PREFIX="${1:-/tmp/bookbat/sysroot}"
shift || true
APT_DIR="${BOOKBAT_APT_DIR:-/tmp/bookbat/apt}"

mkdir -p "$PREFIX" "$APT_DIR/lists/partial" "$APT_DIR/cache/archives/partial" "$APT_DIR/cache"

if [ ! -f "$APT_DIR/sources.list" ]; then
  cat > "$APT_DIR/sources.list" <<'EOF'
deb http://archive.ubuntu.com/ubuntu noble main universe
deb http://archive.ubuntu.com/ubuntu noble-updates main universe
EOF
fi

APT_OPTS=(
  -o "Dir::State::lists=$APT_DIR/lists"
  -o "Dir::Cache=$APT_DIR/cache"
  -o "Dir::Etc::sourcelist=$APT_DIR/sources.list"
  -o "Dir::Etc::sourceparts=/dev/null"
  -o "APT::Get::List-Cleanup=0"
)

apt-get "${APT_OPTS[@]}" update -qq

PACKAGES=(
  xvfb
  x11-xkb-utils
  libgtk-3-0t64
  libnss3
  libnspr4
  libgbm1
  libasound2t64
  libatk1.0-0t64
  libatk-bridge2.0-0t64
  libatspi2.0-0t64
  libcups2t64
  libdrm2
  libxkbcommon0
  libxcomposite1
  libxdamage1
  libxfixes3
  libxrandr2
  libxss1
  libpango-1.0-0
  libcairo2
  libexpat1
  libdbus-1-3
  libx11-xcb1
  libxtst6
  libsecret-1-0
  libnotify4
  libglib2.0-0t64
  fonts-dejavu-core
)

if [ "$#" -gt 0 ]; then
  PACKAGES+=("$@")
fi

apt-get "${APT_OPTS[@]}" --print-uris -y install "${PACKAGES[@]}" \
  | sed -n "s/^'\([^']*\.deb\)'.*/\1/p" > "$APT_DIR/urls.txt"

echo "packages to fetch: $(wc -l < "$APT_DIR/urls.txt")"

cd "$APT_DIR/cache"
while read -r url; do
  file="$(basename "$url")"
  if [ ! -f "$file" ]; then
    curl -fsSL --retry 3 -o "$file" "$url"
  fi
done < "$APT_DIR/urls.txt"

for deb in ./*.deb; do
  dpkg-deb -x "$deb" "$PREFIX"
done

echo "prefix ready: $PREFIX"
