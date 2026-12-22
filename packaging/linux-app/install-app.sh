#!/bin/sh
# Rasgeth App for Linux (G40.12): installs the app from this folder for this user only, with an
# entry in the desktop's menu. Nothing outside the user's home, no administrator.
#
#   ./install-app.sh              install (or update) into ~/.local/share/rasgeth-app
#   ./install-app.sh --uninstall  remove it (the servers it knows stay in its settings)
#
# The app signs in like on a phone: the address (http://127.0.0.1:7600 for a Rasgeth in Docker on
# this computer) and the password. A Rasgeth installed with Docker (install.sh) is also always
# usable from the browser; the app is something more, never needed.
#
# The app before 3.9.0 had another name (folder, menu entry, icon): installing removes them, so
# the menu has one entry. Its settings are kept by the app's id, which did not change.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
data=${XDG_DATA_HOME:-$HOME/.local/share}
dest="$data/rasgeth-app"
entry="$data/applications/rasgeth-app.desktop"
icon="$data/icons/hicolor/512x512/apps/rasgeth-app.png"
# The tray icon as a theme icon (p3.20.2): GNOME's appindicator shows a generic gear for a file
# path, it wants an icon name from the icon theme. The app asks for «rasgeth-app-tray».
tray_icon="$data/icons/hicolor/64x64/apps/rasgeth-app-tray.png"
# Before 3.9.0 (plan 3.9.0, N5): the same app under its old name.
old_dir="$data/rgcompanion"
old_entry="$data/applications/rgcompanion.desktop"
old_icon="$data/icons/hicolor/512x512/apps/rgcompanion.png"

if [ "${1:-}" = "--uninstall" ]; then
  rm -rf "$dest" "$entry" "$icon" "$tray_icon" "$old_dir" "$old_entry" "$old_icon"
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$data/icons/hicolor" >/dev/null 2>&1 || true
  echo "Rasgeth App removed."
  exit 0
fi
[ -x "$here/bundle/rasgeth-app" ] || { echo "No bundle/rasgeth-app next to this script." >&2; exit 1; }
# The Canvas's editors, widgets and «All settings» run in WebKitGTK (G42.0): the app needs it.
if command -v ldconfig >/dev/null 2>&1 && ! ldconfig -p 2>/dev/null | grep -q 'libwebkit2gtk-4.1'; then
  echo "Rasgeth App needs WebKitGTK 4.1. Install it first, then run this again:" >&2
  echo "  Debian, Ubuntu: sudo apt install libwebkit2gtk-4.1-0" >&2
  echo "  Fedora:         sudo dnf install webkit2gtk4.1" >&2
  echo "  Arch:           sudo pacman -S webkit2gtk-4.1" >&2
  exit 1
fi
# The icon in the system tray (G42.17, the app stays there when its window closes): Ayatana
# AppIndicator, which the app is linked with.
if command -v ldconfig >/dev/null 2>&1 && ! ldconfig -p 2>/dev/null | grep -q 'libayatana-appindicator3'; then
  echo "Rasgeth App needs Ayatana AppIndicator. Install it first, then run this again:" >&2
  echo "  Debian, Ubuntu: sudo apt install libayatana-appindicator3-1" >&2
  echo "  Fedora:         sudo dnf install libayatana-appindicator-gtk3" >&2
  echo "  Arch:           sudo pacman -S libayatana-appindicator" >&2
  exit 1
fi
rm -rf "$dest.new"
mkdir -p "$dest.new" "$data/applications" "$(dirname "$icon")"
cp -R "$here/bundle/." "$dest.new/"
rm -rf "$dest"
mv "$dest.new" "$dest"
cp "$here/rasgeth-app.png" "$icon"
tray_src="$dest/data/flutter_assets/assets/tray/tray.png"
if [ -f "$tray_src" ]; then
  mkdir -p "$(dirname "$tray_icon")"
  cp "$tray_src" "$tray_icon"
fi
# Refresh the theme's cache (ignored when the tool is missing or fails).
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$data/icons/hicolor" >/dev/null 2>&1 || true
sed "s|@EXEC@|$dest/rasgeth-app|" "$here/rasgeth-app.desktop" > "$entry"
chmod 644 "$entry"
rm -rf "$old_dir" "$old_entry" "$old_icon"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$data/applications" >/dev/null 2>&1 || true
echo "Rasgeth App installed: $dest (in the menu as Rasgeth App)."
