// Builds mac-app/자비스.app: a double-clickable Mac app. The hub has no dependencies, so the app is just the
// server files + the page. On the first launch it needs Node: it reuses the one the Order Flow Board app already
// downloaded, or downloads its own into ~/Library/Application Support/Jarvis.
// Run: node scripts/make-mac-app.mjs   (works on any OS; the result is plain files)
import { chmodSync, cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const NAME = '자비스';
const NODE_VERSION = 'v22.12.0';
const app = resolve(root, 'mac-app', `${NAME}.app`);
const res = resolve(app, 'Contents/Resources/app');

rmSync(app, { recursive: true, force: true });
mkdirSync(resolve(app, 'Contents/MacOS'), { recursive: true });
mkdirSync(resolve(app, 'Contents/Resources'), { recursive: true });
cpSync(resolve(root, 'server'), resolve(res, 'server'), { recursive: true });
cpSync(resolve(root, 'web'), resolve(res, 'web'), { recursive: true });
cpSync(resolve(root, 'package.json'), resolve(res, 'package.json')); // "type": "module"
cpSync(resolve(root, 'mac-app-assets/AppIcon.icns'), resolve(app, 'Contents/Resources/AppIcon.icns'));

// The launcher starts the server in the background and ends at once (no Dock bouncing).
// Opening the app while the hub runs asks: 열기 (open the page) or 끄기 (stop it).
const launcher = `#!/bin/bash
APP="$(cd "$(dirname "$0")/../Resources/app" && pwd)"
SUP="$HOME/Library/Application Support/Jarvis"
PORT="\${PORT:-5290}"
URL="http://localhost:$PORT"
LOG="$SUP/server.log"
LOCK="$SUP/starting.lock"
TITLE="자비스"
mkdir -p "$SUP"

# "running" means: the hub itself answers (not just any server on this port), and it answers instantly
running() { curl -sf --max-time 2 "$URL/api/ping" 2>/dev/null | grep -q '"jarvis-hub"'; }
note() { osascript -e "display notification \\"$1\\" with title \\"$TITLE\\"" >/dev/null 2>&1; }

# Stops only processes that run a hub app's server file. A pid file can go stale and name a stranger, so none is used.
# The test uses the ASCII tail of the path: from Finder there is no UTF-8 locale and ps prints Korean letters as "?".
stop_server() {
  local pid cmd n=0
  for pid in $(pgrep -f "index.mjs" 2>/dev/null); do
    cmd="$(ps -ww -p "$pid" -o command= 2>/dev/null)"
    case "$cmd" in */Contents/Resources/app/server/index.mjs*) kill "$pid" 2>/dev/null && n=$((n+1)) ;; esac
  done
  [ "$n" -gt 0 ]
}

if running; then
  CHOICE="$(osascript -e "button returned of (display dialog \\"자비스 허브가 켜져 있습니다.\\" buttons {\\"취소\\", \\"끄기\\", \\"열기\\"} default button \\"열기\\" with title \\"$TITLE\\")" 2>/dev/null)"
  case "$CHOICE" in
    열기) open "$URL" ;;
    끄기)
      if stop_server; then sleep 1; running && note "아직 켜져 있습니다. 다시 시도해 보세요." || note "자비스 허브를 껐습니다."
      else note "이 앱이 켠 허브가 아닙니다. 터미널에서 켠 것이면 터미널에서 끄세요."; fi ;;
  esac
  exit 0
fi

# a start already under way (double click): do nothing, the first one opens the page
if [ -d "$LOCK" ] && [ -n "$(find "$LOCK" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then rmdir "$LOCK" 2>/dev/null; fi
mkdir "$LOCK" 2>/dev/null || exit 0

# everything slow happens in a detached worker, so the app itself ends right away
(
  set -o pipefail
  trap 'rmdir "$LOCK" 2>/dev/null' EXIT
  NODE="\${JARVIS_NODE:-}"
  for c in "$SUP/node/bin/node" "$HOME/Library/Application Support/OrderFlowBoard/node/bin/node"; do
    [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"
  done
  if [ -z "$NODE" ]; then
    case "$(uname -m)" in arm64) A=darwin-arm64;; *) A=darwin-x64;; esac
    note "처음 한 번만 Node를 받습니다 (약 45MB). 잠시만 기다려 주세요."
    mkdir -p "$SUP/node"
    if ! curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-$A.tar.gz" | tar -xz -C "$SUP/node" --strip-components=1 || [ ! -x "$SUP/node/bin/node" ]; then
      osascript -e "display dialog \\"Node를 받지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.\\" buttons {\\"확인\\"} with title \\"$TITLE\\"" >/dev/null 2>&1
      rm -rf "$SUP/node"; exit 1
    fi
    NODE="$SUP/node/bin/node"
  fi
  export PORT
  # Start the server in a NEW session (node's detached option calls setsid). Otherwise it stays in this app's process
  # group and the system may end it together with the app when the app finishes.
  "$NODE" -e 'const {spawn}=require("node:child_process"),fs=require("node:fs");const out=fs.openSync(process.argv[2],"a");spawn(process.execPath,[process.argv[1]],{detached:true,stdio:["ignore",out,out]}).unref();' "$APP/server/index.mjs" "$LOG"
  for i in $(seq 1 30); do
    if running; then open "$URL"; exit 0; fi
    sleep 1
  done
  note "자비스 허브가 켜지지 않았습니다. server.log를 확인하세요."
) >/dev/null 2>&1 </dev/null &
disown
exit 0
`;
writeFileSync(resolve(app, 'Contents/MacOS/launcher'), launcher);
chmodSync(resolve(app, 'Contents/MacOS/launcher'), 0o755);

writeFileSync(
  resolve(app, 'Contents/Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${NAME}</string>
  <key>CFBundleDisplayName</key><string>${NAME}</string>
  <key>CFBundleIdentifier</key><string>local.jarvis.hub</string>
  <key>CFBundleExecutable</key><string>launcher</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`,
);
console.log(`built ${app} (${readdirSync(resolve(res, 'server')).length} server files)`);
