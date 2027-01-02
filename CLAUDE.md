# 근력학교 수강 관리 시스템 (timetable-manager)

<!-- GIT-WORKFLOW-RULE:START -->
## ⚠️ Git 작업 규칙 (필수)

이 저장소에서 작업할 때는 아래 순서를 **반드시** 지킨다.

### 1. 작업 시작 시 — 가장 먼저 `git pull`
원격의 최신 변경사항을 받아온 뒤에 작업을 시작한다.
```bash
git pull
```
- 충돌(conflict)이 나면 작업 전에 먼저 해결한다.
- pull 없이 곧바로 코드를 수정하지 않는다.

### 2. 작업 종료 시 — `add` → `commit` → `push`
2026-09-25 사용자 결정: 이 프로젝트는 수정·검증 완료 후 별도 재승인 없이 자동 커밋·푸시한다. main 푸시에 따른 GitHub Pages 배포 결과까지 확인한다. 과거 로컬 확인 대기·자동 커밋 금지 기록은 이력이며, 특정 작업을 보류하라는 새로운 사용자 요청이 있을 때만 대기한다.

**예외 — 매일 자동 개선 작업(예약 작업)은 main에 직접 푸시하지 않고 PR까지만 올린다**(2026-12-24 사용자 결정, `docs/improvement-goals.md`).

이번 작업 파일만 명시적으로 stage하고, 다른 작업자의 변경·비밀값·로컬 검토 산출물을 함께 커밋하지 않는다.
```bash
# 이번 작업 파일을 명시적으로 stage한 뒤 실행
git commit -m "<한글 커밋 메시지>"
git push
```
- 커밋 메시지는 **한글**로, 무엇을·왜 바꿨는지 알 수 있게 작성한다.
- 변경사항이 있는데 커밋/푸시하지 않고 작업을 끝내지 않는다.
<!-- GIT-WORKFLOW-RULE:END -->


- **이 저장소는 인터넷에 공개돼 있다. 수강생 실명·연락처·통증 등 개인정보를 문서·코드·테스트·커밋 메시지·PR에 쓰지 않는다**(2026-12-24 사용자 결정). 사례는 `수강생 A님`이나 날짜로만 적는다. 문서·주석의 `수강생NN`은 실명을 바꿔 적은 번호이고, 음성 메모 문서·테스트에 나오는 이름은 모두 가명이다. 테스트 계정 `김기안`은 써도 된다.
> **이 파일은 프로젝트 변경 시 반드시 함께 업데이트해야 합니다**.코드 수정, 파일 추가/삭제, 구조 변경, 비즈니스 로직 변경이 있으면 해당 섹션을 갱신하세요.

## 프로젝트 개요

개인 트레이닝 스튜디오 "근력학교"를 위한 React PWA. 수강생 등록/관리, 주간 시간표, 홀딩/결석, 보강, 공휴일, 신규 수강 신청, SMS 알림을 통합 관리합니다.

## 기술 스택

- **프론트엔드**: React 19, Vite 7 (ES modules)
- **데이터 저장 (주)**: Google Sheets API v4 (서비스 계정 인증)
- **데이터 저장 (보조)**: Firebase Firestore (실시간 운영 데이터)
- **백엔드 (프로덕션)**: Netlify Functions (서버리스)
- **백엔드 (로컬)**: Express 서버 (`functions/server.js`, 포트 5001)
- **SMS**: Solapi API (HMAC-SHA256 인증)
- **웹 푸시**: FCM(Firebase Cloud Messaging) + `public/sw.js`의 `push` 핸들러 — 아이폰은 홈 화면에 추가한 경우에만 수신
- **캘린더**: Google Calendar API v3 (입학반 일정 — `calendarService.js` + Netlify `calendar.js`, 종료일 동기화 — `google-apps-script/CalendarSync.gs`)
- **차트**: Recharts
- **이미지 업로드**: Cloudinary(unsigned upload preset) + `browser-image-compression`(`cloudinaryService.js`, 게시판 첨부)
- **에러 모니터링**: Sentry(`@sentry/react`, `src/main.jsx`에서 프로덕션만 init). 나가는 내용은 `src/utils/sentryPrivacy.js`가 필요한 항목만 골라 개인정보를 가린다(2027-01-01). 이 필터를 빼거나 로그·화면 녹화 수집을 켜지 말고, 새 태그·추가 정보를 보내려면 허용 목록과 테스트를 함께 고칠 것. 한글이 든 메시지는 통째로 가려지므로 직접 보내는 안내는 영문으로 쓴다
- **훈련일지 서브앱**: Vanilla JS SPA (`public/training-log/`, Tailwind **정적 빌드 CSS**, Firebase compat). Tailwind는 CDN 런타임 JIT가 아니라 `npm run build:tl-css`로 빌드한 `css/tailwind.css`를 로드 — **훈련일지 HTML/JS에 새 Tailwind 클래스를 추가하면 반드시 `npm run build:tl-css`를 재실행해 커밋**할 것 (안 하면 스타일이 안 먹음)

## 디자인 시스템 (플랫 + 단일 코발트)

Channel Talk/Bezier 기반. **완전 플랫**(그라데이션·장식 그림자 없음) + **단일 코발트 액센트**. 토큰은 `src/index.css`의 `:root`에 정의되며 모든 컴포넌트는 하드코딩 색 대신 이 변수를 참조한다.

### 핵심 원칙 (반드시 지킬 것)
1. **그라데이션 0개** — `linear-gradient` 신규 사용 금지. 단색 토큰만.
2. **단일 브랜드 액센트는 코발트 `--accent #329BE7`** — 큰 면적 배경엔 쓰지 말고 액센트로만. 보라/인디고/바이올렛(`#667eea`·`#6366f1`·`#8b5cf6` 등) 도입 금지.
3. **본문 텍스트는 `--text` (rgba(0,0,0,.85))** — 순수 `#000` 금지.
4. **그림자는 모달/팝오버 본체에만** — 카드 깊이는 `1px solid var(--hairline)` 보더 + 표면 틴트로.
5. **라디우스는 사다리값에서만** — `--r-chip 8` / `--r-md 12` / `--r-cta 18` / `--r-card 20` / `--r-band 32`. 보간(24 등) 금지.
6. **상태색은 상태표시에만** — `--success`/`--caution`/`--error`/`--info`. 장식에 쓰지 말 것. 상태칩 패턴: 배경 `{색}1A` + 보더 `1px solid {색}4D` + 텍스트 해당 색.

### 주요 토큰
- 게시판 작성·수정 모달은 body 포털·z-index 2000으로 하단 내비게이션 위에 표시한다. 최대 너비 860px, 본문 높이 160~400px(화면 높이의 32%). 모바일 안전 영역을 제외한 동적 화면 높이 안에서 본문만 스크롤하고 제목·작성 버튼은 고정한다. 열릴 때 body를 fixed로 잠가 iOS 배경 스크롤을 막고, 닫힐 때 기존 인라인 스타일과 스크롤 위치를 복원한다.
- 게시판 글 상세 사진(`.post-detail-image`)은 데스크톱(601px 이상)에서 최대 560×520px로 제한한다(비율 유지, 클릭 시 원본). 모바일은 기존처럼 화면 너비에 맞춘다(2026-11-02).
- 수강생 시간표의 `cell-empty`(수업 없음)는 `--hairline` 회색 배경으로 신청 가능한 흰색 칸과 구분하며, hover에서도 음영을 유지한다.
- 액센트: `--accent #329BE7`, `--accent-hover #327AB8`, `--accent-light #47C8FF`, `--accent-10/20/30`(알파)
- 표면: `--canvas #fff`, `--surface #FCFCFC`, `--canvas-tint #F7F7F8`, `--hairline #EFEFF0`
- 텍스트: `--text`, `--text-secondary`, `--text-muted #A7A7AA`, `--cta-dark #242428`
- 홀딩·결석 달력과 코치 휴일 관리 달력은 `HoldingManager.css`를 함께 쓴다. 달력 설명의 점(`.legend-dot`)은 **빈 칸에 배경색으로만** 그린다(글자 `●`를 같이 넣으면 두 겹으로 겹쳐 보인다). 보강·홀딩·휴무는 `--caution`, 결석·공휴일은 `--error`(2026-12-30, 회귀 `calendarLegend.test.js`).
- 상태: `--success #31A552`, `--caution #EDBC40`, `--error #E94E58`, `--info #5E56F0`
- 모션: `--ease cubic-bezier(0.3,0,0,1)`, `--dur-s/m/l` 150/300/450ms
- 폰트: `--font` = Inter + Noto Sans KR (weight 400/700)

### 실행·취소 버튼 순서 (2026-10-07)
- 사용자 결정: 오른손으로 누르기 편하도록 두 선택지가 함께 있는 화면은 취소·닫기·거절을 왼쪽, 저장·등록·확인·승인·전송을 오른쪽에 둔다. 이미 이 순서인 화면은 유지한다.
- 훈련일지 운동 메모/기록 수정, 수강생 인라인 수정, 문자 결과 재발송, 학생 시간 변경 승인/거절, 코치 신규 승인/거절·삭제, 코치 시간 변경 대기 승인/삭제의 7곳을 정리했다. JSX/HTML의 실제 순서를 변경해 키보드 탐색도 화면 순서와 일치한다. 저장/발송/승인 핸들러와 조건은 유지한다.
- 훈련일지 UI와 이를 가져오는 records/auth/main·HTML의 캐시 버전은 `20261007-action-order`. 새 Tailwind 클래스는 없다. 조사·검증 산출물은 `outputs/button-order-review-2026-10-07/`(커밋 제외).

### 버튼 표현 원복 (2026-10-08)
- 사용자가 버튼 식별성 전수 개선(`07b3608`)의 미관을 거절하고 이전 버전 복원을 요청했다. 해당 변경 전체를 되돌려 `43d3e0b`의 버튼 디자인·크기·배치로 복원했다.
- 훈련일지 style/main/onerm의 URL 버전은 `20261008-button-revert`로 갱신해 이전 개선 스타일이 캐시에 남지 않게 한다. 버튼별 테두리·옅은 배경·44px 면적의 일괄 적용은 채택하지 않는다.

### 훈련일지 서브앱
`public/training-log/`는 별도 HTML이라 `:root` 변수를 못 쓴다. 코발트 hex(`#329BE7`) 또는 Tailwind arbitrary value(`bg-[#329BE7]`)를 직접 사용한다.

## 배포

- **프론트엔드**: GitHub Pages (`.github/workflows/deploy.yml`로 자동 배포, `main` 브랜치 push 시 트리거)
- **주간 칼럼 발행**: `.github/workflows/newsletter.yml` (매주 월요일 09:00 KST, `scripts/newsletters/` 큐에서 1건)
- **백엔드 (Netlify Functions)**: ⚠️ **자동 배포가 아니다. main에 푸시해도 Netlify는 아무것도 하지 않는다.**
  - Netlify 사이트(`strengthschool`)에 **GitHub 저장소가 연결돼 있지 않다**(빌드 크레딧 절약). `build_settings.repo_url`이 비어 있고 배포 이력이 전부 `Build from drop deployment`다.
  - 배포는 백관장이 `~/Desktop/앱 제작/netlify-deploy` 폴더를 Netlify 대시보드에 **드래그&드롭**해서 한다. 함수를 고쳤으면 그 폴더의 `netlify/functions/`를 먼저 갱신해야 반영된다.
  - **`firebase-admin`을 쓰는 함수는 의존성을 인라인한 단일 파일 `*.cjs`로 미리 번들해서 넣는다** — 드롭 배포는 그 폴더의 `package.json`으로 install하는데 거기엔 `firebase-admin`이 없다. 현재 `auth.cjs`, `push.cjs`가 이 방식(각 5.6MB).
    ```bash
    npx esbuild netlify/functions/push.js --bundle --platform=node --target=node20 \
      --format=cjs --outfile="$HOME/Desktop/앱 제작/netlify-deploy/netlify/functions/push.cjs"
    ```
  - **맥 없이 GitHub에서 배포 (2026-12-26)**: Actions `Netlify 함수 배포`(`.github/workflows/netlify-function.yml` → `scripts/deploy-netlify-fn.mjs`)를 사람이 직접 실행한다. `push`·`sheets`만 되고(`sheets`는 2027-01-01 추가), 다른 함수·정적 파일·예약은 운영 중인 식별값을 그대로 넘긴다. 다른 것까지 올리라고 하거나 배포 뒤 다른 함수가 달라지면 취소·이전 배포로 되돌린다. 먼저 `확인만`으로 돌려 볼 것. 비밀값 `NETLIFY_AUTH_TOKEN` 필요. 2026-12-26 `push` 첫 배포 성공(`6b2f3523…`). 로그가 공개되므로 키·응답 원문을 출력하지 말고, 매일 자동 작업은 이 워크플로를 실행하지 않는다. 스테이징 폴더는 갱신되지 않으므로 그 폴더를 통째로 드롭하면 옛 함수로 돌아간다.
  - `sms.js`/`sheets.js`/`calendar.js`는 소스 그대로 복사한다. 단 **스테이징 `package.json`이 리포와 따로 논다** — 2026-08-27 기준 거기엔 `googleapis`만 있어서, `@googleapis/sheets`를 쓰는 리포 최신 `sheets.js`를 그대로 드롭하면 시트 연동이 죽는다. 함수를 옮길 땐 `package.json` 의존성부터 맞출 것.
  - ⚠️ **함수 파일 확장자는 반드시 `.cjs`** — 스테이징 `package.json`이 `"type": "module"`이라 `.js`는 ESM으로 해석돼 `module is not defined in ES module scope`로 502가 난다. 2026-08-27에 이걸로 `sheets`가 죽어 앱 전체가 멈췄다(7월엔 넷리파이 번들러가 봐줬으나 지금 빌드 이미지는 안 봐준다).
  - ⚠️ **AWS Lambda 환경변수 4KB 한도** — `GOOGLE_PRIVATE_KEY`(1.7KB)와 `FIREBASE_ADMIN_PRIVATE_KEY`(1.7KB)를 **둘 다 환경변수에 넣으면 배포가 실패한다**(`Your environment variables exceed the 4KB limit`). 안 쓰는 `VITE_*` 12개(698B)를 다 지워도 초과다. 그래서 **firebase-admin 자격증명은 esbuild `--define`으로 번들에 인라인**한다. 2026-08-27 기준 여유 870B.
  - 번들은 `node scripts/bundle-netlify-fn.mjs <함수이름>` — 위 세 제약(의존성 인라인 / `.cjs` / 4KB)을 한 번에 처리한다.
  - ⚠️ **`auth.cjs`·`push.cjs`에는 서비스 계정 키가 구워져 있다.** 스테이징 폴더는 git 저장소가 아니어야 하고(2026-08-27 확인) 그 파일을 공유·커밋하면 안 된다. **Lambda 호환 모드를 벗어나면 4KB 제한이 없어지므로**(넷리파이 대시보드 > 함수 설정) 그때 `--define`을 빼고 환경변수로 되돌릴 것.
  - `netlify.toml`의 `functions = "netlify/functions"` 경로에서 서버리스 함수 배포
  - 프론트엔드 빌드는 Netlify에서 하지 않음 (`command = ""`)
- **API 연결**: 프론트엔드에서 `VITE_FUNCTIONS_URL` 환경변수로 Netlify Functions URL 지정
- **Firebase**: 규칙 변경은 실제 프로젝트 `traininglogforclients`의 운영 규칙과 비교하고 해당 변경만 별도 배포한다(`.firebaserc`의 기본 프로젝트를 그대로 사용하지 않는다). 데이터는 별도 배포 없음 (Firestore는 클라이언트 SDK로 직접 접근, `src/config/firebase.js`에서 초기화)

## 개발 명령어

```bash
npm run dev        # Vite 개발 서버 (React 앱)
npm run backend    # 로컬 백엔드 (functions/server.js, 포트 5001)
npm run build      # 프로덕션 빌드
npm run preview    # 빌드 결과 미리보기
npm run lint       # ESLint (eslint .)
npm run test       # Vitest 단위 테스트 (vitest run)
# 앱을 처음 켤 때와 시간표·훈련일지로 이동할 때 단계별 시간(가짜 서버·에뮬레이터, 운영 접속 없음). 결과: docs/startup-measurement-2026-12-25.md
npx --yes firebase-tools@14 emulators:exec --only firestore --project demo-strength "node scripts/measure-startup.mjs"
# 신규 신청 화면(?register=true)을 첫 화면부터 제출까지 단계별로 재기(가짜 서버·에뮬레이터, --app=폴더로 이전 버전 비교). 결과: docs/registration-speed-2026-12-31.md
npx --yes firebase-tools@14 emulators:exec --only firestore --project demo-strength "node scripts/measure-registration.mjs"
# 종료일이 결석·홀딩을 덜 반영했거나 다음 등록과 겹치는 수강생 찾기(읽기 전용, 운영 열쇠가 있는 맥에서만. 실명이 나오므로 결과를 파일·커밋·Actions에 남기지 않는다)
node scripts/check-end-dates.mjs
# 안 쓰는 파일·패키지·함수 찾기(설정: knip.json). 목표: docs/improvement-goals.md 목표 6
npx --yes knip@5 --include files,dependencies,exports
# 작은 폰(320px)·큰 글자에서 넘침·작은 글자·흐린 글자 수 세기(예시 데이터 화면, 운영 접속 없음). 목표: docs/improvement-goals.md 목표 5
npx vite --host 127.0.0.1 --port 5199 --strictPort   # 띄워 둔 채 다른 창에서 → node scripts/measure-design.cjs
```

## 운영/버그 픽스 규칙

- ops cron `ops 근력학교 repo weekly pull 매주 월 03:20`가 매주 월요일 03:20 KST에 로컬 repo를 최신화한다.
- 자동 최신화는 `git pull --ff-only`만 허용한다. 충돌/실패 시 임의 merge하지 말고 보고한다.
- 근학 앱 버그 픽스 작업을 시작하기 전에는 항상 먼저 최신 main을 pull 한다.

```bash
git -C /Users/baeggwanjangjadonghwa/workspace/repos/timetablemanager pull --ff-only
```

- pull 실패, 로컬 변경 충돌, fast-forward 불가 상태면 수정하지 말고 원인과 필요한 선택지를 보고한다.
- 버그 원인 분석/수정안 제안은 가능하지만 실제 수정·push·배포는 백관장 승인 후 진행한다.

## 업데이트 공지 규칙 (관리자봇)

main에 푸시(배포)하는 변경이 **수강생이 체감하는 변경**(새 기능, 화면/동작 변화)이면:

1. Claude가 공지 초안(제목+본문)을 터미널에 제시하고 **백관장 승인을 받는다**. 승인 전에는 절대 게시하지 않는다.
   - 화면 사용법이 바뀌는 공지는 **누를 곳에 번호를 표시한 스크린샷**을 함께 만들고, 본문은 그 번호 순서대로 바로 따라 할 수 있게 자세히 쓴다(2026-12-24 사용자 결정). 예시 데이터 화면(`student-local-review.html`)으로 찍어 실제 수강생 정보가 보이지 않게 한다. 사진은 본문 아래에만 붙고 최대 5장. 사진 공지는 승인된 문구를 `scripts/notices/YYYY-MM-DD-이름.md`(1행 제목, 2행부터 본문)와 같은 이름의 `-1.png`, `-2.png`로 넣은 PR을 만든다. **백관장이 병합하면** 배포 성공 뒤 `.github/workflows/notice.yml`이 `post-notice-file.js`로 게시하고 지난 공지는 고정만 푼다(문서 id 고정이라 중복 게시 없음, 앱 푸시 알림은 보내지 않음). 매일 자동 개선 작업은 이 폴더에 원고를 넣지 않는다.
2. 승인 시 아래 스크립트를 실행한다. `--unpin-old`(기본으로 사용)면 **기존 관리자봇 공지는 삭제하지 않고 상단 고정만 해제**되어 게시판에 기록으로 남고, 상단 고정 공지는 새 공지 1건만 남는다. (플래그 없이 실행하면 기존 공지를 소프트 삭제 — 특별히 지우려는 경우만.)

```bash
node scripts/post-update-notice.js "제목" "본문" --unpin-old
```

3. 거절 시 공지 없이 배포만 진행한다.
4. 내부 리팩토링·마이너 버그 픽스는 공지 제안 자체를 하지 않는다.
5. 스크립트는 루트 `firebase-admin-key.json`(서비스 계정)으로 **Firestore REST**를 직접 호출한다. `.env` 불필요. 게시 전 확인은 `--dry-run`.
   - 클라이언트 SDK는 규칙 잠금(`signedIn()` 필수) 이후 permission-denied, Admin SDK는 스트리밍 RPC(runQuery)가 gRPC라 일부 네트워크에서 무한 대기 → 둘 다 쓰지 않는다.
6. 이 절차 전체는 `/deploy-notice` 슬래시 커맨드(`.claude/commands/deploy-notice.md`)로 실행할 수 있다.

## 수업 음성 메모 자동화 (2026-10-22, 이 Mac 전용)

수업 녹음(음성 메모) → 받아쓰기(whisper, Mac 로컬) → Claude가 수강생별 **코치 전용 메모(`coachNotes/notes`) 변경안 + 수강생 체크리스트(`coachPinnedMemos`, 훈련일지 운동별 표시)** 제안 → 확인 페이지에서 백관장이 체크한 것만 저장. 정본·결정 이력: `docs/class-voice-memo-review-2026-10-22.md`, 분석 규칙: `scripts/class-voice-memo/RULES.md`.

- 확인·저장: 제안이 나오면 브라우저로 이 Mac 전용 페이지 `http://127.0.0.1:5179`(`server.mjs`+`review.html`)가 열린다. **체크한 항목만** 저장(2026-10-30 사용자 결정: 체크해도 저장하지 않고 화면에 그대로 둔 채 수업마다 `확인 완료`를 눌러야 체크한 것을 한 번에 저장하고 체크 안 한 건 버린 채 그 수업을 닫는다. 예전 체크 즉시 자동 저장은 폐지. 체크한 항목에 운동 미선택이 있으면 아무것도 저장하지 않고 멈추고, 체크가 0개면 전부 버릴지 묻는다. 체크·고른 운동·고친 문장은 확인 완료 전까지 브라우저 localStorage `cvm-draft`에 보관해 새로고침해도 남는다. 체크해 둔 사이 앱에서 코치 전용 메모가 바뀌면 화면을 그린 시점 메모(`data-expect`)와 달라 서버가 그 사람 저장을 거부해 옛 내용으로 덮어쓰지 않으며, 다시 그리면 최신 메모에 얹힌 제안이 뜬다. 일부만 실패하면 저장된 건 빠지고 실패한 사람만 체크된 채 남는다. 저장 여부는 앱의 실제 메모와 비교해 저장된 항목·수강생은 숨기고(2026-10-27), 남은 게 없는 수업은 페이지가 자동으로 닫으며, 체크리스트는 같은 운동+문장을 서버가 한 번만 넣는다) — 코치 전용 메모는 그 수강생 키만 조건부 교체(백업·재조회 확인), 체크리스트는 `coachPinnedMemos` 항목 추가(기존 원형 보존). 서버는 127.0.0.1만, `X-CVM` 헤더·같은 출처만 허용, 2시간 무요청 시 종료. 페이지에서 코치 전용 메모 `직접 고치기 → 확인`은 제안 파일에 반영(비교 화면 갱신·`직접 고침` 배지·자동 체크, 앱 저장은 아님), `+ 코치 전용 메모 추가`, 체크리스트 항목별 `누구` 선택으로 다른 수강생에게 옮김(`/api/patch`, 명단 밖·테스트 계정 거부). 코치 전용 메모 제안도 `누구` 선택으로 옮긴다(`moveCoach`: 원래 사람 메모에 없던 새 줄만 대상의 최신 메모 끝에 붙이고, 옮긴 쪽은 자동 체크하지 않음, 2026-10-27). 코치 전용 메모 줄마다 `→ 수강생에게도`를 누르면 그 줄이 체크리스트로 복사된다(`shareLine`, 운동 이름은 문장 속 가장 긴 운동명으로 추정·못 찾으면 빈칸). 체크리스트 운동 칸은 앱 운동 목록 검색 드롭다운(포커스 시 전체·입력 시 부분일치·↑↓/Enter)이며 목록 밖 이름은 수강생 화면에 안 뜨므로 저장을 막는다. 코치 메모는 그대로 비공개 유지(2026-10-23 사용자 요청). 호명이 없어 누군지 모르는 중요한 메모(통증·부상·처방, 최대 5개)는 `uncertain:[{line,candidates,why}]`로 받아 `❓ 누군지 모르는 메모`에 띄우고, 넣을 곳(코치 전용 메모/수강생 체크리스트)과 이름을 고르면 `assignUncertain`이 코치 전용 메모 끝에 한 줄로 붙이거나(기본), 체크리스트 항목으로 넣는다(운동 추정, 2026-10-27 사용자 요청). 어느 쪽이든 자동 체크하지 않아 코치가 운동·내용을 확인하고 직접 체크해야 저장된다(2026-10-28, 이름만 골라도 바로 저장되던 문제)(예전 문자열 형식도 지원, 2026-10-26 사용자 요청). 어느 운동인지 모르는 체크리스트도 버리지 않고 `exercise:''`+`exerciseCandidates`(최대 3개)로 받아 후보 버튼·검색 목록 맨 위(⭐)에 띄우고 코치가 고른다. `/class-voice-memo` 스킬은 페이지를 다시 띄울 때. 수강생 본인 메모(`pinnedMemos`)는 절대 쓰지 않는다. 테스트 계정 `김기안` 제외.
- **코치 전용 메모와 수강생 체크리스트는 분리 유지 (2026-11-05 사용자 결정)**: 체크리스트로 일원화·코치 첫 화면에 운동별 체크리스트 표시·코치 체크를 시도했다가 전부 되돌렸다(f806568까지의 변경 → 원복). "코치가 봐야 하는 메모와 수강생이 봐야 하는 메모는 분리되는 게 맞다, 조금 귀찮아도". 첫 화면에 체크리스트를 같이 띄우면 메모 양이 너무 많다. 다시 합치자는 제안을 먼저 하지 말 것. (그때 만든 `coachNotes/checklistChecks` 문서는 쓰는 곳 없이 남아 있음.)
- launchd `kr.geunryeok.class-voice-memo`가 전용 앱 `~/Applications/ClassVoiceMemo.app`(전체 디스크 접근 권한 필요)으로 `pipeline.mjs` 실행. 설치·해제: `zsh scripts/class-voice-memo/install.sh [--remove]`.
- 처리 대상: 평일 수업 시간(시작 15분 전~종료)에 시작한 **1시간 넘는** 녹음만. 그 밖은 건너뛰고 `pipeline.log`에 사유를 남긴다.
- 수업 중 전화로 녹음이 끊기면 **같은 날·같은 교시 녹음을 시간순으로 이어 붙여 합친 길이로 판단**한다(2026-10-27 사용자 요청, `groupByClass`/`decideGroup`). 합쳐도 1시간이 안 되면 수업 종료 30분 뒤까지 다음 조각을 기다렸다가 건너뛴다. 받아쓰기 파일명은 첫 녹음 이름 + `-합침`.
- 코치 전용 메모 제안은 **문제 하나 = 한 줄 `문제 -> 해결책`**(2026-10-22 사용자 결정). **호명(`⟪호명: 이름⟫`, 코드가 자모 비교로 표시)이 있는 대화만**, 사람당 새/수정 2줄·체크리스트 2개(2026-10-23 사용자 결정: 확실한 메모 한두 개). 미처리 수업은 페이지에 함께 뜨고 `baseNotes` 기준 `rebaseNote`로 최신 메모에 다시 얹는다. **대화 구간으로 A·B 섞임 방지 (2026-11-16 사용자 요청)**: 정확한 호명이 수업당 몇 번뿐이라(11/16 4교시 76분에 4번) 분석이 호명 없는 대화를 직전에 부른 사람에게 붙여 섞였다. 이제 코드(`lib.mjs` `conversationWindows`)가 호명마다 그 사람과의 대화 구간(호명 30초 전~, 다른 사람·애매한 호명, 2분 경과, **코치도 호명 직후 대답한 목소리도 아닌 목소리가 1.2초 이상 말하면** 끊김)을 정해 받아쓰기에 `L번호`·`[코치]/[목소리N]`·구간 구분선으로 보여주고(`renderForAnalysis`), 분석은 항목마다 근거 줄 `refs`를 단다. `enforceWindows`가 refs가 전부 그 사람 구간 안인 항목만 그 사람에게 두고 나머지는 `❓ 누군지 모르는 메모`로 보낸다(최대 10개). 코치 전용 메모는 분석이 준 바꿀 줄(`changes: [{line, replaces, refs}]`)만 코드가 기존 메모에 적용해 `proposed`/`removed`를 만들고, 근거(`evidence`)도 코드가 호명 줄+인용 줄로 만든다. 목소리 구분(`diarize.py`, venv `~/.local/share/class-voice-memo`, 수업당 약 1분)은 **기본 켜짐**(`ClassVoiceMemo/diarize.off`로 끔) — 목소리에 이름을 붙이지 않고 대화 경계로만 쓴다(예전 이름 투표·성문은 수강생끼리 섞여 틀린 이름이 분석을 오도해 꺼 두었고 지금도 쓰지 않는다). 특징값은 실행 중 메모리에서만 쓰고 저장하지 않는다(성문 `voiceprints.json`은 더 이상 갱신 안 함, 쓰려면 수강생 동의 필요). 목소리 구분이 실패하면 호명·시간만으로 구간을 정한다. 호명 맞추기는 세 글자+호칭이면 한 글자 통째 오인식("윤가람 선생님"→윤가은)까지 인정, 두 글자 이상 다르면 불인정.
- ⚠️ 음성 메모 폴더에는 개인 녹음이 수년치 있다. `processed.json` 없이 돌리거나 수업 시간 필터를 빼지 말 것(첫 시험에서 과거 녹음 152개를 받아쓰기 시작한 사고). 받아쓰기·메모 내용은 Git·위키에 옮기지 않는다.

## 뉴스레터(칼럼) 게시 규칙

노션 `✉️ 뉴스레터 출력` 페이지(하위 페이지 = 회차별 원고)의 뉴스레터를 **주 1회** 게시판 `칼럼` 카테고리에 올린다.
발행은 **GitHub Actions 예약 실행**(`.github/workflows/newsletter.yml`, 매주 월요일 09:00 KST)이 맡으므로 **맥을 켜둘 필요가 없다.**

### 원고 큐 (`scripts/newsletters/`)

`NN-슬러그.md` 형식으로 미리 커밋해두면 Actions가 매주 **파일명 순으로 아직 안 올린 것 1건**을 게시한다. 원고가 떨어지면 아무것도 안 하고 정상 종료한다.

- 파일 형식: **1행 = 게시할 제목 / 2행부터 = 노션 원문 마크다운**.
- 노션 원고엔 회차마다 `## 제목 후보`·`## CTA 후보`·`## 자체 검수` 같은 **작업용 섹션이 섞여 있다.** 이건 판단이 필요하니 Claude가 원고를 만들 때 손으로 걷어낸다. 기계적인 정제(마크다운 기호, 사진 프롬프트 줄)만 스크립트가 한다.
- 회차마다 노션 형식이 제각각이다 — 작업용 섹션(`제목 후보`·`CTA 후보`·`자체 검수`)이 있는 회차, 하위 페이지에 `수정본`이 따로 있는 회차(05), 같은 주제의 `분량 확대본`이 별도 페이지인 회차(08), `<br>`·`<table>`로 내보내지는 회차가 섞여 있다. **원고를 만들기 전에 페이지 전체를 훑어볼 것.**
- 본문에 남은 `[구매 링크]` 같은 **빈 플레이스홀더는 지운다** — 게시판에선 링크가 아니라 그냥 글자로 보인다.
- 노션 원문은 **한 문장 한 줄에 빈 줄이 없어** 그대로 올리면 게시판에서 글자 벽처럼 보인다. 원고를 만들 때 **문단 사이에 빈 줄을 넣을 것**(소제목 앞뒤 빈 줄은 스크립트가 자동으로 넣는다).
- 이미지가 있는 회차는 **커밋 시점에 Cloudinary로 미리 올려 영구 URL을 `![](…)` 로 박아둔다.** 스크립트는 `res.cloudinary.com` URL이면 재업로드하지 않으므로 Actions에 Cloudinary 키가 필요 없다.

### 절차

1. Claude가 노션 MCP로 다음 회차를 읽어 `scripts/newsletters/NN-….md` 를 만든다.
2. `--dry-run`으로 실제 게시될 본문을 보여주고 **백관장 승인을 받는다**. 승인 전에는 게시하지 않는다.
3. 커밋·푸시하면 그 다음 월요일에 자동 발행된다. 당장 올리려면 dry-run 없이 실행하거나 Actions 탭에서 `Run workflow`.

```bash
node --env-file=.env scripts/post-newsletter.js --list                      # 이미 올린 칼럼 확인
node --env-file=.env scripts/post-newsletter.js scripts/newsletters --dry-run  # 다음 회차 미리보기
node --env-file=.env scripts/post-newsletter.js scripts/newsletters            # 다음 회차 즉시 게시
node --env-file=.env scripts/post-newsletter.js <원고.md>                   # 특정 원고 지정
```

- 인자가 **디렉토리면 큐 모드**(다음 회차 1건), **파일이면 그 원고**를 올린다.
- 워크플로에 필요한 시크릿은 `FIREBASE_ADMIN_KEY`(= `firebase-admin-key.json` 전체) 하나뿐이다.
- ⚠️ 스크립트의 `isMain` 판정을 `import.meta.main`으로 되돌리지 말 것 — 그건 Node 24+ 전용이라 Actions의 Node 20에서는 **조용히 아무것도 안 하고 성공으로 끝난다**(발행 실패를 눈치채지 못한다).

- Firestore 접근은 `post-update-notice.js`와 같은 이유로 **REST + 서비스 계정**(루트 `firebase-admin-key.json`). Cloudinary 키는 `.env`에 있으므로 **`--env-file=.env` 없이 실행하면 이미지 업로드가 실패**한다.
- `author='백관장'`(실제 코치 계정이라 앱에서 수정·삭제 가능), `pinned:false` — **상단 고정은 업데이트 공지 몫이니 뉴스레터를 `notice`로 올리지 말 것.**

### 게시판 본문의 제약 (뉴스레터를 그대로 붙이면 안 되는 이유)

| 항목 | 현실 |
| --- | --- |
| 본문 | **순수 텍스트** (`white-space: pre-wrap` + `linkifyText`로 URL만 링크화). 마크다운 미렌더 → `## 제목`이 글자 그대로 노출 |
| 이미지 | `images:[{url,publicId,width,height}]`로 **본문 맨 아래에만** 표시. 문단 사이 삽입 불가 → **대표 1장만** 올린다 |
| 노션 이미지 URL | AWS S3 **서명 URL, 5분 만료** → 반드시 Cloudinary로 재업로드(스크립트가 처리) |
| 길이 | 제목 100자 / 본문 5000자 (`POST_LIMITS`) |

`cleanNewsletter`가 `## →` `■`, `- →` `·`, `**굵게**` 마커 제거, 마크다운 이스케이프 해제, 소제목 앞 빈 줄 삽입을 하고 **`> 📷 사진 생성 프롬프트:` 같은 내부용 줄을 지운다**. `assertPostable`은 그 내부용 문구나 마크다운 이미지가 본문에 남으면 게시를 막는다 — 수강생에게 새어나가면 안 되므로 이 가드를 없애지 말 것.

## 디렉토리 구조

