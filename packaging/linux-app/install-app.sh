#!/bin/sh
# Rasgeth App for Linux (G40.12): installs the app from this folder for this user only, with an
# entry in the desktop's menu. Nothing outside the user's home, no administrator.
#
#   ./install-app.sh              install (or update) the program into ~/.local/lib/rasgeth-app
#   ./install-app.sh --uninstall  remove the program and the menu entry (the settings stay)
#   ./install-app.sh --purge      like --uninstall, and also remove the settings (~/.local/share/rasgeth-app)
#
# The program and the app's data are in two folders (p3.20.2). The app keeps its settings (saved
# servers, the single-copy lock) in ~/.local/share/rasgeth-app (path_provider: $XDG_DATA_HOME/<executable
# name>); before p3.20.2 this script installed the program into that same folder and replaced it whole,
# so every reinstall wiped the settings. The program now lives in ~/.local/lib/rasgeth-app, which never
# holds data, and an old install is migrated: only the program's own files are removed from the data folder.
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
# The program: a folder that never holds data, so replacing it whole is safe.
dest="${HOME}/.local/lib/rasgeth-app"
# The app's data (path_provider's folder); the program of installs before p3.20.2 was in it too.
appdata="$data/rasgeth-app"
# The menu entry is named after the app's id: GNOME matches a window to its entry by the Wayland
# app_id, which is the application id `com.redgiant.companion` (g_set_prgname in linux/). The id itself
# is not changed: it names the app's stored data on the other systems.
entry="$data/applications/com.redgiant.companion.desktop"
old_entry_id="$data/applications/rasgeth-app.desktop"
icon="$data/icons/hicolor/512x512/apps/rasgeth-app.png"
# The tray icon as a theme icon (p3.20.2): GNOME's appindicator shows a generic gear for a file
# path, it wants an icon name from the icon theme. The app asks for «rasgeth-app-tray».
tray_icon="$data/icons/hicolor/64x64/apps/rasgeth-app-tray.png"
# Before 3.9.0 (plan 3.9.0, N5): the same app under its old name.
old_dir="$data/rgcompanion"
old_entry="$data/applications/rgcompanion.desktop"
old_icon="$data/icons/hicolor/512x512/apps/rgcompanion.png"

# Never remove a folder that may hold the app's data.
[ "$dest" != "$appdata" ] || { echo "The program folder and the data folder are the same: refusing." >&2; exit 1; }

# The program's files an install before p3.20.2 left in the data folder: removed one by one, the data
# (shared_preferences.json, instance.*, anything else) stays.
remove_old_program() {
  [ -f "$appdata/rasgeth-app" ] || return 0
  for n in rasgeth-app lib data; do rm -rf "${appdata:?}/$n"; done
}

if [ "${1:-}" = "--uninstall" ] || [ "${1:-}" = "--purge" ]; then
  rm -rf "$dest" "$entry" "$old_entry_id" "$icon" "$tray_icon" "$old_dir" "$old_entry" "$old_icon"
  remove_old_program
  if [ "${1:-}" = "--purge" ]; then rm -rf "$appdata"; fi
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$data/icons/hicolor" >/dev/null 2>&1 || true
  if [ "${1:-}" = "--purge" ]; then echo "Rasgeth App removed, with its settings."; else echo "Rasgeth App removed (its settings stay)."; fi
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
# An install before p3.20.2: its program files leave the data folder, its settings stay.
remove_old_program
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
rm -f "$old_entry_id"
rm -rf "$old_dir" "$old_entry" "$old_icon"
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$data/applications" >/dev/null 2>&1 || true
echo "Rasgeth App installed: $dest (in the menu as Rasgeth App)."
