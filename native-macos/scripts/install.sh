#!/bin/sh
# Sunbird-style install: never writes /Applications/Gemini.app.
# Clones to ~/Library/Application Support/GGPP/Gemini++.app and inserts
# libggpp.dylib via LC_LOAD_WEAK_DYLIB (no DYLD_INSERT_LIBRARIES).
set -eu

original="/Applications/Gemini.app"
home="$HOME/Library/Application Support/GGPP"
copy="$home/Gemini++.app"
dylib_as="$home/libggpp.dylib"
dylib_fw="$copy/Contents/Frameworks/libggpp.dylib"
bin="$copy/Contents/MacOS/Gemini"
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
loader_src="$root/loader"
launcher_app="$HOME/Applications/GG++.app"
inject="$root/scripts/add_weak_dylib"
weak_name="@rpath/libggpp.dylib"

if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  echo "GG++ native host is Apple silicon macOS only." >&2
  exit 1
fi
if [ ! -d "$original" ]; then
  echo "Official Gemini.app not found at $original" >&2
  exit 1
fi
id=$(/usr/bin/plutil -extract CFBundleIdentifier raw "$original/Contents/Info.plist")
if [ "$id" != com.google.GeminiMacOS ]; then
  echo "$original is not com.google.GeminiMacOS" >&2
  exit 1
fi

echo "Building libggpp.dylib"
make -C "$loader_src" all
cc -O2 -o "$inject" "$root/scripts/add_weak_dylib.c"
mkdir -p "$home" "$HOME/Library/Logs/GGPP" "$HOME/Applications"

orig_stat="$(/usr/bin/stat -f '%m %z' "$original/Contents/MacOS/Gemini")"
dylib_stat="$(/usr/bin/stat -f '%m %z' "$loader_src/libggpp.dylib")"
stamp="$orig_stat dylib $dylib_stat weakload-v1"
copy_ok=0
if [ -d "$copy" ] && [ -f "$bin" ] && /usr/bin/codesign -dv "$copy" 2>&1 | grep -q 'Signature=adhoc'; then
  copy_ok=1
fi

copy_running() {
  /usr/bin/pgrep -f 'Application Support/GGPP/Gemini' >/dev/null 2>&1
}

