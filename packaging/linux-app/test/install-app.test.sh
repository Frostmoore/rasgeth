#!/bin/sh
# Test of install-app.sh in a temporary HOME (p3.20.2): a reinstall keeps the app's settings, an
# install from before p3.20.2 (program and data in ~/.local/share/rasgeth-app) is migrated without
# losing them, the menu entry carries the app id, uninstall keeps the data and --purge removes it.
#   sh packaging/linux-app/test/install-app.test.sh
set -eu
src=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fails=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fails=$((fails + 1)); }
check() { # description, command...
  d=$1; shift
  if "$@"; then ok "$d"; else bad "$d"; fi
}

# A fake bundle in the archive's shape, and fake system tools (the real checks need the libraries).
stage="$tmp/stage"
mkdir -p "$stage/bundle/lib" "$stage/bundle/data/flutter_assets/assets/tray" "$tmp/bin"
cp "$src/install-app.sh" "$src/rasgeth-app.desktop" "$stage/"
printf '#!/bin/sh\necho fake\n' > "$stage/bundle/rasgeth-app"
chmod +x "$stage/bundle/rasgeth-app"
echo lib > "$stage/bundle/lib/libapp.so"
echo tray > "$stage/bundle/data/flutter_assets/assets/tray/tray.png"
echo png > "$stage/rasgeth-app.png"
printf '#!/bin/sh\necho "libwebkit2gtk-4.1.so.0 libayatana-appindicator3.so.1"\n' > "$tmp/bin/ldconfig"
chmod +x "$tmp/bin/ldconfig"

run() { HOME="$tmp/home" XDG_DATA_HOME="" PATH="$tmp/bin:$PATH" sh "$stage/install-app.sh" "$@" >/dev/null; }
mkdir -p "$tmp/home"
unset XDG_DATA_HOME
lib="$tmp/home/.local/lib/rasgeth-app"
data="$tmp/home/.local/share/rasgeth-app"
apps="$tmp/home/.local/share/applications"

echo "== fresh install, reinstall"
run
check "program in the lib folder" test -x "$lib/rasgeth-app"
check "entry named after the app id" test -f "$apps/com.redgiant.companion.desktop"
check "entry's class is the app id" grep -q '^StartupWMClass=com.redgiant.companion$' "$apps/com.redgiant.companion.desktop"
check "entry's Exec points to the lib folder" grep -q "^Exec=\"$lib/rasgeth-app\"" "$apps/com.redgiant.companion.desktop"
check "entry keeps the visible name" grep -q '^Name=Rasgeth App$' "$apps/com.redgiant.companion.desktop"
check "no old entry name" test ! -e "$apps/rasgeth-app.desktop"
mkdir -p "$data"
echo '{"flutter.servers":"x"}' > "$data/shared_preferences.json"
echo 1 > "$data/instance.lock"
echo 2 > "$data/instance.json"
echo old > "$lib/stale-file"
run
check "reinstall keeps shared_preferences.json" grep -q flutter.servers "$data/shared_preferences.json"
check "reinstall keeps instance.lock" test -f "$data/instance.lock"
check "reinstall keeps instance.json" test -f "$data/instance.json"
check "reinstall replaced the program" test ! -e "$lib/stale-file"
check "tray icon installed" test -f "$tmp/home/.local/share/icons/hicolor/64x64/apps/rasgeth-app-tray.png"

echo "== migration from the old layout"
rm -rf "$tmp/home"; mkdir -p "$data" "$apps"
cp -R "$stage/bundle/." "$data/"
echo '{"flutter.servers":"old"}' > "$data/shared_preferences.json"
echo 1 > "$data/instance.lock"
mkdir -p "$data/app-update"; echo l > "$data/app-update/update.log"
cp "$stage/rasgeth-app.desktop" "$apps/rasgeth-app.desktop"
run
check "settings survived" grep -q '"old"' "$data/shared_preferences.json"
check "lock survived" test -f "$data/instance.lock"
check "update log survived" test -f "$data/app-update/update.log"
check "old program binary gone" test ! -e "$data/rasgeth-app"
check "old lib/ gone" test ! -e "$data/lib"
check "old data/ gone" test ! -e "$data/data"
check "program in the lib folder" test -x "$lib/rasgeth-app"
check "old entry removed" test ! -e "$apps/rasgeth-app.desktop"
check "new entry there" test -f "$apps/com.redgiant.companion.desktop"

echo "== uninstall keeps the data, purge removes it"
run --uninstall
check "program gone" test ! -e "$lib"
check "entry gone" test ! -e "$apps/com.redgiant.companion.desktop"
check "settings stay" test -f "$data/shared_preferences.json"
run --purge
check "purge removes the settings" test ! -e "$data"

echo "== refuses a program folder equal to the data folder"
rm -rf "$tmp/home"; mkdir -p "$tmp/home"
if HOME="$tmp/home" XDG_DATA_HOME="$tmp/home/.local/lib" PATH="$tmp/bin:$PATH" sh "$stage/install-app.sh" >/dev/null 2>&1; then
  bad "same folder refused"
else ok "same folder refused"; fi

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
