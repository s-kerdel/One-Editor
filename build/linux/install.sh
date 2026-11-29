#!/usr/bin/env sh
# Adds One to the app menu (with icon). Run from the unzipped folder; re-run if you move it.
#   ./install.sh            install      ./install.sh --remove   uninstall
DIR="$(cd "$(dirname "$0")" && pwd)"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
FILE="$APPS/one.desktop"
if [ "$1" = "--remove" ]; then rm -f "$FILE"; echo "Removed $FILE"; exit 0; fi
mkdir -p "$APPS"
cat > "$FILE" <<DESK
[Desktop Entry]
Type=Application
Name=One
Comment=Markdown + code editor
Exec="$DIR/one" %F
Icon=$DIR/one.png
Terminal=false
Categories=Utility;TextEditor;Development;
StartupWMClass=One
DESK
chmod +x "$FILE"
update-desktop-database "$APPS" 2>/dev/null
echo "Installed: $FILE (look for \"One\" in your app menu)"
