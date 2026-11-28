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
PIDFILE="$SUP/server.pid"
LOG="$SUP/server.log"
TITLE="자비스"
mkdir -p "$SUP"

running() { curl -s -o /dev/null --max-time 2 "$URL/api/hub"; }
note() { osascript -e "display notification \\"$1\\" with title \\"$TITLE\\"" >/dev/null 2>&1; }

stop_server() {
  if [ -f "$PIDFILE" ] && kill "$(cat "$PIDFILE")" 2>/dev/null; then :; else pkill -f "$APP/server/index.mjs" 2>/dev/null; fi
  rm -f "$PIDFILE"
}

if running; then
  CHOICE="$(osascript -e "button returned of (display dialog \\"자비스 허브가 켜져 있습니다.\\" buttons {\\"취소\\", \\"끄기\\", \\"열기\\"} default button \\"열기\\" with title \\"$TITLE\\")" 2>/dev/null)"
  case "$CHOICE" in
    열기) open "$URL" ;;
    끄기) stop_server; note "자비스 허브를 껐습니다." ;;
  esac
  exit 0
fi

# everything slow happens in a detached worker, so the app itself ends right away
(
  NODE="\${JARVIS_NODE:-}"
  for c in "$SUP/node/bin/node" "$HOME/Library/Application Support/OrderFlowBoard/node/bin/node"; do
    [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"
  done
  if [ -z "$NODE" ]; then
    case "$(uname -m)" in arm64) A=darwin-arm64;; *) A=darwin-x64;; esac
    note "처음 한 번만 Node를 받습니다 (약 45MB). 잠시만 기다려 주세요."
    mkdir -p "$SUP/node"
    if ! curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-$A.tar.gz" | tar -xz -C "$SUP/node" --strip-components=1; then
      osascript -e "display dialog \\"Node를 받지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.\\" buttons {\\"확인\\"} with title \\"$TITLE\\"" >/dev/null 2>&1
      rm -rf "$SUP/node"; exit 1
    fi
    NODE="$SUP/node/bin/node"
  fi
  export PORT
  nohup "$NODE" "$APP/server/index.mjs" >>"$LOG" 2>&1 </dev/null &
  echo $! > "$PIDFILE"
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
