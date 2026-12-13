#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
WORKSPACE_DIR="${REPOPULSE_WORKSPACE:-$(cd "$ROOT_DIR/.." && pwd)}"
BUILD_DIR="$ROOT_DIR/native/build"
APP_BUNDLE="$BUILD_DIR/RepoPulse.app"
INSTALL_PATH="/Applications/RepoPulse.app"
DO_INSTALL=1

for arg in "$@"; do
  case "$arg" in
    --no-install) DO_INSTALL=0 ;;
  esac
done

NODE_BIN="$(command -v node)"
if [[ -z "$NODE_BIN" ]]; then
  echo "Error: node binary not found in PATH" >&2
  exit 1
fi

echo "[1/5] Building Vite frontend..."
(cd "$ROOT_DIR" && npm run build)

echo "[2/5] Preparing RepoPulse.app bundle..."
rm -rf "$BUILD_DIR"
mkdir -p "$APP_BUNDLE/Contents/MacOS" \
         "$APP_BUNDLE/Contents/Resources/app/server" \
         "$APP_BUNDLE/Contents/Resources/app/src/lib"

cp "$ROOT_DIR/native/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp -R "$ROOT_DIR/dist" "$APP_BUNDLE/Contents/Resources/app/dist"
cp "$ROOT_DIR/server/"*.ts "$APP_BUNDLE/Contents/Resources/app/server/"
cp "$ROOT_DIR/src/lib/types.ts" "$ROOT_DIR/src/lib/git-analytics.ts" "$APP_BUNDLE/Contents/Resources/app/src/lib/"
printf '{\n  "type": "module"\n}\n' > "$APP_BUNDLE/Contents/Resources/app/package.json"

"$NODE_BIN" -e '
  const fs = require("node:fs");
  const [outPath, nodePath, workspaceRoot] = process.argv.slice(1);
  fs.writeFileSync(outPath, `${JSON.stringify({ nodePath, workspaceRoot }, null, 2)}\n`, "utf8");
' "$APP_BUNDLE/Contents/Resources/runtime-config.json" "$NODE_BIN" "$WORKSPACE_DIR"

echo "[3/5] Generating AppIcon.icns..."
ICONSET_DIR="$BUILD_DIR/AppIcon.iconset"
swift "$ROOT_DIR/native/generate-icon.swift" "$ICONSET_DIR"
iconutil -c icns "$ICONSET_DIR" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET_DIR"

echo "[4/5] Compiling Swift WKWebView shell..."
swiftc -O \
  -framework AppKit \
  -framework WebKit \
  "$ROOT_DIR/native/RepoPulseApp.swift" \
  -o "$APP_BUNDLE/Contents/MacOS/RepoPulse"

codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

BUNDLE_SIZE="$(du -sh "$APP_BUNDLE" | awk '{print $1}')"
echo "Built $APP_BUNDLE ($BUNDLE_SIZE)"

if [[ "$DO_INSTALL" -eq 1 ]]; then
  echo "[5/5] Installing to $INSTALL_PATH..."
  if pgrep -x "RepoPulse" >/dev/null 2>&1; then
    osascript -e 'tell application "RepoPulse" to quit' >/dev/null 2>&1 || true
    sleep 1
    pkill -TERM -x "RepoPulse" >/dev/null 2>&1 || true
    sleep 0.5
  fi
  rm -rf "$INSTALL_PATH"
  cp -R "$APP_BUNDLE" "$INSTALL_PATH"
  codesign --verify --deep --strict "$INSTALL_PATH"
  echo "Installed: $INSTALL_PATH"
  ls -lh "$INSTALL_PATH/Contents/MacOS/RepoPulse"
else
  echo "[5/5] Skipping /Applications install (--no-install)"
fi
