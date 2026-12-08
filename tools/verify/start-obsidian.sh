#!/usr/bin/env bash
# Starts Obsidian under Xvfb with a scratch vault that already contains BookBat.
#
# Why the namespace: this VM has no root. Obsidian needs GTK/NSS/X11 libraries that
# are unpacked into a private prefix (tools/verify/fetch-linux-libs.sh), and Xvfb
# insists on running `/usr/bin/xkbcomp`, which does not exist here. Inside a user
# and mount namespace we bind a directory that contains xkbcomp (plus links to the
# real /usr/bin) over /usr/bin. Nothing outside /tmp/bookbat and that namespace is
# modified.
#
# Usage: tools/verify/start-obsidian.sh
set -euo pipefail

ROOT="${BOOKBAT_ROOT:-/tmp/bookbat}"
PREFIX="$ROOT/sysroot"
VAULT="$ROOT/vault"
PROFILE="$ROOT/profile"
HOME_DIR="$ROOT/home"
PORT="${BOOKBAT_CDP_PORT:-9222}"
DISPLAY_NUM="${BOOKBAT_DISPLAY:-:99}"
OBSIDIAN="$ROOT/obsidian/opt/Obsidian/obsidian"
VAULT_ID="0b00c0de1a2b3c4d"

if [ ! -x "$PREFIX/usr/bin/Xvfb" ]; then
  echo "Xvfb is missing; run tools/verify/fetch-linux-libs.sh $PREFIX first" >&2
  exit 1
fi
if [ ! -x "$OBSIDIAN" ]; then
  echo "Obsidian is not extracted at $OBSIDIAN" >&2
  exit 1
fi

mkdir -p "$VAULT/.obsidian/plugins/bookbat" "$PROFILE" "$HOME_DIR/.config/obsidian" "$ROOT/newbin"

# Install the freshly built plugin into the scratch vault.
cp "$(dirname "$0")/../../main.js" "$VAULT/.obsidian/plugins/bookbat/main.js"
cp "$(dirname "$0")/../../manifest.json" "$VAULT/.obsidian/plugins/bookbat/manifest.json"
cp "$(dirname "$0")/../../styles.css" "$VAULT/.obsidian/plugins/bookbat/styles.css"
printf '["bookbat"]' > "$VAULT/.obsidian/community-plugins.json"
printf '{"safeMode": false, "communityPluginsEnabled": true}' > "$VAULT/.obsidian/app.json"

cp "$(dirname "$0")/../../tests/fixtures/bookbat-sample.epub" "$VAULT/bookbat-sample.epub"

# Start each verification run from a clean workspace and empty plugin data.
rm -f "$VAULT/.obsidian/workspace.json" "$VAULT/.obsidian/workspace-mobile.json" \
  "$VAULT/.obsidian/plugins/bookbat/data.json"

# Obsidian only opens a folder passed on the command line after a confirmation
# prompt, so register the vault as the last opened one instead.
cat > "$HOME_DIR/.config/obsidian/obsidian.json" <<REGISTRY
{"vaults":{"$VAULT_ID":{"path":"$VAULT","ts":1767225600000,"open":true}}}
REGISTRY

cat > "$ROOT/inner.sh" <<INNER
set -euo pipefail

mkdir -p "$ROOT/origbin" "$ROOT/newbin"
if [ ! -d "$ROOT/origbin/bash" ]; then
  mount --bind /usr/bin "$ROOT/origbin"
fi
for entry in "$ROOT/origbin"/*; do
  ln -sfn "\$entry" "$ROOT/newbin/\$(basename "\$entry")"
done
cp -f "$PREFIX/usr/bin/xkbcomp" "$ROOT/newbin/xkbcomp"
chmod +x "$ROOT/newbin/xkbcomp"
mount --bind "$ROOT/newbin" /usr/bin

export LD_LIBRARY_PATH="$PREFIX/usr/lib/x86_64-linux-gnu:$PREFIX/lib/x86_64-linux-gnu:$PREFIX/usr/lib"
export PATH="$PREFIX/usr/bin:/usr/bin:/bin"
export XDG_DATA_DIRS="$PREFIX/usr/share:/usr/share"
export FONTCONFIG_PATH="$PREFIX/etc/fonts"
export HOME="$HOME_DIR"
export DISPLAY="$DISPLAY_NUM"

rm -f "/tmp/.X${DISPLAY_NUM#:}-lock"
setsid "$PREFIX/usr/bin/Xvfb" "$DISPLAY_NUM" -screen 0 1440x1000x24 -nolisten tcp \
  -xkbdir "$PREFIX/usr/share/X11/xkb" >"$ROOT/xvfb.log" 2>&1 </dev/null &
echo \$! > "$ROOT/xvfb.pid"

for _ in \$(seq 1 60); do
  [ -S "/tmp/.X11-unix/X${DISPLAY_NUM#:}" ] && break
  sleep 0.2
done
INNER

unshare -rm bash "$ROOT/inner.sh"

export LD_LIBRARY_PATH="$PREFIX/usr/lib/x86_64-linux-gnu:$PREFIX/lib/x86_64-linux-gnu:$PREFIX/usr/lib"
export PATH="$PREFIX/usr/bin:/usr/bin:/bin"
export XDG_DATA_DIRS="$PREFIX/usr/share:/usr/share"
export FONTCONFIG_PATH="$PREFIX/etc/fonts"
export HOME="$HOME_DIR"
export DISPLAY="$DISPLAY_NUM"
export GDK_BACKEND=x11
export NO_AT_BRIDGE=1

setsid "$OBSIDIAN" --no-sandbox --disable-gpu --disable-dev-shm-usage --disable-software-rasterizer \
  --ozone-platform=x11 --remote-debugging-port="$PORT" \
  >"$ROOT/obsidian.log" 2>&1 </dev/null &
echo $! > "$ROOT/obsidian.pid"

for _ in $(seq 1 80); do
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/json/version" > "$ROOT/version.json" 2>/dev/null; then
    echo "CDP ready on port $PORT"
    exit 0
  fi
  sleep 1
done

echo "Obsidian did not expose CDP. Last log lines:" >&2
tail -30 "$ROOT/obsidian.log" >&2
exit 1
