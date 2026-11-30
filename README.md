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

## Claude 작업 현황 (홈 화면의 카드)

이 Mac에서 돌아가는 **Claude Code 세션**이 어느 모델로, 지금 작업 중인지 대기 중인지, 토큰을 얼마나 썼는지 보여 줍니다. 아무 설정 없이 `~/.claude/projects`의 대화 기록에서 읽습니다.

- **읽는 것은 숫자와 이름뿐입니다.** 모델 이름, 토큰 수, 마지막 턴의 상태, 작업 폴더의 마지막 이름. 대화 내용은 저장도 전송도 하지 않습니다(테스트로 확인).
- 상태: 작업 중(마지막 활동이 15분 안이고 턴이 끝나지 않음), 대기(턴이 끝남), 멈춘 듯(턴이 끝나지 않았는데 15분 넘게 조용함). 6시간 넘게 조용한 세션은 숨깁니다.
- 토큰 표는 최근 5시간, 오늘(한국 시간), 최근 7일을 모델별로 보여 줍니다(입력+출력, 캐시 읽기는 제외).
- 5시간 한도에 걸린 적이 있으면 그 기록(풀리는 시각 포함)이 남아 있어서, **지금 걸려 있으면 안내**합니다.
- **한계:** 클라우드에서 도는 세션은 이 Mac에서 볼 수 없습니다. 대화 기록의 형식은 Claude Code 내부용이라 버전이 바뀌면 틀릴 수 있습니다.

### 남은 사용량 (한 번만 설정)
구독 한도의 **남은 양**은 Anthropic 서버가 알려 주는 값이라 대화 기록에 없고, Claude Code의 **상태 줄(statusLine)** 입력에만 있습니다(`rate_limits.five_hour`, `seven_day`의 사용 퍼센트와 초기화 시각, Pro·Max 구독자만). 그래서 허브가 `~/Library/Application Support/Jarvis/statusline.mjs`를 두고, 카드의 안내대로 `~/.claude/settings.json`에 넣으면 5시간·주간 한도 막대가 나옵니다.

- 이 스크립트는 한도 퍼센트, 모델 이름, 비용, 폴더 이름만 `claude-status/` 폴더에 저장하고(권한 600), 나머지 입력은 버립니다.
- 이미 쓰는 상태 줄이 있으면 `JARVIS_STATUSLINE_CHAIN='기존 명령'`을 앞에 붙여 그대로 함께 씁니다.
- 입력이 이상하거나 느려도 Claude Code를 붙잡지 않습니다(항상 종료 코드 0, 최대 몇 초).
- `settings.json`은 사용자의 설정이라 **허브가 자동으로 고치지 않습니다.** 직접 넣어 주세요.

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

## 자비스를 MCP 서버로 쓰기 (읽기 전용)

`POST http://localhost:5290/mcp` (JSON-RPC, streamable HTTP). Antigravity 같은 MCP 클라이언트가 자비스에 물어볼 수 있습니다.

- 도구 3개: `market_snapshot`(시세), `order_flow_board`(보드 하이라이트), `claude_usage`(모델, 처리 중 여부, 토큰 수. 프로젝트 이름과 경로는 뺌).
- 볼트(노트, 할 일, 경로)는 일부러 주지 않습니다. 도구가 돌려준 내용은 상대편 모델(Antigravity라면 Google)이 읽습니다.
- 쓰기 도구, 명령 실행, 설정 변경은 없습니다. localhost에서, 이 컴퓨터의 Origin만 받습니다.
- Antigravity 설정(`~/.gemini/config/mcp_config.json`)에 넣을 내용:

```json
{ "mcpServers": { "jarvis": { "serverUrl": "http://localhost:5290/mcp" } } }
```

자비스가 켜져 있을 때만 연결됩니다. 위 경로와 키 이름은 Antigravity 문서를 요약해 확인한 것이라, 안 되면 Antigravity의 최신 문서를 보세요.

## 둘이 같이 (Claude와 Gemini에게 같은 질문)

홈 위쪽 "둘이 같이" 탭. 질문 하나를 Claude와 Gemini에게 동시에 묻고 답을 나란히 봅니다. 쓴 글만 밖으로 나가며, 볼트·파일·Claude 작업 기록은 보내지 않습니다.

- **Claude**: 이 Mac의 Claude Code(`claude -p`, Pro 로그인)로 묻습니다. 도구는 모두 끄고(`--tools ""`) 한 번만 답하게(`--max-turns 1`) 하며, 빈 임시 폴더에서 실행합니다. `ANTHROPIC_API_KEY` 같은 요금이 나가는 환경 변수는 빼고 실행하므로 구독만 씁니다(추가 요금 없음, Pro 사용량은 조금 씁니다).
- **Gemini**: Google AI Studio API 키로 호출합니다. 키는 구독(Google AI Pro 등)과 별개로 **aistudio.google.com**에서 새로 만들고, 결제 계정을 연결하지 않은 무료 키를 쓰세요. 무료 키는 보낸 글이 Google의 서비스 개선에 쓰일 수 있습니다. 키는 채팅이나 화면에 붙이지 말고 터미널에서 한 번만 키체인에 넣습니다(입력은 화면에 안 보임):

  ```bash
  security add-generic-password -a "$USER" -s jarvis-gemini -w
  ```
- **안전장치**: 비밀번호·키·계좌·보유 수량처럼 보이는 글은 보내지 않습니다. 한 번에 하나만 실행하고, 하루 10번(설정 `duoDailyCap`, 1~50), 질문은 4000자까지, 중지 버튼이 있습니다. 답은 글자로만 표시하고 아무것도 실행하지 않습니다. 모델이 도구를 쓸 수 없으니 글로만 주고받습니다.
- **설정 파일**(`config.json`): `duoGeminiModel`(기본 `gemini-flash-latest`, 404가 나면 AI Studio에 나온 이름으로), `duoClaudeModel`(기본 `sonnet`), `duoDailyCap`.
- "연결 점검"은 두 쪽에 아주 짧은 질문을 한 번씩 보내 무엇이 되는지 알려 줍니다(한도에는 안 세고, 30초에 한 번).
