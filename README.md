# 자비스 허브

내 컴퓨터 안에서만 도는 개인용 대시보드입니다. 한 화면에 오늘 필요한 것을 모읍니다.

- **시장 한눈에:** 코스피, 코스닥, S&P 500, 나스닥, 원/달러, 미국 10년물 (야후 시세, 지연될 수 있음)
- **보드 하이라이트와 보드 탭:** 허브가 오더플로우 보드(한국판)를 함께 켜고, "거래량 실린 상승/하락" 종목을 보여 주며, 탭에서 보드 전체를 같은 창에서 봅니다
- **내일 이어서 / 최근 기록:** 볼트(`claude-config/vault`)의 일지에서 읽어 옵니다
- **볼트 상태:** 올리지 않은 변경이 있으면 알려 줍니다
- **메모 남기기:** 볼트의 `05-Inbox/메모-날짜.md`에 적습니다 (비밀번호·키·계좌번호 같은 내용은 거부)

투자 권유가 아닙니다. 서버는 `127.0.0.1`에서만 열리고, 밖으로 보내는 것은 야후 시세 요청뿐입니다.

## 오더플로우 보드가 들어 있습니다

허브 앱 안에 한국판 [오더플로우 보드](https://github.com/Jinchaejapchae/kr-flow-board)가 함께 들어 있어서, **앱 하나로 둘 다** 씁니다.

- 허브가 켜지면 보드 서버도 허브가 함께 켭니다(`Contents/Resources/app/board`). 화면 위의 **"오더플로우 보드" 탭**에서 같은 창 안에 보드가 뜨고, 홈의 "보드 하이라이트" 카드도 그 보드에서 읽습니다. "새 탭에서 열기"도 있습니다.
- 보드가 죽으면 허브가 다시 켭니다(쉬는 시간을 점점 늘리고, 10분 안에 5번 죽으면 멈춘 채 알려 줍니다). 끌 때는 허브와 함께 끕니다.
- 이미 따로 켜 둔 보드(오더플로우보드 앱이나 터미널)가 있으면 **그것을 그대로 씁니다.** 두 번째 보드를 켜지 않고, 끌 때도 건드리지 않습니다.
- 보드의 저장 데이터는 `~/Library/Application Support/Jarvis/board-cache`, 로그는 `board.log`입니다. 처음에는 종목을 받느라 1~2분 걸립니다.
- 끄려면 `JARVIS_MANAGE_BOARD=0`(또는 `config.json`에 `"manageBoard": false`).
- 앱을 다시 만들 때(`npm run make:mac`)는 보드를 `../kr-flow-board/mac-app/...`의 보드 앱에서 복사합니다. 먼저 kr-flow-board에서 `npm run make:mac`을 하세요. 다른 위치면 `KR_FLOW_BOARD_APP`으로 알려 줍니다.

## Mac 앱으로 켜기 (설치 없이 더블클릭)

`mac-app/자비스.app`을 더블클릭하세요. 바탕화면에 두려면 **옮기지 말고 복사**(Option 키를 누른 채 끌기)하세요.

- Node는 오더플로우보드 앱이 이미 받아 둔 것을 재사용합니다. 없으면 처음 한 번만 받습니다(약 45MB).
- 켜면 숨겨진 **서버 앱**(독에 아이콘이 없음)이 서버로 돌고, 이 앱은 서버가 응답하는 것을 확인한 뒤 브라우저를 열고 1~2초 만에 끝납니다. macOS는 앱이 끝나면 그 앱이 시작한 프로세스와 launchd 작업을 지우기 때문에(`loginwindow`가 2초 만에 지우는 것을 macOS 기록에서 확인), 서버가 끝나지 않는 별개의 앱 안에서 돌게 했습니다.
- 켜져 있을 때 다시 더블클릭하면 **열기 / 끄기 / 취소**를 고르는 창이 뜹니다.
- 설정과 로그는 `~/Library/Application Support/Jarvis`에 있습니다 (`server.log`, `launcher.log`, `config.json`). 안 켜지면 `launcher.log`에 어디까지 갔는지 남습니다.
- 볼트는 `~/claude-config/vault`, `~/Documents/GitHub/claude-config/vault`, `~/Projects/claude-config/vault` 순으로 찾습니다. 못 찾으면 화면의 **설정**에서 경로를 알려 주세요.

**업데이트:** `rm -rf mac-app/*.app/Contents/_CodeSignature` → `git pull`. 앱이 "손상됨"으로 뜨면 `git restore mac-app` 뒤에 `APP=$(ls -d mac-app/*.app); chmod +x "$APP/Contents/MacOS/launcher"; xattr -cr "$APP"; codesign --force --deep --sign - "$APP"`.

## 터미널에서 켜기 (개발용)

```bash
node server/index.mjs        # http://localhost:5290
npm test                     # 테스트 (외부 패키지 없음)
npm run make:mac             # 앱 다시 만들기
node scripts/make-icon.mjs   # 아이콘 다시 그리기 (Playwright 필요)
```

환경변수: `PORT`(기본 5290), `JARVIS_VAULT`(볼트 폴더), `JARVIS_BOARD`(보드 주소, 기본 http://localhost:5199), `JARVIS_HOME`(설정 폴더).

## 안전

- 다른 웹사이트가 이 서버를 건드리지 못하도록 `Host` 검사와 `x-jarvis` 헤더 검사를 합니다. 메모와 설정 저장은 이 앱의 화면에서만 됩니다.
- 볼트에는 **쓰기만** 하고 커밋·푸시는 절대 하지 않습니다. 올리는 것은 사용자가 승인한 뒤 Claude가 합니다.