```
src/
├── App.jsx                          # 루트 컴포넌트, 수동 라우팅 (currentPage state + switch/case)
├── main.jsx                         # React 진입점
├── config/firebase.js               # Firebase 초기화
├── contexts/GoogleSheetsContext.jsx  # 전역 상태 (students, selectedMonth, 각종 유틸)
├── services/
│   ├── googleSheetsService.js       # Google Sheets API 호출 (~1768줄)
│   ├── firebaseService.js           # Firestore CRUD (~1123줄)
│   ├── smsService.js                # Solapi SMS 발송 (sendManualSMS 포함)
│   ├── pushService.js               # 웹 푸시 — 토큰 등록(initPush) + 발송 호출(pushNotice/pushComment/pushMakeupSeat)
│   ├── analyticsService.js          # 매출·통계 집계 로직
│   └── makeupWaitlistService.js     # 보강 대기 자리 발생 감지·순차 SMS 알림 오케스트레이션 (CRUD는 firebaseService)
├── utils/
│   └── makeupWaitlist.js            # 보강 대기 순번/만료 판정 순수 로직 (1시간·수업시작 마감)
├── components/
│   ├── Login.jsx                    # 로그인 (Firestore 평문 비밀번호 비교)
│   ├── Dashboard.jsx                # 대시보드 (커뮤니티 게시판)
│   ├── WeeklySchedule.jsx           # 주간 시간표 (핵심 컴포넌트; 진행중/임박 셀 강조, 미결제 배지)
│   ├── StudentManager.jsx           # 코치용 수강생 목록/관리 (검색, 결제 배지, 일시정지/재개 등)
│   ├── ResumeStudentModal.jsx       # 일시정지 재개 모달 (재시작일·요일/교시 선택 → 종료일 자동 계산)
│   ├── StudentRegistrationModal.jsx # 코치용 직접 등록 모달 (신규/재등록)
│   ├── StudentInfo.jsx              # 학생용 내 정보 조회
│   ├── HoldingManager.jsx           # 홀딩/결석 신청
│   ├── HolidayManager.jsx           # 코치용 공휴일 관리
│   ├── MakeupRequestManager.jsx     # 보강 관리
│   ├── CoachNewStudents.jsx         # 신규 신청 승인/거절
│   ├── ContractView.jsx            # 재등록 계약 동의 페이지 (학생용)
│   ├── ContractHistory.jsx         # 계약 이력 모달 (코치/학생 공용)
│   ├── RenewalContractPopup.jsx    # 재등록 계약서 도착 팝업 (학생, 어느 화면이든)
│   ├── NewStudentRegistration.jsx   # 신규 수강생 7단계 위자드 (외부 접근: ?register=true)
│   ├── schedule/                    # 시간표 분리 컴포넌트 (CoachSchedule, StudentSchedule, MakeupModal, MakeupWaitlistModal=대기 수락/거절 모달, ScheduleCell 등)
│   ├── MonthSelector.jsx            # 월 선택 드롭다운 (6개월전~3개월후)
│   ├── BottomNav.jsx                # 하단 네비게이션 (코치/학생 탭 다름)
│   ├── Ranking.jsx                  # 랭킹·내 PR·성장 그래프 페이지 (3 탭)
│   ├── PRSubmitModal.jsx            # 공식 PR 측정 등록 모달 (prType별 동적 폼)
│   ├── AnalyticsDashboard.jsx       # 매출·통계 대시보드 (코치용)
│   ├── SmsSendModal.jsx             # 코치 수동 문자 발송 모달 (수신자 선택 + 발송 결과 상태창)
│   ├── PasswordChangeCard.jsx       # 수강생 비밀번호 변경 카드 (내 정보 하단)
│   ├── GoogleSheetsSync.jsx         # Sheets 동기화 UI
│   ├── GoogleSheetsEmbed.jsx        # Sheets 임베드
│   └── GoogleSheetsTest.jsx         # Sheets 연결 테스트
├── board/
│   ├── PostList.jsx               # 게시판 글 목록 + 카테고리 탭
│   ├── PostDetail.jsx             # 글 상세 + 댓글 + 좋아요
│   ├── PostForm.jsx               # 글 작성/수정 모달
│   ├── CommentItem.jsx            # 댓글 컴포넌트
│   └── Board.css                  # 게시판 스타일
└── data/
    ├── mockData.js                  # 교시 정의, 요금제, 상수
    ├── contractTerms.js             # 재등록 계약 조건 상수
    └── boardConstants.js            # 게시판 카테고리, 입력 제한 상수

netlify/functions/
├── sheets.js    # Google Sheets 서버리스 함수
├── sms.js       # Solapi SMS 서버리스 함수
├── push.js      # 웹 푸시 발송 (ID 토큰 검증 → users 토큰 조회 → FCM)
└── _pushLib.js  # 푸시 본문 생성 (순수, firebase-admin 미의존 — 테스트용 분리)

functions/
├── server.js    # 로컬 개발용 Express (Sheets + SMS API)
└── package.json

scripts/
├── post-update-notice.js  # 관리자봇 업데이트 공지 게시 스크립트
├── post-newsletter.js     # 뉴스레터(칼럼) 게시 스크립트 + 노션 마크다운 정제 순수 함수
├── post-newsletter.test.js
└── newsletters/           # 발행 대기 원고 큐 (NN-슬러그.md, 파일명 순으로 주 1회 발행)

public/training-log/   # 훈련일지 서브앱 (별도 Vanilla JS SPA)
├── index.html
└── js/ (main.js, state.js, config.js, ui.js, utils.js, modules/*)
```

## 라우팅

React Router 미사용. `App.jsx`의 `currentPage` state로 수동 관리:

| currentPage | 컴포넌트 | 설명 |
| --- | --- | --- |
| `dashboard` | Dashboard | 커뮤니티 게시판 |
| `schedule` | WeeklySchedule | 주간 시간표 |
| `holding` | HoldingManager | 홀딩/결석 (학생용) |
| `myinfo` | StudentInfo | 내 정보 (학생용) |
| `students` | StudentManager | 수강생 관리 (코치용) |
| `holidays` | HolidayManager | 공휴일 (코치용) |
| `newstudents` | CoachNewStudents | 신규 승인 (코치용) |
| `contractView` | ContractView | 재등록 계약 동의 (학생용) |
| `ranking` | Ranking | 랭킹·내 PR·성장 그래프 (수강생은 내 수업의 성장/이달의 PR 카드, 코치는 Dashboard 카드로 진입) |
| `analytics` | AnalyticsDashboard | 매출·통계 대시보드 (코치용, 수강생 관리에서 진입) |

- URL `?register=true` → 앱 본체 대신 `src/registration/main.jsx`만 받아 `NewStudentRegistration` 렌더링(아래 '신규 신청 화면 속도')
- 훈련일지 탭 → `window.location.href = './training-log/index.html'` (React 외부)

## 인증

- Firebase Auth 미사용
- Firestore `users/{이름}` 문서에서 평문 비밀번호 직접 비교
- `isCoach` 필드로 코치/학생 역할 구분
- 자동 로그인: `localStorage.login_credentials`, `localStorage.savedUser`
- 수강생은 내 정보에서 비밀번호 변경 가능 (`firebaseService.updateUserPassword`, localStorage 자격증명 동기화)
- **`users/{이름}` 문서가 없으면 로그인 불가**(auth `/login`이 `등록되지 않은 계정`으로 401). 앱 이전부터 다니던 수강생을 코치가 '재등록'으로 넣으면 시트 행만 생기고 계정이 없다 → `firebaseService.ensureUserAccount(이름)`이 없을 때만 만든다. 재등록 모달(비번=전화번호 뒤 4자리 자동)과 수강생 관리 '비번초기화' 버튼 양쪽에서 호출

## Google Sheets 구조

### 시트 탭 명명

```
등록생 목록(26년1월)  → 2026년 1월 데이터
등록생 목록(26년2월)  → 2026년 2월 데이터
```

### 행 구조

- Row 1 (인덱스 0): 병합된 헤더 (무시)
- Row 2 (인덱스 1): 컬럼 헤더
- Row 3+ (인덱스 2+): 데이터
- `actualRow = _rowIndex + 3` (배열 인덱스 → 시트 행번호)

### 컬럼 매핑 (A\~R)

| 열 | 필드 | 설명 | 형식 |
| --- | --- | --- | --- |
| A | 번호 | 자동 순번 (A열 최대값+1) | 숫자 |
| B | 이름 | 수강생 이름 | 텍스트 |
| C | 주횟수 | 주 몇 회 | 2, 3, 4 |
| D | 요일 및 시간 | 수업 일정 인코딩 | `월1수1`, `화5목5금5` |
| E | 특이사항 | 메모, 결석 기록 | `26.2.10 결석` |
| F | 신규/재등록 | 등록 유형 | `신규` / `재등록` |
| G | 시작날짜 |  | `YYMMDD` (예: `260111`) |
| H | 종료날짜 |  | `YYMMDD` |
| I | 결제금액 |  | 숫자 |
| J | 결제일 |  | `YYMMDD` |
| K | 결제유무 |  | `O` / `X` |
| L | 결제방식 |  | `카드`/`계좌`/`네이버`/`제로페이` |
| M | 홀딩 사용여부 |  | `X`, `O`, `X(0/2)`, `O(1/3)` |
| N | 홀딩 시작일 |  | `YYMMDD` |
| O | 홀딩 종료일 |  | `YYMMDD` |
| P | 핸드폰 |  | 전화번호 |
| Q | 성별 |  | `남` / `여` |
| R | 직업 |  | 텍스트 |

### 수업 일정 인코딩 (D열)

```
"월1수1"   → 월요일 1교시, 수요일 1교시
"화5목5"   → 화요일 5교시, 목요일 5교시
"월1수1금1" → 주3회 (월수금 1교시)
```

파싱: 한국어 요일(월화수목금) + 숫자(교시)를 순서대로 읽음.

### 홀딩 상태 인코딩 (M열)

| 값 | 의미 |
| --- | --- |
| `X` | 1개월 등록, 홀딩 미사용 |
| `O` | 1개월 등록, 홀딩 사용 중 |
| `X(0/2)` | 2개월 등록, 0회 사용 |
| `O(1/3)` | 3개월 등록, 1회 사용 중 |

## 교시 정의 (mockData.js)

| ID | 이름 | 시간 | 비고 |
| --- | --- | --- | --- |
| 1 | 1교시 | 10:00\~11:30 |  |
| 2 | 2교시 | 12:00\~13:30 |  |
| 3 | 3교시(자율) | 15:00\~17:00 | type: 'free' |
| 4 | 4교시 | 18:00\~19:30 |  |
| 5 | 5교시 | 19:50\~21:20 |  |
| 6 | 6교시 | 21:40\~23:10 |  |

- `MAX_CAPACITY = 7` (슬롯당 최대 수강생)
- 요일: `['월', '화', '수', '목', '금']`

## Firebase Firestore 컬렉션

| 컬렉션 | 용도 |
| --- | --- |
| `users` | 로그인 계정 `{password, isCoach, createdAt}`. 웹 푸시 토큰 `{fcmToken, fcmUpdatedAt}` — 본인 기기가 저장하고(직전 토큰과 같으면 write 생략), FCM이 `registration-token-not-registered`를 뱉으면 `push.js`가 지운다. 티어(출석 등급) 필드 `{tier, tierMonth('YYYY-MM'), prevTier, tierScore, tierIntroPending, tierUpdatedAt}` — 본인 접속 시 `refreshStudentTier`, 코치 접속 시 `backfillTiersForMonth`가 갱신 (아래 '티어 시스템' 참고). 누적 운동일 축하 확인 `{workoutDaysSeen}` — 본인. 명예 졸업 `{graduated, graduatedAt}` — 코치만 씀 (아래 '명예 졸업' 참고) |
| `makeupRequests` | 보강 신청 (status: active/completed/cancelled) |
| `holdingRequests` | 홀딩 신청. `sheetsApplied` — 시트(M/N/O + 종료일)까지 반영됐는지. 생성 시 `false`, 시트 쓰기 성공 후 `markHoldingSheetsApplied`가 `true`. 필드가 아예 없는 옛 문서는 `==false` 쿼리에 안 걸려 소급 경보가 없다 (아래 '홀딩 신청 흐름' 참고) |
| `absenceRequests` | 결석 신청 |
| `posts` | 커뮤니티 게시판 (category: notice/free/exercise/question, soft delete) |
| `posts/{postId}/comments` | 게시글 댓글 (서브컬렉션, soft delete) |
| `holidays` | 코치 커스텀 공휴일 |
| `disabledClasses` | 비활성화된 수업 슬롯 (키: `"월-1"`) |
| `waitlistRequests` | 시간표 대기 신청 — 영구 시간표 변경 (status: waiting/notified/accepted/cancelled) |
| `newStudentRegistrations` | 신규 수강 신청 (pending/approved/rejected). `smsLog{reception,approval,reminder}` 필드에 자동 문자 발송 결과 기록 → 신규 페이지 SMS 상황판(상태칩+재발송)이 이를 읽음. `registeredByCoach=true`(코치 직접 등록)는 자동문자 대상 아님. `referralSource`(유입경로: 인스타그램/네이버/지인추천/직접방문/기타) 필드를 포함하며 매출·통계 대시보드 유입경로 집계에 사용 |
| `registrationBlocklist` | 신규 신청 차단 명단 단일 문서 `main` = `{entries:[{id,name,phone,memo,createdAt}], names, phones}`. 코치만 조회·수정, 공개 신청은 규칙에서만 비교 |
| `recruitmentMonths` | 월별 신규 모집 설정. 문서 ID=YYYY-MM, 코치만 수정·공개 조회. 미설정은 문의만 가능 |
| `entranceClasses` | 입학반 정보. `closed=true`면 코치가 수동으로 모집 마감한 상태 — 학생 신청 위자드에서 만석과 동일하게 '마감' 표시·선택 불가(코치의 승인/수동 추가는 계속 가능). 코치 입학반 카드 🔒/🔓 버튼으로 토글 |
| `registrationFAQ` | 신규 등록 FAQ |
| `coachPinnedMemos` | 코치가 수강생별 고정한 메모 (훈련일지) — **수강생에게 보임** |
| `coachNotes` | 코치 전용 비공개 메모. 단일 문서 `coachNotes/notes` = `{map:{수강생명:'메모'}, updatedAt}` (몇 명을 선택해도 읽기 1회). 훈련일지 코치 화면에서 수강생 선택 시 상단 `#coachPrivateNotesSection`에 카드로 항상 노출(메모 없는 수강생은 한 줄로 접힘, `✏️ 메모 쓰기`로 펼침). 상단 퀵내비 이름 클릭은 **첫 클릭 = 코치 전용 메모 / 같은 이름 재클릭 = 훈련일지 기록**으로 왕복. 저장은 `저장` 버튼 **+ textarea `onchange`(포커스 이탈)** 양쪽 — 데스크톱에서 mousedown 시 blur로 버튼이 밀려 click이 삼켜지면 한 번 눌러선 저장이 안 되던 문제 대응(모바일은 정상이었음). 값이 캐시와 같으면 write 생략. **수강생 코드에서 절대 읽지 않으며 규칙도 `isCoach()`만 허용** — generic signedIn 목록에 넣으면 학생 read가 뚫리므로 넣지 말 것. 같은 컬렉션의 별도 문서 `coachNotes/unpaid` = `{names:[미결제 이름...], updatedAt}` — 메인 앱이 코치 진입 시 `syncUnpaidStudents`로 발행(시트 K열=X, 내용 같으면 write 생략), 훈련일지 이름칩 `미결제` 표기용. 같은 이유로 `coachNotes/reregX` = `{names:[재등록 지연 이름...], updatedAt}` — 코치 시간표(`CoachSchedule`)가 `publishReregX`로 발행(종료일 지났고 다음 등록 없음 = 시간표의 `재등록X` 배지와 같은 명단, 명단이 통째로 비면 시트 미로드로 보고 발행 생략), 훈련일지 이름칩 `재등록X` 표기용. **`studentMeta`가 아니라 여기 두는 이유는 결제·재등록 상태가 수강생끼리 보이면 안 되기 때문** |
| `pinnedMemos` | 수강생 자신의 고정 메모 (훈련일지) |
| `renewalContracts` | 재등록 계약 (status: pending/agreed/cancelled) |
| `personalBests` | 공식 PR 측정 결과 (`prType`별 비교 룰; doc id: `{userName}__{exercise}` 또는 `{userName}__{exercise}__{intensity}{unit}` for `weightThenReps`) |
| `studentTerminations` | 코치가 '종료' 버튼으로 수강 종료한 기록 (이탈 통계용). `{studentName, terminatedBy:'coach', reason, terminatedAt}` |
| `makeupWaitlists` | 만석 슬롯 보강 대기 (status: waiting/notified/accepted/declined/expired/cancelled). 자리 발생 시 선착순 1명에게 SMS → 1시간(수업 시작이 더 가까우면 그때까지) 내 앱 시간표 '보강승인중' 칩에서 수락, 무응답/거절 시 다음 순번. 트리거: 홀딩/결석/보강취소/거절 + 코치 시간표 로드 백스톱 |
| `monthlyStamps` | 월간 도장(훈련일지). 문서 ID `{userName}__{YYYY-MM}`, `{userName, month('YYYY-MM'), grade('great'/'good'/'tryharder'), comment, stampedBy, stampedAt, seenByStudent}`. 코치가 훈련일지에서 월 1회 일괄 도장 → 학생은 일지 상단 배지+첫 접속 팝업. 메인앱은 이번 달 미작성 시 코치 훈련일지 탭 빨간점 (아래 '월간 도장 시스템' 참고) |
| `oneRMRecords` | 훈련일지 1RM 계산기의 '내 1RM 저장' — 문서 ID `{userName}`, `{map:{종목:{oneRM,weight,reps,date}}, updatedAt}`. 계산기 모달에서 종목별 최신 1개 덮어쓰기 저장/삭제 (`public/training-log/js/modules/onerm.js`) |
| `studentMeta/frequencies` | 이름→주횟수 맵 단일 문서 `{map:{이름:2/3/4}, updatedAt}`. 메인 앱이 코치 진입 시 `syncStudentFrequencies`로 통째 덮어씀. 훈련일지 도장 모달이 읽어 `suggestGrade` 자동추천 기준(주횟수)으로 사용 (시트 C열 주횟수를 훈련일지에 전달하는 유일 경로) |
| `studentMeta/schedules` | 이름→시트 D열 수업일정 맵 단일 문서 `{map:{이름:'월1수1'}, updatedAt}`. 메인 앱이 코치 진입 시 `syncStudentSchedules`로 덮어씀(같은 이름 여러 행이면 오늘이 수강 기간인 행 우선). 코치 시간표 명단이 아직 없는 과거 날짜의 폴백용 |
| `studentMeta/tierBackfill` | 티어 월간 백필 잠금 단일 문서 `{month:'YYYY-MM', updatedAt}`. `backfillTiersForMonth`가 스캔 전에 먼저 써서 그 달 1회만 돌게 한다 (아래 '티어 시스템' 참고) |
| `studentMeta/roster-YYYY-MM-DD` | 그 날 교시별 **실제 출석 명단** `{date, map:{'1':[이름...]}, updatedAt}`. 코치 시간표(`CoachSchedule`)가 **표시 중인 주 전체**를 날짜별로 `publishRoster`로 발행 — 화면 셀 렌더와 같은 기준(정규 출석 + 보강 오는 사람, 보강이동·결석·합의결석·홀딩·신규·시작전 제외). 내용이 같으면 write 생략. 훈련일지 '지금 수업' 명단의 1순위 출처 |
| `studentMeta/lastClasses` | 이름→마지막 수업 맵 단일 문서 `{map:{이름:{date:'YYYY-MM-DD', period}}, updatedAt}`. 코치 시간표가 `publishLastClasses`로 발행(내용 같으면 write 생략). 종료날짜는 시트 H열에만 있어 훈련일지가 모르므로, 선택 버튼 `마지막` 칩의 **유일한 경로** |

### `personalBests` 상세

**이달의 PR 조회 (2026-10-21)**: 랭킹 진입 시 `getMonthlyPRUpdaters(30)`을 미리 던지고 60초 메모리 캐시를 공유한다(탭 왕복 재조회 0). `submit/update/deletePersonalBest`가 캐시를 비우며, 등록 후 `refreshNonce`로 목록을 다시 읽는다. 운영 실측: 전체 115문서 51KB, 최근30일 34문서 15KB — 느림의 원인은 데이터 양이 아니라 왕복이다.

**저장 시점**: `Ranking` 페이지 → `PRSubmitModal` → `submitPersonalBest()` (firebaseService.js)

**문서 ID 규칙**:
- `oneRM`/`timeHold`/`bodyweightReps`: `{userName}__{exercise}` (운동당 1개)
- `weightThenReps`: `{userName}__{exercise}__{intensity.value}{intensity.unit}` (중량별 분리)

**필드**: `{userName, exercise, prType, intensity:{value,unit}, reps:{value,unit}, date, note, history:[…], createdAt, updatedAt}`

**갱신 룰 (`isNewPRBetter`)**:
- `oneRM`: `intensity.value` 큰 쪽
- `weightThenReps`: 같은 도큐먼트(=같은 중량) 내 `reps.value` 큰 쪽
- `timeHold` / `bodyweightReps`: `reps.value` 큰 쪽

갱신 안 되어도 `history` 배열에는 측정 시도 기록 추가됨.

**등록 결과 안내 (2026-12-01)**: 최고 기록보다 낮거나 같으면 예전엔 말없이 창만 닫혀 저장이 안 된 줄 알고 다시 등록한 사례가 있어, `PRSubmitModal`이 `최고 기록보다 낮아요/같아요` 안내(이번·최고 기록, 저장됐다는 문구)를 띄우고 `확인`을 눌러야 닫는다(코치 대리 등록 포함). 판정·표시는 `utils/prFormat.js`(`unbeatenRecordNotice`, 테스트 있음), `submitPersonalBest`가 등록 전 최고 기록을 `best`로 돌려준다. `onSubmitted`는 부모가 모달을 닫으므로 **안내·신기록 축하가 끝난 뒤** 부른다(먼저 불러서 신기록 축하가 화면에 안 뜨던 것도 함께 수정). 저장 중에는 바깥 영역을 눌러도 닫히지 않는다.
- 저장이 5초를 넘으면 버튼 위에 `저장이 늦어지고 있어요` 안내를 띄운다. 저장은 트랜잭션(오프라인이면 무한 대기 대신 실패). **같은 날짜·중량·횟수·메모가 이력에 이미 있으면 쓰지 않고** `이미 등록된 기록이에요`로 알린다(`hasSameMeasurement`, 단 최고 기록을 넘는 값이면 신기록으로 받는다). 측정일 칸은 iOS 기본 모양이 폭을 무시하고 넘쳐 `appearance:none`·`min-width:0`을 준다. 회귀: `personalBestSubmit.test.js`·`prFormat.test.js`.

## 데이터 흐름

### Google Sheets API 경로

```
React → googleSheetsService.js → [프로덕션] netlify/functions/sheets.js
                                → [로컬]     functions/server.js (포트 5001)
                                → Google Sheets API v4
```

- `VITE_FUNCTIONS_URL` 설정 시 해당 URL 사용, 미설정 시 `/.netlify/functions/sheets`

### API 엔드포인트

| 메서드 | 경로 | 기능 |
| --- | --- | --- |
| GET | `/read?range=` | 시트 데이터 읽기 |
| POST | `/write` | 셀 값 업데이트 |
| POST | `/append` | 행 추가 |
| GET | `/info` | 시트 목록 조회 |
| POST | `/batchUpdate` | 여러 범위 일괄 업데이트 |
| POST | `/formatCells` | 셀 색상 하이라이트 |
| GET | `/occupancy` | 신규 신청 화면용 칸별 인원(숫자만, **로그인 불필요**, 60초 캐시) |

### 시트 서버 함수 로그인 필수 (2026-11-04)

- 운영 `sheets` 함수가 로그인 없이 열려 있어 누구나 전 수강생 명단·연락처·결제 정보를 읽고 쓸 수 있었다(운영 실측). 이제 **로그인한 사람(코치·수강생)의 Firebase ID 토큰**이 있어야 응답한다(`_signedIn.checkSignedIn`, 서명·만료만 확인, 이름 클레임 필수). 수강생이 홀딩·보강으로 시트에 쓰므로 '본인 행만' 제한은 아직 없다(다음 과제).
- 앱은 `googleSheetsService.requestWithRetry`가 모든 요청에 `Authorization: Bearer`를 붙인다. 토큰 공급자는 `config/firebase.js`가 `setSheetsTokenProvider`로 등록한다 — **서비스 모듈이 firebase를 직접 import하면 서버 번들이 깨지므로 되돌리지 말 것.** `contractChangeService`도 `sheetsAuthHeaders()`를 쓴다. `GoogleSheetsContext`는 로그인(세션 복원) 뒤에만 시트를 읽는다.
- 신규 신청 화면(로그인 없음)은 시트·신청서를 직접 읽지 않고 `publicApi.getSchedule()`(GET `/occupancy`)로 **칸별 숫자만** 받는다. 서버 `_publicOccupancy.js`가 앱의 `getAllStudentsFromAllSheets` + `computeSlotOccupancy`를 **그대로** 쓴다(`setSheetsTransport`로 fetch 대신 시트 API 직결, 읽기 전용 — 쓰기 경로는 거부). 코치 '신규 전용'과 같은 기준을 지키려는 것이니 서버에 계산을 따로 짜지 말 것. Lambda는 UTC라 `sheets.js` 맨 위에서 `TZ=Asia/Seoul`.
- `sheets`는 이제 firebase-admin을 쓰므로 `bundle-netlify-fn.mjs`의 `NEEDS_ADMIN`에 포함(번들 5.7MB). 로컬 Express도 `/occupancy`를 esbuild 즉석 번들로 제공한다.
- **수강생 증표의 시트 쓰기는 본인 행만**(2026-11-04, `_sheetOwnership.checkStudentWrite`, 운영 sheets 최신 배포는 Netlify 기록 참조). 서버가 쓰려는 행(A:R)을 한 번에 읽어 B열 이름과 증표 이름을 비교한다.
  - 본인 행은 C·D·E·G·H·M·N·O열만, **열마다 앱이 쓰는 형식만**(`OWN_ROW_FORMATS`: 날짜 YYMMDD·홀딩 `O(1/3)`·시간표 `월1수1`·메모는 수식 시작 문자 금지). 이름·결제(I~L)·연락처 등은 코치만. 색칠은 본인 행 어느 열이든. 수강생 쓰기에 새 값 형식을 쓰면 이 목록도 고칠 것.
  - 빈 행(A~R 전부 빈칸)은 재등록 계약 동의만 — 그 탭의 **본인 대기 계약서(`renewalContracts`)와 B~R이 같은 값**이어야 하고, 그 탭에 같은 재등록(이름·`재등록`·시작날짜)이 이미 있으면 거부한다(재전송으로 등록을 늘리는 것 방지). `contractRow`는 ContractView 행 구성과 동일하게 유지할 것.
  - `등록생 목록(YY년M월)` 탭만, `=`/`+`/`@`로 시작하는 값(수식) 금지, 여러 행 범위·`append`·`contractChange`는 코치만.
  - 수강생 쓰기 경로에 새 열·여러 행 범위를 넣으면 이 목록도 같이 고칠 것(안 그러면 운영에서 403).
  - `renewalContracts` 규칙(ruleset `279763f4-…`): 조회는 코치·본인, 생성·삭제 코치, 수강생은 본인 pending을 agreed로만. generic signedIn 목록에 다시 넣지 말 것(계약서를 위조해 결제유무 O인 행을 만들 수 있게 된다).
  - 운영 실측(김기안 증표): 남의 행 쓰기·색칠·행 추가·본인 행 K열·위조 재등록 행·수식·목록 밖 탭 403, 본인 행 H 200. 규칙: 본인 계약 조회 허용, 남의/전체 조회·생성 거부. 정상 재등록 동의는 실데이터로 시험하지 않음(다음 재등록 때 확인).
  - 본인 행 안의 종료일·홀딩 값은 서버가 재계산하지 않는다.
- **수강생 증표의 시트 읽기는 남의 행 민감 칸을 가린다**(2026-11-04, `_sheetOwnership.redactForStudent`, `/read`·`/batchGet` 응답). 수강생 시간표는 여석·출석 계산에 전체 명단이 필요해서 행은 그대로 주되, 남의 행의 결제(I~L)·핸드폰(P)·직업(R)은 빈칸, 특이사항(E)은 계산용 `[계약변경이력:…]`·`[정지:…]`·`YY.M.D 결석`만 남긴다. 성별(Q)은 수강생 랭킹 남녀 구분에 쓰여 남긴다. 본인 행·헤더는 그대로, 등록생 목록 밖 탭은 빈 결과. 코치(빙의 포함)는 영향 없음.
  - ⚠️ 수강생 화면에서 **남의 행의 새 칸이나 E열의 새 태그**를 쓰게 되면 여기서 가려져 수강생에게만 조용히 틀린 계산이 된다 — `HIDDEN_FOR_OTHERS`/`KEEP_IN_NOTES`를 같이 고칠 것.
  - 운영 실측(sheets `6aeaca77…`): 17탭 790행을 코치·수강생 증표로 읽어 비교 — 계산 칸 차이 0, 민감 칸 노출 0, 메모 해석(결석·계약변경) 차이 0.
- `.env.local`의 `VITE_FUNCTIONS_URL`이 운영 Netlify를 가리킨다 — 로컬 개발 화면도 운영 함수를 부른다.
- 배포: Netlify sheets `6aeabd26…`(전환기: 증표 없으면 기록만) → 웹 배포 → `6aeabdf4…`(`REQUIRE_SIGN_IN = true`). 운영에서 증표 없음·무효·쓰기 시도 401, 테스트 계정 증표 200, `/occupancy` 공개 200 실측. **`REQUIRE_SIGN_IN`을 false로 되돌리지 말 것**(다시 누구나 명단을 읽고 쓴다). 번들·ZIP·digest 배포 스크립트는 Git 밖 `~/Library/Application Support/Codex/sheets-auth-2026-11-04/`.
- Firestore `newStudentRegistrations` 읽기는 **코치만**(ruleset `38ecd249-…`, 운영 규칙과 3-way 병합). 공개 신청 화면은 생성·접수문자 결과 갱신(과 재전송 때 저장 여부 확인용 `updatedAt` 갱신)만 하고 읽지 않는다. 비로그인 조회 거부 실측.

### 훈련 기록(`records`) 쓰기는 본인·코치만 (2026-12-22)

- 로그인한 수강생이면 남의 훈련 기록도 만들고 고치고 지울 수 있던 것을 막았다. 생성·수정·삭제는 본인(`userName` == 토큰 `name`) 또는 코치만, 수정은 기존·새 `userName`을 모두 검사한다. 조회는 로그인한 사람 전체 그대로.
- `resource == null` 삭제 허용은 다른 기기에서 이미 지운 기록의 재삭제·오프라인 재전송용이다. `records`를 generic signedIn 목록에 다시 넣지 말 것(OR라 잠금이 뚫린다).
- 운영 배포: ruleset `d84d8ed1-42c3-421b-912f-6026157d6a9b`(이전 `c7fc6f6f-…`에 이 변경만 병합), Rules API 53건·readback 일치·테스트 계정 실측 통과. 당시 남았던 저장소·운영 차이는 같은 날 아래 '운영 설정' 후속에서 모두 배포했다.
- Rules API `:test`에서 없는 문서는 `resource`를 생략하지 말고 `null`로 줄 것(생략하면 Null value error).
- **메모·1RM·공식 기록도 같은 제한 (같은 날 후속)**: `pinnedMemos`·`archivedMemos`·`coachPinnedMemos`·`oneRMRecords`는 문서 id(이름)의 본인 또는 코치만 쓰고, `userName` 필드가 있으면 문서 id와 같아야 한다. `coachPinnedMemos`는 수강생이 체크리스트 완료·삭제를 하므로 본인 쓰기를 막지 말 것. `personalBests`는 `userName` 본인 또는 코치이며, 생성 때 문서 id 앞부분(`이름__`)도 본인이어야 한다(남의 id 선점으로 등록을 막는 것 방지 — `buildPRDocId` 형식을 바꾸면 규칙도 같이 고칠 것). 조회는 로그인한 사람 전체. 운영 ruleset `308fefe1-2565-4730-bbe5-2b9b26a0d145`, Rules API 202건·readback·테스트 계정 실측 통과.
- **홀딩·결석·시간표 변경 대기·도장·게시판도 제한 (같은 날 후속)**: 조회는 로그인한 사람 전체 그대로, 코치는 전부 가능. 수강생은 아래만 쓸 수 있으니 **수강생 쓰기에 새 필드·상태를 넣으면 규칙의 `hasOnly` 목록도 같이 고칠 것**(안 그러면 운영에서 permission-denied).
  - `holdingRequests`: 본인 이름으로 신청, `sheetsApplied` 표시, 취소. `absenceRequests`: 본인 신청·취소. 취소분 되살리기·삭제 불가.
  - `waitlistRequests`: 본인 신청·취소, 코치가 `notified`로 바꾼 것의 수락(`accepted`)만.
  - `monthlyStamps`: 본인 도장의 `seenByStudent`만. `exercises`·`studentTerminations`·`freeWorkoutAttendance`·`freeWorkoutRoster`: 코치만.
  - `posts`·`comments`: 작성자만 수정·삭제 표시(완전 삭제는 코치). 수강생은 `author`==본인·`isCoach:false`, 공지·칼럼·상단 고정 불가. 남의 글·댓글은 본인 이름의 좋아요, 글은 `commentCount` ±1만.
  - 운영 ruleset `f5fd6943-23b7-4e9b-a446-8d7105d07ae0`, Rules API 535건·readback·테스트 계정 실측 36건 통과.
- **보강·보강 대기도 제한 (같은 날 후속)**: 조회는 로그인한 사람 전체, 코치는 전부. 서버 함수로 옮기지 않고 **규칙이 상대의 대기 문서를 `get`/`getAfter`로 읽어** 확인한다. 이 쓰기들의 필드·상태를 바꾸면 규칙의 `hasOnly` 목록도 같이 고칠 것.
  - 본인: 보강 신청·취소·완료(끝난 보강·맞교환한 보강 취소 불가), 대기 신청(`createdAt`은 서버 시각)·취소·거절·수락·대기 유지. 스스로 `notified`로 바꿀 수 없다.
  - 남의 문서는 네 가지만: ① 맞교환 확정 — 상대가 waiting이고 원래 수업·원하는 칸이 그대로이며 두 보강(고정 id `swap__이름__날짜__교시`)과 상대 대기를 **한 트랜잭션**으로 바꿀 때, ② 그 묶음의 나머지 대기 취소(`cancelReason:'swap-group'` + `swapId` 필수), ③ 다음 순번 `notified`(`notifiedAt` 서버 시각, 수업 시작 전), ④ 1시간 지난 안내 만료·원래 수업이 시작된 대기 취소.
  - 보강 횟수를 다 쓴 남의 대기 취소는 수강생에게 거부되며(앱은 로그만 남기고 다음 순번으로 진행) 코치 시간표가 정리한다. `useWeeklyData`의 지난 보강 완료는 수강생이면 본인 것만.
  - 규칙 `started()`의 교시 시작 시각은 `mockData.js` PERIODS의 복제본이다. 교시 시간을 바꾸면 **운영 규칙도 배포**할 것(`src/utils/firestoreRulesPeriods.test.js`가 저장소 불일치를 잡는다).
  - 운영 ruleset `362b1775-36da-4325-abf4-b3bf767326d9`, Rules API 603건·readback·테스트 계정 실측 24건(실제 맞교환 트랜잭션 포함) 통과. 되돌릴 때 직전은 `f5fd6943-…`.
- **운영 설정도 코치만 (같은 날 후속)**: `holidays`·`disabledClasses`·`entranceClasses`·`registrationFAQ`(조회는 공개), `studentMeta`·`lockedSlots`·`studentCountSnapshots`(조회는 로그인)의 쓰기는 코치만. 수강생·공개 신청 화면에서 이 컬렉션에 쓰는 기능을 만들면 운영에서 거부된다. 운영 ruleset `fae84c7c-2052-4c1c-ab32-a02ff720308b`(직전 `362b1775-…`), Rules API 708건·readback·테스트 계정 실측 35건 통과.
  - **이 배포부터 운영 규칙 = 저장소 `firestore.rules` 전체.** 다음 배포도 먼저 운영본과 저장소를 비교하고, 배포한 변경은 바로 커밋해 같은 상태를 유지할 것.
- 남은 한계: 앱 밖에서 본인 보강을 직접 만들면 정원·주간 횟수·요일 규칙은 규칙으로 못 막는다(여석이 시트에 있음). 글의 `commentCount`는 댓글 없이도 ±1 바꿀 수 있다. 본인 메모에 넣은 악성 문구는 규칙으로 못 막으므로 화면에서 막는다(아래).
- **훈련일지 화면의 저장형 스크립트 삽입 차단 (같은 날 후속)**: 수강생 메모·종목명·코멘트·세트 값이 코치 화면(`coach.js` 메모 카드·전체 기록 카드·수강생 칩)과 `records.js`(기록 카드 세트·수정 창·코치 메모 대시보드·메모 보관함)에 이스케이프 없이 그려져, 수강생이 메모에 넣은 코드가 코치 권한으로 실행됐다. 저장된 값은 모두 `escCoach`/`escapeHTML`/`esc`로 감싸고, 인라인 핸들러에는 값을 끼워 넣지 말고 `data-*` 속성 + `this.dataset`으로 넘길 것(HTML 이스케이프만으로는 `onclick` 안의 JS 문자열을 못 막는다). 회귀 `stored-xss.test.js`, 캐시 `20261222-escape`(ui/records/auth/coach/main).

