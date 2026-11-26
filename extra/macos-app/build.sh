#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_NAME="It's MyTabs"
BIN_NAME="ItsMyTabs"
DIST_DIR="$SCRIPT_DIR/dist"
APP_BUNDLE="$DIST_DIR/$APP_NAME.app"
SOURCE_FILE="$SCRIPT_DIR/Sources/main.swift"
ICON_SRC="$REPO_ROOT/frontend/public/icon.png"

ARCH="$(uname -m)"
MAKE_ZIP=false
VERSION="${APP_VERSION:-}"

while [[ $# -gt 0 ]]; do
    case "$1" in
        --arch)
            ARCH="$2"
            shift 2
            ;;
        --zip)
            MAKE_ZIP=true
            shift
            ;;
        --version)
            VERSION="$2"
            shift 2
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

if [[ -z "$VERSION" ]]; then
    VERSION="$(grep -E '"version"' "$REPO_ROOT/deno.jsonc" | head -n1 | sed -E 's/.*"([0-9]+\.[0-9]+\.[0-9]+[^"]*)".*/\1/' || echo "1.0.0")"
    [[ -z "$VERSION" ]] && VERSION="1.0.0"
fi

rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

compile_arch() {
    local target_arch="$1"
    local out_bin="$2"
    swiftc -O \
        -target "${target_arch}-apple-macos13.0" \
        -framework Cocoa \
        -framework WebKit \
        "$SOURCE_FILE" \
        -o "$out_bin"
}

echo "Building $APP_NAME ($VERSION) for $ARCH..."
if [[ "$ARCH" == "universal" ]]; then
    TMP_BUILD="$(mktemp -d)"
    trap 'rm -rf "$TMP_BUILD"' EXIT
    compile_arch "arm64" "$TMP_BUILD/${BIN_NAME}-arm64"
    compile_arch "x86_64" "$TMP_BUILD/${BIN_NAME}-x86_64"
    lipo -create \
        "$TMP_BUILD/${BIN_NAME}-arm64" \
        "$TMP_BUILD/${BIN_NAME}-x86_64" \
        -output "$APP_BUNDLE/Contents/MacOS/$BIN_NAME"
else
    compile_arch "$ARCH" "$APP_BUNDLE/Contents/MacOS/$BIN_NAME"
fi

cp "$SCRIPT_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP_BUNDLE/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $VERSION" "$APP_BUNDLE/Contents/Info.plist"

if [[ -f "$ICON_SRC" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
    ICON_TMP="$(mktemp -d)"
    ICONSET="$ICON_TMP/AppIcon.iconset"
    mkdir -p "$ICONSET"
    for size in 16 32 128 256 512; do
        sips -z "$size" "$size" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
        double=$((size * 2))
        sips -z "$double" "$double" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
    done
    iconutil -c icns "$ICONSET" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
    rm -rf "$ICON_TMP"
fi

codesign --force --deep --sign - "$APP_BUNDLE" >/dev/null 2>&1 || true

echo "Built: $APP_BUNDLE"

if [[ "$MAKE_ZIP" == true ]]; then
    ZIP_PATH="$DIST_DIR/its-mytabs-macos-${ARCH}.zip"
    rm -f "$ZIP_PATH"
    ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_PATH"
    echo "Packaged: $ZIP_PATH"
fi
