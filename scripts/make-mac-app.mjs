// Builds mac-app/자비스.app: a double-clickable Mac app. The hub has no dependencies, so the app is just the
// server files + the page. It needs Node: it reuses the one the Order Flow Board app already downloaded, or downloads
// its own into ~/Library/Application Support/Jarvis.
// Run: node scripts/make-mac-app.mjs   (works on any OS; the result is plain files)
//
// Two apps in one bundle, because of what macOS does (seen in its log: "removing job: caller = loginwindow ... ran for
// 2242ms"): when an app ends, the processes and launchd jobs it started are removed with it. So the server must live
// inside an app that keeps running:
//   자비스.app            what you double click. Starts the server app, waits until the hub answers, opens the browser,
//                         ends after a second or two. Opened again while the hub runs, it asks 열기 / 끄기 / 취소.
//   Server.app (hidden)   a background-only app (no Dock icon, no bouncing) whose process IS the server. It lives as long
//                         as the server does, so macOS has nothing to clean up.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const NAME = '자비스';
const NODE_VERSION = 'v22.12.0';
const app = resolve(root, 'mac-app', `${NAME}.app`);
const res = resolve(app, 'Contents/Resources/app');
const keeper = resolve(app, 'Contents/Resources/Server.app');

rmSync(app, { recursive: true, force: true });
mkdirSync(resolve(app, 'Contents/MacOS'), { recursive: true });
mkdirSync(resolve(keeper, 'Contents/MacOS'), { recursive: true });
cpSync(resolve(root, 'server'), resolve(res, 'server'), { recursive: true });
cpSync(resolve(root, 'web'), resolve(res, 'web'), { recursive: true });
cpSync(resolve(root, 'package.json'), resolve(res, 'package.json')); // "type": "module"
cpSync(resolve(root, 'mac-app-assets/AppIcon.icns'), resolve(app, 'Contents/Resources/AppIcon.icns'));

// The Order Flow Board travels inside this app (Contents/Resources/app/board) and is started by the hub. It is copied from
// the board's own built app, so build that first (`npm run make:mac` in kr-flow-board). Set KR_FLOW_BOARD_APP to another
// folder if it lives elsewhere. Without it the hub still works, and says the board is not included.
const boardSrc = process.env.KR_FLOW_BOARD_APP ?? resolve(root, '..', 'kr-flow-board', 'mac-app', '오더플로우보드.app', 'Contents', 'Resources', 'app');
let boardIncluded = false;
if (existsSync(resolve(boardSrc, 'server', 'server.mjs')) && existsSync(resolve(boardSrc, 'dist', 'index.html'))) {
  cpSync(resolve(boardSrc, 'server'), resolve(res, 'board', 'server'), { recursive: true });
  cpSync(resolve(boardSrc, 'dist'), resolve(res, 'board', 'dist'), { recursive: true });
  boardIncluded = true;
} else if (process.env.ALLOW_NO_BOARD === '1') {
  console.warn(`WARNING: the board was not found at ${boardSrc}; the app is built without it (ALLOW_NO_BOARD=1).`);
} else {
  console.error(`The board was not found at ${boardSrc}. Build it first (npm run make:mac in kr-flow-board), or set KR_FLOW_BOARD_APP, or ALLOW_NO_BOARD=1 to build without it.`);
  process.exit(1);
}

// ---- the hidden server app: its process becomes node, so the app lives exactly as long as the server ----
const keeperScript = `#!/bin/bash
SUP="$HOME/Library/Application Support/Jarvis"
[ -f "$SUP/keeper.env" ] && . "$SUP/keeper.env"
APP="$(cd "$(dirname "$0")/../../../app" && pwd)"
if [ -z "\${NODE:-}" ] || [ ! -x "$NODE" ]; then
  echo "$(date '+%F %T') server app: no usable node (\${NODE:-unset})" >> "$SUP/launcher.log"
  exit 1
fi
export PORT="\${PORT:-5290}"
exec "$NODE" "$APP/server/index.mjs" >>"$SUP/server.log" 2>&1
`;
writeFileSync(resolve(keeper, 'Contents/MacOS/keeper'), keeperScript);
chmodSync(resolve(keeper, 'Contents/MacOS/keeper'), 0o755);
writeFileSync(
  resolve(keeper, 'Contents/Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>자비스 서버</string>
  <key>CFBundleIdentifier</key><string>local.jarvis-keeper</string>
  <key>CFBundleExecutable</key><string>keeper</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSBackgroundOnly</key><true/>
</dict></plist>
`,
);

// ---- the app you double click ----
const launcher = `#!/bin/bash
APP="$(cd "$(dirname "$0")/../Resources/app" && pwd)"
SERVER_APP="$(cd "$(dirname "$0")/../Resources/Server.app" && pwd)"
SUP="$HOME/Library/Application Support/Jarvis"
PORT="\${PORT:-5290}"
URL="http://localhost:$PORT"
LOG="$SUP/server.log"
TRACE="$SUP/launcher.log"
LOCK="$SUP/starting.lock"
TITLE="자비스"
mkdir -p "$SUP"

trace() { echo "$(date '+%F %T') $*" >> "$TRACE"; }
# "running" means: the hub itself answers (not just any server on this port), and it answers instantly
running() { curl -sf --max-time 2 "$URL/api/ping" 2>/dev/null | grep -q '"jarvis-hub"'; }
note() { osascript -e "display notification \\"$1\\" with title \\"$TITLE\\"" >/dev/null 2>&1; }

# Stops the hub: any process that runs a hub app's server file (the server app is that process), and the board it started. No pid file is used (it
# can go stale and name a stranger). The test uses the ASCII tail of the path: from Finder there is no UTF-8 locale and
# ps prints Korean letters as "?".
stop_server() {
  local pid cmd n=0
  for pid in $(pgrep -f "index.mjs|server.mjs" 2>/dev/null); do
    cmd="$(ps -ww -p "$pid" -o command= 2>/dev/null)"
    case "$cmd" in
      # node running exactly this app's server file: an editor or a stranger that only has the path in its command line is left alone
      */node[[:space:]]*/Contents/Resources/app/server/index.mjs) kill "$pid" 2>/dev/null && n=$((n+1)) ;;
      */node[[:space:]]*/Contents/Resources/app/board/server/server.mjs) kill "$pid" 2>/dev/null ;; # the board the hub started (the hub also stops it itself)
    esac
  done
  [ "$n" -gt 0 ]
}