### 문자·캘린더 서버 함수 잠금 (2026-11-04)

- 운영 `sms`의 `/send`·`/send-batch`가 로그인 없이 열려 있어 누구나 학원 번호로 아무 번호에 아무 문구나 보낼 수 있었다. 이제 **코치 증표만** 허용(`REQUIRE_COACH_FOR_FREE_TEXT = true`, 헤더 Bearer 또는 body `idToken`). **false로 되돌리지 말 것.** `/settings`는 공개 유지.
- 코치가 아닌 쪽의 자동 안내는 **문서 id만 받는 전용 창구**로 보낸다 — 수신번호·문구를 클라이언트에서 받지 않고 서버가 문서를 읽어 `src/utils/smsTexts.js`(앱과 공유하는 문구)로 만든다(`netlify/functions/_smsRequests.js`).
  - `/registration-received {registrationId}`: 공개 신규 신청 직후 신청자 접수 확인 + 코치 알림. 로그인 불필요, 상태 pending/waitlist·**Firestore 문서 생성 시각**(클라이언트가 정하는 `createdAt` 아님) 15분 이내.
  - `/makeup-seat {waitlistId}`: 보강 대기 자리 안내 SMS 폴백. 로그인 필요, `status=notified`·`notifiedAt` 70분 이내.
  - 둘 다 **문서당 1회·같은 번호 하루 3회·종류별 하루 전체 상한(접수 30·보강 60)** — 번호를 바꿔 신청서를 여러 개 만들어 코치 휴대폰을 폭주시키는 것 방지. 보낸 기록은 클라이언트가 못 쓰는 `smsServerClaims`(규칙 어디에도 없어 기본 거부)에 둔다 — 대상 문서에 표시하면 수강생이 지우고 재발송시킬 수 있다. 이 컬렉션을 규칙의 signedIn 목록에 넣지 말 것.
  - 남은 한계: 공개 신청서는 누구나 만들 수 있어 남의 번호로 정해진 접수 문구 1통은 갈 수 있다(번호당 하루 3회 상한). 코치 알림의 자유 입력은 200자로 자른다.
- 운영 `calendar`도 인증 없던 옛 버전이었다 → 리포 버전(코치 증표 필수) 배포.
- 운영 실측: sms `/send` 무증표 401·수강생 403, `/send-batch` 401, 새 창구 가짜 id 404, calendar 무증표 401·수강생 403. 이후 사용자 승인으로 실발송 시험: 코치 `/send`, 신규 접수(같은 신청서 재요청 409), 보강 자리 안내, 캘린더 생성·삭제 모두 200(코치 번호로 문자 4통, 시험 문서·카운터·임시 코치 계정 삭제). 배포 sms `6aeac456…`, calendar `6aeac406…`.

### 이중 쓰기 패턴

홀딩/결석 데이터는 **Firebase + Google Sheets** 두 곳에 동시 저장:

- Firebase: 실시간 조회, 상태 관리 (취소/완료)
- Google Sheets: 영구 기록, 종료일 재계산 기준

## 핵심 비즈니스 로직

### 신규 주4회 상담 필수·희망 시간 접수 (2026-10-20 배포 승인)

- 신규 주4회 카드 안에 `상담 신청하기` 체크를 둔다. 체크하면 주4회 상담용 희망 시간4개 선택→상담 정보 두 단계로 접수한다. 일반 공개 수강 신청은 주2/3회만 허용하며 기존 코치 직접 주4회 등록은 유지한다.
- 별도 상담 영역/추가 주4회 체크는 없다. 체크한 주4회는 서로 다른 요일의 정규 수업4개를 상담용으로 전달한다(좌석 예약 아님). 코치 `상담 요청` 카드에서 `주4회 등록 원함`을 빨갛게 강조하고 희망 시간을 표시한다.
- 별도 `recruitmentConsultations`에 pending/completed로 보관한다. 상담 조회/완료/삭제는 코치만, 공개 생성은 열린 현재/미래 모집월과 입력/희망 시간 스키마를 확인한다. 좌석·입학반·결제·비밀번호/일반 신청 문자와 분리하고 대기 상담을 신규 관리 알림에 포함한다.
- 2026-10-20 사용자 미리보기 확인 후 배포 승인. 운영 규칙의 기존 차이는 보존하고 이번 주4회 제한/상담 접수 변경분만 병합해 traininglogforclients에 배포했다. 상세 검증/규칙 릴리즈/미리보기: `docs/new-student-consultation-2026-10-20.md`.

### 종료일 계산

`calculateEndDate(startDate, totalSessions, scheduleStr, holdingRanges, firebaseHolidays)`

- 시작일부터 하루씩 전진, 유효한 수업일만 카운트
- 제외 조건: 수업 요일 아님, 홀딩 기간, 한국 공휴일, Firebase 커스텀 공휴일
- 총 수업 횟수 = `주횟수 × 4 × 등록개월수`
- 최대 365번 반복 (무한 루프 방지)

### 전체 수강 일시정지/재개 흐름

- 일시정지는 이름이 같은 현재 등록과 미리 등록을 모든 월 시트에서 찾아 주횟수(C)·시간표(D)를 비우고, 종료일(H)에 남은 `N회`를 기록한다. 원래 주횟수·시간표·시작일은 특이사항(E)의 `[정지:...]` 내부 태그에 보존한다.
- 코치가 `재개`를 누르면 `ResumeStudentModal`이 열리고 재시작일·주횟수(주1~5회)·새 요일/교시를 입력받는다. 정지 전 주횟수를 기본 선택하고, 같은 요일에는 한 교시만 선택할 수 있다. 선택 슬롯 수가 주횟수와 정확히 같아야 종료일 계산·저장이 가능하며 서비스에서도 이를 재검증한다.
- 모달은 `getPausedStudentResumeInfo()`로 정지된 모든 등록의 남은 횟수를 한 번에 읽고, `calculatePausedStudentResumePlan()`으로 선택 시간표·공휴일을 반영한 실제 시작일과 최종 종료일을 즉시 보여준다. 재시작일이 수업일이 아니면 그 이후 첫 선택 수업일을 실제 시작일로 사용한다. 자동 종료일은 코치가 직접 수정할 수 있고, 재시작일·주횟수·시간표를 다시 바꾸면 수동값을 버리고 새 자동값으로 돌아간다. 정지 등록이 여러 건이면 직접 지정한 날짜는 마지막 등록의 종료일에만 적용하며 그 등록의 시작일보다 빠를 수 없다.
- 저장 시 `resumeStudent()`가 모든 정지 등록을 원래 시작일 순으로 이어 붙이고 C/D/G/H/E열 변경을 `batchUpdate` 1회에 모은다. 미리 등록까지 정지돼 있으면 앞 등록 종료 다음 수업일부터 연속 재개한다.

- **정지 중 수강 종료 (2026-12-05)**: 정지 행은 D가 이미 비어 있어 종료(`clearStudentScheduleAllSheets`)가 아무것도 바꾸지 못해 목록에 '일시정지'로 남았다(수강생65님 사례). 이제 종료·명예 졸업·전부 삭제 모두 정지 행(D 빈칸 + H `N회`)의 H를 `0회`로, `[정지:…]`·`[자율전용:…]` 태그를 지우고 E에 `YY.M.D 수강 종료(정지 잔여 N회)`를 남긴다(같은 batchUpdate 1회). 회귀: `sheetRoundTrips.test.js`.

### 일시정지 잔여 합계·차감 (2026-09-09)

- 코치 수강생 목록은 정지 등록을 합산해 `총 N회 (등록 M건)`을 표시한다. 합계는 `_pausedTotal`/`_pausedCount`에 두며 원본 H를 덮어쓰지 않는다. 0회 등록은 정지 목록 및 재개 대상에서 제외한다.
- 최근 창(-6~+2개월) 밖의 장기 정지도 누락되지 않도록 오래된 시트의 B:H도 함께 읽는다. 최근 창 A:R과 **한 요청으로 묶어**(2026-12-29, `readStudentSheetGroups`) 보내며 둘로 나누지 말 것(쉬던 서버를 하나 더 깨워 코치 첫 화면이 늦어진다). 오래된 행은 양수 잔여 정지만 목록에 추가한다. 일반 등록·결제·연락처 전체 조회로 확대하지 않는다.
- `AdjustPausedSessionsModal`은 최종 잔여(0 이상, 현재보다 작은 정수)와 사유를 입력받아 원래 수강 시작일 순서로 차감 미리보기를 보여준다. 결제월 순서가 아니다.
- `adjustPausedStudentSessions`는 저장 직전 전 시트의 정지 행·메모 스냅샷을 비교하고 달라졌으면 저장을 거부한다. 변경 행의 H/E만 batchUpdate 1회로 반영한다. E에는 한국 날짜·등록별 전후·전체 전후·사유를 기록하고, 0회 행은 정지 태그를 제거해 구버전에서도 재개되지 않게 한다. 등록·결제 행, 실제 출석, 홀딩 기록은 보존한다. 정지 차감은 Sheets 작업이며 Firestore 홀딩/결석 이중 쓰기 대상이 아니다.
- 저장 오류 시 응답 유실 가능성이 있으므로 자동 재저장하지 않고 최신 정보 재조회를 요구한다. 사전 비교는 Sheets의 원자적 compare-and-swap이 아니므로 동시 운영자 수정까지 잠그는 기능은 아니다.
- 검증: `src/services/pausedAdjustment.test.js`(분산 차감, 0회 소진·재개 제외, 전량 소진, 오래된 정지 합계, 변경 충돌·입력 거부), 로컬 브라우저의 모의 시트로 모바일 미리보기·저장 검증.

### 자율 전용 정지 (2026-11-11 사용자 결정, 수강생36님 사례)

- 정규 수업에 못 나오고 자율운동만 혼자 하는(앱도 안 쓰는) 수강생용. **정지 상태는 그대로 두고, 기준일(월요일)부터 1주가 지날 때마다 남은 횟수를 1회씩 줄인다.** 출석은 세지 않는다(사용자: 출석 기록 세기 어려움). 0.5회/주 안은 사용자가 1회/주로 정했다.
- 정지 행 특이사항(E)에 `[자율전용:YYMMDD]`(기준일)만 붙이고 **매주 시트를 고쳐 쓰지 않는다** — 남은 횟수는 `utils/freeOnlyPause.js`의 `applyFreeOnlyDecay`가 화면에서 계산(원래 시작일 순으로 오래된 등록부터 차감). 같은 사람의 모든 정지 행에 같은 기준일 태그.
- 코치 수강생 관리의 정지 행 `자율 전용`/`자율 전용 해제` 버튼(`setFreeOnlyPause`), 켜면 기준일=다가오는 월요일. 목록엔 `총 N회` + `자율 전용 · 매주 1회` 배지.
- **쓰기 경로(잔여 조정·재개·해제)는 `collectPausedRowsSettled`로 그 시점까지의 차감을 H에 기록하고 기준일을 당긴 뒤**(`settleUpdates`를 같은 batchUpdate에 합침) 작업한다. 이 정산 없이 H만 고치면 차감분이 되살아나거나 두 번 빠진다. 재개하면 태그를 지운다. 다 쓴 행은 `0회` + 태그 제거.
- 수강생 화면: 정지 중이면 `findStudentAcrossSheets`가 정지 등록 합계를 `_pausedTotal`(+`_freeOnly`)로 실은 대표 객체를 준다. 내 정보는 상태·남은 횟수·다음 차감일 카드, 내 수업은 남은 수업 N회·종료일 `—`. (예전엔 정지 행 하나가 그대로 넘어가 엉뚱한 기간이 보였다.)
- 회귀: `src/utils/freeOnlyPause.test.js`, `src/services/freeOnlyPause.service.test.js`.

### 홀딩 신청 흐름

- 학생 홀딩은 **연속된 실제 수업일**을 주횟수 이하로 선택한다(주2회 최대 2일, 주3회 최대 3일). 화·목/목·다음 화는 허용하지만 목·다음 목 사이 화 수업을 건너뛰면 거부한다.
- **남은 수업이 주횟수보다 적어도 연속 N수업일 홀딩 가능**(2026-11-09 사용자 요청, 계약서 기준). 마지막 등록의 실질 종료일(종료일 뒤 보강 포함) 다음 정규 수업 요일을 휴일 빼고 최대 `주횟수-1`일까지 '연장 홀딩일'로 둔다(`getHoldingExtensionClasses`, 홀딩 전용·결석 불가). 한꺼번에 보이면 종료일이 그만큼 늘어난 것처럼 보이므로 **선택에 따라 하나씩 연다**(사용자 결정): 마지막 실제 수업(`lastClass`)을 고르면 연장일 1개, 그것까지 고르면 다음 1개, 선택 수가 주횟수에 닿으면 멈춤(`visibleHoldingExtensions`). 해제하면 뒤 연장일도 같이 빠진다(`pruneHoldingExtensions`). 예: 주2회 하루 남음 → 마지막 수업 + 다음 수업일 2일 홀딩. 연장일만 단독 선택은 막고(첫 날짜는 실제 남은 수업), 연속 규칙은 그대로. 종료일은 기존 `extendEndDateForHeldSessions`가 기간 안 홀딩만 세고 홀딩 범위를 건너뛰어 계산한다(제출 시 '종료일 이후 홀딩 불가' 이중 검증은 제거).
- `src/utils/holdingDates.js`를 `HoldingManager`의 날짜 추가와 제출 직전에 호출한다. 공휴일·코치 휴무·보강 이동을 반영하며, 선택 해제/결석→홀딩 전환으로 생긴 비연속 선택도 저장 전에 차단한다. 코치 직접 처리의 기존 재량 경로는 유지한다(2026-09-13).

1. 학생이 날짜 선택 후 신청 → Firebase `holdingRequests` 생성
2. Google Sheets M/N/O열 업데이트
3. 홀딩 기간 포함하여 종료일(H열) 재계산
4. **미리 등록(다음 등록)이 있으면 시작일/종료일 자동 조정**
5. 변경 셀 노란색 하이라이트

- 신청 데드라인: 홀딩 시작일 수업 시작 **2시간** 전
- 취소 데드라인: 홀딩 시작일 수업 시작 **1시간** 전 (보강일 포함, `getClassPeriod` 사용)
- **마감은 폰 시간대와 무관하게 한국 시각 (2026-12-22)**: 수업 시작 시각은 `utils/classStart.js`의 `classStartAt`(+09:00 고정) 하나로 만든다. 예전엔 `setHours`로 폰 현지 시각을 써서 해외에 있으면 시차만큼 홀딩·결석·보강 마감이 늦춰졌다(수강생52님 12/21 5교시를 18:06:57에 홀딩, 사용자 추정: 베트남 체류). 수업 시작 시각을 `setHours`로 다시 만들지 말 것. 회귀 `classStart.test.js`(4개 시간대). 날짜('오늘')와 시간표 변경의 소진 판정(`googleSheetsService`)은 아직 폰 시간대 기준이다.
- **마감되면 버튼 자체를 비활성화 (2026-12-22 사용자 요청)**: 내 수업 카드 버튼은 2시간 전부터 `결석 신청 (홀딩 마감)`, 10분 전부터 비활성 `홀딩·결석 마감`(`holdingEntryState`). 홀딩 화면의 날짜 선택·신청·확정 버튼도 마감 즉시 비활성(15초마다 재판정). 연결이 끊긴 채 누른 신청이 마감 뒤 서버에 도착하면(`createHoldingRequest`가 돌려주는 서버 `createdAt`, 여유 1분) 시트에 쓰기 전에 취소한다. Firestore 규칙은 마감을 검사하지 않는다.
- 코치모드에서는 데드라인 제약 없이 취소 가능 (StudentManager)
- 코치모드에서도 수강생 관리 페이지의 '홀딩' 버튼으로 직접 처리 가능 (Firebase + Sheets 동시 기록)

⚠️ **1번(Firestore)과 2~5번(시트)은 한 트랜잭션이 아니다.** 2번은 시트 탭을 여러 개 읽고 쓰느라 수 초가 걸리는데, 그 사이 학생이 앱을 닫으면(iOS는 백그라운드 전환만으로 JS 정지) 시트 쓰기도 catch의 롤백도 실행되지 않는다. 결과는 **학생 화면은 '승인됨'(Firestore) / 코치의 시트는 홀딩 미사용** — 종료일이 안 밀려 수강생이 수업을 잃는다. 2026-01~08 사이 active 홀딩 178건 중 4건이 이렇게 유실됐다(2026-09-01 수강생01·수강생04 2건 수동 복구).

- 그래서 `sheetsApplied` 플래그를 둔다. **시트 쓰기 성공 뒤에만 `markHoldingSheetsApplied`를 부를 것** — 학생(`HoldingManager`)과 코치(`StudentManager.handleSubmitHolding`) **양쪽 경로 모두**. 코치 경로에서 빼먹으면 코치가 처리한 홀딩이 전부 미반영으로 잡혀 배너가 헛경보로 뒤덮인다.
- `getUnappliedHoldings()`(status active + `sheetsApplied==false`)를 수강생 관리 상단 경고 배너가 읽는다. 마운트 시 1회, 코치 화면 전용, 화면을 막지 않는다(실측 35ms·0건). `sheetsApplied` 단일 필드 인덱스에는 그 필드를 가진 문서만 들어가므로 **옛 문서가 아무리 쌓여도 스캔 대상이 안 늘어난다.**
- 배너 각 줄의 **`확인함` 버튼**(`markHoldingSheetsApplied`로 `true` 마크)을 빼지 말 것. 시트 쓰기는 성공했는데 마크만 실패하면(마지막 write 직전 네트워크 끊김) 고칠 게 없는 경고가 영영 남고, 그런 게 쌓이면 코치가 배너 자체를 무시하게 돼 진짜 유실을 놓친다. 오클릭으로 진짜 유실이 숨지 않도록 `confirm`으로 한 번 막는다.
- **자동 재반영은 일부러 안 넣었다** — 시트 쓰기는 성공했는데 플래그 쓰기만 실패한 경우 재시도하면 홀딩이 2회로 중복 계산된다(M열 `O(2/2)`, 종료일 과연장). 헛경보가 조용한 유실보다 낫다는 판단.
- 별개로 **같은 기간 홀딩이 Firestore에 2~3건 쌓인 중복 신청**도 관측된다(느려서 껐다 켜고 재신청한 흔적). 시트는 1회만 반영되므로 시트 기준으로는 정상이지만, 학생 화면 내역과 잔여 횟수 계산에는 영향이 있다.
- **같은 날 홀딩·같은 수업 보강이 두 번 저장되던 것 (2027-01-01)**: `firebaseService.queryDocs`는 `getDocsFromServer`로 읽는다. `getDocs`는 연결이 끊기면 오류 대신 빈 결과를 줘 '내역 없음'으로 오해하므로 **되돌리지 말 것.** 홀딩·결석(`HoldingManager.handleSubmit`)과 보강(신청·대기→보강·자리 수락, `assertMakeupStillAllowed`)은 저장 직전에 서버 기록으로 다시 확인한다.
  - 저장한 **뒤** 다시 읽기가 실패하면 신청 실패로 알리지 않고 추가 신청만 잠근다(`reloadAfterSave`·`settleReloads`). 실패라고 알리면 다시 눌러 2건이 된다. 저장 뒤 읽기를 새로 넣을 때도 이것을 쓴다.
  - 이 조회들은 끊기면 오류를 던지므로, 새로 쓰는 화면은 오류를 '없음'과 구분해 보여줘야 한다. 회귀 `serverOnlyReads.test.js`·`HoldingManager.readOnly.test.js`·`studentDataAvailability.test.js`·`contractLoadFailure.test.js`.
- 느린 게 근본 원인이었으므로 두 갈래로 대응한다: **속도**는 `findStudentInSheets` 일괄 읽기(주의사항 13번), **행동**은 제출 중 `isSubmitting` 전체화면 오버레이의 "앱을 끄지 마세요" 경고. 오버레이를 지우거나 버튼 비활성화만으로 되돌리지 말 것 — 학생이 기다려야 하는 이유를 알아야 안 끈다.

### 진행 중 시간표 변경의 종료일 (2026-11-12)

- 수강생59님(화4금4로 10/20 첫 수업 → 월5목5 변경) 종료일이 11/12가 아니라 11/16으로 나온 버그. `processScheduleTransfer`가 **시작일부터 새 시간표로 전체를 다시 세서** 옛 시간표에만 있던 요일의 지난 수업이 사라졌다. 같은 원인으로 수강생20(9월)·수강생39(9월)·수강생32(9월 추정)도 1~2회 늘어나 있었다(모두 종료돼 사용자 결정으로 수강생59님만 시트 수정: 10월 H 261112, 11월 재등록 261116~261210).
- 이제 이미 시작한 등록은 `planInProgressScheduleTransfer`가 **저장된 종료일(H) 기준으로 옛 시간표에 남은 정규 회차만 세서**(휴일·홀딩·합의결석 제외) 바꾼 날부터 새 시간표에 깐다. 계약변경과 같은 방식이며, H에 반영된 결석·홀딩 연장도 보존된다. 오늘 옛 수업이 끝났으면 오늘은 소진, 새 시간표의 오늘 수업이 지났으면 새 배치는 내일부터.
- 같은 행 E열에 `[계약변경이력:…]` 태그(`kind:'scheduleTransfer'`, from·consumed·segments)를 **한 줄로** 남긴다(`contractChangeNotesInline` — 수강생 증표 E열 쓰기가 줄바꿈 없이 500자까지만 허용). 그래서 지난 날짜 시간표(`scheduleOnDate`)와 이후 홀딩 취소·휴일 보강 재계산(`contractCalculationBase`)이 옛 수업을 다시 잃지 않는다. 수강생 경로(`studentWrite`)에서 E가 그 형식을 넘으면 태그만 빼고 종료일은 바로잡는다. 휴일 보강 종료일(`processHolidayMakeupEndDate`)도 태그 기준으로 센다.
- 특이사항의 예정된 합의결석은 남은 회차를 셀 때뿐 아니라 **새 시간표에 깔 때도 건너뛴다**(`absenceRangesFromNotes`, 2026-12-22 수강생55님 사례: 결석 3회가 빠져 1/21이 아니라 1/14로 나옴). 시작 전 등록·미리 등록 재계산도 같다.
- 시작 전(미래) 등록은 예전처럼 시작일을 새 시간표 첫 수업일로 옮겨 전체 계산. 회귀: `src/services/scheduleTransferEndDate.test.js`.

### 진행 중 계약변경 (2026-10-19)

- 코치 수강생 관리 `계약변경`: 앱이 기존 일정·종료일·홀딩·휴일·보강·당일 교시 종료를 기준으로 소진을 자동 계산한다. 새 주횟수/일정·추가 결제·새 종료일을 확인해 저장한다. 등록 개월/홀딩 사용량을 유지한다.
- Sheets에 F=`계약변경`, I=차액(만원)의 새 A:R 행을 추가하고, 이전에 시작한 신규/재등록/계약변경의 D만 비운다. 이전 G/H·원결제는 보존하며 E에 `26.10.19에 주2회 → 주4회로 수강 변경 함` 형식 메모·원시간표/연결ID를 추가한다. 미래 등록은 지우지 않고 기간이 겹치면 저장을 막는다.
- 새 E의 `[계약변경이력:…]`는 적용일·기소진·이전 시간표 구간·기예약 보강 근거다. D가 비워진 이전 행은 현재 등록/쓰기/내정보 합산에서 제외하며 과거 수업은 변경 전 일정을 사용한다. 내정보가 총회차·등록개월·홀딩을 중복 합산하지 않도록 한다.
- 로컬/Netlify `POST /contractChange`가 원본을 재확인하고 단일 Sheets 구조 batchUpdate의 D/E 수정+appendCells로 저장한다. 같은 변경ID 재전송은 중복 추가하지 않는다. 서버 동시 요청 간 CAS는 보장하지 않으므로 실제 원본 변경 시 재조회한다. Netlify sheets는 별도 번들·배포가 필요하다.
- 실제 시트 왕복 후속: 뒤쪽 빈 셀 생략 응답을18칸으로 정규화해 동일ID 재요청을 인식하고, 새 행은 기존 표의 서식·결제방식 드롭다운을 복사한다. 새 E에는 사람이 읽는 변경·소진/잔여 요약을 먼저 둔다. 숨김 임시 탭의 실제 운영 API 저장/재요청·숫자14·드롭다운을 검증하고 탭을 삭제했다. 수동 입력 계약변경은 새 결제행을 추가하지 않고 이전 D/E·새 E를 연결하며 훈련일지 파생 데이터도 필요한 필드만 동기화한다.
- **시작 전(미리 등록) 계약변경 (2026-12-03 사용자 요청, 수강생50님 사례)**: 수강 중 등록을 바꾸면 늘어난 횟수로 종료일이 미리 등록한 다음 등록과 겹쳐 막히므로, 계약변경 창에 `바꿀 등록` 선택(`changeableRegistrations`: 시간표 있고 안 끝난 신규·재등록·계약변경 행)을 두었다. 시작 전 등록을 고르면 `buildFutureContractChangePlan`이 소진 0으로 **이전 등록이 끝난 주의 다음 주 월요일 이후 새 시간표의 첫 수업일**(사용자 결정: 이전 등록 마지막 주엔 이미 주횟수만큼 수업했으므로. 예 화목 12/10 종료 → 월수금 12/14, 이전 등록이 없으면 원래 시작일 이후 첫 수업일)부터 `주횟수×4×개월`을 다시 깔고, 기존 행은 D만 비워 결제 기록으로 남기며 차액은 새 `계약변경` 행 I열에 적는다(사용자 결정: 카드 결제 내역과 맞추기 위해 행 추가). 서버 `/contractChange`는 새 행을 **표의 마지막 데이터 바로 아래 빈 줄**에 쓴다(`appendCells`는 시트 맨 끝 50행에 붙었다, 12/3 수강생50님 사례 — Netlify sheets `6b115d66…` 배포 완료. digest 배포가 branch-deploy로 잡히면 `POST /sites/{site}/deploys/{id}/restore`로 운영 지정). 회귀: `contractChangeService.test.js`의 '시작 전' 묶음. **시간표 표시**: 시간표 데이터는 이름당 현재 등록 1행 + `_nextSchedule`/`_nextStartDate`뿐이라, `nextRegistrationSlotState`(`utils/nextRegistrationSlot.js`)로 다음 등록 시간표가 다른 칸을 따로 처리한다 — 다음 등록 시작 전엔 새 칸에 `시작지연`으로 넣고(변경 즉시), 시작 이후 날짜(앞 주 미리 보기)는 새 칸 정규·옛 칸 제외. **`시작지연`은 자리를 차지한 것으로 센다**(사용자 결정, 재등록 공백 기간의 시작지연 포함 — 예전엔 빈자리로 셌다). 단 **그 칸으로 보강 오는 사람은 시작지연·정규에서 빼고 보강으로만 본다**(2026-12-18 수강생27: 마지막 수업을 미리 등록 시간표의 금5로 옮겨 보강+시작지연이 겹쳐 코치 첫 화면엔 시작지연만 보이고 2자리로 셌다, `getCellData`의 `makeupHere`, 회귀 `makeupOnReservedSlot.test.js`). **보강 계열 칩(보강·보강홀딩·보강결석)에는 `미결제`를 붙이지 않는다**(같은 날 사용자 결정 — 보강은 지금 등록의 수업인데 미결제는 미리 등록 행 K=X에서 온다): 코치 시간표·오늘 화면·훈련일지 칩 모두. 훈련일지 캐시 `20261218-makeup-no-unpaid`(coach/main·index.html). 직전 등록이 끝나고 다음 등록 시작 전(공백 기간)엔 다음 등록 행이 대표로 잡혀 `마지막`이 다음 등록 종료일로 계산됐다 — `lastClassByName`이 `_prevEndDate`/`_prevSchedule`로 직전 등록의 마지막 수업(보강 반영)도 후보로 보고, 이름당 보는 주 월요일 이후 가장 가까운 것을 쓴다(없으면 가장 늦은 것). 코치 할 일의 `오늘 마지막 수업`(`lastDayStudents`)도 같은 공백 기간이면 직전 등록 종료일(보강 반영)로 판정한다(시간표는 `_prevSchedule`, 결제금액은 `_prevPayment`(대표 행 선택 때 직전 등록 I열 보존), `fromPrev`로 표시해 미리 등록 행의 `미결제`·`결제 확인`을 붙이지 않음). 서버 `coach-renewal` 팝업·푸시 판정은 따로라 이 수정에 포함되지 않았다.
- 구현/검증 정본: `docs/contract-change-2026-10-19.md`. 합성 예시는 1회 소진 후 주4회 전환→총16/잔여15/차액14만원/11월13일 종료. 실제 수강생 계약을 자동 변경하지 않는다.

### 중복 등록 처리 (미리 등록)

- 같은 이름의 수강생이 같은 시트에 여러 행(현재 등록 + 미리 등록)으로 존재 가능
- `pickActiveRegistration()`, `pickActiveRowIndex()`: 오늘 기준 수강 기간 내인 등록을 우선 선택
- `_nextRegistration` 필드: 미리 등록된 다음 수강 정보를 보존
- `adjustNextRegistration()`: 홀딩/취소로 현재 종료일이 변경되면 다음 등록의 시작일/종료일도 자동 조정

### 결석 처리

- **수강생 결석 신청**(`HoldingManager` → `createAbsenceRequest`): Firestore `absenceRequests`만 만든다. 시간표에 결석으로 보이고 자리가 비지만 **시트·종료일은 바뀌지 않는다(그 수업은 소진)**. 종료일을 늘리려면 홀딩을 써야 한다(2026-10-30 사용자 확인).
- **코치 '결석 처리'**(`StudentManager`): E열(특이사항)에 `"26.2.10 결석"` 형식으로 추가하고 종료일을 결석 횟수만큼 연장한다 — 코치 재량 경로.
- 데드라인: 수업 시작 **10분** 전
- **결석 처리로 늘어난 수업은 뒤이은 재계산에서도 지킨다 (2026-12-31)**: 홀딩 취소(`cancelHoldingInSheets`)와 휴일 보강(`processHolidayMakeupEndDate`)은 시작일부터 다시 세므로 특이사항의 결석(`absenceRangesFromNotes`)을 함께 건너뛰어야 한다. 예전엔 빠져서 1회가 사라졌다. 다음 등록을 미는 `adjustNextRegistration`도 그 등록의 홀딩·결석을 건너뛴다. 종료일을 시작일부터 다시 세는 코드를 새로 만들면 같은 범위를 넣을 것.
- **코치 결석·홀딩은 그날이 든 등록에 적는다 (2027-01-02)**: 예전엔 늘 '오늘' 등록에 적어, 미리 등록 기간이나 이미 끝난 등록의 날을 처리하면 어느 종료일도 늘지 않았다. `registrationOnDate`로 고르고(결석은 날짜마다, 홀딩은 시작일 기준), 어느 등록에도 들지 않는 날만 예전처럼 오늘 등록에 적는다. 목록에 보이는 등록이 아니면 완료 안내에 `[시작일 시작 등록]`을 표시한다. 보강으로 옮긴 날을 홀딩하면 원래 수업일의 등록에 적는다. 오늘 등록이 아닌 곳에 적었으면 그다음 등록은 겹친 만큼만 민다(`pushOverlappedRegistrations`) — **앞으로 당기면 시작일이 지난 날이 되어 안 한 수업이 소진되므로** `collectNextRegistrationUpdates`로 바꾸지 말 것. 자동으로 못 옮기는 겹침은 안내에 `⚠️`로 알린다. 회귀 `otherRegistrationAbsence.test.js`.
- 코치 결석 처리는 늘어난 종료일이 미리 등록 시작일과 **겹칠 때만** 다음 등록을 같은 요청으로 민다. 겹치지 않으면 일부러 띄운 시작일을 당기지 않는다. 회귀 `endDateOverlaps.test.js`.

### 합의결석일 홀딩 금지·종료일 재계산 기준 (2026-12-31 사용자 요청)

- **합의결석(코치 결석 처리, 시트 E열 `YY.M.D 결석`)한 날에는 홀딩도 결석 신청도 할 수 없다.** 결석 처리로 이미 종료일이 늘었는데 홀딩까지 써서 두 번 늘어난 사례가 있었다. 홀딩·결석 화면은 달력 배지와 `현재 신청 내역`에 `합의결석`을 보여주고(`holdingEligibility.agreedAbsenceDates`), 시트에 쓰는 `requestHolding`·`processCoachHolding`도 쓰기 전에 거부한다(`code:'AGREED_ABSENCE'`). 결석일을 사이에 둔 앞뒤 수업은 이어서 홀딩할 수 있고 결석분은 다시 세지 않는다.
- 코치 결석 처리는 이미 결석 처리했거나 홀딩한 날이면 거부한다.
- **홀딩으로 쉰 수업은 '원래 수업일' 기준으로 센다**(`utils/heldSessions.js`). 보강으로 옮긴 날을 홀딩하면 옮기기 전 수업일을 건너뛴다. 원래 날과 옮긴 날을 함께 홀딩해도 1회이고, 홀딩한 뒤 그 기간으로 잡은 보강(`createdAt` 비교)은 출석이다. 예전엔 재계산이 홀딩 기간의 정규 요일만 봐서, 보강일 홀딩이 있는 사람이 다른 홀딩을 취소하면 1회가 사라졌다.
- 그래서 `cancelHoldingInSheets`·`requestHolding`·`processCoachHolding`·`processHolidayMakeupEndDate`에는 **보강 기록(active+completed)과 앱의 홀딩 기록을 반드시 넘긴다.** 시트 N/O열에는 마지막 홀딩 하나만 있다. 보강 기록은 저장·취소보다 먼저 읽는다.
- 휴일 보강 종료일은 시작일부터 다시 세므로 `syncHolidayMakeupEndDate`가 **이미 끝난(completed) 휴일 보강도** 넘긴다. active만 넘기면 휴일 보강을 두 번 한 사람의 앞 1회가 사라진다. 회귀: `endDateOverlaps.test.js`·`HoldingManager.readOnly.test.js`·`studentDataAvailability.test.js`.

### 보강 시스템

