#!/usr/bin/env bash
# Сборка NEbrow для Linux: папка, архив .tar.gz и пакет .deb.
# Запускать на Linux в папке проекта:  chmod +x build-linux.sh && ./build-linux.sh
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="NEbrow"
PKG="nebrow"
VERSION="$(node -p "require('./package.json').version")"

case "$(uname -m)" in
  x86_64)  ARCH=amd64 ;;
  aarch64) ARCH=arm64 ;;
  *) echo "[ERROR] Unsupported architecture: $(uname -m)"; exit 1 ;;
esac

if [ ! -x node_modules/electron/dist/electron ]; then
  echo "[ERROR] node_modules/electron/dist/electron not found. Run: npm install"
  exit 1
fi

OUT="build/${APP_NAME}-linux"
rm -rf build
mkdir -p "$OUT"

echo "Copying Electron runtime..."
cp -a node_modules/electron/dist/. "$OUT/"

echo "Copying app files..."
mkdir -p "$OUT/resources/app"
for f in main.js preload.js index.html renderer.js styles.css package.json avatar.png icon.ico; do
  if [ -f "$f" ]; then cp "$f" "$OUT/resources/app/"; else echo "[WARN] $f not found, skipped"; fi
done

mv "$OUT/electron" "$OUT/$PKG"

echo "Creating tar.gz..."
tar -czf "build/${APP_NAME}-${VERSION}-linux-${ARCH}.tar.gz" -C build "${APP_NAME}-linux"

if command -v dpkg-deb >/dev/null 2>&1; then
  echo "Creating .deb..."
  DEB="build/deb/${PKG}_${VERSION}_${ARCH}"
  mkdir -p "$DEB/DEBIAN" "$DEB/opt/$APP_NAME" "$DEB/usr/bin" \
           "$DEB/usr/share/applications" "$DEB/usr/share/icons/hicolor/256x256/apps"

  cp -a "$OUT/." "$DEB/opt/$APP_NAME/"
  ln -s "/opt/$APP_NAME/$PKG" "$DEB/usr/bin/$PKG"
  cp avatar.png "$DEB/usr/share/icons/hicolor/256x256/apps/$PKG.png"

  cat > "$DEB/usr/share/applications/$PKG.desktop" <<EOF
[Desktop Entry]
Name=$APP_NAME
Comment=Simple Chromium-based browser
Exec=/opt/$APP_NAME/$PKG %U
Icon=$PKG
Terminal=false
Type=Application
Categories=Network;WebBrowser;
StartupWMClass=$PKG
EOF

  cat > "$DEB/DEBIAN/control" <<EOF
Package: $PKG
Version: $VERSION
Section: web
Priority: optional
Architecture: $ARCH
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, xdg-utils
Maintainer: NEbrow <nebrow@example.com>
Description: NEbrow web browser
 Simple Chromium-based browser built with Electron.
EOF

  cat > "$DEB/DEBIAN/postinst" <<'EOF'
#!/bin/sh
chmod 4755 /opt/NEbrow/chrome-sandbox 2>/dev/null || true
exit 0
EOF
  chmod 755 "$DEB/DEBIAN/postinst"
  find "$DEB" -type d -exec chmod 755 {} +

  dpkg-deb --build --root-owner-group "$DEB" "build/${PKG}_${VERSION}_${ARCH}.deb" >/dev/null
else
  echo "[INFO] dpkg-deb not found, .deb skipped (tar.gz is ready)"
fi

echo
echo "Done. Results in build/:"
ls -1 build | grep -E '\.(tar\.gz|deb)$' || true