# Last resort when the server app did not come up: a node of its own (it lasts only while this Mac keeps it).
start_detached() {
  "$1" -e 'const {spawn}=require("node:child_process"),fs=require("node:fs");const out=fs.openSync(process.argv[2],"a");spawn(process.execPath,[process.argv[1]],{detached:true,stdio:["ignore",out,out]}).unref();' "$2" "$3"
}

if running; then
  trace "launch: hub already running, asking"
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
# a lock left by a start whose process is gone, or by one that has been "starting" for 10 minutes, is removed; a slow first start
# (the Node download) keeps its lock, so a second double click does nothing
if [ -d "$LOCK" ]; then
  OLD="$(cat "$LOCK/pid" 2>/dev/null)"
  if { [ -n "$OLD" ] && ! kill -0 "$OLD" 2>/dev/null; } || [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then rm -rf "$LOCK"; fi
fi
if ! mkdir "$LOCK" 2>/dev/null; then trace "launch: another start is under way, nothing to do"; exit 0; fi
echo $$ > "$LOCK/pid"
trace "launch: starting"
# only the start that owns the lock removes it
trap '[ "$(cat "$LOCK/pid" 2>/dev/null)" = "$$" ] && rm -rf "$LOCK"' EXIT
# the logs are trimmed: one old copy is kept
for f in "$TRACE" "$LOG"; do
  SZ="$(wc -c < "$f" 2>/dev/null | tr -d ' ')"
  [ "\${SZ:-0}" -gt 1000000 ] && mv -f "$f" "$f.old"
done
exec >>"$TRACE" 2>&1 </dev/null
# some other program already answers on this port: say so now instead of waiting 30 seconds
if curl -s --max-time 2 -o /dev/null "$URL/" 2>/dev/null; then
  trace "port $PORT is used by another program"
  note "포트 $PORT을(를) 다른 프로그램이 쓰고 있어 켤 수 없습니다."
  exit 1
fi

NODE="\${JARVIS_NODE:-}"
for c in "$SUP/node/bin/node" "$HOME/Library/Application Support/OrderFlowBoard/node/bin/node"; do
  [ -z "$NODE" ] && [ -x "$c" ] && NODE="$c"
done
if [ -z "$NODE" ]; then
  # under Rosetta uname says x86_64 on an Apple Silicon Mac; this sysctl still tells the truth
  if [ "$(uname -m)" = arm64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then A=darwin-arm64; else A=darwin-x64; fi
  trace "downloading node ($A)"
  note "처음 한 번만 Node를 받습니다 (약 45MB). 잠시만 기다려 주세요."
  mkdir -p "$SUP/node"
  if ! ( set -o pipefail; curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-$A.tar.gz" | tar -xz -C "$SUP/node" --strip-components=1 ) || [ ! -x "$SUP/node/bin/node" ]; then
    trace "node download failed"
    osascript -e "display dialog \\"Node를 받지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요.\\" buttons {\\"확인\\"} with title \\"$TITLE\\"" >/dev/null 2>&1
    rm -rf "$SUP/node"; exit 1
  fi
  NODE="$SUP/node/bin/node"
fi
trace "node: $NODE"

# the server app reads these two values (an app started by open does not inherit this shell's variables)
printf 'NODE=%q\\nPORT=%q\\n' "$NODE" "$PORT" > "$SUP/keeper.env"
trace "starting the server app"
open -g "$SERVER_APP"
for i in $(seq 1 15); do running && break; sleep 1; done
if ! running; then
  trace "the server app did not answer; trying a plain detached node"
  start_detached "$NODE" "$APP/server/index.mjs" "$LOG"
  for i in $(seq 1 15); do running && break; sleep 1; done
fi
if running; then trace "answering; opening the page"; open "$URL"; exit 0; fi
trace "the hub never answered"
note "자비스 허브가 켜지지 않았습니다. server.log와 launcher.log를 확인하세요."
exit 1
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
console.log(`built ${app} (${readdirSync(resolve(res, 'server')).length} server files, the hidden server app, board ${boardIncluded ? 'included' : 'NOT included'})`);