- 학생이 WeeklySchedule에서 원래 수업 → 보강 날짜/교시 선택
- 수강생 보강 시간표에서 **옮길 수업은 시간표의 `내 수업` 칸을 눌러 고른다**(`눌러서 선택` → `옮길 수업 ✓` 테두리, 2026-11-11 사용자 요청). 위에 따로 있던 `옮길 수업 … 변경` 카드는 뺐고, 고른 수업은 시간표 위 안내 줄에 `9/17(목) 19:50 → 원하는 시간을 선택하세요`로 보인다. 고를 수 있는 칸은 `sourceUnavailableReason`을 통과한 정규 수업뿐(시간 변경·대기 전환 중엔 원래 수업이 정해져 있어 선택 불가). 수업을 안 고르고 빈자리를 누르면 예전처럼 옮길 수업 선택 창이 뜬다
- Firebase `makeupRequests` 생성 (status: active)
- 당주 최대 보강 횟수 = `weeklyFrequency`
- 향후 14일 이내 선택 가능
- 지난 날짜의 활성 보강 → 자동 `completed` 처리
- 신청 데드라인: 원본 수업과 보강 대상 수업 모두 시작 **2시간** 전까지
- **원래 시간표 칸(시트 D열 요일·교시)으로는 보강·대기·시간 변경·대기 전환·대기 수락 불가 — 등록 종료일 뒤 날짜 포함**(2026-11-04 사용자 결정, `utils/ownTimetableSlot.js`, 보강 시간표 칸 `내 시간표`). 월수 수강생이 마지막 날 월 수업을 옮기면 그 주 수요일이 마지막 수업이 되므로 종료 뒤의 원래 칸도 정규 수업이다. 수강생12 11/2 월6→11/4 수6 사례(종료일 11/2라 기간 밖으로 보고 통과됐었음). 그 날짜를 포함한 등록이 있으면 그 등록의 시간표, 기간 밖이면 모든 등록 시간표 합집합으로 판정
- 취소 데드라인: 보강 수업 시작 **1시간** 전까지
- **정규 수업이 있는 요일로는 다른 날 수업을 옮겨올 수 없다 — 그 요일 수업을 이미 다른 날로 비웠어도**(2026-11-11 사용자 결정, `wouldDoubleBookDay`). 예전엔 비운 날이면 허용해 수강생65 사례처럼 화1→월5·목1→화5·수5→목5의 교차 이동이 됐다. 정규 수업일로의 보강은 같은 날 다른 시간(목1→목5)만 허용. 일반 보강·시간 변경·대기 신청·대기→보강 변경·대기 수락 모든 경로가 이 판정을 쓴다. **등록 종료일 뒤 날짜도 마찬가지**(2026-11-18, 수강생68 11/16 월4→11/18 수5 사례): 종료 뒤엔 이번 주 수업 목록에 정규 수업이 없어 통과됐었다 — 이제 등록 밖 날짜는 `timetableSlotsOn`(원래 시간표 합집합, `isOwnTimetableSlot`과 같은 기준)으로 판정한다
- 쿼터는 **취소분도 1회로 계산(무료 시간 변경은 제외, 아래)**(`getWeekMakeupRequests`가 cancelled까지 조회) — 취소해도 그 주 횟수는 복구되지 않지만, 남은 횟수가 있으면 다른 시간으로 재신청 가능. 한도가 주1회에서 주 수강 횟수로 바뀐 뒤에도 "취소=재신청 불가"라는 옛 안내가 남아 혼선이 있었으므로 문구를 고칠 땐 이 규칙과 맞출 것
- **보강 확정 직전 최신 인원 재확인 (2026-11-03)**: 화면에 받아 둔 인원만 믿으면 오래 열어 둔 화면으로 만석 칸에 들어간다(11/3 화5 8명 — 대기→다른 시간 보강 변경). 일반 보강·시간 변경·대기→보강 변경·대기 수락 4경로 모두 `createMakeupRequest` 직전에 `useScheduleCore.getFreshCellData(slot)`로 그 날짜 보강·결석을 다시 읽어(쿼리 3건) `getCellData(..., fresh)`로 센다. 만석이면 막고 시간표를 다시 받는다. 조회 실패는 빈자리로 보지 않고 막는다. 트랜잭션이 아니라 같은 순간 동시 확정까지는 못 막는다. **자리 안내(notified)가 간 자리는 찬 것으로 센다**(2026-11-03 사용자 결정 — 수락했더니 자리가 찼다고 하면 불만): 수강생 시간표 `StudentSchedule`이 받은 `getCellData`를 `getRawCellData`로 두고, 화면·클릭·확정 재확인 모두 `withHeldSeats`(`countHeldSeats`, 수락 시간 안의 notified·본인 제외)를 더한 값을 쓴다. 대기 알림 계산(`onSeatFreed`/`syncMakeupWaitlists` → `resolveToTarget`)은 안내 중 인원을 스스로 빼므로 **raw 값을 넘겨야 한다**(이중 차감 시 다음 순번 알림이 안 나감). 코치 시간표 인원 표시는 raw 그대로(보강승인중 칩으로 구분). 회귀: `freshSeatCheck.test.js`, `makeupWaitlist.test.js`
- **보강 `시간 변경` (2026-12-24 사용자 결정)**: 보강 카드의 `시간 변경`으로 원래 수업 만석 여부와 관계없이 다른 빈자리로 바로 옮긴다. **보강 한 건당 첫 변경 1번은 주간 횟수에서 제외**하고 두 번째부터 1회로 센다(횟수를 다 썼어도 첫 변경은 가능). `changeMakeupRequest`가 트랜잭션으로 새 보강(`changedFrom`·`freeChange`) 생성 + 기존 보강 취소를 함께 한다. `countWeekMakeupUsage`는 `freeChange===true`를 빼고 세며(신청·대기·자리 수락 모두 이 값으로 판정할 것 — 수락만 이력 개수를 그대로 세어 막던 것을 2026-12-31 수정), `freeChange` 필드가 있으면(true/false) 이미 바꾼 보강이라 다시 무료가 아니다. 마감은 기존 보강 1시간 전·새 수업 2시간 전, 만석·맞교환 보강은 불가. **원래 수업이 이미 시작된 보강을 취소하면 그 수업은 소진**되므로 확인창에서 분명히 알리고 시간 변경을 권한다(예전엔 '원래 수업에 출석하셔야 해요'로 잘못 안내). 운영 규칙 변경 없음. 회귀: `makeupQuota.test.js`·`changeMakeupRequest.test.js`·`studentDataAvailability.test.js`.
- **원래 수업이 만석이면 그냥 취소 불가** — 보강으로 비운 자리를 다른 수강생·대기자가 채웠는데 취소하면 정원(7명)을 넘긴다(`availableSeats`가 0으로 잘려 화면엔 초과가 안 보인다). 이 경우 취소 버튼은 '시간 변경 모드'(`changingMakeup`)로 전환되어, 여석 칸을 누르면 새 보강 생성 + 기존 보강 취소로 옮겨간다. 취소가 유일한 이동 경로였기 때문에 단순 차단만 하면 수강생이 갇힌다. 첫 변경은 무료, 이후는 쿼터 1회를 소모하며 두 번째부터 남은 횟수 0이면 코치 문의 안내

### 만석 슬롯 보강 대기 흐름 (makeupWaitlists)

만석 슬롯 클릭 시 대기 신청 모달(`MakeupModal` 재사용)에서 원래 수업을 선택해 `makeupWaitlists` 컬렉션에 등록한다. 자리 발생 트리거(홀딩 신청/결석 신청/보강 취소·거절 + 코치 시간표 로드 백스톱)가 실행되면 대기 1순위에게 자리 안내 SMS를 발송하고 status를 `notified`로 변경한다. 수강생은 시간표의 '보강승인중' 칩을 클릭해 1시간(수업 시작이 더 가까우면 그때까지) 내에 수락 또는 거절할 수 있다. 수락 시 정식 보강(`makeupRequests`)으로 확정되고 종료일이 재계산된다. 거절하거나 시간 초과로 만료되면 다음 순번에게 동일하게 안내한다. 수강생 보강 시간표의 만석 칸은 `대기 가능` 아래에 그 칸의 유효 대기 인원(`N명 대기중`, 본인 포함·만료 제외)을 작게 표시해 줄 길이를 보고 신청하게 한다(2026-10-30 사용자 요청, 이미 읽는 `activeWaitlists`로 계산·추가 조회 없음). **원래 수업을 홀딩하면 그 수업을 옮기려던 보강 대기는 자동 취소**한다(2026-10-30 사용자 요청: 대기 걸고 자리가 안 나자 원래 수업을 홀딩한 사례). 학생(`HoldingManager`)·코치(`StudentManager.handleSubmitHolding`) 홀딩 저장 뒤 `cancelWaitlistsForHeldDates`가 본인 대기 중 `originalClass.date`가 홀딩 날짜인 것을 `cancelled`로 바꾸고(판정 `findWaitlistsReleasedByHolding`), 자리 안내(notified)를 받은 대기였으면 그 자리를 다음 순번에게 넘긴다. 완료 alert에 취소 건수를 표시하며 실패해도 홀딩은 유지. 결석 신청에는 적용하지 않는다. **원래 수업이 시작되면 그 보강 대기도 자동 취소**한다(2026-10-30 사용자 요청 — 예전엔 알림은 가고 수락 단계에서만 막혀 그 자리가 최대 1시간 묶였다). 판정 `isOriginalClassStarted`, 화면·주간 약속 수·대기 인원은 `isLiveWaitlist`로 거르고, 자리 발생(`resolveAfterSeatFreed`/`resolveToTarget`의 `toCancel`)·코치 시간표 백스톱(`syncMakeupWaitlists`, 여석을 모르는 주도 포함)·수강생 본인 로드에서 `cancelled`로 바꾼다. 자리 안내를 받았던 대기가 취소되면 그 자리는 다음 순번에게 간다. 대기 신청 완료 시 앱 알림이 꺼져 있으면(`resolvePushState`≠on) 안내 모달을 띄우고, 켤 수 있는 상태면 모달의 `알림 켜기` 버튼(클릭 제스처 안에서 `initPush(이름, true)`)으로 바로 켠다. 차단·미지원이면 `pushBlockedGuide` 안내문만 보여준다(PushSettings와 같은 문구). **원래 수업 빠지고 대기 유지**(2026-10-30 사용자 결정): 원래 수업이 보강 수업보다 먼저인 대기는 원래 수업 시작 전까지 내 수업의 대기 카드에서 `원래 수업 빠지고 대기 유지`를 고를 수 있다(`canKeepAfterOriginal`). 고르면 `keepMakeupWaitlistAfterOriginal`이 원래 날짜에 수강생 결석(`absenceRequests`, 종료일 연장 없음)을 만들고 대기에 `keepAfterOriginal`·`keptAbsenceId`를 남긴 뒤, 비운 원래 수업 자리로 `onSeatsFreedForDates`를 부른다. 이 대기는 원래 수업이 지나도 취소되지 않고(`isReleasedByOriginalStart`), 수락 단계의 '원래 수업 시작' 차단도 면제된다. 수락하면 결석을 지우고 정식 보강(보강이동)이 된다. 끝내 자리가 안 나면 결석이 그대로 남아 **그 수업은 소진**한다. 원래 수업 시작 전에 대기를 취소·거절하면 결석도 되돌린다(`releaseKeptAbsence`). **다른 시간으로 보강 변경**(2026-10-30 사용자 결정): 원래 수업 시작 전의 대기(waiting, '대기 유지'를 고른 것 포함)는 대기 카드의 `다른 시간으로 보강 변경`으로 보강 시간표에서 여석 칸을 고른다(`canConvertWaitToMakeup`, `StudentSchedule.convertingWait`/`submitWaitConversion`). **원래 수업 2시간 전 보강 마감은 이 경로에서만 면제**(시작 전까지) — 직장인은 수업 몇 시간 전에야 못 감을 알게 되므로 알림을 앞당기는 안은 사용자가 거절했다. 대기 유지를 골라도 그 시점에 원래 수업이 결석으로 바뀌므로 코치 명단 변동 시점은 같다. 보강 수업 쪽 2시간 마감·만석 불가·이중 수강 차단은 일반 규칙 그대로. 새 보강을 먼저 만들고 대기를 `cancelled`로 바꾼다(실패해도 대기 유지). 새 보강이 주간 보강 1회를 쓴다. '대기 유지' 결석이 있으면 지우고, 없으면 비운 원래 수업 자리로 `onSeatsFreedForDates`. 원래 수업 1시간 전에는 GitHub Actions `.github/workflows/makeup-wait-choice.yml`(평일 10분마다, 70분 창)이 `scripts/makeup-wait-choice-push.mjs`로 세 가지 선택지(출석·대기 유지·다른 시간 보강 변경) 알림을 **앱 푸시로만** 보낸다(문자 폴백 없음 — 안 골라도 기본값인 원래 수업 출석이 안전). 대기당 1회만 시도하며 `choicePromptAt`/`choicePromptSent`를 남긴다. 스크립트는 의존성 없이 서비스 계정 JWT를 직접 서명하므로 Netlify 배포가 필요 없다. **대기는 보강이 확정될 때만 1회로 센다**(2026-11-11 사용자 결정, 예전엔 활성 대기도 미리 1회). 주간 사용량은 보강 이력(취소 포함)만(`countWeekMakeupUsage`). 남은 횟수가 0이면 대기를 걸 수 없고, 대기 문서에 신청 때 한도 `weeklyLimit`을 남겨 **자리 안내 직전에** 그 주 보강 이력과 비교한다(`hasMakeupQuotaLeft`, `makeupWaitlistService.pickNotifiable`). 다 썼으면 안내하지 않고 그 대기를 취소한 뒤 다음 순번에게 넘긴다 — 안내가 간 자리는 수락 시간 동안 찬 자리로 묶이기 때문. `weeklyLimit` 없는 예전 대기와 조회 실패는 막지 않는다. 수락할 때도 보강 이력으로 다시 검증한다. 회귀: `makeupQuota.test.js`, `makeupWaitlistQuota.test.js`.

### 보강 맞교환 (2026-11-11 사용자 결정)

만석이라 보강 이동이 막힐 때 두 사람이 서로 자리를 바꾼다(정원 그대로). 정본 `docs/makeup-swap-2026-11-11.md`.
- **보강 대기(waiting)가 곧 교환 요청**이다(원래 수업 X → 원하는 칸 Y). 순수 로직 `utils/makeupSwap.js`(`isSwapOpen`·`isSwapRequest`·`swapBoardEntries`·`findMutualSwap`·`mySessionForSwap`·`buildSwapMakeups`), 서비스 `services/makeupSwapService.js`.
- **자동 맞교환**: 대기를 걸면 서로 상대 칸을 원하는 대기(먼저 건 사람)가 있는지 보고 바로 확정(`tryAutoSwap`).
- **현황판**: 수강생 첫 화면 `내 일정` 아래 `이번 주 맞교환`(`MakeupSwapBoard`). 이번 주 요청만, 이름 공개. Y에 내 **정규 수업**이 있고 규칙(2시간 전 마감·보강 횟수·원래 시간표 칸·정규 수업 요일·코치 차단·홀딩·이미 내 수업 있음)을 통과하면 `바꾸기` → 확인창 → 즉시 확정(`acceptSwapRequest`). 자리 안내를 받은(notified) 대기와 '대기 유지' 대기는 현황판에서 뺀다. 새 요청 알림은 없음.
- **확정**: `firebaseService.confirmMakeupSwap`이 트랜잭션으로 대기 문서가 아직 waiting인지 다시 읽고 두 사람의 `makeupRequests`(`swapId`·`swapWith`)를 함께 만든 뒤 대기를 `accepted`+`swapWith`로 바꾼다(동시에 두 명이 받아도 한 명만 성공). 두 사람 모두 보강 1회 사용, 요청자의 남은 횟수는 확정 직전 확인.
- **확정 뒤 취소 불가**: `swapWith`가 있는 보강은 수강생 화면에서 취소·시간 변경이 막힌다(코치는 가능).
- **알림**: 받아준 사람이 푸시 `makeupSwap`(`_pushLib`: 대기 문서가 accepted이고 `swapWith`가 호출자일 때만 대기 주인에게)로 상대에게 보낸다. 문자 폴백 없음. ⚠️ Netlify push 함수 재배포가 필요하다(main 푸시로는 반영 안 됨).
- 수강생 첫 화면에서 남은 수업·종료일 카드, 훈련일지 바로가기, `홀딩·결석 신청 및 내역` 링크를 뺐다(2026-11-11 사용자 요청). 이번 주 남은 수업이 없어 `홀딩·결석` 버튼이 안 보일 때만 내역 링크를 남긴다.
- 로컬 검토: `student-local-review.html`의 `예시 상황 바꾸기 → 맞교환 요청 예시 보기`(가상 인물, 메모리만).
- **대기 여러 칸(2026-11-12 사용자 결정, Fable 제안 1·2·3·5 채택)**: 보강 시간표에서 옮길 내 수업을 고른 뒤 만석 칸을 누르면 `대기 선택 ✓`로 최대 `MAX_WAIT_TARGETS`(3)곳까지 골라 `N곳 대기 걸기`로 한 번에 건다. 칸마다 대기 문서 하나, **같은 사람·같은 원래 수업 = 한 묶음**(`waitGroupKey`, 저장 필드 없음). 묶음 중 하나만 성사되고 보강 1회. `sourceUnavailableReason(..., { forWait, adding })` — 대기 경로만 3곳까지 허용, 보강 신청·맞교환 받기는 대기가 걸린 수업이면 여전히 막는다.
  - 성사되면 나머지 칸 대기는 취소: 맞교환은 `confirmMakeupSwap`의 `cancelIds`로 **같은 트랜잭션**에서, 자리 수락·다른 시간 보강 변경은 `releaseSiblingWaits`. 자리 안내 중(notified)이던 칸은 `onSeatFreed`로 다음 순번에게.
  - **이중 이동 잠금**: 맞교환 보강 문서 id를 `swapLockId(이름, 원래 수업)` = `swap__이름__날짜__교시`로 고정하고 트랜잭션에서 읽는다(취소된 것 외에 있으면 거부). 규칙 변경 불필요(makeupRequests는 signedIn 쓰기).
  - 확정 직전 **요청자·받는 사람 둘 다** 그 주 보강 이력으로 남은 횟수 확인(`acceptSwapRequest(..., { myLimit })`, `tryAutoSwap`도 양쪽). 트랜잭션 안에서 쿼리는 못 해 직전 확인이다.
  - 대기 카드는 묶음 한 장(`N곳 중 한 곳`, 칸별 `취소`·`전체 취소`). '대기 유지'는 묶음 전체에 같은 결석 id(`keepMakeupWaitlistAfterOriginal(entry, siblingIds)`), 모든 칸이 원래 수업보다 뒤일 때만. 칸 하나 취소 시 남은 칸이 있으면 결석 유지.
  - 현황판은 묶음 카드(`목5 · 수6 중 한 곳`), 내가 받을 수 있는 카드(`내가 바꿀 수 있어요`)를 위로. 첫 화면 위에 한 줄 안내 `○○님 외 N명이 내 수업과 바꾸고 싶어해요`(`swapOffersFor`, 누르면 현황판으로) — 푸시 아님. 확정 알림 문자 폴백은 넣지 않음(사용자 미선택).
  - **고르는 방법을 눈에 보이게(2026-11-12 사용자 선택 A안)**: '내 수업 칸 → 만석 칸 차례로 누르기'를 사람들이 몰라서, 내 일정 수업 카드의 버튼을 `다른 시간으로 옮기기`로 바꾸고(누르면 그 수업이 골라진 채 보강 시간표로), 보강 시간표 위에 고정 안내 머리말(`○○ 수업을 어디로 옮길까요? 빈자리는 바로, 만석은 체크해서 대기(최대 3곳)` / 안 골랐으면 `어떤 수업을 옮길까요?`)을 둔다. 옮길 수업이 골라진 상태(`waitPickMode`, 시간 변경·대기 전환 중 제외)에서는 대기 가능한 만석 칸에 체크박스(`StudentMakeupSlot checked`, `만석`/`대기`)를 그리고, 고른 칸이 있으면 시간표 아래에 하단 메뉴 위로 따라붙는 실행 줄(`N곳 대기 걸기`)이 뜬다.
  - **만석 칸부터 시작하는 여러 칸 대기(2026-11-12 사용자 요청)**: 옮길 수업을 안 고른 채 `대기 가능`을 누르면 옮길 수업 선택 → 대기 확인 창이 뜨고, 창의 `대기 여러 곳 하기 (N곳 더 가능)`(`startMultiWait`)가 그 칸을 체크해 둔 채 시간표로 돌려보낸다. N = 3 − 같은 원래 수업으로 이미 건 대기 − 지금 칸. `다른 시간 선택`은 대기 시간을 바꾸겠다는 뜻이라 체크 없이 돌아간다. `옮길 수업 ✓` 칸을 다시 누르면 수업 선택과 체크가 모두 풀린다(`clearOriginal`). ⚠️ 앱 안 브라우저 창은 `confirm()`을 바로 취소로 처리해 대기 취소 등이 안 눌리는 것처럼 보인다 — 실제 폰·크롬에서는 정상.

### 월간 도장 시스템 (훈련일지 — 코치가 학생을 보고 있다는 신호)

훈련일지를 안 쓰거나 건성으로 쓰는 수강생을 줄이기 위해, 코치가 **월 1회** 일지에 3등급 도장을 찍는다.