dylib_mapped() {
  if [ -f "$dylib_as" ] && /usr/sbin/lsof "$dylib_as" >/dev/null 2>&1; then
    return 0
  fi
  if [ -f "$dylib_fw" ] && /usr/sbin/lsof "$dylib_fw" >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

install_dylibs() {
  mkdir -p "$(dirname "$dylib_fw")"
  if dylib_mapped; then
    echo "libggpp.dylib is mapped. Quit Gemini++ (not /Applications/Gemini.app) and re-run." >&2
    exit 2
  fi
  rm -f "$dylib_as" "$dylib_fw"
  /bin/cp -f "$loader_src/libggpp.dylib" "$dylib_as"
  /bin/cp -f "$loader_src/libggpp.dylib" "$dylib_fw"
  /usr/bin/codesign --force --sign - "$dylib_as"
  /usr/bin/codesign --force --sign - "$dylib_fw"
}

if [ "$copy_ok" = 1 ] && [ "$orig_stat" = "$(awk '{print $1, $2}' "$home/stamp" 2>/dev/null || true)" ]; then
  echo "Refreshing dylibs in existing copy"
  install_dylibs
  if ! /usr/bin/otool -l "$bin" | grep -q libggpp; then
    if copy_running; then
      echo "Gemini++ is running; quit the copy then re-run to insert LC_LOAD_WEAK_DYLIB." >&2
      exit 2
    fi
    "$inject" "$bin" "$weak_name"
    /usr/bin/codesign --force --sign - "$copy"
  fi
  printf '%s\n' "$stamp" >"$home/stamp"
else
  if copy_running; then
    echo "Gemini++ is running; quit the copy (not /Applications/Gemini.app) then re-run." >&2
    exit 2
  fi
  echo "Cloning official Gemini.app -> $copy"
  tmp=$(mktemp -d "$home/Gemini++.XXXXXX")
  new="$tmp/Gemini++.app"
  if ! /bin/cp -cR "$original" "$new" 2>/dev/null; then
    rm -rf "$new"
    /usr/bin/ditto "$original" "$new"
  fi
  /usr/bin/xattr -cr "$new"
  rm -rf "$new/Contents/PlugIns"
  plist="$new/Contents/Info.plist"
  # Keep CFBundleName/DisplayName as Gemini (Tweaks-for-Dia style). Folder may stay Gemini++.app.
  /usr/bin/plutil -remove CFBundleURLTypes "$plist" 2>/dev/null || true
  /usr/bin/plutil -remove LSEnvironment "$plist" 2>/dev/null || true
  /usr/bin/plutil -insert LSEnvironment -xml '<dict/>' "$plist"
  /usr/bin/plutil -replace LSEnvironment.GGPP -string "$home" "$plist"
  mkdir -p "$new/Contents/Frameworks"
  /bin/cp -f "$loader_src/libggpp.dylib" "$dylib_as"
  /bin/cp -f "$loader_src/libggpp.dylib" "$new/Contents/Frameworks/libggpp.dylib"
  /usr/bin/codesign --force --sign - "$dylib_as"
  /usr/bin/codesign --force --sign - "$new/Contents/Frameworks/libggpp.dylib"
  "$inject" "$new/Contents/MacOS/Gemini" "$weak_name"
  /usr/bin/codesign --force --sign - "$new"
  rm -rf "$copy"
  mv "$new" "$copy"
  rm -rf "$tmp"
  printf '%s\n' "$stamp" >"$home/stamp"
fi

cp -f "$inject" "$home/add_weak_dylib"
chmod +x "$home/add_weak_dylib"

mkdir -p "$launcher_app/Contents/MacOS" "$launcher_app/Contents/Resources"
if [ -f "$original/Contents/Resources/AppIcon.icns" ]; then
  /bin/cp -f "$original/Contents/Resources/AppIcon.icns" "$launcher_app/Contents/Resources/AppIcon.icns"
fi
cat >"$launcher_app/Contents/MacOS/ggpp" <<LAUNCH
#!/bin/sh
set -eu
home=$(printf '%q' "$home")
copy=$(printf '%q' "$copy")
weak=$(printf '%q' "$weak_name")
if [ ! -d "\$copy" ]; then
  echo "GG++ copy missing: \$copy" >&2
  exit 1
fi
if ! /usr/bin/otool -L "\$copy/Contents/MacOS/Gemini" 2>/dev/null | /usr/bin/grep -q libggpp; then
  if ! /usr/bin/pgrep -f 'Application Support/GGPP/Gemini' >/dev/null 2>&1; then
    /usr/bin/xattr -cr "\$copy" || true
    rm -rf "\$copy/Contents/PlugIns"
    plist="\$copy/Contents/Info.plist"
    /usr/bin/plutil -remove CFBundleURLTypes "\$plist" 2>/dev/null || true
    /usr/bin/plutil -remove LSEnvironment "\$plist" 2>/dev/null || true
    /usr/bin/plutil -insert LSEnvironment -xml '<dict/>' "\$plist"
    /usr/bin/plutil -replace LSEnvironment.GGPP -string "\$home" "\$plist"
    mkdir -p "\$copy/Contents/Frameworks"
    if [ -f "\$home/libggpp.dylib" ]; then
      /bin/cp -f "\$home/libggpp.dylib" "\$copy/Contents/Frameworks/libggpp.dylib"
      /usr/bin/codesign --force --sign - "\$copy/Contents/Frameworks/libggpp.dylib" >/dev/null 2>&1 || true
    fi
    if [ -x "\$home/add_weak_dylib" ]; then
      "\$home/add_weak_dylib" "\$copy/Contents/MacOS/Gemini" "\$weak" >/dev/null 2>&1 || true
    fi
    /usr/bin/codesign --force --sign - "\$copy" >/dev/null 2>&1 || true
  fi
fi
exec /usr/bin/open -n -- "\$copy"
LAUNCH
chmod +x "$launcher_app/Contents/MacOS/ggpp"
cat >"$launcher_app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>ggpp</string>
  <key>CFBundleIdentifier</key>
  <string>local.ggpp.launcher</string>
  <key>CFBundleName</key>
  <string>Gemini</string>
  <key>CFBundleDisplayName</key>
  <string>Gemini</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleVersion</key>
  <string>0.2.5</string>
  <key>CFBundleShortVersionString</key>
  <string>0.2.5</string>
  <key>LSMinimumSystemVersion</key>
  <string>15.0</string>
</dict>
</plist>
PLIST
/usr/bin/codesign --force --sign - "$launcher_app" >/dev/null 2>&1 || true

echo "Original left untouched: $original"
echo "Copy: $copy"
echo "Loader: $dylib_as"
echo "Frameworks: $dylib_fw"
echo "Launcher: $launcher_app"
/usr/bin/otool -L "$bin" | /usr/bin/grep -e libggpp -e Gemini || true
/usr/bin/otool -l "$bin" | /usr/bin/grep -A2 LC_LOAD_WEAK_DYLIB || true
/usr/bin/codesign -dv --verbose=2 "$copy" 2>&1 | /usr/bin/egrep "Identifier|Signature|flags|TeamIdentifier|Runtime" || true
/usr/bin/shasum -a 256 "$original/Contents/MacOS/Gemini"
echo "Launch with: open -n '$launcher_app'"