- **순수 로직**: `public/training-log/js/modules/stamp-logic.js` (Firebase/DOM 의존 없음 — 브라우저·Vitest 양쪽 import 가능). `STAMP_GRADES`(각 등급 `{label 격려문구, headline 지난달상태, color}` — great '참 잘했어요'/'지난달 정말 꾸준히 나오셨어요' #E94E58 / good '잘하고 있어요'/'지난달 잘 나오고 있어요' #329BE7 / tryharder '더 힘내세요!'/'지난달에 부족했어요' #EDBC40. 배지·팝업은 headline 위, label 강조 2단 구성), `suggestGrade(활동일, 주횟수)`(주횟수 기반: great=주횟수×3+1, good=주횟수×2, 그 외 tryharder — 주2:7/4·주3:10/6·주4:13/8; 주횟수 없으면 주3 기본), `prevMonthRange`, `computeStampStats`. 테스트: `stamp-logic.test.js` (vitest include glob에 `public/training-log/**/*.test.js` 추가됨). 주횟수는 시트 C열에만 있어 훈련일지가 모름 → 메인 앱이 코치 진입 시 `firebaseService.syncStudentFrequencies(students)`로 `studentMeta/frequencies` 문서(이름→주횟수)를 발행하고 도장 모달이 이를 읽어 전달.
- **Firebase/DOM**: `public/training-log/js/modules/stamp.js`. 코치 도장 모달(전원 리스트 + 지난달 활동일·일평균 종목·등급 자동추천 프리필 + 고정 메모 펼쳐보기 + [전체 확정] batch write)과 학생 배지·첫 접속 팝업. 활동 통계는 인증된 월간 집계 API를 사용하고 메모는 펼친 학생만 조회한다(펼친 뒤 개수 표시). `window`에 노출(main.js `Object.assign(window, Stamp)`).
- **코치 부담 최소화**: 활동일로 등급 자동추천, 일평균 종목 수로 '건성' 케이스(활동일 높은데 일평균 1점대) 가시화 — 코치는 이상한 것만 손보고 한 번에 확정. 일지 일일이 안 읽어도 됨.
- **진입**: 훈련일지 코치 화면 '운동 종목 관리' 버튼 옆 `📋 이달의 도장`.
- **빨간점**: 메인 React 앱 `BottomNav` 훈련일지 탭 — 코치 모드 + 이번 달 `monthlyStamps` 미작성 시. `firebaseService.isMonthlyStampDone(month)` 폴링, 확정하면 사라짐.

### 티어 시스템 (출석 등급 — 수강생 독려용)

지난달 **활동일 수**로 5단계 티어를 매겨 게시판 이름 앞에 뱃지로 표시. 더 많은 운동·기록을 유도하는 게 목적.

- **순수 로직**: `src/utils/tiers.js` — `TIERS`(철인/코어/열정/성실/입문, 경계 17/13/9/6/0일), `scoreToTier`, `computeActiveScore`, `compareTiers`.
- **활동일** = 지난달 고유 날짜의 합집합: 훈련일지 기록일(`records`) ∪ 자율운동일(`freeWorkoutAttendance`). **실제 운동 기록이 있는 날만 인정** — 예정 수업일이라도 그날 기록이 없으면 불인정(결석신청 없이 안 나오는 노쇼 제외). 따라서 홀딩/결석/공휴일/시간표는 점수에 영향 없음. 주2회 기록 ≈ 8일(성실), 추가 운동·기록이 상위 티어로 올림.
- **저장/갱신(본인)**: App의 `useStudentGrowth`가 `refreshStudentTier({userName, deferSeen:true})`·`refreshStudentXP({userName, gender, deferSeen:true})`를 호출한다. 학생 접속 시 지난달 티어·저장된 누적 훈련량 기반 학년을 갱신하며, 조회만으로 확인 상태를 소비하지 않는다. 같은 달 티어 재계산은 no-op. 첫 계산은 인트로 안내. 기존 호출의 기본 동작은 유지한다.
- **일괄 백필(코치)**: `backfillTiersForMonth()` — 코치 진입 시 호출되지만 `studentMeta/tierBackfill` 문서(`{month}`)로 **그 달 첫 1회만** 실제 실행(그 외엔 문서 1회 읽고 종료). 지난달 `records`를 날짜 범위로, `freeWorkoutAttendance`를 통째로 **컬렉션당 1회** 읽어 이름별 날짜 집합으로 그룹핑 → 이번 달 미계산 학생만 batch write. 스캔 **전에** 잠금을 먼저 써서 코치 2명·탭 2개 동시 진입 시 중복 스캔을 막는다. ⚠️ 이게 없으면 메인 앱을 안 여는 학생(훈련일지만 쓰는 학생)의 뱃지가 지난달 값에 영구히 멈춘다 — 2026-08에 실제로 62명 중 32명이 6월 기준 메달을 달고 있었다. 백필 대상은 `tierIntroPending=true`로 표시 → 그 학생이 다음 내 수업 진입 시 저장된 `prevTier`와 비교한 통합 팝업을 보여주며, 확인 버튼에서 해당 월·티어가 일치할 때만 플래그를 해제한다.
- **뱃지**: `TierBadge.jsx`. 게시판은 `getTierMap()`(이름→티어, 5분 캐시)을 Dashboard에서 읽어 PostList/PostDetail/CommentItem에 prop으로 전달. 코치는 뱃지 없음.
- **팝업**: `StudentGrowthModal.jsx` — 내 수업에서 티어·학년 변경을 하나로 안내한다. App 수명에 상태를 유지하며 게시판에서 확인 이벤트를 소비하지 않는다. `studentGrowthService`의 트랜잭션으로 실제 확인한 월/티어와 최고 학년(`gradeSeen`)만 갱신한다. 나중에/닫기는 미확인 유지. 코치 빙의·실데이터 조회 전용 화면은 계산·확인 쓰기를 하지 않는다.
- **훈련일지 학년 팝업**: 저장 직후 학년 상승 안내는 유지하며 확인 성공 시에만 `gradeSeen`을 올린다. 훈련일지에서 확인한 학년은 메인 내 수업에서 다시 안내하지 않는다. 동시·지연 응답으로 확인한 최고 학년을 낮추지 않는다.

### 명예 졸업 (2026-11-06 사용자 요청)

- 코치 수강생 관리 `종료` 모달에 `🎓 명예 졸업` 버튼(취소·보존 종료·명예 졸업·전부 삭제, 좁은 화면 2×2). 명예 졸업 = **기록 보존 종료와 같은 처리**(시간표 제거, `studentTerminations` reason `명예 졸업`) + `users/{이름}.graduated=true, graduatedAt`(`setStudentGraduated`). 계정 문서가 없으면 새로 만들지 않는다(비밀번호 없는 빈 계정 방지).
- 게시판(PostList/PostDetail/CommentItem) 이름 앞에 `GraduateBadge` — 사용자 확정 시안 A: `--cta-dark` 꽉 찬 칩 + 흰 학사모 아이콘 `졸업`. 학년·티어 칩도 **함께 표시**(사용자 결정). 맵은 `getGraduatedMap`이 티어·학년과 같은 `getUsersMaps` 1회 스캔을 공유한다(따로 스캔 금지).
- 취소: 코치 화면에서 졸업 칩을 누르면 확인 후 `graduated=false`. 종료 뒤 수강생 목록에서 사라진 사람은 게시판 칩으로, 재등록해 목록에 다시 보이면 목록 칩으로 취소한다. 수강 종료 자체는 되돌리지 않는다.
- **종료 안내 팝업 제외 (2026-12-01 사용자 요청)**: 명예 졸업자에게는 내 수업의 `수강 기간이 만료되었습니다`/`오늘은 마지막 수업일입니다` 팝업을 띄우지 않는다. 이미 읽는 성장 프로필(`getStudentGrowth`)의 `graduated`를 쓴다(추가 조회 없음). 프로필을 읽는 동안은 보류하고, 읽기에 실패하면 기존처럼 띄운다.
- 규칙: 본인 users 문서 갱신에서 `graduated`·`graduatedAt`도 막는다(`isCoach`와 같이). 수강생이 스스로 졸업 칩을 달 수 없게. 운영 규칙 배포 완료(2026-12-01, ruleset `c7fc6f6f-…`, 운영 규칙에 이 항목만 병합, Rules API 테스트 10건·readback 일치. 나머지 차이는 2026-12-22에 모두 배포).

### WeeklySchedule 수강생 상태

| 상태 | 설명 |
| --- | --- |
| `regular` | 정규 등록 |
| `makeup` | 보강 온 수강생 |
| `makeup-absent` | 보강으로 자리 비움 |
| `holding` | 홀딩 중 |
| `delayed` | 시작일 전 |
| `new` | 신규 수강생 |
| `agreed-absent` | 합의 결석 |
| `absent` | 결석 신청 처리됨 |
| `makeup-pending`(보강승인중) | 만석 대기 중 자리 안내 문자를 받고 수락 대기 중 |
| 보강대기 | 만석 슬롯 대기열 등록 상태 (코치 시간표 칩) |

### 신규 신청 화면 속도 (2026-12-31 사용자 요청: 모든 단계와 제출까지 0.3초 이내 목표)

- 신청자는 처음 접속한 휴대폰이라 **앱 본체·Firebase SDK·시트 서비스를 받지 않는다.** `vite-registration-page.js`가 빌드 때 `index.html` 하나에 앱 본체와 신청 화면의 파일 목록을 넣고 주소를 보고 한쪽만 받는다(`register.html`은 빌드 재료, 배포 안 됨). 신청 화면에서 import하는 파일에 `config/firebase`·`firebaseService`·`googleSheetsService`·`smsService`를 다시 넣지 말 것(회귀 `registrationPage.test.js`).
- 통신은 `src/registration/publicApi.js`(Firestore REST)만 쓴다. 모집월·입학반·휴강·빈자리는 HTML이 열리자마자 부르고(`PREFETCHED`) 주소는 `publicRequests.js` 한 곳에 둔다. 사용자 지정 헤더를 붙이면 사전 확인 왕복이 생기므로 POST는 `text/plain`. **조회는 반드시 GET으로** — 운영 Firestore는 브라우저가 보낸 POST(`runQuery`·`commit`)에 GET보다 0.8초쯤 더 걸렸다(2026-12-31 해외 클라우드에서 실측, 이유와 국내 휴대폰에서도 그런지는 모름). 그래서 입학반·FAQ도 목록을 받아 화면에서 `isActive`를 거른다. `recruitmentMonths`를 이름 역순으로 정렬하면 운영에서 색인이 없어 거부된다. 늦을 때 한 번 더 묻는 방식은 시험해 보니 도움이 되지 않아 넣지 않았다.
- `신청하기`는 1분 안에 서버에서 확인한 상태면 바로 넘어가고, 더 오래됐으면 다시 확인한다. 입학반 단계부터 단계마다 뒤에서 최신 상태를 읽어 마감되면 막는다.
- 제출은 `submitRegistration`이 새 문서 생성 1회로 저장한다. 모집월 접수중·입학반 날짜/마감/정원·차단 명단은 **Firestore 규칙이 저장과 같은 순간에** 검사하고, 거부되면 그때 최신 정보로 이유를 찾는다. 완료 화면은 서버가 저장했다고 답한 뒤에만 뜬다. 신청서 번호를 미리 정해 다시 눌러도 같은 번호로 보내므로 두 건이 되지 않는다.
- 접수 문자는 완료 화면을 띄운 뒤 `keepalive`로 보내고 결과를 `smsLog.reception`에 남긴다. 신청자가 바로 닫으면 문자는 나가도 상황판은 `기록 없음`일 수 있다.
- 글꼴 목록(`src/fonts.css`)과 Sentry는 화면이 뜬 뒤 받는다. 서비스 워커는 신청 화면에서 등록하지 않는다.

### 신규 수강생 등록 → 승인

**등록** (`?register=true`): 모집월 선택 → 일정(주횟수·시간표) → 개인정보 → 입학반 → 결제방식 → 상담여부 → 요약+제출

- **월별 모집 (2026-10-06)**: 코치 `신규 → 모집·입학반`에서 월별 상태(`접수중 / 문의만 가능 / 마감`), 입학반 날짜·시간·정원, 문자 문의번호와 안내를 관리한다. 모집월은 입학반을 듣는 달이며 정규 수업 시작일은 기존 입학반 이후 계산을 따른다. 같은 신청 링크로 다음 달 사전 모집도 받는다. 관리 화면은 이번 달이 기본이며 이전/다음 화살표 또는 월 목록으로 선택한다. 지난달도 조회할 수 있고 지난 모집 설정은 읽기 전용으로 보존한다. 모집 설정과 입학반 일정을 한 패널로 통합하여 선택한 월의 입학반만 날짜·시간순으로 표시한다. 각 입학반의 인원·수강생·결제 표시와 추가/수정/마감/삭제를 같은 패널에서 관리하며 과거 입학반의 기존 관리 기능은 유지한다. 별도 전체 입학반 목록은 표시하지 않는다.
- `recruitmentMonths/{YYYY-MM}`에 `month,status,inquiryPhone,notice,updatedAt`을 저장한다. 미설정 월은 문의만 가능이고 자동으로 모집하지 않는다. 현재·다음 달과 설정된 향후 월을 표시하며 마감된 현재 달도 남긴다. 신규 신청 화면은 지난 달을 자동 제외하고 신청 가능한(접수중) 달을 기본 선택한다(없으면 이번 달, 2026-10-23). 이용자가 직접 고른 달은 재조회에도 유지한다. focus·탭 복귀 재조회 중에도 선택 화면을 숨기지 않는다 — 인스타그램 인앱 브라우저는 첫 터치에 focus가 와서 화면이 로딩으로 바뀌며 신청 버튼 첫 탭이 사라졌다(2026-10-23). 한국 자정과 탭 복귀 때 열린 화면도 갱신한다. 관리 화면의 과거 기록은 유지한다. 접수중 저장 전 그 달의 신청 가능한 입학반을 확인한다.
- **다음 달이 접수중이면 현재 마감월의 다음 달 입학 상담을 숨기고 모집월 이동 버튼을 표시한다.** 접수중인 달에서도 문자 문의 영역을 표시하지 않는다. 문의만 가능한 달의 버튼은 해당 월의 문자 내용을 채운 `sms:` 링크이며 실제 발송은 이용자가 문자 앱에서 한다.
- 신청에는 `recruitmentMonth`를 저장하고 입학반/다른 날짜 문의를 해당 월로 제한한다. 최종 제출은 Firestore 규칙이 저장과 같은 순간에 최신 모집 상태·입학반 날짜/마감/정원을 검사한다(2026-12-31, 이전엔 트랜잭션에서 한 번 더 읽었다). 코치 직접 등록은 기존대로 가능하다.
- 모집 설정은 코치만 수정한다. 2026-10-06 운영 규칙 배포는 월별 모집·신규 신청 제한만 추가하고 운영에 남아 있던 다른 컬렉션의 쓰기 권한은 보존했다. 저장소의 기존 권한 강화 전체를 이번 기능에 묶어 배포하지 않았다.

- **코치 대기 직접 등록 (2026-11-04 사용자 요청)**: 전화·DM 문의를 받은 사람을 코치가 신규 `대기(만석)` 탭의 `+ 대기 직접 등록`(`CoachWaitlistEntryModal`)으로 넣는다. 이름·연락처·주횟수(2/3/4)·희망 시간(주횟수 이상, 마감 칸도 선택 가능) 필수, 성별·입학 희망 달·유입경로·코치 메모(수강생 비공개) 선택. `buildCoachWaitlistRegistration`(`utils/coachWaitlistEntry.js`)이 공개 대기 신청서와 같은 모양(`status:'waitlist'`, 비밀번호=전화번호 뒤 4자리, `paymentMethod:'transfer'`)에 `coachEntered:true`·`coachMemo`를 붙여 만들므로 자리 생김 표시·SMS 안내·대기 시간표 편집·수강 승인이 그대로 동작한다. `registeredByCoach`는 쓰지 않는다(접수 문자 상황판이 숨겨짐). 대기 접수 안내 문자는 기본 발송(체크 해제 가능, 코치 `/send` 경로, 결과를 `smsLog.reception`에 기록 — 서버 `/registration-received`는 코치에게도 알림 문자를 보내므로 쓰지 않는다). **대기 순번은 앱 등록 시각 순**(사용자 결정): 대기 탭은 `orderWaitlist`로 오래된 순 정렬 + `대기 N번` 배지, 코치 등록 건은 `코치 등록` 배지. 같은 이름이 명단·신청에 있으면 승인 때 계정이 겹치므로 확인을 받는다.
- **대기 `수강 승인`은 승인이 끝날 때만 신청서를 고친다 (2026-12-31)**: 고른 칸·입학반은 `handleApprove(reg, approvalFields)`로 넘겨 승인 상태와 함께 한 번에 저장한다. 확인창보다 먼저 저장하면 취소·실패 때 대기자의 나머지 희망 시간이 사라진다. 미리 고르는 칸(`preselectWaitlistSlots`)은 요일마다 하나이며, 희망 시간에서 뺀 칸과 이 화면 기준으로 만석인 칸은 고르지 않는다. 회귀 `waitlistApproveKeepsSlots.test.js`.
- **코치 직접 등록의 대상 시트 (2026-11-24)**: `StudentRegistrationModal`의 '대상 시트' 기본값은 신규면 **시작날짜의 달 시트**(승인 경로와 같은 기준, 그 달 시트가 없으면 이번 달), 재등록이면 이번 달(결제한 달)이다(`utils/registrationTargetSheet.js`). 코치가 드롭다운을 직접 바꾸면 그 선택을 유지한다. 예전엔 항상 이번 달로 골라져 수강생34님(12월 시작)이 11월 시트에 들어갔다.
- **코치 직접 등록의 시작날짜 자동 (2026-12-21 사용자 요청, 수강생55님 사례)**: `StudentRegistrationModal`은 `요일 및 시간`을 바꿀 때마다 시작날짜를 다시 맞춘다 — 신규는 오늘 다음 수업일, 재등록은 **직전 등록 종료일 다음 수업일**(검색 때 `renewPrevEnd`에 보관). 예전엔 재등록이 검색 시점의 옛 시간표로만 계산해, 화4목4→월4수4금4로 바꿔도 12/22(화)가 남았다(→ 12/21이어야 함). 공휴일·코치 휴일은 건너뛴다(`utils/registrationStartDate.js` `nextClassDayAfter`, 테스트 있음). 휴일 목록이 늦게 와도 코치가 고른 날짜를 덮지 않게 시간표·모드 변경에만 반응한다. 재등록이면 시작날짜 아래에 `직전 종료 M/D 다음 수업일` 안내.
- **재등록 개월 수 불러오기 (2026-12-29 사용자 요청)**: 재등록 검색은 직전 등록의 개월 수(M열 홀딩 분모, `utils/renewalMonths.js`)를 `등록개월수`에 채운다(3개월 수강생을 기본값 1개월로 등록한 사례). 종료일·횟수·홀딩 `X(0/N)`·계약서가 이 값을 따른다. M열이 빈칸·`환불` 등이면 1개월로 추정하지 않고 비워 두며 고르기 전에는 등록·계약 전송을 막는다. 개월 수를 직전과 다르게 바꾸면 경고한다(결제금액은 아래 신규의 첫 재등록 말고는 직전 값 그대로라 코치가 고쳐야 함). 신규 탭에는 개월 수 칸이 없으므로 탭을 바꾸면 1개월로 되돌린다.
- **신규의 첫 재등록 금액 (2026-12-31 사용자 결정)**: 직전 등록이 `신규`일 때만 결제금액을 기본 수강료 × 개월(입학비 제외, `firstRenewalAmount`)로 채우고, 코치가 금액을 직접 고치기 전까지 주횟수·개월 수를 따라 바뀐다. 재등록·계약변경 뒤에는 **직전 금액을 그대로 둔다** — 오래 다닌 사람 등은 할인이 달라 일괄 계산하면 더 불편하다. 특이사항은 내부 태그 `[계약변경이력:…]`만 빼고 복사한다.
- **재등록 분할결제 (2027-01-01 사용자 요청)**: 재등록 창의 `결제방식`에서 `분할결제`를 고르면 낸 방식별 금액을 2~4줄로 적는다(마지막 줄은 나머지 자동, 재등록 전용). 시트에는 코치가 손으로 적던 모양대로 첫 결제는 등록 행, 나머지는 **바로 아래 줄에 이름 칸 `""`와 I~L만** 적는다(`utils/splitPayment.js`). 이름 칸을 비우면 다음 등록이 그 줄을 덮어쓴다. A열 병합은 하지 않는다.
  - 이 줄은 수강생이 아니다: `parseStudentData`가 명단에서 빼고 위 등록의 `_splitPayments`로 붙인다(이름 칸이 빈 예전 줄도). 한 등록의 결제금액을 보이거나 더할 때는 `결제금액`을 직접 읽지 말고 `totalPayment`를 쓸 것(안 그러면 31만원이 20만원으로 보인다).
  - 결제를 마친 경우(K=O, 결제일 있음)만 저장한다. 코치 `결제 확인` 창은 첫 행만 고치므로 미결제 분할은 받지 않는다.
  - 계약서는 `registrationData.분할결제`에 둘째 결제부터 담고, 수강생이 동의하면 여러 줄을 한 번에 쓴다. 서버 `_sheetOwnership`이 줄 수·값을 계약서와 대조하므로 **Netlify `sheets` 배포가 필요하다**(배포 전에는 분할 계약의 동의만 거부된다).
- **신청 차단 명단 (2026-11-14 사용자 요청)**: 코치 `신규 → 차단 명단` 탭(`RegistrationBlocklistManager`)에서 이름·핸드폰 번호(둘 중 하나 이상)·메모를 넣으면 **이름 또는 번호 하나만 같아도** 공개 신규 수강·대기·상담 신청이 접수되지 않는다. 정본 `registrationBlocklist/main` = `{entries, names, phones, updatedAt}` (코치만 읽기·쓰기). 공개 화면은 명단을 읽지 않고, Firestore 규칙 `notBlocked`가 `newStudentRegistrations`·`recruitmentConsultations` 생성 때 `names`/`phones`와 비교한다 — 정규화(이름 공백 제거+소문자, 번호 숫자만)를 `utils/registrationBlocklist.js`와 규칙에서 **같게 유지할 것**. 거부되면 신청자에겐 차단 사실 대신 `근력학교로 직접 문의해주세요`만 보인다. 코치 직접 등록은 막지 않는다. 운영 규칙 배포 `c8bedb8e-…`(운영 규칙에 이 변경만 3-way 병합, Rules API 테스트 16건·readback 일치). 이름은 NFC로 보내고, 정규화 후 빈 이름(자모 분해 등)의 공개 신청은 거부. 이름은 철자만 바꿔도 피할 수 있으니 번호가 주된 기준.
- **입학반 다른 날짜 문의 제거 (2026-10-26)**: 지정일보다 일찍 당기려는 악용만 있어 신청 화면에서 `다른 날짜 문의` 달력·사유 입력을 뺐다. 입학반은 지정일 선택만 가능하며 제출 `entranceInquiry`는 항상 빈 값. 서버 검증·코치 화면의 문의 처리 경로는 예전 신청 표시용으로 남아 있다.
- **정규 신청은 같은 요일에 한 교시만**(2026-10-23): 같은 요일 다른 교시를 누르면 그 교시로 바뀐다. 대기 신청은 가능한 시간 여러 개라 허용. 저장 직전에도 `assertRegularSlots`로 재검증한다.
- **신규 화면의 대기 승인·SMS 안내도 같은 여석 계산 (2027-01-02)**: `CoachNewStudents`가 지금 시간표만 따로 세어 승인 대기 신청·미리 등록으로 찬 칸을 빈자리로 보였다. 이제 `computeSlotOccupancy`를 쓰고, 승인 창을 열거나 문자를 보낼 때 승인 대기 신청·휴강을 다시 읽는다. 못 읽으면 `?`로 표시하고 미리 고르지 않는다(만석이어도 코치가 직접 고를 수는 있다). 대기자의 `자리 생김`은 빈 칸 수가 아니라 **빈 칸이 있는 요일 수**로 정하며 오늘 화면·저장값·미리 고르기가 `waitlistSeats`를 함께 쓴다. `SMS 안내`는 지금 빈 칸만 보내고, 빈 칸이 주횟수에 모자라면 먼저 알린다. 확인하는 동안 두 버튼은 잠근다(문자 두 통·다른 사람 입학반이 섞이는 것 방지). 회귀 `waitlistSeatCount.test.js`.
- **신규 배정 여석은 현재 활성 시간표 기준**: 코치 `신규 전용` 화면의 기준이 정본이다. `computeSlotOccupancy`는 D열 `요일 및 시간`, 미리 등록된 다음 시간표(`_nextSchedule`, 시간표의 `시작지연` 칸), pending 신규 신청을 합산한다(같은 사람 같은 칸은 1명). 다음 시간표 반영은 2026-12-03 사용자 결정(수강생50님 계약변경 사례) — 그 전엔 선반영하지 않았다. 공개 신청 화면의 `/occupancy`도 같은 함수를 쓴다(Netlify sheets `6b116265…` 배포 완료, 2026-12-03). 외부 신규 신청 페이지와 신규 대기 여석 판정도 반드시 이 계산을 공유한다.

**승인** (CoachNewStudents):

1. Firestore `users/{name}` 계정 생성
2. 시트 빈 행 탐색 → A열 번호 자동 부여 (A열 최대값+1)
3. A\~R열 전체 작성 (시작/종료일 자동 계산)
4. 행 주황색 하이라이트
5. 승인 SMS + 입학반 3일 전 예약 SMS 발송

### 요금제

| 주횟수 | 수강료 | 입학비 포함 |
| --- | --- | --- |
| 주4회 | 450,000원 | 530,000원 |
| 주3회 | 390,000원 | 470,000원 |
| 주2회 | 310,000원 | 390,000원 |

입학비: 80,000원

## 날짜 형식 규칙

| 용도 | 형식 | 예시 |
| --- | --- | --- |
| Google Sheets 저장 | `YYMMDD` | `260111` |
| JavaScript 내부 | `YYYY-MM-DD` | `2026-01-11` |
| 특이사항 결석 기록 | `YY.M.D` | `26.2.10` |
| Solapi 예약 발송 | `YYYY-MM-DDTHH:mm:ss+09:00` (ISO 8601, 오프셋 필수) | `2026-02-13T09:00:00+09:00` |

- **날짜만 있는 값을 `new Date('YYYY-MM-DD')`로 읽거나, 오늘 날짜를 `toISOString()`으로 만들지 말 것 (2026-12-28)**: 둘 다 UTC라 하루 전이 된다(한국 자정~오전 9시에 저장한 1RM이 전날로 남았고, 미국 시간대에서는 홀딩·휴일 관리의 고른 날짜가 하루 전으로 보였다). 표시는 `dateUtils.formatMonthDay`·훈련일지 `formatDate`, 오늘 날짜는 훈련일지 `localDate()`를 쓴다. 회귀: `src/utils/calendarDateDisplay.test.js`. 훈련일지 캐시 `20261228-local-date`(onerm/main).

## SMS 시스템 (Solapi)

| 발송 시점 | 수신자 | 내용 |
| --- | --- | --- |
| 신규 신청 | 학생 | 접수 확인 |
| 신규 신청 | 코치 | 신청 알림 + 정보 |
| 승인 | 학생 | 승인 확인 + 입학반·"입학반 다음 주부터 정규 수업 시작" + 등록 시간 + 등록 기간(`2026.11.17(화) ~ 2026.12.10(목)`, 시트 G/H와 같은 값·입학반 미정이면 줄 생략) + 결제 링크 + 교시 안내. 본문은 순수 함수 `buildStudentApprovalText`(테스트 `approvalSms.test.js`). 재발송은 신청 문서의 `startDate/endDate`를 쓰며 승인 후 입학반 변경 때 함께 갱신한다(2026-11-03) |
| 승인 (예약) | 학생 | 입학반 3일 전 오전 9시 리마인더 |
| 수동 발송 | 코치가 선택한 수강생 | 수강생 관리 → 문자 보내기 (수신자별 성공/실패 상태창) |
| 보강 대기 자리 발생 | 대기 1순위 수강생 | **푸시 우선, 실패 시 SMS 폴백** (1시간 데드라인이라 못 받으면 안 됨). 폴백은 `/makeup-seat`로 서버가 대기 문서에서 문구를 만든다 |

- **입학반 리마인더 실제 발송 결과 (2026-12-12 사용자 요청)**: 예약 리마인더는 `smsLog.reminder.status='scheduled'`로 남아 상황판이 `예약완료`에서 멈췄다. 이제 신규 화면 목록을 불러올 때 예약 시각이 1분 이상 지난 예약 건만(`isReminderDueForCheck`) 코치 전용 `POST /sms/group-status`(Solapi 그룹 조회, 읽기만, 최대 50개)로 확인해 `sent`(완료 시각)/`failed`로 바꿔 저장한다(`reminderEntryFromGroup`, 화면을 막지 않음, 진행 중이면 그대로). groupId는 `smsLog.reminder.groupId` 또는 예전 `reminderGroupId`. 운영 sms `6b1c9ae4…` 배포(무증표 401·코치 200 실측). 회귀: `smsReminderResult.test.js`.

## 웹 푸시 알림 (FCM)

문자비 없이 보내는 알림. **아이폰은 홈 화면에 추가한(설치된) 경우에만 수신**되며, 안드로이드/크롬은 그냥 된다.

- **토큰**: `pushService.initPush(이름, ask)` → `users/{이름}.fcmToken`. `ask=true`는 권한 팝업을 띄우는데 **아이폰은 사용자 제스처 안에서만 통하므로 버튼 클릭 핸들러에서만 true로 부를 것.** 이미 허용한 사람은 마운트 시 조용히 갱신하고, 직전 토큰과 같으면 write를 생략한다(접속마다 write 방지). `navigator.serviceWorker.ready`는 SW 등록 실패 시 reject가 아니라 **영원히 대기**하므로 5초 타임아웃을 걸어 실패로 떨어뜨린다(안 그러면 '알림 켜기'가 먹통).
- **첫 화면 '알림을 꼭 켜주세요' 카드 (2026-11-12 사용자 요청)**: `PushNudge`가 수강생 첫 화면(성장 카드 아래)에 알림이 켜질 때까지 매 실행 뜬다(`나중에` = 이번 실행만, sessionStorage). 켤 수 있으면 `알림 켜기`, 아이폰이 홈 화면 미설치면 `공유 → 홈 화면에 추가 → 아이콘으로 열고 알림 켜기` 3단계(인앱 브라우저면 '사파리로 열기' 단계 추가), 차단이면 설정 안내, 안드로이드는 `홈 화면에 추가` 버튼도. 켜면 `push-state-changed` 이벤트로 종 버튼도 갱신. 안드로이드 `beforeinstallprompt`는 앱 시작 때 `utils/installPrompt.captureInstallPrompt`(main.jsx)가 붙잡는다 — 화면이 늦게 마운트되면 놓치므로 컴포넌트에서 따로 듣지 말 것(게시판 설치 줄도 이걸 쓴다). 로컬 검토 `student-local-review.html?push=off|denied|ios-safari|ios-other|android`.
- **알림 켜기 단계별 시간 제한 (2026-11-16)**: 갤럭시 S24에서 허용 후에도 '설정 중…'에 영원히 멈춘 사례. `initPushDetailed`가 허용 요청 30초·서비스워커 5초·토큰 발급 12초·신원 확인 10초·저장 10초 제한을 걸고 `{token, step, reason}`을 돌려준다(`initPush`는 토큰만 반환하는 기존 계약 유지). 버튼으로 켤 때 토큰 발급이 막히면 기존 push 구독을 지우고 한 번 재시도한다. 실패하면 `PushNudge`·`PushSettings`가 `pushFailureGuide(step)`로 단계별 안내(허용 창 안 뜸 / 등록 안 끝남)를 보이고, Sentry에 `pushStep` 태그로 보고한다(버튼으로 켤 때만). 시간 제한을 지우지 말 것 — 하나라도 응답이 없으면 버튼이 다시 먹통이 된다.
- **첫 화면 이름 옆 알림 버튼**(`PushSettings` + `src/utils/pushStatus.js`): 수강생 `StudentGrowthHeader`·코치 `CoachToday`에 작은 종/상태 버튼을 표시한다. `on`(알림 켜짐) / `off`(알림 켜기·토큰 실패 재시도) / `denied`(브라우저/아이폰 설정 안내) / `unsupported`(홈 화면 추가/크롬 안내) 네 상태를 모두 제공한다. 판정 전에는 비활성 확인 중 버튼, 설정 중 중복 클릭 차단. **켜짐은 권한이 아니라 실제 토큰 등록 성공으로 판정**한다. Dashboard의 기존 알림줄은 제거했고 홈 화면 추가 안내는 유지한다. 버튼은 성장 보기와 별도의 형제 요소로 두어 버튼 중첩을 피한다. 빙의 중 숨기며 `initPush`도 인증 클레임 이름과 등록 대상이 일치할 때만 토큰을 저장한다.
- **발송**: 클라이언트 → `netlify/functions/push.js`. Firebase **ID 토큰을 `Authorization: Bearer`로 검증**하고 클레임의 `name`/`isCoach`를 쓴다.
- ⚠️ **클라이언트가 준 텍스트·수신자를 그대로 쓰지 말 것.** 로그인한 수강생 아무나 `/push`를 부를 수 있으므로, 자유 텍스트를 받으면 남의 잠금화면에 임의 문구를 띄우는 통로가 된다(게시판과 달리 코치 눈에 안 보인다). 그래서 `_pushLib`는 두 단계로 나뉜다:
  1. `verifyPathFor(req)` — 이 요청을 검증하려면 어떤 문서를 읽어야 하는지 반환 (댓글=`posts/{postId}`, 답글=그 댓글 문서, 보강자리=`makeupWaitlists/{id}`). 식별자가 없으면 `undefined` → 400.
  2. `buildMessage(req, caller, record)` — **수신자와 문구를 그 문서에서 뽑는다.** 댓글/답글은 조회한 글·댓글의 `author`가 대상이고 본문은 고정 문구, 보강 자리는 `status === 'notified'`인 항목만 통과하며 날짜·교시도 그 문서에서 읽는다(가짜 자리 알림 차단).
  - 자유 텍스트는 **코치 공지 하나뿐**이고 `isCoach`로 막는다. 문서 검증 비용은 알림 1건당 read 1회. 서버 수정 소스는 댓글/답글의 발신자 users 토큰도 함께 조회해 같은 기기 토큰으로 되돌아가는 알림을 제외한다(2026-10-02 운영 반영 대기).
- **수강중 필터는 서버에 두지 않는다.** 대상 이름은 이미 시트를 들고 있는 코치 클라이언트가 `shouldShowInCoachStudentList`로 뽑아 넘긴다(= 문자 수신자 목록과 같은 기준). 서버에 같은 판정 로직이 두 벌 생기는 걸 피하려는 것.
- **읽기 비용**: 알림 1건당 대상 인원수만큼 `users` read. 공지(≈62)는 드물고 댓글·보강대기는 1명이라 무시 가능. 집계 문서(`studentMeta/pushTokens`)는 **일부러 안 만들었다** — 동기화 타이밍 문제만 늘고 절감이 없다.
- **표시**: data-only 메시지로 보내고 `public/sw.js`의 `push` 핸들러가 직접 `showNotification`. SW에 firebase SDK를 `importScripts` 하지 않는다.
- **본인 댓글/답글 제외** (2026-10-02 클라이언트 적용, 서버 추가 방어는 배포 대기): 클라이언트 `shouldNotifyBoardAuthor`와 서버 `_pushLib.buildMessage` 양쪽에서 작성자 이름을 NFC/양끝 공백 정규화 후 비교한다. 단일 코치 앱이므로 코치가 `isCoach` 표시된 예전 코치 이름 글/댓글에 남긴 댓글/답글도 제외한다. 같은 기기를 여러 계정에 등록한 이력이 있어도 댓글/답글은 발신자 토큰과 동일한 수신 토큰을 제외한다. 공지·보강 자리에는 이 토큰 제외를 적용하지 않는다.
- **알림 문구의 날짜는 문서의 날짜 문자열 그대로(2026-12-26)**: 서버는 UTC라 한국 자정(`+09:00`)을 `getDate()`로 읽으면 하루 전이 된다(9/1(화) → `8/31(월)`). `_pushLib.formatDateText`는 UTC 자정 + `getUTC*`만 쓴다. 운영 `push` 배포 완료(2026-12-26, `6b2f3523…`).
- **알림 종류**: 공지(`PostForm`의 '수강생에게 푸시 알림 보내기' 체크 — 새 공지 작성 시에만, 수정 땐 다시 안 감) / 내 글에 댓글 / 내 댓글에 답글 / 보강 대기 자리 발생.
- **게시판 새 글 전체 알림은 없다** — 자유게시판 글마다 전원 폰이 울리면 스팸이라 댓글·답글만 보낸다.
- ⚠️ **보강 대기 알림은 SMS 폴백을 지우지 말 것** — 1시간 데드라인이 걸려 있어서 토큰이 없거나(알림 미허용·기기 변경) 발송 실패면 반드시 문자로 가야 한다.
- 로컬 Express(`functions/server.js`)엔 `/push`가 없다. 로컬 개발 중 푸시 호출은 404로 조용히 실패한다(콘솔 경고만).

## 공휴일 (2026-12-03)

- 한국 공휴일 정본은 `src/data/mockData.js`의 `KOREAN_HOLIDAYS` **하나**(2026~2027). `googleSheetsService`·`HoldingManager`의 연도별 사본을 없애고 이것을 쓴다. **매년 말 다음 해를 추가할 것** — 2027년분이 없어 1/1이 수업일로 계산돼 수강생45·수강생50·수강생65·수강생48 종료일이 1회 짧게 나갔다(12/3 시트 H 수동 보정). 대체공휴일까지 넣는다. 2027 제헌절(7/17 토) 대체공휴일은 확정 전이라 넣지 않았다. 선거일·코치 휴무는 기존대로 코치 휴일 관리(Firestore `holidays`).
- 휴일 설정 화면 목록은 달력의 연도만(◀ ▶로 연도 이동), 날짜순, 여러 칸 그리드(`HolidayManager.css`).
- **휴일 추가·삭제 때 종료일 조정 (2027-01-01, `applyHolidayDeltaToEndDates`)**: 휴일 6개월 전 달부터 그 뒤의 `등록생 목록` 탭을 모두 한 번에 읽고, 같은 이름의 등록을 **시트와 무관하게** 시작일 순으로 이어 본다(현재 등록과 미리 등록은 결제한 달이 달라 다른 시트에 있기 쉽다). 각 등록을 휴일만큼 늘린 뒤 앞 등록과 **새로 겹칠 때만** 다음 등록을 뒤로 민다 — 일부러 띄운 시작일은 당기지 않는다. 삭제하면 바로 이어져 있던 등록만 다시 당긴다. 계산은 `holidayEndDateDelta.js`의 `planHolidayShift`(저장된 종료일 기준이라 홀딩·결석 연장분 보존).
  - 원래부터 겹쳐 있던 행(날짜 오타·중복 행)과 중간에 시간표를 바꾼 등록은 시작일을 옮기지 않고 결과 안내에 `앞 등록과 겹칩니다`로 알린다. 이 구분을 없애면 오타 하나로 수강 중인 등록이 몇 달씩 밀린다. 회귀 `holidayEndDateChain.test.js`.

## Google Calendar 연동 (입학반 일정)

- `calendarService.js` → Netlify `calendar.js`(로컬은 `server.js`) → Google Calendar API v3
- 입학반 일정 추가/수정/삭제 시 `[입학반] M월 D일 (요일)` 형식 이벤트를 `GOOGLE_CALENDAR_ID` 캘린더에 자동 반영
- 생성·수정 이벤트에 **하루 전·이틀 전 팝업 알림**(`ENTRANCE_REMINDERS`, `useDefault:false`)을 넣는다(2026-11-13 사용자 요청, calendar `6af6aa31…` 배포). `events.update`는 이벤트를 통째로 바꾸므로 수정 경로에서도 빼지 말 것. 그 전에 만든 이벤트엔 알림이 없다. ⚠️ API의 reminders는 '인증한 사용자' 기준이라 서비스 계정이 넣은 알림이 코치 캘린더에서 안 보이면 캘린더 기본 알림 설정으로 대신한다.
- `calendarService.getCalendarBaseUrl()`은 `VITE_FUNCTIONS_URL`의 `/sheets`를 떼고 `/calendar`를 붙여 엔드포인트를 결정(없으면 `/.netlify/functions/calendar`, 로컬 `http://localhost:5001/calendar`)
- 별개로 `google-apps-script/CalendarSync.gs`는 시트에 바인딩되어 수강생 **종료일**을 전용 캘린더로 동기화 (앱과 독립적으로 시트에서 직접 실행)
  - ⚠️ **이 파일은 리포에 있어도 자동 배포되지 않는다.** 고쳤으면 시트 > 확장 프로그램 > Apps Script 편집기에 **직접 붙여넣어야** 반영된다.
  - 트리거 2개: `onSheetEdit`(사람이 손으로 고칠 때만) + `syncAllEndDates`(매시간). **구글 `onEdit`은 API로 바뀐 값에는 발동하지 않으므로**, 앱이 홀딩·결석·보강으로 종료일을 밀면 캘린더 반영은 전적으로 시간당 작업 몫이고 **최대 1시간 지연**된다. 바꾸자마자 캘린더가 옛 날짜인 건 정상이다.
  - ⚠️ **`syncAllEndDates`에서 셀을 하나씩 `getValue()`로 읽지 말 것.** 그렇게 짰다가 시트 15개 × 706행 × 3칸 = 개별 읽기 2,118회가 되어 1회 실행이 176~360초까지 늘었고, **Apps Script 6분 제한(360초)에 걸려 매시간 죽었다.** 2026-09-01에 5회 연속 시간 초과로 종료일 변경이 캘린더에 반영되지 않았다. 시트 전체를 `getDataRange().getValues()`로 1회에 읽는 `forEachEndDate`를 쓴다(읽기 15회). 실행시간은 로그에 항상 남기니 360초에 다시 다가가면 그 줄로 알 수 있다.

## 훈련일지 서브앱 (training-log)

`public/training-log/`에 위치한 별도 Vanilla JS SPA.

- Firebase 프로젝트: `traininglogforclients` (주 앱과 동일 프로젝트 사용 가능)
- 주 앱과 `localStorage.savedUser`로 세션 공유
- 코치 → 훈련일지: `localStorage.coachSelectedStudents`로 수강생 목록 전달
- 훈련일지 → 시간표 복귀: `sessionStorage.quickReturn` + `login_credentials.autoLogin`
- **운동 종목**: 코치가 관리하는 전역 공용 `exercises` 컬렉션(`{name}`) + **학생 개인 전용 종목**. 기록 입력 자동완성(`admin.js`)에서 목록에 없는 이름을 치면 `+ '○○' 직접 추가` 옵션 → `selectCustomExercise`가 기기별 `localStorage['myCustomExercises_<이름>']`에 기억하고 그 학생 자동완성에만 병합(공용 목록·코치 화면 불변). 개인 종목으로 저장된 기록은 `records` 문서에 `custom:true` 플래그(`isCustomExercise`). 커스텀 이름은 `'"\<>` 정제 후 저장.
- **PR 축하 팝업**: 기록 저장 시 같은 종목 과거 기록 대비 새 최고 무게(kg) 또는 새 최다 반복이면 🎉 축하 팝업(`records.js` `showPRCelebration`). 판정 순수 로직은 `public/training-log/js/modules/pr-logic.js`의 `evaluatePR(pastSets, newSets)`(Firebase/DOM 무관, `records.js` `computePR`이 Firestore 조회분을 넘김). 그 종목 첫 기록은 비교 대상이 없어 축하 안 함. 테스트: `pr-logic.test.js`.
- **기록 저장은 로컬 우선(local-first)** — `state.js`에서 `enablePersistence({synchronizeTabs:true})`로 오프라인 캐시(IndexedDB)를 켠다. `addRecord`는 문서 id를 로컬에서 먼저 뽑아(`.doc()`) `set()`하고 **서버 ACK를 기다리지 않는다** — 쓰기가 IndexedDB에 durable하게 남아 탭을 닫아도 재전송되기 때문. 캐시가 실패한 환경(사파리 시크릿 등)에서는 `persistenceEnabled=false`라 예전처럼 `await`한다(유실 방지). ⚠️ **이 await를 무조건 되살리지 말 것** — Firestore SDK는 유휴 60초면 스트림을 닫으므로(`PersistentStream` idle timer), 세트 사이 쉬는 시간이 긴 훈련 특성상 저장마다 재연결 핸드셰이크를 타 "가끔 몇 초 멈춤"의 원인이었다.
- **Firestore 종료 오류 복구 (2026-10-23)**: iOS 사파리가 백그라운드에서 IndexedDB 연결을 끊으면 SDK가 스스로 종료돼 저장이 `The client has already been terminated`로 실패한다. `addRecord`는 이 오류면 입력을 '보관한 초안'(복구함)에 넣고 안내 후 `location.reload()`한다. 캐시 버전 `20261023-terminated-reload`(records/auth/main).
- **한글이 잘려 조회가 멈추는 문제 (2026-12-27)**: 훈련일지의 Firebase 10.7.1은 통신 조각 경계에서 한글 한 글자가 잘리면 깨뜨리고 조회를 수십 초 멈춘다(느린 통신에서 코치 화면이 `불러오는 중…`에 머묾, 10.12.0에서 수정된 SDK 오류). `state.js`의 `db.settings({ useFetchStreams: false, merge: true })`로 피하므로 **지우지 말 것.** SDK를 10.12.0 이상으로 올리면 오프라인 캐시 형식이 바뀌어 옛 훈련일지 탭이 열려 있는 동안 새 탭이 뜨지 않고, 되돌리면 캐시가 꺼진다 — 올릴 때 이 전환부터 해결할 것. 재현: `scripts/measure-startup.mjs --only=coach-log`. 회귀: `firestore-korean-stream.test.js`.
- **삭제·수정·순서 변경·코치 피드백도 같은 로컬 우선** (2026-10-21) — `records.js`의 `commitWrite`가 캐시 켜짐이면 ACK를 기다리지 않고 늦은 실패만 알림(XP 되돌림)한다. 삭제 전 XP 차감용 조회·수정 모달·순서 변경은 `lastRecordDocs` 캐시를 먼저 쓴다(`cachedRecord`). 수강생이 '삭제 중… 네트워크가 느려요'에서 수 초 멈추던 원인.
- **저장 경로의 서버 왕복은 0회가 기본** — `order`는 `currentDayRecordCount()`가 `loadMyRecords` onSnapshot 캐시(`lastRecordDocs`)에서 읽어 쿼리를 안 한다(구독 키가 다르거나 첫 스냅샷 전이면 그때만 조회). 재구독 시 `lastRecordDocs=null`로 비우는 줄을 지우지 말 것 — 안 비우면 날짜 전환 직후 남의 날짜 개수가 `order`로 박힌다. PR 판정은 쓰기와 동시에 출발시켜 화면을 푼 뒤 결과만 받고(축하 팝업이 저장 확인 뒤에 따라붙음), 방금 쓴 문서를 `pastSetsFrom(docs, excludeId)`로 빼서 자기 자신과 비교되는 레이스를 막는다.
- **코치 체크리스트 (2026-10-22)**: 기록 입력에서 종목을 고르면 `coachPinnedMemos/{이름}.memos` 중 그 종목 항목이 노란 `✅ 코치 체크리스트` 카드(체크박스)로 수강생 운동 메모 위에 뜬다. 수강생이 체크하면 `completeCoachMemo(id, index)`가 항목을 **지우지 않고 `done:true, doneAt`**으로 저장(로컬 우선 `commitWrite`, 실패 시 되돌림)한다. 실수로 체크해도 되돌릴 수 있게 **오늘 체크한 항목은 줄 그은 채 남고 다시 누르면 `undoCoachMemo`로 취소**되며, 다음 날부터 숨겨져 카드엔 "완료 N개 숨김"만 남는다(2026-10-28 사용자 요청, 캐시 `20261028-checklist-undo` ui/records/auth/main). 예전 항목은 id가 없어 목록 위치(index)로 찾는다. 코치 화면(`renderPinnedMemosForCoach`)은 완료 항목을 아래로 보내고 흐리게 + `✓ 수강생 완료 날짜` 배지. 수강생 측 기존 '삭제' 버튼은 체크로 대체했다. 수업 음성 메모 자동화의 "운동별 코치 메모"가 이 항목으로 들어간다. 캐시 버전 `20261022-coach-checklist`(coach), `20261022-memo-design`(ui/records/auth/main·index.html). 회귀: `public/training-log/js/coach-checklist.test.js`.
  - **기록 카드에도 표시 (2026-11-05)**: 저장된 기록 카드(그날 기록 내역)에 그 종목의 코치 체크리스트를 앰버 목록으로 수강생 메모 위에 읽기 전용으로 보인다(입력 카드와 같은 기준: 미완료 + 오늘 체크한 것 줄 그음). 예전엔 카드가 수강생 본인 메모만 그려서 음성 메모로 넣은 항목이 기록 내역에 안 보였다. 순수 함수 `modules/coach-checklist-card.js`(`coachChecklistListHTML`, 새 파일 — 기존 URL 모듈에 export를 추가하지 않음), 캐시 `20261105-record-coach-checklist`(records/auth/main). 코치 화면 기록 카드(`coach.js renderCoachRecordCard`)는 상단 코치 메모 섹션이 따로 있어 그대로.
  - 디자인(사용자 선택 목업): 두 카드 모두 1px 얇은 테두리 + 옅은 틴트 + `rounded-xl`, 카드 안 흰 상자 없음. 코치 체크리스트는 앰버(`#FAEEDA` 배경/`#FAC775` 테두리/`#854F0B` 글자, `M/D 코치`), 내 운동 메모는 코발트 틴트(`#329BE71A`/`#329BE74D`)에 `📌 내 운동 메모` 헤더·작은 글자 버튼(수정·보관·삭제)·☆·통증 칩. 종목명은 입력칸에 있어 카드에서 생략. 코치 코멘트는 카드 하단 구분선 아래.
- **한 화면 레이아웃 (2026-10-23)**: 수강생 훈련일지는 달력 → 입력칸 → 그날 기록 내역을 한 화면에 둔다(작성 화면 전환·'기록하기' 버튼·뒤로가기 제거, 피드백: 이원화가 불편). 달력에서 고른 날짜가 곧 작성일 — `selectCalendarDate`가 `changeStudentWriteDate`를 불러 날짜별 초안을 보관·복원한다. `state.studentView`는 항상 `'write'`(초안 자동 보관이 이 값에 의존). `#studentWriteDate`는 hidden input으로 남겨 기존 저장 경로를 유지한다.
- **내 운동 메모 체크리스트 (2026-10-23)**: `pinnedMemos` 종목 항목에 `items:[{text, at(ISO)}]`를 둔다. 줄 끝에 작은 `월/일`, 체크하면 줄이 그어지고 0.6초 뒤 그 한 줄이 메모 보관함(`archivedMemos`)으로 옮겨진다(삭제 아님, 보관함 복원 시 같은 종목 체크리스트 뒤에 붙음). 항목별 `수정`(같은 수정 모달, 날짜 유지, 비우면 삭제), 카드의 `메모 한 줄 추가`, 기록 저장·기록 수정의 메모 칸은 **덮어쓰기가 아니라 한 줄 추가**. ⚠️ `memo` 필드는 남은 항목을 줄바꿈으로 이은 값으로 **계속 저장할 것** — 코치 화면·기록 카드·구버전 캐시 모듈이 이 값만 읽는다. `items`가 없는 예전 메모는 한 항목(날짜 없음)으로 본다(`ui.js`의 `memoItems`/`memoText`). 캐시 버전 `20261023-memo-checklist`(calendar/student-workspace·tailwind), `20261023-memo-align`(ui/records/auth/main·style). 1RM 칩이 메모 카드 위(12px 간격). 기록 카드(학생·코치 세션)의 메모 박스도 항목마다 `•` + 오른쪽 작은 월/일(`ui.js` `memoListHTML`, `coach.js`에 사본 — 새 모듈 간 import를 만들지 않으려고). 캐시 `20261023-memo-list`(ui/records/auth/coach/main·tailwind). 같은 날 사용자 결정으로 메모 카드의 ☆·보관·삭제 버튼과 상단 `메모 보관함` 버튼을 뺐다 — 체크한 줄은 여전히 `archivedMemos`에 쌓이지만 수강생 화면에서 열 길은 없다(데이터는 보존, `openMemoArchiveModal`은 남아 있음). 캐시 `20261023-memo-tidy`(ui/records/auth/main·tailwind). 체크박스는 workspace input 44px 최소 높이를 `min-height:0`으로 풀어야 글자와 한 줄에 맞는다.
- **메모 줄마다 사진 (2026-11-24 사용자 결정)**: 어떤 메모인지 눈으로 기억하도록 `pinnedMemos` 항목에 `photo:{url,publicId,width,height}`를 붙인다(줄마다 1장, 사용자가 종목별 대표 사진 대신 줄 단위를 골랐다). 메모 줄 오른쪽 📷로 붙이고, 붙은 줄은 썸네일 → 크게 보기(`닫기`/`사진 빼기`). `메모 한 줄 추가` 칸 옆 📷는 적은 글(비었으면 `사진 메모`)과 사진을 새 줄로 넣는다. 체크하면 사진도 그 줄과 함께 보관함으로 간다. 기록 카드(학생 `memoListHTML`·코치 `renderCoachRecordCard`)에도 작은 썸네일. 업로드는 새 모듈 `modules/memo-photo.js`(게시판과 같은 Cloudinary unsigned preset, 폴더 `training-memo`, canvas로 긴 변 1280px JPEG 축소, 30초 제한). 화면엔 `res.cloudinary.com/dr8acof78/image/upload/`로 시작하는 주소만 그린다(`isMemoPhotoUrl` — 메모 문서는 signedIn 쓰기라 임의 주소 차단). 올리는 동안 실시간 구독이 목록을 바꿀 수 있어 줄은 위치가 아니라 내용+날짜로 다시 찾는다. 메모 전체 수정(`saveWorkoutMemo`)은 내용이 같은 줄의 사진을 유지한다. ⚠️ unsigned라 앱에서 사진 파일은 못 지운다(메모에서만 빠짐). 캐시 `20261124-memo-photo`(ui/records/auth/coach/main·index.html), 회귀 `memo-photo.test.js`.
- **기록 입력의 `운동 메모` 칸 삭제 (2026-11-24 사용자 요청)**: `내 운동 메모` 카드의 `메모 한 줄 추가`와 겹쳐 `메모·통증 남기기` 접기와 textarea를 뺐다. `운동 중 통증이 있었습니다` 체크만 세트 아래에 항상 보인다(`.student-pain-always`). 저장·초안 코드와 캐시된 옛 모듈이 `#memo`를 읽으므로 빈 `<input type="hidden" id="memo">`로 남긴다(옛 초안의 메모 글이 있으면 저장 때 그대로 한 줄 추가됨). 캐시 `20261124-pain-only`(ui/records/auth/main·style.css·index.html).
- **기록 수정 모달 메모 칸 하나로 (2026-11-10 사용자 요청)**: 수정 모달에 '메모 한 줄 추가'와 큰 textarea 두 개가 있어 textarea를 지웠다. 캐시된 옛 records.js가 `#edit-memo`를 읽으므로 빈 `<input type="hidden" id="edit-memo">`로 남기고, 새 records.js는 없어도 되게 `?.`로 읽는다. 캐시 `20261110-edit-memo-one`(ui/records/auth/main·index.html).
- **보관한 초안 삭제 (2026-11-06 사용자 요청)**: 달력 아래 `보관한 초안` 목록 각 줄 오른쪽 `✕`(`deleteStudentDraft`, 확인창)로 이 기기의 초안·저장 실패 복구본을 지운다(서버 기록 무관). 지금 열린 초안이면 입력칸도 비워 자동 보관이 되살리지 않게 한다. 줄은 `.draft-row` 안에 열기/삭제 버튼 두 개(버튼 중첩 금지). 캐시 `20261106-draft-delete`(student-workspace/main·style).
- **제목 통일 (2026-10-26)**: 훈련일지 헤더는 `훈련일지` 한 줄만(작은 `근력학교`·`○○님` 제거). 훈련일지·내 정보 제목을 게시판(`.student-board-header .dashboard-title`) 기준 22px·800·본문색(`rgba(0,0,0,.85)`/`--text`)·아래 20px로 맞췄고, 내 정보 로그아웃은 모바일에서도 제목 줄 오른쪽. 캐시 `20261026-title-unify`(ui/records/auth/main·style·tailwind).
- **1RM 계산기**: 학생 화면 헤더 '🧮 1RM 계산기' 버튼 → 모달에서 무게·횟수 입력 시 Epley 예상 1RM + %별(50~95%) 중량표. 종목 입력 후 '저장'하면 종목별 최신 1RM을 `oneRMRecords/{userName}` 문서에 저장하고 모달 하단 '📌 내 1RM' 목록에 표시(개별 삭제 가능). 순수 로직 `estimate1RM/trainingTable/sortMyOneRMs/percentSets`는 `public/training-log/js/modules/onerm.js`, 테스트 `onerm.test.js`.
- **'지금 수업' 자동 명단 (코치)**: 훈련일지 코치 화면 진입 시 현재 교시에 수업 있는 수강생을 자동 선택하고, 상단 배너(`#classSlotBanner`)에 `지금 수업 목 5교시 19:50~21:20 · 7명` + `🔄 새로고침`(`applyCurrentClassRoster`)을 띄운다. 순수 로직은 `public/training-log/js/modules/class-period.js`(`PERIODS`는 `src/data/mockData.js`와 동일하게 유지할 복제본, `resolveClassSlot`·`parseSchedule`·`rosterFor`, 테스트 `class-period.test.js`). 규칙: 시작 15분 전~종료는 `now`, 교시 사이·수업 종료 후는 그날 마지막 끝난 교시가 `past`, 첫 교시 전·주말은 직전 평일 마지막 교시. **`past`면 그 수업 날짜 기록을 펼치고, `now`면 `defaultSessionDate`(오늘 이전 마지막 수업)를 따른다.** 명단 출처는 `studentMeta/roster-{날짜}`(1순위, 배너에 `보강 포함`) → 없으면 `studentMeta/schedules` 정규 시간표(배너에 `정규 시간표 기준`). 명단이 빈 교시는 `previousSlot`으로 최대 12칸 되감아 실제로 사람이 있던 수업을 찾는다. 상단 퀵내비 바(`.student-quick-nav-btn`)와 하단 수강생 선택 뱃지 **양쪽에 시간표와 같은 `미결제`·`재등록X`·`보강`·`마지막` 칩**이 붙는다 — `tagsForSlot(명단, slot)`이 훈련일지에서 직접 계산한다(보강 = `makeupRequests` where `makeupClass.date`==그 날, status active/completed·날짜당 1쿼리 캐시 / 마지막 = `studentMeta/lastClasses` / 미결제 = `coachNotes/unpaid` / 재등록X = `coachNotes/reregX`, 세션당 1회). 상태색 우선순위는 미결제(주황) > 재등록X(노랑) > 마지막(빨강) > 보강(파랑)이고, 텍스트에는 해당하는 칩이 모두 나온다. **명단 출처와 무관하게 계산**하므로 정규 시간표 폴백에서도 칩이 나오고, 폴백 명단엔 그 날 보강자를 합쳐 넣는다(정규 시간표엔 보강 온 사람이 없으므로). 태그는 **명단에 있는 사람에게만** 붙어서, roster 경로의 시간표 판정(보강홀딩·보강결석 제외)을 훼손하지 않는다. 버튼의 이름은 `data-name`에서 읽는다 — `textContent`엔 칩 글자가 섞여 있으므로 이름 파싱에 쓰지 말 것.
- **시간표에서 수업 고르기 (코치)**: 배너의 `📅 시간표` 버튼(`openSlotPicker`) → 이번 주 요일 선택 + 교시별 인원수 목록 → 누르면 그 시간 명단이 그대로 선택되고 배너가 `선택한 수업`이 된다. 명단은 '지금 수업'과 같은 `rosterForSlot` 경로. 주 월~금 날짜는 순수 함수 `weekdayDates`(class-period.js, 일요일은 다음 주 월요일 기준).
- **훈련일지 진입 경로 2가지**:
  1. **직접 진입**(하단 탭) — 지금 수업 명단 자동. 수업 시간이 아니면 마지막으로 사람이 있던 수업으로 되감음. 배너 `지금 수업`(초록) / `마지막 수업`(회색).
  2. **시간표에서 수업 칸 클릭** — `CoachSchedule.handleCellClickToTrainingLog`가 `localStorage.trainingLogSlot`(명단·날짜·교시)을 넘기고, 훈련일지가 이를 **한 번 소비**해 그대로 표시(배너 `선택한 수업`, 파랑). 자동 계산이 덮어쓰지 않는다. 이후 🔄를 누르면 다시 '지금 수업' 기준.
  - 기록 기본 날짜: 그 수업이 **이미 끝났으면**(`slotHasEnded`) 그 날짜, 아직 진행 중/시작 전이면 `defaultSessionDate`(오늘 이전 마지막 수업).
- ⚠️ **구버전 사파리(15.6) 퀵내비 깨짐**: 페이지 로드 직후엔 항목이 겹쳐 잘리는데 앱 안 🔄를 누르면 멀쩡해졌다 = DOM이 아니라 **레이아웃을 잰 시점**이 문제. 로딩 중 스크롤바가 생기며 폭이 바뀌어도 sticky flex 줄을 다시 계산하지 않는다. 대응 2종: `.student-quick-nav`를 가로 스크롤 대신 `flex-wrap: wrap`, + `updateStudentQuickNav` 끝에서 `forceRelayout()`(rAF에서 display 토글). 칸 *내부*를 고치는 시도(칩 CSS화·button→span·min-width)는 전부 헛수고였다 — 원인은 줄 전체의 가로 압박이었다.
- ⚠️ **훈련일지 JS는 해시 없는 ES 모듈**(`js/modules/*.js`)이라 구버전 사파리(15.x)는 **강제 새로고침으로도 하위 import를 캐시에서 꺼내온다**. CSS(`style.css`)만 새 버전이 되는 상태가 실제로 발생하므로, 구형 브라우저 버그를 고칠 땐 **CSS만으로도 듣는 형태**로 넣을 것. 사파리 캐시를 비우려면 Safari > 설정 > 고급 > 개발자용 메뉴 > 개발자용 > 캐시 비우기. 실제 사례: 퀵내비 칩이 붙은 항목의 이름이 0폭으로 눌려 사라진 버그 — `.student-quick-nav-btn`/`.student-badge`의 `min-width: max-content`가 최종 해법이었다(JS 수정 2회는 캐시 때문에 도달하지 못했다).
- **세트 순서 이동**: 기록 입력 폼·수정 모달의 각 세트 헤더 오른쪽 `↑`/`↓` 버튼으로 이웃 세트와 자리를 바꾼다. 마크업은 `sets.js`의 `moveButtons(핸들러명, index, total)` 하나를 양쪽이 공유하고(입력폼 `moveSet` / 수정모달 `moveEditSet`), 실제 교환은 순수 함수 `swapSets(배열, index, delta)`(범위 밖이면 false). 갈 수 없는 방향은 버튼을 아예 안 그린다(disabled 스타일 불필요). 테스트 `sets.test.js`.
- **1RM으로 세트 채우기**: 기록 입력 폼에서 1RM이 저장된 종목을 고르면 종목칸 아래 `⚡ 내 1RM ○○kg — %로 세트 채우기` 칩(`#oneRMQuickCard`, `renderOneRMChip` — `renderExerciseMemo`에서 함께 호출) → 모달(`#percentModal`)에서 %를 **누른 순서대로** 1세트부터 강도(kg)에 입력. 높은 %를 먼저 누르면 무거운 것부터가 되어 별도 정렬 옵션이 필요 없다. 반복 수·선택 개수 초과 세트는 유지, 세트가 모자라면 마지막 세트를 복제해 확장. `oneRMRecords` 맵은 세션 캐시(Firestore 읽기 1회, 저장/삭제 시 갱신).

## 환경변수

### 프론트엔드 (VITE\_ 접두사)

- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`
- `VITE_GOOGLE_SHEETS_ID`
- `VITE_FUNCTIONS_URL` (로컬 개발: `http://localhost:5001`)
- `VITE_CLOUDINARY_CLOUD_NAME`, `VITE_CLOUDINARY_UPLOAD_PRESET` (게시판 이미지 업로드)
- `VITE_SENTRY_DSN` (선택, 미설정 시 코드 내 기본 DSN 사용; 프로덕션에서만 init)
- `VITE_FIREBASE_VAPID_KEY` (웹 푸시. Firebase 콘솔 > 프로젝트 설정 > 클라우드 메시징 > 웹 푸시 인증서에서 발급. **없으면 푸시 기능 전체가 조용히 no-op**)

### 서버 (Netlify Functions)

- `GOOGLE_PROJECT_ID`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_CLIENT_EMAIL`, `GOOGLE_SHEETS_ID`
- `SOLAPI_API_KEY`, `SOLAPI_API_SECRET`, `SOLAPI_SENDER_PHONE`
- `COACH_PHONE`
- `NAVER_STORE_LINK_2`, `NAVER_STORE_LINK_3`, `NAVER_STORE_LINK_4`
- `PREPARATION_MESSAGE`
- `GOOGLE_CALENDAR_ID` (입학반 일정 동기화 대상 캘린더)

> ⚠️ 루트의 `*-<해시>.json`(Google 서비스 계정 키)은 시크릿이다. `.gitignore`에 있어야 하며 커밋·노출 금지.

## 작업 시 주의사항

1. **Google Sheets 컬럼 순서(A\~R)를 절대 변경하지 말 것** — 전체 서비스 로직이 컬럼 인덱스에 의존
2. **시트 탭 명명 규칙** `등록생 목록(YY년M월)` **유지** — `getCurrentSheetName()` 함수가 이 패턴에 의존
3. **이중 쓰기 패턴 유지** — 홀딩/결석은 Firebase + Sheets 양쪽 모두 업데이트
4. **종료일 재계산 누락 주의** — 홀딩/결석/보강 변경 시 반드시 `calculateEndDate` 호출하여 H열 업데이트
5. **actualRow = \_rowIndex + 3** — 시트 행 번호 변환 시 이 공식 준수
6. **날짜 형식 혼용 주의** — Sheets는 YYMMDD, JS 내부는 YYYY-MM-DD, 특이사항은 YY.M.D
7. **코치/학생 역할에 따라 UI가 다름** — BottomNav 탭, 기능 접근 권한 확인
8. **A열 번호 자동 부여** — 신규 등록 시 A열 최대값+1로 부여 (중복 방지)
9. **초기 로드는 최근 창(-6~+2개월) 시트만 읽는다** — `getAllStudentsFromAllSheets`가 `src/utils/recentSheets.js`의 `filterRecentStudentSheets`로 시트를 제한하므로, 컨텍스트 `students`에는 그 창 밖(7개월+ 과거)의 등록이 없다. 과거 월 상세는 `changeMonth`(단일 시트), 매출 통계는 `getAllRawRows`(전체 시트) 별도 경로 사용
    - ⚠️ **행이 있는 시트는 "결제한 달"이지 "수강하는 달"이 아니다.** 결제월과 종료일은 시작 지연 + 등록 개월(최대 3) + 홀딩(최대 3회)으로 **6개월까지 벌어진다**. 창이 `-3`이던 2026-09-01에, 5월 시트에 있던 6/30\~9/22 등록(주1회·3개월·홀딩 1회)이 창 밖으로 밀려 **수강 중인 수강생이 시간표에서 통째로 사라졌다**. 창을 다시 좁히지 말 것 — `recentSheets.test.js`의 회귀 테스트가 막는다. 읽는 시트가 늘어도 `batchReadSheetData` **한 요청**이라 왕복은 그대로 1회다(주의사항 13번)
10. **관리·차트 화면은 lazy 청크** — `Ranking`·`AnalyticsDashboard`·`StudentManager`·`HolidayManager`·`CoachNewStudents`는 `App.jsx`에서 `React.lazy`로 분리 로드. 이 컴포넌트를 다른 곳에서 정적 import하면 분리가 깨진다
11. **Netlify sheets/calendar 함수는 `@googleapis/sheets`·`@googleapis/calendar` 단독 패키지 사용** — `googleapis` 전체 패키지로 되돌리면 콜드스타트가 크게 나빠진다. 인증 클라이언트는 모듈 스코프 캐시(요청마다 재생성 금지)
12. **users 뱃지 맵은 `getUsersMaps` 1회 스캔 공유** — `getTierMap`/`getGradeMap`에 개별 스캔·개별 캐시를 다시 넣지 말 것. 티어/학년 쓰기 후에는 캐시 전체 무효화 대신 해당 항목만 제자리 갱신
13. **시트 원격 호출은 반복문 안에 넣지 말 것 (이 저장소에서 가장 자주 재발한 성능 버그).** 왕복 1회가 프로덕션 실측 **≈0.73초**(콜드스타트 3.7초)라 루프에 들어가면 그대로 초 단위로 쌓인다. 페이로드는 15개 시트 전부 합쳐 89KB로 작아서 **병목은 언제나 데이터 양이 아니라 왕복 횟수**다.
    - 읽기 여러 개 → `batchReadSheetData(ranges)` 1회. 쓰기 여러 개 → `batchUpdateSheet(updates)` 1회. **`batchUpdate`의 range는 시트명을 포함하므로 여러 시트를 한 요청에 담을 수 있다** — 시트마다 따로 쓸 이유가 없다.
    - 색칠은 `highlightAsync`/`formatCellsAsync`로 **던지고 기다리지 않는다**. 데이터 쓰기 뒤의 장식이라 await 하면 왕복 1회만큼 사용자를 더 붙잡는다.
    - 함수를 학생 수만큼 부르는 경로(휴일 일괄 변경, 입학반 일괄 배정)는 **collector/캐시를 넘겨 쓰기를 모으고 같은 시트를 다시 읽지 않게** 한다. `adjustNextRegistration(..., collector)`, `applyNewScheduleToNextRegistration(..., collector)`, `findApprovedStudentRow(reg, sheetCache)`, `applyEntranceAssignment(..., batch)`가 그 패턴이다.
    - **다음 등록(미리 등록) 조정을 따로 쓰지 말 것.** `collectNextRegistrationUpdates(found, newEndDate, holidays)`로 모아 본 업데이트와 한 요청에 실는다 — 홀딩·홀딩취소·코치홀딩·휴일보강·시간표이동·휴일delta 6곳이 전부 이 규약을 쓴다. 따로 쓰면 미리등록이 있는 수강생만 왕복이 1회씩 더 늘고, 본 등록만 쓰이고 다음 등록이 실패하는 비원자적 상태도 생긴다.
    - **재등록 검색은 `findStudentAcrossSheets(name, { requireActive: false })`.** 기본값(`true`)은 윈도우에서 찾았어도 **오늘 활성인** 등록이 없으면 전 시트를 다시 읽는다 — 장기 등록 행이 결제한 달 시트에 남아 윈도우 밖일 수 있어 학생 로그인·대시보드에는 필요한 안전장치다. 하지만 **재등록에는 해롭다**: 재등록은 직전 수강이 끝나고 며칠 뒤에 이뤄져(실측 중앙값 5일, 75%가 8일 이내) '오늘 활성'이 거의 항상 false인데, 직전 등록 행 자체는 최근 시트에 그대로 있다. 실제 재등록 421건을 재보니 **75.8%가 윈도우 안에 행이 있어 폴백이 불필요**했고 정말 필요한 건 10.7%(오래 쉬었다 돌아온 경우)뿐이었다. 실측 2.6초 → 0.85초. ⚠️ **"재등록 대상은 수강이 끝났으니 윈도우에 없다"는 추정은 틀렸다** — 끝난 건 등록이지 행이 아니다.
    - **본인 등록 조회(학생 로그인·빙의·대시보드)는 `requireActive: true`를 유지한다.** 2026-09-28에 현재 등록은 오래된 결제월에, 미리 등록만 최근 시트에 있던 사례를 수정했다. 최근에 행이 있어도 오늘 활성인 등록이 없으면 전체 시트를 확인해야 한다. 재등록 입력 자동완성만 `requireActive: false`이며, 성능 개선을 위해 이 안전장치나 시트 조회 범위를 줄이지 않는다.
    - **본인 등록 조회에서 현재월을 먼저 따로 읽지 말 것.** 예전 `App.jsx`는 `getStudentByName`(현재월 1장)을 `await`한 뒤 `findStudentAcrossSheets`(±2개월)를 불렀는데, 앞의 시트는 뒤 윈도우의 **부분집합**이라 내용이 중복이면서 왕복만 1회 늘었다(실측 1161ms → 614ms). "빨리 뭐라도 그리자"는 의도였지만 그때 그려지던 게 아래의 목 데이터였다. `getStudentByName`은 이때 마지막 사용처가 사라져 컨텍스트에서 제거했다.
    - **읽기 전에 걸러라.** `processHolidayMakeupEndDate`는 공휴일 여부를 시트를 읽기 **전에** 판정한다 — 순수 계산이라 시트가 필요 없다. 실측 보강 641건 중 원수업이 공휴일인 건 7건(1.1%)뿐이라 **98.9%가 시트를 아예 안 읽는다.** 이 사전 필터를 지우면 보강 신청·대기수락마다 전 시트 batchGet이 되살아난다.
    - **범위도 필요한 만큼만.** 등록 경로의 행 탐색은 번호·이름만 쓰므로 `A:B`다. `A:R`로 되돌리면 페이로드가 9배가 된다(왕복 수는 그대로).
    - **서로 결과를 안 쓰는 호출은 `Promise.all`로.** 다른 컬렉션 조회, 완료 후 리로드 2~3개, 날짜별 독립 문서 생성 등은 직렬로 기다릴 이유가 없다. 단 **진짜 의존은 그대로 둘 것** — 홀딩의 Firestore→시트 순서와 롤백, 시트 write 후 refresh(read-after-write), 푸시 실패 시 SMS 폴백, 입학반 인원 read-modify-write(병렬화하면 lost update로 정원이 어긋난다), `users` 문서 생성 → 비밀번호 설정.
    - **실패해도 무방한 부수작업은 await 하지 말 것.** 보강 대기 알림(`onSeatsFreedForDates`)은 이미 완료 alert를 띄운 뒤라 기다리면 대기자 SMS/푸시가 끝날 때까지 차단 화면이 남는다. 게시판 푸시·`highlightAsync`·`formatCellsAsync`가 같은 규약이다.
    - 회귀 방지: `src/services/sheetRoundTrips.test.js`가 `fetch`를 가로채 **왕복 횟수 자체를 검증**한다(수강 종료·일시정지·홀딩·보강·정보수정 등). 반복문 안 호출이나 읽기-후-판정으로 되돌리면 이 테스트가 깨진다. 지우지 말 것.
14. **`findStudentInSheets`는 시트를 `batchReadSheetData`로 한 번에 읽는다 — 시트별 순차 읽기로 되돌리지 말 것.** 홀딩·결석·보강·시간표변경 등 쓰기 경로 6곳이 전부 이 함수를 거치는데, 탭마다 왕복하면 탭 수(현재 15개)만큼 지연이 쌓인다. 실측 7.5초 → 0.6초(**12.6배**, 구글 직결 기준이며 앱은 Netlify를 한 번 더 경유하므로 실제 차이는 더 크다). 이 대기 중에 수강생이 앱을 닫아 신청이 시트에 반영되지 않는 사고가 있었다. 요청 범위는 실제 존재하는 탭만 넣을 것 — 없는 범위가 하나라도 섞이면 batchGet 전체가 400이다. 개별 읽기 폴백은 일부러 없다(활성 등록이 든 시트만 실패하면 엉뚱한 행에 쓴다)
15. **훈련일지 `loadPinnedMemosForSelectedStudents`의 캐시 가드를 없애지 말 것** — `renderPinnedMemosForCoach`가 `loadAllRecords`의 `onSnapshot` 콜백 안에서도 불리므로, 캐시가 없으면 학생이 기록을 저장할 때마다 선택 인원×2 문서를 다시 읽는다(7명이면 스냅샷 1회당 14 read). 문서를 직접 고친 쓰기 경로는 캐시를 같이 갱신하거나 `renderPinnedMemosForCoach(이름)`으로 그 학생만 재조회시킨다
16. **아직 안 온 시트 데이터 자리에 "그럴싸한 기본값"을 넣지 말 것.** `StudentInfo`는 `studentData`(구글 시트)가 없을 때 목 데이터(시작·종료일, 주2회, 남은 8회, 가짜 출석 2건)를 그렸는데, 로딩 오버레이가 **Firebase 3건만** 기다리고 시트는 안 기다려서 그 가짜가 수강생 화면에 1~2초 진짜처럼 떴다가 바뀌었다. 시트에 행이 없는 계정(3명 확인)은 **영구히** 남의 수강 기간을 봤다. 지금은 ①`App.jsx`가 `isLoading={isStudentDataLoading}`을 넘기고 ②`stillLoading = loading || isLoading`으로 시트까지 덮으며 ③끝내 못 받으면 "수강 정보를 찾을 수 없습니다"를 띄운다. 회귀 테스트 `src/components/studentInfoLoadState.test.js`가 배선·금지 패턴을 소스에서 직접 확인한다(이 저장소엔 jsdom이 없어 컴포넌트를 못 띄운다)
17. **훈련일지 코치 진입: 조회 범위를 다시 넓히지 말 것.** 화면에 그리는 건 **학생당 하루치**(`renderCoachSessionBlock`)인데 `renderCoachSessionView`가 90일치를 받던 시절, 명단 7명 기준 **records 560건·2.85MB**가 매 진입마다 내려왔다(수강생 진입은 같은 시점 ≈100건·250KB — **7배 문서, 12배 데이터**). 지금은 `SESSION_DAYS = 14`(104건·467KB)로 받고, 그 이전은 날짜 드롭다운의 `⋯ 더 오래된 기록 불러오기`(`SESSION_DAYS_MORE = 180`)로 **그 학생만** 다시 받는다.
    - **14일 안에 기록이 없는 수강생 자리에도 '이전 기록 불러오기' 버튼을 남길 것.** 없으면 오래 쉰 수강생이 '기록 없음'으로 끝나 지난 기록을 볼 길이 막힌다.
    - **진입 조회는 `prefetchEntryData()`가 users 조회와 나란히 던진다.** 예전엔 `users.get()` → `schedules` → `roster` → `tags` → `records`가 직렬 5단이었다. `applyCurrentClassRoster({ prefetched: true })`는 이 캐시를 그대로 쓰므로 **캐시 비우기를 그 안으로 되돌리지 말 것**(프리페치가 통째로 버려진다). 🔄 새로고침 경로는 `prefetched:false`로 같은 6건을 `Promise.all`로 던진다.
    - **`initApp`은 `paintShell()`로 뼈대를 먼저 그리고 나서 `autoLogin`을 기다린다.** 예전엔 `await Auth.autoLogin()`이 끝날 때까지 `#app`이 비어 있어 앱 간 이동이 백지로 보였다. `paintShell`에서 Firestore를 건드리면 안 된다 — 규칙이 `signedIn`을 요구해 인증 전 조회는 permission-denied로 죽는다.
    - ⚠️ **`paintShell` 직후 `state.currentUser`/`isCoach`를 반드시 다시 비울 것.** 로그인 판정은 예전 그대로 `state.currentUser` 하나여야 한다. 처음엔 `autoLogin`이 성공 여부를 **반환**하게 고쳤는데, 배포 직후 **코치가 로그인 화면으로 튕기고 수강생 목록이 '로딩중'에서 멈췄다** — 훈련일지 JS는 **해시 없는 ES 모듈**이라 브라우저가 `main.js`와 `auth.js`를 **따로** 캐시 갱신하고, '새 main + 옛 auth' 조합에서 옛 `autoLogin`이 `undefined`를 돌려주자 새 main이 세션을 지워버린 것이다. **훈련일지 모듈 사이에 새 계약(반환값·인자·시그니처)을 만들지 말 것** — 한쪽만 갱신된 조합이 실제로 사용자에게 뜬다. 불가피하면 양쪽이 옛 버전과도 동작하게 짤 것.
    - **부팅 스플래시는 `#app` 안의 정적 마크업 + 인라인 `<style>`이다**(`index.html`). `#app`이 비어 있던 시절엔 firebase CDN 3개와 ES 모듈 16개가 평가돼 `paintShell()`이 돌기 전까지 회색 백지였다. JS·이미지·타이머를 쓰지 않으므로 모듈 평가 전 첫 프레임에 뜨고, `#app.innerHTML`을 덮어쓰면 **저절로 사라진다** — 별도 숨김 로직을 만들지 말 것(`#app` 밖으로 옮기면 그게 필요해진다). 0.25초 지연 fade-in(빠른 날 깜빡임 방지)과 8초 뒤 '네트워크가 느린 것 같습니다' 안내도 전부 CSS 지연 애니메이션이다. 마크업과 스타일을 같은 파일에 두는 건 구버전 사파리가 CSS와 모듈을 따로 캐시하기 때문.
    - **명단은 네트워크보다 먼저 그린다.** 앱 전환(`window.location.href`)은 페이지 전체 재로드라 진입마다 TLS 3호스트 + Auth 토큰 + Firestore 핸드셰이크를 처음부터 맺는데, 각 층이 식는 주기가 달라(라디오 수십초 / 소켓 / ID 토큰 **1시간** / Netlify Lambda 수분) **첫 진입만 느리다**. 실측: `accounts:lookup` 256ms, `users` 71문서 26~60ms(웜), Netlify `auth/login` **콜드 3.58초**(웜 0.75초). 예전엔 그 두 왕복(autoLogin → `users.get()`)이 끝나야 명단이 처음 그려져 간헐적으로 초 단위였다.
        - `coach.js`가 이름 목록을 `localStorage.allStudentsCache`에 캐시하고 **`users.get()`을 기다리기 전에** `paintStudentList`로 그린다. 서버 결과는 달라졌을 때만 다시 그리고, 조회가 실패해도 이미 그린 명단을 지우지 않는다. iOS에서 `enablePersistence`의 IndexedDB 오픈까지 첫 쿼리가 큐에 걸리던 것도 같이 우회된다.
        - `main.js`는 `paintShell()` 직후 `Coach.paintCachedStudentList()`를 **옵셔널 호출**로 부른다(`if (Coach.paintCachedStudentList)`). 해시 없는 ES 모듈이라 '새 main + 옛 coach' 조합이 실제로 뜨므로 가드를 지우지 말 것. 이 함수는 **인증 전에 불리므로 Firestore를 건드리면 안 된다**(규칙이 signedIn 요구).
        - `index.html`의 `preconnect` 3줄(gstatic·firestore·identitytoolkit)도 같은 목적 — 콜드일 때 호스트당 0.3~1초. 지우면 그만큼 되돌아온다.
    - 회귀 방지: `public/training-log/js/modules/coach-entry.test.js`

### 공식 측정 등록 모달 스크롤 (2026-09-15)

- `PRSubmitModal`은 body 포털에 표시하고, 열릴 때 배경을 fixed로 잠근 뒤 닫힐 때 기존 스타일·스크롤 위치를 복원한다(iOS 배경 스크롤 방지).
- 모달 높이는 `100dvh - 2rem`(구형 브라우저는 vh) 이내로 제한하고 내부 스크롤의 배경 전파를 차단한다.

## Codex 연결

### 간헐적 지연 회귀 방지 (2026-09-07)

- Sheets는 **재시도 포함 단일 API 요청 총 20초, 최대 3회**. 타임아웃·쓰기 응답 유실은 자동 재전송하지 않는다(서버에 이미 반영됐을 수 있음). 명시적 할당량 오류만 쓰기 재시도 가능. 20초는 여러 API가 이어지는 전체 사용자 작업의 제한이 아니다.
- 학생 시트/통계 batchGet 실패를 월별 read로 확대하지 않는다. 학생 조회는 실제 시트 목록으로 범위를 걸러 아직 없는 미래 월이 전체 배치를 실패시키지 않게 한다. 정상 빈 시트는 그대로 빈 결과이며 실패는 오류로 전달한다. 캐시 무효화 이전의 응답은 새 캐시를 덮어쓰지 않는다.
- `useWeeklyData`의 Firebase 조회는 학생 배열과 독립. 시트 변경은 `weekHoldings`를 파생 계산하고, 사용자 갱신 핸들러가 Firebase를 1회 읽는다. 최신 요청만 반영하며 부분 실패는 마지막 정상 데이터 유지+`weeklyDataLoaded=false`+오류 안내. students를 조회 콜백 의존성에 다시 넣으면 refresh 뒤 중복 조회가 되살아난다.
- 훈련일지 코치 조회는 학생·범위별 진행 중 Promise를 공유하고 최신 선택만 렌더한다. 14일 조회 실패를 전 기간 조회로 확대하지 않는다. 메모도 진행 중 요청을 공유한다. 구형 기록 보기의 await 이후 구독 설치에도 요청 번호 가드를 유지한다.
- 훈련일지 `main.js`·`auth.js`·`coach.js`는 이번 수정에 버전 쿼리를 사용한다. main import와 index.html modulepreload URL을 동일하게 유지하며, 공유 state.js에 별도 쿼리를 붙여 상태 모듈을 이중 생성하지 않는다. 내부 계약은 기존 호출자와 호환된다.
- 앱 복귀 알림·버전 확인은 `createVisibleTask`로 진행 중 중복 및 1분 이내 재호출을 억제한다. 코치 시간표는 셀 결과를 화면/명단 발행에서 공유하고 시각만 갱신될 때 재계산하지 않는다.
- 메인·훈련일지 서버 인증 fetch는 20초 제한. Firebase SDK의 토큰 교환까지 포함한 전체 로그인 제한은 아니다.
- 검증/남은 측정: `docs/performance-fixes-2026-09-07.md`. 회귀 테스트: `requestResilience.test.js`, `useWeeklyData.test.js`, `coach-concurrency.test.js`, `authService.test.js`, `visibleTask.test.js`.

Codex의 프로젝트 진입 지침은 `AGENTS.md`다. 공통 업무 규칙은 이 문서와 관련 원본 문서를 참조하고, 공유 장기 기억은 `~/.claude/wiki/`에 누적한다.

### 홀딩/결석 달력의 등록 공백 (2026-09-21)

- `HoldingManager`의 전체 `membershipPeriod`는 이력 조회·전체 종료 경계용이다. 수업 자격에는 사용하지 않는다.
- `isWithinRegisteredPeriod`가 현재·이전·다음 등록의 시작/종료를 각각 검사한다. 9/17 종료→9/29 재시작이면 9/22는 수업일이 아니다. 등록 밖 보강은 예약된 날짜만 허용한다.
- 달력 표시·선택·연속 수업 검증·홀딩/결석 저장 전 검증에 동일한 기간 판정을 적용한다. 회귀 테스트: `src/utils/membershipDates.test.js`.

## 코치 UX 개편 (2026-09-23)

- 사용자 화면 확인 후 커밋·main 푸시를 명시적으로 승인했다. main 푸시는 GitHub Pages 프론트엔드 배포로 이어진다. Netlify 함수·Firestore 규칙의 별도 운영 배포는 아직 수행하지 않는다.
- 코치만 `today`를 기본 홈으로 사용한다. 하단 메뉴는 오늘/시간표/훈련일지/수강생/신규. 수강생 UI·메뉴·첫 페이지·홀딩/계약 흐름은 기존 상태를 유지한다.
- `src/features/today/`: 코치 상단 확인할 일, 왼쪽 오늘 교시, 오른쪽 선택 교시 참석자의 코치 전용 메모. 확인할 일이 0건이면 영역 전체를 숨긴다.
- `WeeklySchedule`의 `view` 속성으로 기존 데이터 경로를 재사용한다. 코치 메모는 기존 `coachNotes/notes`와 병합 저장한다. 재등록은 기존 등록 모달을 사용하며 하단 메뉴 위에 표시한다.
- `ux-preview.html`은 Vite 개발용 화면 검토 진입점으로 기본 배포 빌드에 포함하지 않는다. 수강생 목업은 과거 검토 기록이다. 코드·검증·남은 범위 정본은 `docs/ux-redesign-review.md`.

### 수강생 UX 검토 재개 (2026-09-24)

- 개발 전용 `ux-preview.html?role=student`에서만 `BottomNav`의 preview 옵션과 DEV 조건으로 제안 메뉴(홈/훈련일지/게시판/내 정보)를 표시한다. 운영 수강생 메뉴는 기존 그대로다.
- 화면 검토 및 적용 범위는 `docs/ux-redesign-review.md`를 따른다.

- `src/preview/StudentTimetablePreview.jsx`는 시간표 중심 수강생 홈 목업이다. 예시 상태에서만 보강/대기·홀딩/결석을 반영하며 운영 서비스를 호출하지 않는다.

### 수강생 UX 재검토 제안 (2026-09-24 후속)

- 사용자 재검토·제안 요청으로 `outputs/student-ux-review-2026-09-24/`에 검토 보고서와 대화용 화면 제안을 작성했다. 당시 내 일정 우선·보강 시간표 분리는 미채택 제안이었다. 이후 9/25 사용자가 전체 흐름을 수용했으며, 훈련일지 확정 뒤 실제 적용을 시작하기로 했다.
- 최신 검토 상태·기존 목업 이력은 `docs/ux-redesign-review.md`. 마감 시각·보강 대기 쿼터는 문서와 구현에 차이가 있어 향후 구현 전에 현행 정책과 일치시켜야 한다.

### 수강생 동작 목업 (2026-09-24)

- `student-ux-mockup.html` → `src/preview/student-class-main.jsx` → `StudentClassMockup.jsx`와 `studentClassMockupModel.js`, 스타일 `student-class-mockup.css`. 기존 `ux-preview.html`과 별도 진입점이다.
- 개발 환경에서만 렌더하고 운영 서비스·인증·영구 저장을 사용하지 않는다. 기본 배포 입력에 추가하지 않았다. 보강 당주 제한, 대기/수락, 연속 홀딩·결석, 메뉴 이동을 가상 데이터로 검토한다.
- 검토 주소: `http://127.0.0.1:5178/timetablemanager/student-ux-mockup.html`. 예시 날짜는9/24목13시, 휴일을 제외하지 않은 수금 일정. 최신 검증/캡처는 `outputs/student-ux-review-2026-09-24/mockup-notes.md`.

### 훈련일지 목업 구체화 (2026-09-25)

- 전체 흐름은 사용자가 수용했고 훈련일지 최종 확인 후 실제 앱 작업을 시작한다. 지금은 개발 목업만 보완했다.
- `TrainingLogMockup.jsx`·`training-log-mockup.css`는 같은 목업의 훈련일지 탭이다. `?page=training`으로 직접 진입한다. 지난 값과 오늘 입력·참조회차·종목별 초안을 분리하며 하단 탭 이동에도 초안을 유지한다. 메모리 상태뿐이므로 새로고침하면 초기화된다.
- 생산 코드/운영 데이터와 연결하지 않는다. 기존 훈련일지 단위·날짜·초안 보존 방침과 검증 정본은 `docs/ux-redesign-review.md` 및 `outputs/student-ux-review-2026-09-24/mockup-notes.md`.

### 운동 검색·디자인 범위 후속 (2026-09-25)

- `ExerciseSearchMockup.jsx`는 개발 목업 전용 종목 검색 combobox다. 타이핑 후보/최근선택/키보드 선택/IME 조합 보호를 제공하며 확정 종목과 미확정 검색어를 분리한다. `TrainingLogMockup.jsx`의24개 가상종목을 사용한다.
- 사용자 검색 요청을 반영했다. 기존 훈련일지에도 검색 자동완성이 있으므로 실제 적용에서 공용/개인 종목 검색·직접 추가를 보존한다. 목업 전용 select는 제거했다.
- 전체 흐름 수용과 새 외관 전체 교체는 다르다. 실제 적용은 기존 디자인·기능을 유지하는 방향이다. 목업 하단바·제목·훈련일지 카드/입력 형태를 기존에 가깝게 조정했으며 운영 파일 변경이나 배포는 없다.

### 월간 훈련일지 목업 (2026-09-25)

- `?page=training`의 첫화면은 `TrainingCalendarMockup.jsx`/`training-calendar-mockup.css` 월간달력이다. 오늘기록 버튼으로 기존 작성폼에 들어간다. 샘플자료/표현은 `trainingLogMockupData.js`에 분리한다.
- `TrainingLogMockup`의 달력조회와 작성날짜TODAY는 별개다. calendar/write를 hidden으로전환하며 종목별초안 유지, 저장기록에서고유운동일수를파생한다. 달력에서확인 버튼의key변경은달력선택만오늘로초기화하며작성상태는유지한다.
- 운영앱과 미연결인 개발용목업이다. 검증/캡처정본은 `outputs/student-ux-review-2026-09-24/mockup-notes.md`.

### 수강생 UX 실제 구현·배포 승인 (2026-09-25)

- **현재 승인: 사용자가 로컬 최종 확인 후 “좋아 배포가자”로 커밋·푸시·배포를 승인했다. 업데이트 공지도 승인했으며 문장마다 줄바꿈·문단 분리를 적용한다.** 아래 자동 Git/배포 금지 문구는 로컬 검토 당시 이력이다.
- 최초 개발 승인은 자동 커밋·푸시·배포 없이 로컬에서 먼저 확인하는 범위였다. 현재는 위 명시적 배포 승인이 우선한다.
- 학생 로그인 기본/빙의 시작/뒤로가기는 `schedule`(내 수업). `getLoginPage`가 기존 훈련일지 복귀 경로와 게시글 딥링크를 보존한다. 하단 네 메뉴는 내 수업·훈련일지·게시판·내 정보. 홀딩 하위 화면은 내 수업, 계약은 내 정보가 활성화된다. 코치 메뉴는 유지.
- `StudentSchedule`은 실제 학생에게 `StudentClassView`를 렌더. `studentClassModel`로 등록별 주간 일정/휴일/홀딩/결석/보강을 구성한다. 개인 주 이동은 별도 읽기이며 보강 목적지는 기존 이번 주 정책을 유지한다. 원수업→목적지→확인과 대기 제안/수락은 공용 `ReviewModal`을 사용하며 기존 서비스 처리에 연결한다.
- `HoldingManager`는 선택 날짜 맥락/접힌 안내/확인창, 공통 날짜·마감·기존 신청 재검증을 적용한다. 현재·이전·다음 등록의 요일·교시/주횟수를 날짜별 판정하며 취소 시 시작일을 `cancelHoldingInSheets`의 optional 마지막 인자로 전달해 해당 등록 행을 찾는다. 신청·취소/관련 새로고침 후 App의 학생 정보도 갱신한다. 기존 Sheets/Firestore 이중 쓰기를 유지한다. 본문의 낡은 마감 안내를 실제 코드(홀딩/보강 신청2시간·취소1시간)와 맞췄으며 정책 변경은 아니다.
- 훈련일지 `student-workspace.js`/`student-workspace-logic.js`: 월간 달력 첫 화면, 기록 고유일/피드백 구분, 조회일(`selectedDate`)과 작성일(`studentWriteDate`) 분리, 검색 자동완성, 최근3운동일 참고/명시적 채우기, 날짜·종목별 localStorage 초안. 이전 autosave는 작성일 확인 표시로 가져오고 저장 실패 입력은 원사용자 복구함에 보존한다. 오프라인 저장·XP/PR 기존 시점, 메모/통증/단위/1RM/도장/코치 경로 유지. Tailwind 정적 CSS 재생성 포함.
- 검토 진입점: `student-local-review.html`, `training-log-review.html`(DEV/localhost만). 실제 컴포넌트/모듈에 메모리 서비스, 분리 저장소·외부 API 차단을 적용한다. 기본 프로덕션 진입점/빌드 대상이 아니다. 실제 앱의 `/timetablemanager/`는 기존 운영 서비스 연결을 유지한다.
- 검토 정본/검사/캡처: `outputs/student-ux-local-2026-09-25/review.md`. 승인 상태는 `docs/ux-redesign-review.md`. 운영 쓰기·메시지 발송·커밋·푸시·배포는 실행하지 않는다.
- 최종 검증: 전체58파일/518테스트·빌드·TL CSS 빌드, 핵심 변경 ESLint 오류0(기존 App/StudentInfo 경고2),390/320px 실제 코드 메모리 검증·실제 Chrome 검토 화면 확인. 운영 쓰기·iOS 실기기는 미검증, 로컬 사용자 검토 대기.

### 주간 달력 상태 후속 (2026-09-25)

- `StudentClassView`는 출석 대상 정규/보강과 실제 자율운동 출석일을 파란색, 선택 날짜는 테두리로 구분한다. 지난 수업의 배경을 회색으로 덮지 않는다. 정규 출석 예정/지난 수업, 보강/보강이동/홀딩/결석/보강홀딩/보강결석/휴일 상태 유지, 하루 여러 상태는 전부 표시한다.
- `studentClassModel`의 자율운동 출석은 본인의 `freeWorkoutAttendance` 실제 기록만 반영하고 `roster:true` 고정 명단은 제외한다. 정규 수업 경과를 실제 출석으로 단정하지 않는다. 주 이동에도 기존 `getFreeWorkoutByDateRange`를 주입해 조회한다.
- 모델14테스트·변경 ESLint·빌드·390/320px 로컬 검증 통과. 자동 Git/배포 금지 유지, 검토 정본의 후속절 참조.

- 상태 칩 후속: 코치 `StudentTag` 내부 배지를 공용 `ScheduleStatusBadge`로 추출, 수강생 주간 달력/수업 상세에서도 기존 `TAG_STYLES`·`.status-badge`를 사용한다. 학생 범위에서만 크기·여백 조정. 보강 파랑/이동 앰버/결석·홀딩 붉은색. ESLint·빌드·390/320px 확인, 로컬 상태 유지.

### 실데이터 검토·공지 후속 (2026-09-25)

- `student-live-review.html`은 DEV/localhost에서 정상 Firebase Auth 세션으로 실제 등록/시간표를 조회한다. 코치만 학생을 검색/선택, 학생은 본인 고정. `useWeeklyData`/`useScheduleCore`/`StudentSchedule`의 `readOnly` 기본값은 false이며 이 진입점에서만 자동완료/신청/대기/취소/알림을 막는다. 전용 네트워크 가드도 읽기·정상 로그인만 허용한다. 운영 데이터 쓰기로 검증하지 않는다.
- `NoticeTicker`는 실제 내 수업 최상단의 한 줄 공지다. `posts.category=notice && pinned === true`인 미삭제 공지만 표시하며 복수이면 6초 순환, 직접 넘기기/멈춤, 확인 전 N. `noticeService`는 `users/{name}.noticeReads`에 공지별 revision을 트랜잭션으로 기록한다. 기존 `PostDetail`의 최신 사용자/글 상세 로드 뒤만 읽음 처리하며 삭제글/늦은 응답은 제외한다. 게시판 진입/순환은 확인이 아니다.
- 실제 읽기 전용 미리보기에서 공지 상세는 조회만 하고 확인 상태를 쓰지 않는다. 예시 검토에서만 분리된 localStorage로 N 해제를 검증한다. 전체61파일/539테스트·빌드·ESLint·모바일 검증 통과. 사용자 코치 로그인 후 지정 수강생의 실제 수업·보강 시간표·공지 조회 확인, 고정 공지 필터 10테스트·ESLint·빌드 통과. 커밋·푸시·배포 금지 유지. 검토 정본 후속절 참조.

- 하단 메뉴 후속(2026-09-25): 실데이터 검토에 공용 BottomNav 네 메뉴 연결. 실제 수업/게시판/내 정보·월별 훈련기록을 읽기 전용으로 확인하며 훈련 작성 동작은 기존 격리 예시 진입점을 사용한다. 학생 메뉴 최대700px·56px 터치·안전영역 여백, 서브앱 시각/선택 접근성 통일. 실제 Chrome 390px·예시320px 왕복, 전체62파일/541테스트·빌드 확인. 사용자 최종 확인 후 배포 결정, 커밋·푸시·배포 금지 유지.

- 최종 검토 후속(2026-09-25): 실데이터 holding route/날짜 문맥을 LiveHoldingReview→HoldingManager(readOnly 기본false)로 연결. 날짜선택·확인모달 가능/최종 신청·취소 차단. 학생 주간 탐색은 제거하고 일요일0시·화면복귀 때 현재 주를 갱신, 주변경시 선택·신청모달 초기화. 주간 날짜16px. 보강 grid는 StudentMakeupSlot 공용 칩으로 본인 상태 우선·자리/마감 보조, disabled색 유지. 전체63파일/551테스트·빌드·실제 Chrome/320px 검증, 운영 쓰기와 커밋·푸시·배포 없음.

### 수강생 UX 배포 최종 점검 (2026-09-25)

- 현재 main과 origin/main 일치 확인 후 승인 범위만 명시적으로 커밋한다. 개발용 review 진입점은 Vite 프로덕션 빌드 대상이 아니며 outputs 캡처·보고서는 로컬 보존한다. GitHub Pages 업로드에서 public 아래 테스트 소스를 제외한다.
- 훈련일지 변경 모듈·preload·스타일은 `20260925-student-ux` 캐시 버전으로 통일한다. 공유 state.js는 단일 URL을 유지하고 새 워크스페이스 필드는 진입 시 초기화하여 기존 캐시와 호환한다.
- 실제 수강생 명단 조회 실패 시 예시 인원으로 보강 여석을 계산하지 않고, 오류 안내와 신청 확정 차단을 적용한다. 정상 수강생 정책·코치 표시·기존 데이터 저장 방식을 유지한다.
- 최종 검증: 전체64파일/562테스트·빌드·명단 실패 회귀11테스트·390px 예시 보강 확정과 상태 표시 확인. 배포 및 승인 공지 게시의 최종 결과·커밋은 공유 위키 `pages/geunryeok-school-app.md`에 기록한다.

### 성장 정보·이달의 PR 첫 화면 이동 (2026-09-25 로컬 후속)

- 사용자 요청으로 큰 게시판 환영 카드를 내 수업 최상단의 작은 성장 카드로 옮겼다. 이름·티어·학년·진행률·다음 학년까지 훈련량과 성장 그래프 진입을 제공한다. 로그아웃은 기존 내 정보에 유지한다.
- 상단 순서는 성장 정보 → 고정 공지 한 줄 → 이달의 PR → 내 수업/일정이다. 수강생 게시판의 PR 카드는 제거하고 코치 게시판의 위치는 유지한다. 공용 `MonthlyPRBanner`는 기존 최근30일 갱신자·티어·랭킹 진입과 한 명씩 순환하는 한 줄 표시를 제공한다.
- 티어·학년 통합 알림의 확인/미확인 상태는 `useStudentGrowth`·`studentGrowthState`·`studentGrowthService`가 관리한다. 계정 전환, 중복 조회, 확인 중 월 변경, 훈련일지 복귀를 처리한다. 확인 실패는 재시도하며 계산 실패를 XP 0으로 대체하지 않는다.
- 훈련일지 변경 엔트리/모듈/스타일 캐시는 `20260925-growth-alerts`, 공유 state URL은 유지한다. 새 Tailwind 클래스는 없다.
- 이 후속은 로컬 검증 후 사용자가 2026-09-25 배포를 승인했다. 이어 앞으로 이 프로젝트의 수정·검증 후 자동 커밋·푸시로 진행하기로 결정했다. 검증/캡처 정본은 `outputs/student-ux-local-2026-09-25/review.md`의 성장 정보 후속 절, 실제 배포 결과는 공유 위키에 기록한다.

- 조회량 최종 보완: 첫 화면 PR은 `monthlyPRPreviewService`에서 최근12건+작성자최대12명만 조회하고5분 메모리/sessionStorage 캐시·동시 요청 합류. 순환·다음·5분 내 재진입은 추가 조회0. 전체users/최근PR 무제한 스캔을 첫 화면에 추가하지 않는다.
- 고정 공지는 서버 `pinned==true` 조회·60초 캐시, 본인 읽음은1.5초 중복 억제. 실제 확인 후 캐시 최대revision을 병합해 N 재등장을 막는다. 고정 공지를 임의로 개수 제한하지 않는다.
- 성장 조회는 같은 월·성별 첫 성공 계산을 재사용하고 복귀3종 이벤트를1.5초로 합친다. 정상 첫4~5회/메뉴이동0/복귀1/확인1 본인문서 읽기. 월 records 범위조회 실패 시 과거전체로 확대하지 않는다. 기존 XP 최초시딩·본인자율운동이력 예외는 로컬 검토 기록 참조.
- 훈련일지 PR/학년 팝업은 한 번에 하나씩 표시한다. 최종68파일/632테스트·빌드·390/320px·실데이터 읽기전용 검증 통과. 변경 로직 lint오류0, 기존 App 경고1 및 auth.js의 기존5오류는 별도 확인했다.

### 보강 시간표 교시 표시 (2026-09-25)

- 수강생 보강 시간표 왼쪽에 코치 시간표와 동일한 `PERIODS` 기준 교시명(3교시는 자율 병기)을 시작·종료 시간 위에 표시한다. 교시명·시작 시각·종료 시각을 세로 배치하며 기존 신청 동작과 시간표 열 너비는 유지한다.
- 보강 시간표 배경은 일반 수업 연한 파랑·자율운동 연한 노랑·수업 없음/휴일 회색으로 구분하고 범례를 표시한다. 마감/비활성 여부와 무관하게 시간대 유형의 색을 유지하며 본인 정규/보강은 파란 테두리와 기존 상태 칩으로 구분한다.

### 오래된 결제월의 재개 등록 조회 (2026-09-28)

- 학생 로그인·빙의·새로고침과 대시보드 본인 종료일 조회는 `requireActive:true`를 사용한다. 최근 ±2개월에 다음 등록만 있으면 전체 시트 폴백으로 오늘 활성인 과거 결제월 등록을 찾아 `_nextRegistration`과 함께 반환한다. 재등록 입력 자동완성의 `requireActive:false`는 유지한다.
- 전체 시트 폴백 실패는 호출자에게 오류로 전달하고 미래 등록만 정상 결과처럼 반환하지 않는다. 운영 시트 날짜는 변경하지 않는다. 회귀 검증: `studentResumedRegistration.test.js`, `studentInfoLoadState.test.js`.

### 현재·미리 등록 수강 정보 합산 (2026-09-28)

- 사용자 결정: 표시용 수강 정보는 현재 이용 중인 등록과 미리 등록한 다음 등록을 합산하고 이미 종료된 이전 등록은 제외한다. 시작일은 현재 등록, 종료일은 마지막 미리 등록의 종료일, 남은/전체 회차·홀딩·출석 통계는 각 등록의 주횟수/개월/홀딩/결석/휴일 기준 합계다. 한 행3개월과 여러 행으로 나눈 등록을 모두 지원한다.
- 개인 조회가 `_upcomingRegistrations`에 이후 등록 전부를 보존한다. `_nextRegistration`은 기존 신청·시간표 호환용 첫 다음 등록이며 개별 시트 행의 시작/종료일·신청 한도를 합산값으로 덮어쓰지 않는다.
- `membershipRegistrations.js`가 합산 범위·홀딩 귀속을 정의한다. 내 정보 홀딩은 등록별 시트 사용량과 취소 제외 Firebase 사용량의 큰 값을 사용해 이중 차감을 막는다. 범위 밖 과거 기록·보강은 제외하며 출석 내역은 각 등록 종료일을 넘겨 생성하지 않는다.
- 정본 테스트: `membershipSummary.test.js`, `studentResumedRegistration.test.js`. 운영 원본·발송 동작은 변경하지 않는다.

### 코치 오늘 수업 사전 갱신 (2026-09-28)

- 코치 첫 화면의 시간 경과에 따른 데이터 자동 갱신은 각 표시 수업 시작 30분 전 경계에서 실행한다. `lessonRefreshId`로 시작·종료 시각의 중복 갱신을 피하고 날짜를 함께 비교한다. 기존 15초 시계 및 화면 복귀 갱신은 유지한다.
- 실제 수업 중 표시와 메모 수업 선택은 기존 실제 수업 시간 기준을 유지한다. 경계 회귀 검증은 `src/features/today/todayModel.test.js`.

### 훈련일지 저장 확인 (2026-09-29)

- 운동 완료 후 수강생 워크스페이스에서도 “✅ 운동 기록이 정상적으로 저장되었습니다!” 확인창을 한 번 표시한다. 기존 저장 완료 처리·오프라인 캐시·실패 복구·중복 클릭 차단은 유지한다. 저장 오버레이를 내린 뒤 확인창을 표시하며 PR 축하는 기존 후속 처리로 유지한다.
- records 및 이를 불러오는 auth/main·HTML의 캐시 버전을 갱신한다.

### 코치 첫 화면 메모 직접 편집 (2026-09-29)
- 코치 전용 메모는 기본적으로 전체 내용을 줄바꿈을 유지한 텍스트로 표시한다. 수정(빈 메모는 메모 쓰기)을 누르면 해당 카드만 인라인 입력란·저장·취소로 전환하고 저장 성공/취소 후 읽기 보기로 돌아간다. 메모 모달을 제거하고 기존 `saveCoachNote` 병합 저장을 유지한다.
- 교시 이동 시 학생별 초안 유지, 저장 중 해당 입력 잠금·중복 저장 차단, 저장 성공/실패 표시 및 실패 초안 보존. 조회 완료 전 입력·저장 차단. 개발용 TodayPreview도 같은 입력 UI를 사용한다.
- 2026-10-22: 오늘 화면은 마운트 때만 메모를 읽어 훈련일지·다른 기기·수업 음성 메모 자동화가 바꾼 메모가 앱 복귀 후에도 옛 내용으로 보였다. 기존 복귀 갱신(`createVisibleTask`, 60초·진행 중 합류)에 `readCoachNotes`를 함께 넣어 다시 읽는다. 실패하면 보던 메모 유지, 수정 중 입력은 drafts라 보존. 회귀: `CoachHome.refresh.test.js`.

### 훈련일지 작성 화면 뒤로가기 (2026-09-29)
- 작성 화면 상단의 작은 달력 링크를 44px 높이의 명확한 “← 뒤로가기” 버튼으로 변경. 기존 `showStudentCalendar()`로 초안을 보관하고 월간 달력으로 복귀한다.
- “이어서 기록하기”는 오늘 날짜의 미완료 초안이 이 기기에 남아 있을 때 표시되며, 완료 기록과 다르다. UI/CSS 및 상위 모듈 캐시 버전을 갱신했다.

### 코치 게시판 새 글 표시 (2026-09-29)
- App의 기존 `hasNewPostNotification`을 WeeklySchedule→CoachHome→CoachToday로 전달하여 코치 첫 화면 상단 게시판 버튼에 빨간 점과 접근성 새 글 안내를 표시한다.
- 기존 최근 글 조회(15분 간격·화면 복귀)와 게시판 진입 시 확인 처리 경로를 사용한다. 추가 Firestore 조회나 실시간 구독은 없다.

### 모바일·큰 글자 레이아웃 (2026-09-29)
- 랭킹은600px 이하에서 이름/날짜와 기록을 분리하며 이름은 별도 요소로 보존한다. 탭/컨트롤은 단어 단위 줄바꿈, 배지는 고정 높이 대신 최소 높이를 사용한다.
- 내 정보 카드의 grid 최소 너비, 게시판 검색 입력의 flex 최소 너비, PR 등록 유형 선택, 훈련일지 날짜/헤더/범례의 작은 화면 배치를 보완했다. 본문 전체 overflow 숨김이나 글자 축소로 문제를 가리지 않는다.
- 보강 시간표는 큰 글자에서 열 최소 너비를 확보하고 시간표 내부에서만 좌우 스크롤, 교시/시간 열은 고정한다.
- 검증 정본: `docs/mobile-layout-review-2026-09-29.md`.14화면·320/412px·150% 글자 모의, 전체648테스트. 삼성 인터넷 실기기는 미검증.

### 코치 신규 신청 확인 버튼 색상 (2026-10-01)
- 코치 첫 화면의 미승인 신규/자리 생긴 대기 신청(`type: new`)에만 “신청 확인” 버튼을 노란색(`--caution`) 배경·짙은 본문색으로 표시한다. 신규 목록의 결제 확인과 재등록 버튼은 기존 스타일을 사용한다.
- 공용 `ActionButton`의 pending 옵션은 `TaskSection`의 coach 조건에서만 활성화된다. 신청 확인은 기존 신규 신청 목록 이동 경로를 유지한다.

### 신규 승인 전 수강 조건 변경 (2026-10-02)

- 코치 신규의 승인 대기 카드에서 `시간표·주 횟수 변경`으로 주2/3/4회와 요일·교시를 수정한다. 같은 요일은 한 교시, 선택 개수는 주횟수와 같아야 저장 가능하다.
- `PendingRegistrationEditor`는 열 때 현재 시트 명단·다른 pending 신청·휴무·공휴일을 조회한다. 현재 신청을 제외한 `computeSlotOccupancy` 기준으로 모든 정규 칸(선택된 칸 포함)에 빈자리 수/마감/휴무를 표시한다. 조회 실패 시 여석을 가정하지 않고 저장을 막는다. 코치는 만석도 선택할 수 있다.
- `utils/newRegistrationPlan.js`가 미리보기·저장·승인에서 신규 1개월 조건을 계산한다. 입학반 다음주 첫 실제 수업일부터 주횟수×4회를 계산하며 한국/코치 공휴일을 제외한다. 주2/3/4회 수업료31/39/45만원 + 입학비8만원 = 총39/47/53만원. 입학반 날짜가 없으면 기간은 공란이고 최종 승인 시 입학반을 지정해야 한다.
- 편집 저장은 신규 신청 문서의 주횟수·시간표·시작/종료일·수업료·입학비·총비용만 바꾼다. 실제 결제 승인/환불이나 문자 발송은 하지 않는다. 승인 직전 최신 휴무·공휴일로 재검증하고 시트C/D/G/H/I 및 신청 문서에 동일한 조건을 기록하며, 기존 승인 문자에 변경된 주횟수·시간표를 전달한다.
- 회귀 검증: `src/utils/newRegistrationPlan.test.js`, 기존 `slotOccupancy.test.js` 및 격리된 예시 서비스로 모바일 편집→저장→승인 기록 확인. 기존 만석 대기의 복수 가능 시간 편집 규칙은 유지한다.

### 수강생 종료 안내를 첫 화면 팝업으로 이동 (2026-10-08)
- 종료일 당일 `오늘은 마지막 수업일입니다`, 종료일 다음날부터 `수강 기간이 만료되었습니다` 팝업을 수강생 첫 화면 `내 수업`에 표시한다. 본문은 `재등록을 원하시면 코치에게 문의해주세요.`, `확인`/닫기/ESC로 닫는다. 게시판의 두 배너와 전용 종료일/보강 조회를 제거했다.
- 후속 사용자 결정: 첫 화면 재진입마다 표시하지 않고 앱을 닫고 새로 실행했을 때 다시 표시한다. `courseNoticeSession`이 수강생별 확인 상태를 앱 실행 동안 보존한다. 내부 메뉴/탭/시각 변경 및 훈련일지 복귀에는 다시 뜨지 않는다. `main.jsx`가 일반 시작·페이지 새로고침에서 확인 상태를 초기화하며 훈련일지의 기존 `quickReturn` 복귀는 sessionStorage에 저장한 상태를 이어 쓴다. 계정별로 구분해 다른 수강생의 안내까지 숨기지 않는다.
- `StudentClassView`가 기존 현재+미리 등록 합산·보강 반영 최종 종료일을 사용한다. 로딩/조회 오류/종료일 없음은 표시하지 않고 현지 달력 날짜로 비교한다. `ReviewModal`의 포커스·스크롤 잠금·하단 메뉴 위 포털을 재사용하며 새 API 조회·운영 쓰기는 추가하지 않는다. 저장소 접근 실패 시에는 현재 문서의 메모리로 메뉴 이동 중 중복 안내를 막는다.

### 재등록 계약서 도착 팝업 (2026-11-05)
- 사용자 요청: 첫 화면·내 정보의 `재등록 계약서 확인` 버튼을 못 찾는 수강생이 많아, 코치가 계약서를 보내면(`renewalContracts` pending) **어느 화면이든** `RenewalContractPopup`을 띄운다. `나중에`(왼쪽)/`계약서 확인하기`(오른쪽 → `contractView`), 수강 주횟수·개월·기간 요약. 기존 버튼·빨간점은 유지.
- App이 기존 학생 알림 조회(15분·화면 복귀, `getPendingContractForStudent`)의 계약서 객체를 `pendingContract`로 보관한다(추가 조회 없음). (2026-12-31부터 실시간 구독으로 바로 뜬다. 아래 항목 참고.)
- `나중에`는 `contractNoticeSession`(계약서 id별, `courseNoticeSession`과 같은 앱 실행 범위·별도 키)으로 이번 실행에만 숨기고 **재접속하면 다시 뜬다**. 훈련일지 `quickReturn` 복귀는 이어 쓴다. 동의하면 `ContractView`의 `onAgreed`로 즉시 사라진다.
- 계약서 팝업이 떠 있는 동안 성장(티어·학년) 팝업은 미루고, 계약서가 대기 중이면 내 수업의 종료 안내 팝업(`suppressCourseNotice`)은 띄우지 않는다(두 팝업 겹침 방지). 훈련일지 안에서는 별도 안내로 뜬다(2026-12-31, 아래 항목).

### 재등록 계약서 즉시 표시·보낸 계약서 상태 (2026-12-31 사용자 요청)
- 계약서를 보냈는데 수강생 화면에 안 떠 같은 계약서를 두 번 보낸 사례(수강생 A님, 남은 `동의 대기` 1건이 접속마다 팝업)가 있었다. 원인: 수강생 앱은 켤 때·화면 복귀·15분마다만 확인했고 훈련일지에는 아예 안 떴으며, 코치는 동의 여부를 볼 곳이 없었다.
- 수강생 메인 앱은 `subscribePendingContract`(본인 pending 실시간 구독)로 바로 팝업을 띄운다. 기존 15분·복귀 확인은 연결이 끊겼을 때의 대비로 남긴다. 훈련일지는 `js/contract-notice.js`가 화면 위쪽에 `나중에`/`계약서 확인하기` 안내를 띄우고 메인 앱 `contractView`로 보낸다. `나중에`는 메인 앱과 같은 sessionStorage `contract_notice_session`을 쓴다. 두 곳 모두 **캐시 결과(`fromCache`)는 무시**한다(이미 동의한 계약서가 다시 뜨지 않게).
- 코치 `오늘`과 수강생 관리 위쪽의 `보낸 재등록 계약서`(`SentContracts`, 판정 `utils/sentContracts.js`)가 동의 대기 전부와 오늘 동의한 것을 실시간으로 보여준다. 표시할 것이 없으면 숨기고, 조회 실패는 안내한다.
- **동의는 시트에 이미 등록됐는지부터 본다 (2027-01-02)**: 시트 저장 뒤 응답이나 동의 표시만 실패하거나 같은 계약서가 두 건이면, 서버가 `이미 등록된 재등록입니다`로 막아 동의가 영영 끝나지 않았다. `ContractView`는 `utils/contractRow.js`의 `findContractRow`로 같은 이름·`재등록`·시작날짜 행을 찾아, 내용이 같으면 **쓰지 않고 동의만** 처리하고 다르면 아무것도 하지 않고 코치 문의를 안내한다. 수강생에게는 분할결제 줄의 금액·방식이 가려져 줄 수만 비교한다. 회귀 `contractAgreeRetry.test.js`.
- 같은 계약서를 두 번 보내는 것 자체는 막지 않는다(사용자가 이번에는 보류). 남은 중복은 수강생 관리의 `계약` 이력에서 `계약 취소`. 캐시 `20261231-contract-notice`(main/contract-notice), 회귀 `sentContracts.test.js`·`contract-notice.test.js`.

### 코치 시간표 중복 안내 제거 (2026-10-12)
- 사용자 요청으로 코치 시간표의 `오늘 마지막 수업`·`재등록 지연` 배너와 `시간표 대기 현황` 패널을 제거한다. 해당 업무는 코치 첫 화면 `할 일`에서 처리한다. 사용처가 없어진 `CoachInfoSection`·`CoachWaitlistPanel`·전용 상태/props/섹션 스타일도 제거했다.
- 실제 시간표의 수강생 `마지막`/`재등록X`/대기 수 표시와 출석·마지막 수업·재등록 지연 명단 발행은 유지한다. 신규/보강 대기 데이터와 신청/승인 저장 경로는 그대로 사용한다.

### 코치 오늘 할 일에 신규 대기(만석) 표시 (2026-11-25 사용자 요청)
- 코치 `오늘` 할 일 카드에 `신규 대기(만석)` 목록을 추가한다(`buildNewWaitlistGroup`, `todayModel.js`). 대기 순번은 `orderWaitlist`(등록 시각 순)이며 줄마다 `대기 N번 · 희망 칸 · 자리 생김: …/자리 k/N칸/자리 없음`을 표시한다. 여석 판정은 `checkWaitlistAvailability`와 같다(신규 전용 점유 `core.newStudentSlotOccupancy` < 정원, 휴강 칸 제외, 여석 칸 수 ≥ 주횟수). 자리가 난 사람이 위로 가고 노란 `수강 승인` 버튼이 붙는다. 자리가 없으면 버튼 없이 `대기`로 표시한다. 시트·휴강 로드 전/실패(`waitlistReady=false`)에는 `확인 중`으로 두어 빈 점유 때문에 승인 버튼이 잘못 뜨지 않게 한다. 대기 목록은 `WeeklySchedule`이 이미 읽는 `newStudentWaitlist`를 재사용한다(추가 조회 없음).
- `수강 승인`을 누르면 `onNavigate('newstudents', { filter: 'waitlist', approveId })` → App이 `CoachNewStudents`에 `initialApproveId`를 넘기고, 대기 목록 첫 로드 뒤 그 신청의 기존 승인 창(`handleWaitlistApproveOpen`: 시간표·입학반 선택 → 시트·계정·문자)을 한 번 연다. 이미 처리된 신청이면 안내만 띄운다. 승인 로직을 오늘 화면에 따로 만들지 말 것.

### 코치 할 일에 미결제 목록 (2026-12-28 사용자 요청)
- 코치가 등록했는데 아직 결제를 안 한 사람이 할 일에 보이도록 `미결제` 목록을 다시 넣었다(2026-10-02에 뺐던 것). 판정은 기존 `getUnpaidStudentNames`(K=X)이며 **빈칸은 미결제로 보지 않는다**. 시트 행에는 누가 등록했는지가 남지 않으므로 코치 직접 등록과 신규 승인을 구분하지 않고 모두 표시한다.
- 미리 등록한 다음 수강은 대표 행이 아니라서 빠지므로, `getAllStudentsFromAllSheets`가 시작 전 K=X 행을 `_unpaidUpcoming`으로 실어 함께 표시한다(시작일은 `수강 기간: M/D ~ M/D`로 구분). 시간표·훈련일지의 `미결제` 칩과 직전 등록의 마지막 수업 줄에는 여전히 붙이지 않는다.
- `오늘 마지막 수업`·`수강 종료·미재등록` 줄에서 이미 `결제 확인`을 주는 등록은 목록에 다시 띄우지 않는다. `결제 확인`은 그 등록 행의 J~L만 저장한다(`confirmStudentPayment`).
- `결제 확인` 창은 **열 때마다** 결제일을 오늘로, 결제방식을 그 등록의 시트 L열 값으로 다시 정한다(빈칸이면 카드, `todayModel.paymentDefaults`). 예전엔 앞사람 창에서 고친 값이 남고 L열을 무시해, 그대로 저장하면 결제일·방식이 틀리게 기록됐다(2027-01-01, 회귀 `paymentConfirm.test.js`).

### 마지막 수업·미재등록 줄에 리뷰 부탁 표시 (2026-12-24 사용자 요청)
- 코치 `오늘` 할 일의 `오늘 마지막 수업`·`수강 종료·미재등록` 줄에 **3개월 이상 다닌 사람**이면 `리뷰 부탁하기 · 3개월 이상 수강`과 `리뷰 요청함` 버튼을 함께 띄운다(`buildCoachTaskGroups`의 `reviewAction`). 눈에 띄게 빨간 글자(`--error`, `.today-task-review`)로 쓴다(같은 날 사용자 요청). 문자·푸시는 보내지 않는다.
- 개월 수는 오늘까지 시작한 등록의 개월 합(`utils/reviewRequest.js` `sumRegisteredMonths`, M열 기준, 계약변경 행·중복 행 제외). `getAllStudentsFromAllSheets`가 `_registeredMonths`로 싣는다. 최근 창(-6개월) 안의 등록만 세므로 **전체 수강 개월이 아니다** — 화면에 'N개월째'로 쓰지 말 것.
- `리뷰 요청함`은 확인을 받고 `coachNotes/reviewRequests` = `{map:{이름:'YYYY-MM-DD'}}`에 남기며, 그 사람은 다시 뜨지 않는다. 기록을 읽지 못하면 리뷰 표시만 생략한다. 규칙 변경 없음(`coachNotes`는 코치 전용).

### 코치 오늘 수업에 자율운동 표시 (2026-10-28)
- 사용자 요청으로 코치 첫 화면 `오늘 수업`에 3교시 자율운동(15:00~17:00)을 시간순으로 표시한다. 명단은 시간표 3교시 칸과 같은 `freeWorkoutByDate`(날짜별 출석+요일 고정 명단)이며 없으면 `신청 없음`. 휴일이면 표시하지 않는다.
- 표시 전용 — 선택·`수업 중`·코치 전용 메모·수업 개수·사전 갱신 경계 대상이 아니다(사용자 결정).

### 시간표 변경 대기를 첫 화면으로 이동 (2026-10-12)
- 후속 사용자 결정: 코치 업무 제목은 `할 일`로 표시하며 시간표 변경 대기는 같은 카드의 `수강 종료·미재등록` 옆 세 번째 목록에 배치한다. 전체 할 일 개수에도 대기 건수를 포함하고 대기만 있을 때도 카드를 표시한다. 좁은 화면에서는 기존 목록 그리드에 따라 줄바꿈한다. 수강생 첫 화면의 독립 카드는 유지한다. 크기 통일 후속 요청으로 코치 대기는 다른 할 일과 동일한 `today-task-title`(이름14px)·`today-muted`(시간/상태12px)·`today-task-row`·`today-task-actions`를 사용하며 상태를 설명 줄에 표시한다. 별도 굵은 이름/상태칩/대기 전용 간격을 적용하지 않는다.
- 코치 첫 화면에 `waitlistRequests`의 waiting/notified 목록과 기존 시간 → 희망 시간을 표시한다. 정규 등록 여석이 있으면 승인하며 notified는 `수강생 승인 대기`로 표시하고 승인 취소를 제공한다. 신규·보강 대기와 구분한다.
- 수강생 첫 화면 `내 수업`에 본인의 `대기 중`/`코치 승인 완료` 상태를 표시한다. 대기 중에는 취소, 코치 승인 후에는 거절(왼쪽)·승인(오른쪽)을 제공한다. 게시판의 대기 목록·승인 처리·관련 조회를 제거했다. 재등록 계약 안내는 유지한다.
- 기존 App 학생 알림 조회 결과(15분·화면 복귀)를 첫 화면 목록에 전달하고 수동 새로고침은 주간 조회를 사용한다. 새 구독·추가 주기 조회를 만들지 않는다.
- `ScheduleTransferPanel`이 코치/학생 표시·중복 실행 잠금·처리 중 화면 이탈 방지를 공유한다. `acceptScheduleTransfer`는 최신 notified 여부와 본인 현재 등록/원래 수업을 확인하고 기존 Sheets 시간표·종료일 변경을 완료한 뒤 accepted로 기록한다. 공휴일 조회 실패/승인 철회/원래 시간 불일치 시 저장을 막는다.
- 신규 카드·종료 안내·운영 문자/푸시 발송 경로는 그대로 사용한다. 코치 승인 자체는 기존처럼 상태 변경이며 실제 시간표 변경은 수강생 승인 시 실행한다.

### 코치 첫 화면 종료 안내 중심 정리 (2026-10-02)

- (미결제 목록은 2026-12-28에 다시 추가, 아래 '코치 할 일에 미결제 목록' 참고) 코치 첫 화면의 업무 목록은 `오늘 마지막 수업`과 `수강 종료·미재등록`만 표시한다. 신규 신청/여석 생긴 대기 신청과 수강 기간이 남은 미결제의 별도 목록을 제거했다. 신규 업무는 기존 하단 신규 메뉴에서 처리한다.
- `buildCoachTaskGroups`는 기존 `lastDayStudents`/`delayedReregistrationStudents`를 사용한다. 신규·미결제 우선순위로 종료 안내를 숨기지 않으며 보강 반영 마지막 수업/다음 등록이 없는 재등록 지연 판정을 유지한다.
- 종료 안내 대상이 실제 미결제(K=X)면 같은 행에 미결제 배지와 결제 확인을 제공하고 재등록 버튼도 유지한다. 과거 등록이 결제 완료된 미재등록자를 자동으로 미결제라 표시하지 않는다. 오늘 교시 명단의 신규/미결제/마지막/재등록X 배지는 각 상태를 독립적으로 표시한다.
- 대상0명이면 업무 영역 전체를 숨긴다. 코치 메모·오늘 수업·재등록/결제 확인의 저장 경로는 기존 서비스/모달을 사용한다. 회귀 검증은 `src/features/today/todayModel.test.js`와 `todayService.test.js` 및 격리된 코치 예시 모바일 화면이다.

### 게시판 자기 댓글 알림·첫 화면 설정 (2026-10-02)
- 사용자 요청: 본인 댓글에 본인 답글 알림 제외, 게시판 알림 켜기를 첫 화면 이름 옆으로 이동. 공용 `PushSettings`로 수강생·코치 첫 화면에 작은 종 버튼과4상태 안내를 연결했다. 이름/성장 보기/알림 버튼을 분리하고 빙의 계정 토큰 등록을 막는다.
- 본인 여부는 이름 정규화·단일 코치 이전 표시 이름까지 클라이언트/서버에서 확인하며, 서버는 발신자와 같은 기기에 댓글/답글을 보내지 않는다. 실제 제보 기기의 원인은 특정하지 않았고 이 경로를 예시·모의 발송으로 검증했다.
- 검증: 관련62테스트, 변경 ESLint 오류0(기존 App 훅경고1), 빌드 통과. 격리 실제 PostDetail에서 본인 답글 호출0·다른 사람 답글1 확인, 수강생390/320px 알림 켜기→켜짐·차단 안내·버튼 중첩0·가로 넘침0 확인. 로컬 예시 정본 `outputs/board-notifications-review-2026-10-02/`(배포 제외). 운영 데이터 쓰기·실제 발송 없음.
- 당시 서버 배포 상태(10/07 아래 후속으로 완료): 새 push.cjs를 이 Mac의 `~/Desktop/앱 제작/netlify-deploy/netlify/functions/`에 준비했다. Netlify digest 검토 배포에서 기존4함수(auth/calendar/sheets/sms)까지 재업로드를 요구하여 중단했다. 기존 운영 배포 `6a967cca1e8c6890caba6ed8` 유지, 미완료 검토 배포 `6abf66935278561d27f3f210` 취소.

### 게시판 자기 답글 알림 재발 보완 (2026-10-07)
- 운영 서버가 위 9월 배포에 머물러 있어 10/02 서버 차단이 미반영된 상태임을 재확인했다. 실제 제보 기기의 원인과 구형 열린 앱 여부는 확정하지 않았다.
- `PostDetail`의 표시 사용자 판정에 더해 `pushService`가 부모 글/댓글과 실제 ID 토큰의 이름·코치 클레임을 비교한다. 빙의 등 표시 계정이 달라도 인증 계정 본인에게는 발송 요청을 생략한다. 다른 사람의 댓글·답글, 공지·보강 발송은 유지한다.
- Netlify 함수만 갱신할 때는 기존 정적 파일·다른4함수 digest/설정을 그대로 전달하고 production(`draft:false`, `branch:main`) 배포로 생성한다. 이 조건에서 `required_functions`가 새 push digest 하나임을 확인했다. 이전 `draft:true` 검토는 다른4함수도 재업로드를 요구했으며, 컨텍스트 차이가 원인으로 추정된다. 예상 밖 추가 업로드가 필요하면 업로드 전에 중단·취소한다. 자격증명이 포함된 번들/zip은 git 밖에 보존한다.
- 검증: 실제 PostDetail/CommentItem 핸들러를 포함한 관련55테스트·변경 ESLint·빌드 통과. 현재 소스와 zip 번들의 바이트일치 및 실제 번들 모의9시나리오(본인/동일기기0·타인1) 확인. 운영 데이터 쓰기·실제 발송은 하지 않았다.
- 서버 반영 완료: 운영 배포 `6ac5d76803f63305f89b5745` ready/published 확인. push만 교체됐고 다른4함수 digest·Lambda ID와 정적109파일 digest는 기존 운영과 일치한다. 실제 endpoint OPTIONS200/GET405 확인.


### 훈련일지 달력 선택 날짜 기록 (2026-10-02)
- 달력의 기록 버튼은 `selectedDate`를 작성일로 사용한다. 날짜 선택 즉시 버튼에 해당 날짜를 표시하며, 오늘/과거 날짜 각각의 초안 존재 여부로 이어서 기록하기를 표시한다.
- 달력 조회만으로 작성 중 초안을 변경하지 않고 버튼을 누를 때 그 날짜·종목의 초안을 복원한다. 작성일 변경·뒤로가기·날짜별 초안 보관·저장 날짜(`studentWriteDate`) 계약을 유지하며 미래 날짜는 기존처럼 차단한다.
- 지난 기록 참고 안내도 작성 날짜 기준으로 표시한다. UI·calendar·workspace 및 상위 진입 모듈의 캐시 버전을 `20261002-selected-date`로 갱신했다. 새 Tailwind 클래스는 없다.
- 검증: 초안/참고 기록·XP·PR 관련41테스트, 변경 JS ESLint, 프로덕션 빌드 통과. 격리 브라우저390/320px에서9/23선택→42kg×8회 입력→뒤로가기/초안 복원→실제 저장 함수→선택일 달력/목록 표시 확인, 오류·가로넘침0. 운영 데이터 쓰기 없이 검증했다. 검토 산출물은 `outputs/training-date-review-2026-10-02/`(커밋/배포 제외).

### 코치 시간표 신규 승인대기 표시 (2026-10-06)
- 사용자 확인: 신규 전용 여석에는 pending 신청의 자리 예약을 계속 포함한다. 화2 등록생5+pending1=여석1, 수4 등록생4+pending1=여석2가 현행 기준이다.
- 코치 전용 시간표에는 신청한 각 슬롯에 이름과 노란 `승인대기` 배지를 별도로 표시한다. 승인대기만 있는 칸도 숨기지 않는다. 승인대기는 실제 출석 수·보강 여석·훈련일지 출석 명단에는 포함하지 않으며 수강생에게 이름을 노출하지 않는다.
- `getPendingNamesForSlot`은 이름 중복과 교시 숫자/문자 차이를 처리하며, 승인/취소되어 pending 목록에서 제외되면 표시도 사라진다. 신규 전용·외부 신규 신청·신규 만석 대기 판정의 기존 점유 계산은 유지한다.
- 읽기 전용 전체 월별511행·앱명단68명·운영16칸 대조에서 다른14칸 차이/현재 활성 등록 누락/정원초과0 확인. 정본 회귀 검증: `coachPendingRegistrations.test.js`, `slotOccupancy.test.js`.


### 첫 로딩·훈련일지 성능 개선 (2026-10-14)

- 학생 화면은 먼저 마운트해 개인 보강 조회와 공통 주간 조회를 병렬 시작한다. 본인 등록·휴강·주간/개인 데이터가 준비되면 내 수업을 표시하고, 전체 명단·잠금 정보까지 정상 완료되어야 여석 표시·신청·승인을 연다. 본인 등록의 선택 홀딩 날짜는 전체 명단보다 먼저 도착해도 보존한다.
- 휴강/잠금 조회의 `strict:true`는 오류를 빈 설정으로 취급하지 않는다. 실패 시 재시도 안내와 신청 차단을 유지한다. 오늘↔시간표 이동의 동일 계정/날짜 key를 유지해 중복 마운트 조회를 막고, 코치 앱 복귀 갱신은 60초 제한과 진행 중 요청 합류를 사용한다.
- 과거 정지 명단 B:H에도 30초 캐시·진행 중 요청 공유·쓰기 후 세대 무효화를 적용했다. A:R 전체 등록 캐시와 분리하며 `requireActive:true`와 조회 범위를 유지한다.
- 메인/훈련일지 공통 `sessionRecovery.js`: 실제 세션 없음/계정 불일치일 때만 비밀번호 자동로그인. 복원·claims 확인 지연 또는 네트워크 오류는 저장 정보를 보존하고 최대12초 뒤 재확인을 안내한다. 로컬 저장값으로 코치 권한을 판정하지 않는다.
- 훈련일지 달력은 날짜를 먼저 표시하고, 인증된 계정별 마지막 날짜 요약을 갱신 중 표시와 함께 사용한다. 코치 기록/메모 병렬, 첫1RM 조회 공유, 최근3운동일 참조는 24문서씩 페이지 조회하며 세 번째 날의 모든 기록을 보존한다. 추가/수정/삭제/순서 변경 후 관련 캐시를 무효화한다.
- 최근 기록 참조 인덱스: records `userName ASC, exercise ASC, date DESC`. `node scripts/ensure-record-reference-index.mjs --project traininglogforclients`로 확인한다. 없을 때만 명시적 `--apply`로 추가하며 기존 인덱스/규칙/문서를 교체하지 않는다. 10/14 운영 READY와 실제 소량 읽기 성공, 기존9개 인덱스 보존 확인.
- Netlify 운영에는 소스에 있던 CORS 캐시·Sheets 단독 패키지/OAuth 재사용이 누락되어 있었다. 10/14 auth/sheets만 배포한 `6acf5c793114396684f22e5f` ready/published, 두 함수 `Access-Control-Max-Age:86400`·Sheets GET 성공 확인. 정적109파일과 calendar/push/sms digest 유지. 기존 운영 ZIP 바이트와 로컬 드롭의 완전 일치는 확인하지 못했으며, auth는 기존 로컬 번들의 헤더만 수정했다.
- 검증 범위는 `docs/performance-fixes-2026-10-14.md`. 실제 기기 로그인 후 데이터 준비 시간은 별도 측정 대상이다. 그래프/게시판/월별 집계는 아래 후속 요청으로 추가 개선했다.

### 그래프·게시판·월별 집계 성능 개선 (2026-10-14 후속)

- 개인 그래프는 모든 조회에 이름과 시작일을 유지한다. 기록 0건/실패 시 전원 기록이나 본인 전 기간으로 확대하지 않는다. 입력 원문·trim·lower/upper 후보만 호환하며, 운영 records 이름65종에는 공백·대소문자 변형이 없음을 확인했다. 향후 다른 별칭을 저장하면 명시적 별칭 매핑이 필요하다. 실패는 오류/재시도이며 계정·기간이 바뀐 뒤 이전 결과를 표시하지 않는다.
- 게시판 모든 분류는 `createdAt DESC`와 문서 커서로 10건씩 읽는다. 첫 페이지 고정공지는 별도 유지하고 삭제글/고정공지를 건너뛰어 일반글 10건을 채운다. 총 페이지 수 대신 이전/현재/다음으로 이동한다. `posts(category ASC, createdAt DESC)` 인덱스는 `scripts/ensure-posts-page-index.mjs`로 존재/READY를 확인한다. 작성·수정 뒤 한 번 갱신, 상세 복귀의 좋아요·삭제 반영, 마지막 페이지 삭제 시 유효 이전 페이지 복귀를 보장한다.
- 새 `analytics/monthly?month=YYYY-MM` Netlify 함수는 매 요청 Firebase ID 토큰을 검증하고 월 범위 records의 `userName,date,sets`만 읽어 출석/운동량/도장 통계를 반환한다. warm 함수 내 60초 캐시·동시 조회 공유, HTTP `private, no-store`, `refresh=1`은 완료 캐시를 우회한다. 캐시 miss의 서버 원본 읽기는 남으며 문서 쓰기/집계 마이그레이션은 없다. 실제 도장 평가 기준(기록의 서로 다른 날짜 수·문서 수·소수1자리 평균)은 유지하고 자율운동을 합치지 않는다.
- 메인 랭킹과 훈련일지는 `public/training-log/js/monthlySummary.js`를 공유한다. 토큰/응답 대기20초 제한, 계정 전환 보호, 실패 재시도를 제공한다. 도장은 전체 기록·전체 고정메모를 내려받지 않으며 메모는 펼친 학생1문서만 읽고30초 재사용한다. 집계 실패 중 확정은 차단한다.
- Netlify는 main 푸시로 배포되지 않는다. analytics 단일 `.cjs` 번들을 별도 배포하며 기존 auth/sheets/calendar/push/sms와 정적 파일을 보존한다. 자격증명 포함 번들·ZIP은 Git 밖에만 보관한다. main/stamp/monthlySummary import와 preload 버전은 `20261014-analytics`로 맞춘다.
- 운영9월1,259문서/10월548문서의 기존 랭킹·도장 통계와 새 집계가 모두 일치했다. 직렬화 JSON 기준894KB→4.7KB/357KB→4.0KB이며 실제 모바일 전송시간 실측치는 아니다. 검증·배포 근거와 한계는 `docs/performance-followup-2026-10-14.md`.


### 코치 수업 전 재등록 팝업·푸시 (2026-10-16)

- 사용자 승인으로 각 평일 수업 시작 30분 전~시작 직전과 종료 10분 전~종료 직전의 두 구간에 코치에게 마지막 수업/종료 후 미재등록 대상을 교시별로 묶어 표시한다. 늦게 앱을 열어도 해당 구간이면 표시하며, 이미 다음 등록이 있는 사람·휴일/휴강·홀딩/결석·다른 교시로 보강 이동한 사람은 제외한다. 같은 날 여러 수업이 있으면 실제 마지막 교시에 마지막 수업을 안내한다.
- `public/shared/coachRenewalReminder.js`가 한국시간 경계·코치별/날짜별/교시별 표시 이력·조회 조정을 공유한다. 후속 사용자 결정으로 `CoachRenewalReminder`는 코치 `오늘` 페이지에만 마운트한다. 시간표·게시판·훈련일지에서는 팝업이나 팝업용 명단 조회를 실행하지 않는다. 오늘에서 다른 메뉴로 이동하면 열린 팝업·시계·조회/인증 리스너를 정리하며, 표시 전 다른 메뉴에 있었다면 각 안내 구간에 오늘로 들어올 때 안내한다. 훈련일지는 푸시 클릭 시 오늘로 돌아가는 코치 인증 리스너만 유지한다. 다른 입력 모달이 열려 있으면 대기하고 각 단계의 끝(수업 시작/종료 시각)에 팝업을 닫는다. 닫기/ESC/할 일 보기는 재등록이나 결제를 완료 처리하지 않는다.
- `coach-renewal`은 코치 ID 토큰을 확인한 GET 전용 Netlify API이며, Sheets B:O(오래된 정지행 B:H)와 Firestore 운영 자료를 읽어 `{date,lessons:[{period,startMinute,lastNames,delayedNames}]}`를 반환한다. 실패를 빈 명단으로 바꾸지 않고 `private,no-store`로 응답한다. 서버 완료 캐시는 60초, `refresh=1`은 진행 요청 뒤 새 조회를 공유한다. 브라우저는 오늘 진입·시작 30분 전/종료 10분 전 경계·60초 이상 경과한 화면 복귀·등록 변경 때 확인한다. 종료 전 단계에서 최신 명단을 다시 확인해 중간에 재등록한 사람을 제외한다.
- `coach-renewal-reminder` 예약함수는 같은 정본 판정으로 코치 `users.isCoach` 계정의 유효한 기기 토큰에만 푸시를 보낸다. UTC cron `*/10 0,2,8,10,12 * * 1-5`이며 실제 30분 전 구간 밖에서는 운영 자료를 읽지 않는다. `coachRenewalDeliveries`에 날짜/교시/기기토큰 해시별 영수증을 Admin으로 선점해 반복 발송을 막는다. 수신자 이름/토큰 원문/수강생 이름은 영수증·로그에 남기지 않는다. `expiresAt`은 보존기한 표기이며 TTL 자동삭제 설정을 가정하지 않는다.
- 10/17 사용자 후속으로 종료 10분 전 팝업을 추가했다. 오늘 페이지의 팝업 이력은 같은 코치의 브라우저 localStorage에 날짜·교시·단계 ID만 보관해 단계마다 한 번씩 표시하고 오늘 메뉴 재진입·새로고침에 중복하지 않는다. 기존 시작 전 ID는 유지하며 종료 전 ID에 `:ending`을 붙여 시작 전 팝업을 닫았어도 다시 안내한다. 공용 `getDueCoachReminders`의 기본값은 시작 전만이며 오늘 controller만 종료 전도 활성화하므로 기존 서버 예약 푸시는 시작 전만 유지한다. 저장소 차단 시 현재 문서 메모리로 중복을 막는다. 여러 기기 사이 팝업 이력은 공유하지 않는다. 푸시를 누르면 기존 열린 메인/훈련일지에서 코치 오늘 할 일로 이동한다. 코치 기기의 기존 알림 켜기·FCM 토큰이 필요하다.
- Netlify는 main 푸시로 배포되지 않는다. `scripts/prepare-coach-renewal.mjs`로 비밀 번들을 Git 밖에 준비하고, 기존 정적파일/함수 digest를 보존한 별도 배포에 새 GET/예약함수 2개와 예약 메타데이터를 포함해야 한다. 실제 발송·운영 쓰기를 테스트로 실행하지 않는다. 상세 구현·검증·배포 기록: `docs/coach-renewal-reminder-2026-10-16.md`.

### 훈련일지 운동 타이머·세트 카운터 (2026-12-22 사용자 요청)

- 수강생 훈련일지 입력칸 아래·`기록 저장` 위에 `세트 사이 휴식` 선택(1분~5분/직접 입력, 종목별 마지막 값 기억)과 `타이머로 운동 시작`. 오늘 날짜에서만 보인다. 전체 화면에서 `N세트 완료` → 휴식 시작 → 종료 알림(소리·안드로이드 진동·화면) → 다음 세트, 끝은 사용자가 `운동 끝내기 · N세트 저장`으로 정한다. `±15초`·건너뛰기·`방금 세트 취소`·세트별 실제 값 수정·`기록 없이 끝내기`·접기(하단 줄).
- `modules/workout-timer-logic.js`(순수, 테스트 있음) + `modules/workout-timer.js`(화면). 카드·전체 화면은 이 모듈이 직접 DOM에 붙이며 `ui.js`는 바꾸지 않았다. 진행 상태는 기기 localStorage `workoutTimer_v1_{이름}`(휴식은 끝나는 시각 `restEndAt`)이라 새로고침·앱 재실행 뒤 이어서 한다. 휴식 시간 기억은 `workoutTimerRest_v1_{이름}`.
- **저장 로직을 따로 만들지 말 것** — 끝나면 기존 입력칸에 세트를 채우고 `addRecord()`를 그대로 부른다(PR·XP·오프라인·초안 복구 공유). 저장 성공은 `completeStudentRecord`가 부르는 `finishWorkoutTimer`로만 판정하며, 실패하면 타이머 세션이 남아 다시 저장할 수 있다.
- 진행 중인 종목이 입력칸에 열려 있으면 세트 입력칸과 `기록 저장`을 숨긴다(안 한 세트까지 저장 방지). 다른 종목 기록은 그대로 가능. 중간의 빈 세트는 시작할 때 앞 세트 값으로 채우고 뒤쪽 빈 세트는 버린다(`fillBlankSets`·`trimBlankTail`).
- 전체 화면 버튼은 한 번만 만들고 글자만 바꾼다 — 다시 그리면 입력칸 포커스가 빠질 때 탭이 사라진다. 단계가 바뀐 직후 0.7초 탭은 무시한다(더블탭으로 휴식이 건너뛰어지는 것 방지).
- 한계: 웹앱이라 화면을 끄거나 훈련일지를 벗어나면 알림이 울리지 않을 수 있다(Wake Lock으로 화면 켜짐 유지, 15분 방치 시 해제). 1차 제외: 슈퍼세트, 버티기 시간 재기, 화면 꺼짐 푸시, 실제 휴식 시간 기록.
- 캐시 `20261222-workout-timer`(student-workspace), `20261222-workout-timer-15`(workout-timer-sounds), `20261223-timer-memo-2`(workout-timer/main/style), `20261223-timer-unit-2`(workout-timer-logic). 새 Tailwind 클래스 없음.
- 알림음(2026-12-22 사용자 실기기 제보: 작고 무음 모드에서 안 남): 2.4kHz 사각파 '삐비비빅' 3번 약 3초(`scheduleAlarm`, 진폭 0.6 — 0.9로 올렸다가 같은 날 사용자 요청으로 낮춤), 버튼을 누르면 멈춘다. 듣던 음악이 멈출 수 있어 `무음 모드에서도 울리기` 체크(기본 켬, 기기별 `workoutTimerSilentRing_v1`)를 지원 기기에만 보인다. 무음 모드·음악 재생 중 동작은 실기기 재확인 대기.
- 알림음 7종(2026-12-22 사용자 결정): 삐비비빅(기본)·우드블록·엘라라·타이탄·마림바·물방울·맑은 종(엘라라·타이탄은 AOSP 음원, 나머지는 직접 합성, `sounds/NOTICE.txt`·라이선스 파일을 지우지 말 것). 딩동·경기 버저·도미솔도·호루라기는 듣기 싫다고 해 뺐고, 골라 둔 사람은 삐비비빅으로 돌아간다. 음원은 `public/training-log/sounds/*.m4a`, 목록은 `modules/workout-timer-sounds.js`의 `ALARM_SOUNDS`(3.5초 이내, 파일 추가 + 한 줄). 시작 카드나 타이머 화면 안의 `알림 소리`에서 고르면 바로 들려주고 기기별 `workoutTimerSound_v1`에 기억한다. 아이폰·갤럭시 기본음은 저작권 때문에 넣지 말 것 — 휴대폰 알림음이 필요하면 AOSP(`frameworks/base/data/sounds`, Apache 2.0)를 쓰고 출처를 남긴다.
- **알림음 음질 (2026-12-23, 소리를 키우면 깨진다는 제보)**: 크기를 맞추려고 파형을 눌러 키운 것(tanh)이 원인이라 7개 음원을 원본에서 다시 만들었다(찌그러짐 8~43% → 약 0~3%, 최대 -3dB, AAC 192kbps, 삐비비빅은 사각파 → 사인파+약한 배음). 새 소리를 넣거나 크기를 바꿀 때 **파형을 자르거나 tanh로 키우지 말고** 최대 -2dB 이하를 지킬 것. 그만큼 같은 볼륨에서 예전보다 작게 들린다.
- **세트 수는 완료한 만큼 (2026-12-22 사용자 결정)**: 6세트로 적어도 5세트만 하는 경우가 있어 총 세트 수로 끝내지 않는다(목표 표시는 아래 항목). 1세트만 입력해도 시작되고, 입력해 둔 세트(`planned`)를 다 하면 직전 세트를 복사해 계속 이어진다(강도를 고치면 복사된 다음 세트도 따라감). 저장은 완료한 세트만. 타이머를 안 쓰는 사람을 위해 **입력칸의 세트 수 선택은 삭제하지 말 것**(사용자 요청).
- **나갔다 들어와도 이어하기 (2026-12-22 사용자 요청)**: 진행 상태는 기기 localStorage에 있어 새로고침·앱 종료 뒤 훈련일지를 열면 이어진다. 앱을 새로 켜면 첫 화면이 내 수업이라, 수강생 메인 앱 맨 위에 `WorkoutTimerResume` 카드(`○○ N세트 완료 · 휴식 1:20` / `이어서 하기`)를 띄운다 — `src/utils/workoutTimerResume.js`가 훈련일지의 `workout-timer-logic.js`를 그대로 가져다 쓰므로 세션 키·모양을 바꾸면 같이 고칠 것. 타이머를 펼칠 때 `history.pushState`를 넣어 뒤로가기는 나가지 않고 접히기만 한다. 다시 들어오면 브라우저가 소리를 막으므로 `화면을 누르면 소리가 켜져요`를 보이고 첫 터치에 연다. 훈련일지 밖에서는 알림이 울리지 않는다.
- **알림음은 `<audio>`로 재생 (2026-12-22, 아이폰 듀오에서 소리가 안 난다는 제보)**: 예전엔 Web Audio(`AudioContext`)를 휴식 내내 열어 두고 울리기 직전에 `audioSession.type`을 바꿨다. iOS가 화면 전환·전화·다른 앱 소리로 이를 끊으면 울릴 때 소리가 안 날 수 있어, `loadAlarm`이 음원 파일을 미리 받아 두고(blob) `<audio>` 하나로 재생한다 — **Web Audio 실시간 재생으로 되돌리지 말 것.** 사용자가 누른 순간 음소거로 한 번 재생해 두어야(`unlockSound`) 나중에 스스로 울릴 수 있다. 무음 모드 울리기를 끄면 `audioSession.type='ambient'`. 검증은 macOS WebKit(WKWebView, 사용자 동작 필수 설정)까지이고, 제보 기기의 실제 원인과 실기기 결과는 미확인.
- **지난 세트로 돌아가 수정 (2026-12-22 사용자 요청)**: 위쪽 점을 세트 번호가 든 동그라미 버튼으로 바꿔(한 줄에 많이 들어가게 숫자만, 같은 날 사용자 결정), 누르면 아래 수정칸이 그 세트로 바뀐다(`picked`, 화면 상태라 저장하지 않음). 휴식·완료 세트 수는 그대로 흐르고 그 세트 값만 바뀐다. 같은 버튼을 다시 누르거나 `수정 마치기`, 세트 완료·취소 때 원래 수정칸으로 돌아온다. 휴식이 끝나도 고치던 세트는 유지한다. 세트 버튼은 다시 만들지 말고 고쳐 쓸 것(입력칸에서 벗어나며 누른 탭이 사라진다).
- **목표 세트 (같은 날 사용자 요청)**: 시작할 때 2세트 이상 채워져 있으면(지난 값 채우기 등, `planned`) 그 수가 목표다(`goalOf`). 위쪽 동그라미를 목표 수만큼 흰색으로 두고 완료하면 파란색, 목표를 넘기면 오른쪽에 노란색(`setDots`: done/now/todo/over). 1세트만 적었으면 목표 없이 하나씩 늘어난다. 목표를 채워도 자동으로 끝내지 않으며 저장은 항상 완료한 세트만.
- **간헐적 무음 보완 (같은 날, 아이폰 듀오 재제보)**: `beep`은 재생 뒤 0.9초에 실제로 진행 중인지 보고 아니면 최대 4번 다시 튼다(미리 받은 음원 ↔ 파일 주소 번갈아). 음원을 못 받았으면 파일 주소로 바로 튼다. 화면을 벗어났다 오면 다음 터치 때 조용히 다시 연다(`stale`). 화면 켜짐 유지가 거부되면 `화면이 꺼지지 않게 해주세요`, 3초 넘게 늦게 울렸으면 이유를 보인다. 제보 기기의 원인은 미확정이며, 휴식 중 화면이 꺼지거나 다른 앱을 보면 여전히 울리지 않는다.
- **타이머 안 휴식 시간 수정 (같은 날 사용자 요청)**: 타이머 화면의 `휴식 시간`(시작 카드와 같은 선택지·직접 입력)을 바꾸면 이후 휴식과 종목별 기억값이 바뀌고, 쉬는 중이면 지금 휴식도 차이만큼 바뀐다(`changeRest`). `±15초`는 이번 휴식만 바꾼다.
- **타이머 안에서 강도 단위 수정 (2026-12-23, 수강생50님 제보)**: 수정칸에 단위 선택이 없어 맨몸으로 시작한 타이머는 kg로 바꿀 수 없었다(이름이 비슷한 다른 종목의 옛 맨몸 기록으로 시작한 사례). 이제 `kg/높이/맨몸/자율`을 고를 수 있고(`changeIntensityUnit`), 아직 안 한 뒤쪽 세트 중 강도가 같던 것도 함께 바뀐다. 값은 입력을 마친 뒤 `fillFollowing`이 뒤 세트에 채우며(글자마다 채우면 `0`만 퍼진다), 강도가 비면 세트 완료·저장을 막고 그 칸으로 데려간다. 단위 목록은 `sets.js` 입력칸과 같게 유지할 것.
- **타이머 초기화 (2026-12-23 사용자 요청)**: 세트를 시작하면서 `N세트 완료`를 눌러 휴식이 먼저 도는 사람이 많아, 작은 `방금 세트 취소`를 휴식 시계 바로 아래의 `↺ 타이머 초기화 · N세트 다시 하기` 버튼으로 바꿨다(동작은 기존 `undoSet`: 휴식을 멈추고 그 세트만 완료 취소, 앞 세트·입력값 유지). 초기화 버튼은 휴식 중에만 크게 보이고 세트 차례에는 작은 `N세트 완료 취소`로 남으며, 연속 탭으로 앞 세트까지 취소되지 않게 0.7초 막는다. 휴식 전 세트 화면에는 `세트를 끝낸 뒤 완료를 누르면 휴식이 시작돼요` 안내를 보인다.
- **타이머 안 메모 한 줄 (2026-12-23 사용자 요청)**: 완료한 세트가 1개 이상이면 수정칸 아래에 `메모 한 줄 추가`가 보인다. 저장은 훈련일지 `내 운동 메모`와 같은 `addMemoItem`(records.js)을 그대로 부른다(별도 저장 형식 없음, 세트 번호는 붙이지 않음). 적기만 하고 추가를 안 누른 글은 `운동 끝내기`로 저장할 때 함께 추가되고, `기록 없이 끝내기`면 버린다. 사진은 훈련일지 메모 카드에서만. 추가하면 `✓ 메모가 추가됐어요`가 2.5초 뜬다. 맨 위 `메모 보기 N`(세트 시작 전에도 보임)은 그 종목의 코치 체크리스트와 내 메모를 아래에서 올라오는 창에 읽기 전용으로 보여준다 — 기록 카드의 `memoListHTML`·`coachChecklistListHTML`을 같은 URL로 재사용하므로 ui.js 버전을 바꾸면 workout-timer.js의 import도 같이 바꿀 것.

### 훈련일지 첫 세트만 불러오기 (2026-12-24 사용자 요청)

- `지난 같은 운동` 줄의 버튼을 `첫 세트만 채우기`(`fillStudentPreviousFirstSet`)·`전체 채우기`(기존 `지난 값 채우기`, `fillStudentPreviousValues`) 두 개로 나눴다. 첫 세트만 고르면 선택한 지난 날짜의 1세트만 남아 이후 세트는 직접 추가하거나 타이머로 이어 간다(1세트라 타이머 목표 세트 없음). 이미 입력한 값이 있으면 두 버튼 모두 바꾸기 전에 확인을 받는다.
- 캐시 `20261224-first-set`(student-workspace/main/style). 새 Tailwind 클래스 없음. 회귀: `student-record-performance.test.js`.

### 내 정보 누적 운동일 (2026-12-28 사용자 요청)

- 내 정보 `출석 통계` 맨 위(일시정지 중에도 표시)에 `누적 운동일 N일`을 보인다(처음 이름은 `누적 출석`이었으나, 수업이 없는 날 쓴 일지도 세므로 같은 날 사용자가 이 이름을 골랐다). 기준은 티어의 활동일과 같다: **훈련일지를 쓴 날 ∪ 자율운동 출석, 하루 1일**. 일지를 안 쓴 수업은 빠지며 화면에도 그렇게 적는다. 바로 아래 기존 `출석`은 이번 등록의 시간표로 계산한 값이라 두 숫자의 기준이 다르다.
- 누적 횟수와 헷갈린다는 사용자 의견으로 아래 네 칸은 `이번 수강권 (시작일 ~ 종료일)` 소제목으로 묶고 `총 수업`은 `등록한 수업`으로 바꿨다(같은 날). 이 칸은 현재 + 미리 등록한 수강의 전체 횟수다.
- 시간표로 지난 수업까지 세지 말 것 — 등록이 끝나면 시트 D열이 지워지고 2025년은 월 시트가 일부만 있어 복원할 수 없다.
- `workoutDaysService.getWorkoutDaysTotal`(조회·판정 정본 `public/shared/workoutDays.js`, 훈련일지와 공유)은 Firestore REST `runQuery`의 `select`로 날짜 칸만 읽는다(웹 SDK로 전체 기록을 받으면 수 MB). 전체 조회는 기기마다 30일에 한 번(`attendanceDays_v1_{이름}`), 그 사이엔 최근 35일만. 실패하면 0일이 아니라 `다시 불러오기`를 보인다. 회귀: `workoutDaysService.test.js`.
- **10일마다 축하 팝업 (2026-12-28 사용자 요청)**: 10일 단위는 작은 축하, 50일 단위는 색종이가 있는 특별 축하. 훈련일지는 그 날 첫 기록이 서버에 저장된 뒤 `records.js` `checkWorkoutDays`가 판정해 신기록·학년 축하와 같은 차례(`celebrationQueue`)로 띄운다. 자율운동 출석 등 훈련일지 밖에서 채운 횟수는 내 수업 첫 화면의 `WorkoutDaysCelebration`이 띄운다(계약서·성장 팝업이 먼저, 축하할 것이 없으면 기기당 3시간에 한 번만 조회).
  - 확인한 횟수는 본인 `users/{이름}.workoutDaysSeen`(숫자, 낮추지 않음)이라 기기를 바꾸거나 기록을 지웠다 다시 써도 같은 횟수를 또 축하하지 않는다. 필드가 없는 사람은 방금 더해진 날을 뺀 횟수를 기준으로 잡아 **이미 지난 횟수는 축하하지 않는다**. 규칙 변경 없음. 코치의 수강생 화면 보기(빙의)에서는 띄우지도 저장하지도 않는다.
  - 캐시 `20261228-workout-days`(records/auth/main/style, shared/workoutDays). 회귀: `workoutDaysService.test.js`·`records-growth.test.js`.

### 저장된 세트 묶어서 표시 (2026-12-30 사용자 요청)

- 훈련일지의 저장된 기록 카드는 `1세트: 10kg × 10회`를 줄마다 쓰지 않고 **이어서 한 같은 세트를 묶어** `10kg 10회 3세트`로 보인다. 한 세트만 했으면 `1세트`, 떨어져 있는 같은 세트(10→8→10kg)는 실제 순서가 보이게 따로 둔다. 강도·단위·횟수·초가 모두 같을 때만 묶는다.
- 표시만 바꾼다 — 저장 데이터·입력칸·수정 창·타이머는 세트마다 그대로다. 수강생 기록 내역과 코치 화면 두 곳(수업별 카드·전체 기록)이 `modules/saved-sets.js`의 `savedSetsHTML`을 함께 쓰므로 화면마다 따로 그리지 말 것. 회귀 `saved-sets.test.js`.
- **자세히 보기 (같은 날 사용자 요청)**: 묶인 세트가 있는 운동 카드마다 작은 `자세히 보기` 버튼을 두고, 누르면 예전처럼 `1세트: 10kg × 10회`가 한 줄씩 보이며 `접기`로 돌아온다. 묶인 세트가 없으면 버튼이 없다. 펼친 상태는 저장하지 않아 목록이 다시 그려지면 접힌다. 캐시 `20261230-set-detail`(records/auth/coach/main/saved-sets).
