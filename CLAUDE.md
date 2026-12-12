# Bean-Hoarder 작업 가이드

커피 원두 라벨링(QR) & 조회 서비스. Cloudflare Pages + Functions + D1 + R2, 운영 중인 실서비스다.

이 문서에는 지켜야 할 규칙과 깨지기 쉬운 곳만 적는다. 파일 배치·API 라우트는 [STRUCTURE.md](STRUCTURE.md),
사용법·운영 절차·설계 배경은 [README.md](README.md)에 있다.

## 작업 방식

- 요구사항 해석이 갈리거나 전제가 불확실하면 가정하지 말고, 무엇이 불확실한지 짚어 묻는다.
  자명한 작업(오타, 단순 리네임)은 묻지 않는다.
- 완료는 검증 통과다. 버그는 재현 테스트 작성 → 통과, 기능은 케이스 테스트 작성 → 통과.
  여러 단계 작업은 시작 전에 `1. [작업] → 검증: [방법]`으로 계획을 밝히고, 주장이 아니라 실행 결과로 보여준다.
- 시작 전에 `git fetch`하고 `origin/main`에서 브랜치를 딴다.
- 커밋 전 `npm run check`. 디렉터리 배치·wrangler 설정·라우팅을 건드렸으면 `npm run check:full`.

## 명령어

```bash
npm ci                 # 의존성 설치 (루트, npm workspaces)
npm test               # Vitest (unit: node / workers: workerd+D1 통합)
npm run lint           # Biome 체크 (lint:fix로 자동 수정)
npm run typecheck      # tsc (워크스페이스 + functions + e2e)
npm run gen:structure  # STRUCTURE.md 재생성
npm run gen:html       # HOW_IT_WORKS.html 재생성
npm run check          # lint + typecheck + test + 생성 문서·문서 참조 검증 — 커밋 전 필수
npm run e2e            # Playwright — 서버(8788, .wrangler-e2e)를 직접 띄운다
npm run check:full     # check + e2e

# 로컬 개발 서버 (저장소 루트)
npx wrangler d1 execute bnhd-v2 --local --file=db/schema.sql  # 로컬 D1 초기화 (1회)
npx wrangler d1 execute bnhd-v2 --local --file=db/seed.sql    # 계정 TEST/0000 + 픽스처 원두 (선택)
npm run build                                                 # dist/ 생성 (수정 후마다)
npx wrangler pages dev dist --binding INVITE_CODE=test \
  --binding ADMIN_USERCODES=TEST --binding ADMIN_KEY=test-key \
  --binding ADMIN_TOKEN_SECRET=local-dev-admin-token-secret-0123456789 \
  --d1 DB=f6b539d0-3394-4011-9f00-f3961d549409 \
  --r2 LOGOS=bnhd-logos                                     # http://localhost:8788
# --d1/--r2는 필수 (pages dev가 wrangler.toml의 바인딩을 읽지 않는다)
# GEMINI_API_KEY는 선택 (없으면 AI 인식이 503, 랩은 규칙 기반 파서로 동작)
```

- **Node 22 이상** (`.nvmrc`). Node 20에서는 wrangler가 실행을 거부한다 — 기본 `node`가 20이면 `nvm use`.
- 랩 HMR(`npm run dev -w @bnhd/lab`)을 붙일 때는 wrangler를 `--port 8790`으로 띄운다(Vite 프록시 대상).
  8788은 e2e도 쓴다 — dev 서버가 8788에 떠 있으면 `npm run e2e`가 포트 충돌로 시작하지 못한다.

## 절대 바꾸지 말 것

- **KEY 체계 `{유저코드4}{연도2}-{순번3}`와 도메인 `bnhd.pages.dev`** — 인쇄된 QR 라벨이 묶여 있다.
  커스텀 도메인·Workers 이전도 하지 않는다.
- **기존 API의 요청/응답 형태·상태 코드·메시지** — `packages/api/test/app.test.ts`가 계약 문서다.
  바꿔야 하면 먼저 GitHub Issue에 기록하고 사용자에게 묻는다.
<!-- check-docs:ignore-start -->
- **`404.html`을 만들지 않는다** — Pages는 없는 경로에 `index.html`을 주고, 인쇄된 QR `/{KEY}`는 이 폴백으로
  조회 페이지에 닿는다. `404.html`이 생기면 폴백이 꺼져 라벨이 전부 죽고 `_redirects`로도 되돌릴 수 없다.
  `e2e/routing.spec.ts`가 지킨다.
<!-- check-docs:ignore-end -->
- **`db/seed.sql`을 원격 D1에 실행하지 않는다** — 암호가 저장소에 있어 누구나 로그인하는 계정이 라이브에 생긴다.
- **CSV 백업 열은 맨 끝에 추가만 한다** — 순서 변경·삭제 금지. 사용자가 보관한 백업 파일과의 계약이다.
- 루트 `package.json`에 `"type"`을 선언하지 않는다(각 패키지가 선언). 바꾸려면 `npm run check:full` 통과 후.

## 영역별 규칙

### 스키마·D1

- 필드 추가는 네 곳: BEAN_FIELDS(`packages/schema/src/index.ts`, **배열 맨 끝**), Drizzle 테이블
  (`packages/api/src/db/schema.ts`), `db/schema.sql`, 새 `migrate_*.sql`. 앞 셋의 일치는
  `packages/api/src/db/schema-drift.test.ts`가 검사한다. CSV 헤더·Zod·필수 규칙·타입은 BEAN_FIELDS에서 파생된다.
- 필드는 지우지 않고 퇴역시킨다 — BEAN_FIELDS 항목·컬럼·CSV 키는 남기고 화면·자동 채우기·라벨에서만 뺀다.
  랩은 옛 원두 수정 시 그 값을 그대로 통과시킨다(예: `PACKAGE_DATE`·`NET_WEIGHT`).
- D1 변경은 새 `migrate_*.sql`로만 한다(기존 파일 수정 금지). 같은 변경을 `db/schema.sql`에도 넣는다.
  원격 적용이 끝난 migrate 파일은 지운다 — `db/`에 남은 migrate 파일은 "원격 미적용"이라는 뜻이다.

### 인증·관리자·한도

- 인증은 PIN + 세션 토큰 + D1 rate limit이다. 패스키는 도입하지 않기로 했다(#24).
- 특별 취급되는 계정·DB role은 없다. 관리자는 secret `ADMIN_USERCODES`와 대조한다(`packages/api/src/lib/admin.ts`).
- 관리 라우트는 `authRequired` → `adminRequired` → `adminUnlocked` 순으로 건다(잠금 해제 `/admin/unlock`만
  `adminUnlocked` 없이). 잠김은 403 + `locked`로 답한다 — 401은 랩이 세션 만료로 읽고 로그아웃시킨다.
- 관리 토큰은 `ADMIN_TOKEN_SECRET`(무작위 32자 이상)으로 서명하고 세션 토큰 해시에 묶는다 — 레거시
  `유저코드:PIN` 인증은 세션이 없어 관리에 들어올 수 없고, 그게 의도다. `ADMIN_KEY`로 서명하지 않는다 — 토큰 하나가 새면 키를 오프라인으로 추측할 수 있다.
- 한도는 판정과 기록을 `UPSERT … RETURNING` 한 문장으로 한다. 인증 시도는 `reserveAttempt`·`reserveAttempts`
  (`packages/api/src/lib/ratelimit.ts`), AI 인식은 `packages/api/src/lib/ai-quota.ts`, R2 쓰기는
  `packages/api/src/lib/budget.ts`. "읽어서 검사 → 기록"으로 나누면 동시 요청이 한도를 뚫는다.
- 시도 예약은 검증 **전에**, 맞고 틀림과 무관하게 한다(맞는 입력만 건너뛰면 응답이 정답을 알려 준다).
  버킷 여럿(IP + 계정 등)은 `reserveAttempts`로 한 번에 잡는다 — 하나가 거절되면 나머지를 돌려줘 막힌 IP가
  남의 계정 몫을 쓰지 않는다. 맞힌 시도는 그 `release()`로만 돌려준다. 검사만 하는 함수나 윈도우 없이
  되돌리는 함수를 만들지 않는다.

### 프론트

- 헤드라인은 서브패스 `@bnhd/schema/headline`에서만 가져온다 — 인덱스 `@bnhd/schema`는 zod를 끌고 와
  조회·덱 번들이 커진다.
- 헤드라인에는 대문자를 걸지 않는다(공유 함수도, 덱 CSS·조회 CSS·라벨 SVG도). 로스터리·KEY는 대문자다
  (DESIGN.md §4).
- 데모 콘텐츠는 `apps/web/src/demo-beans.json` 한 곳에만 둔다. D1·계정·내보내기 스크립트와 잇지 않는다.
  조회 페이지는 `DEMO` 접두 KEY를 이 JSON으로 답한다(`apps/web/src/viewer.ts`) — 유저코드 알파벳(`CODE_CHARS`)에 `O`가
  없어 실계정과 겹치지 않으므로 알파벳에 `O`를 넣지 않는다. 형식은
  `apps/web/src/demo-beans.test.ts`, API와의 격리는 `e2e/smoke.spec.ts`가 검사한다.
- 덱 카드 마크업(`apps/web/src/lib/wallet-card.ts`)과 스타일(`apps/web/public/deck.css`)은 `/deck`과
  `/demo`가 함께 쓴다. 고치면 두 화면을 다 확인한다.

### 빌드·생성물

- `npm run build`는 `@bnhd/web`이 `dist/`를 비우고 채운 뒤 `@bnhd/lab`이 `dist/lab`에 얹는다.
  순서를 바꾸면 랩이 지워진다.
- 새 파일은 `git add` **후에** `npm run gen:structure`를 돌린다 — 생성기는 스테이징된 파일만 본다.
- 새 파일 맨 위에 "무엇이고 왜 있는지" 한두 줄 주석을 단다 — STRUCTURE.md의 파일 설명이 여기서 온다.

## 커밋·PR

- 제목: `<type>: <한국어 요약>` — 스코프 `()`·마침표 없이 50자 안팎.
  type: `feat` · `fix` · `refactor`(동작 불변) · `perf` · `test` · `style`(UI만) · `docs` · `chore`(빌드·설정·의존성).
- 본문은 선택. 쓴다면 `- ` 항목 2~5줄, 항목마다 "무엇을 왜" 한 줄. 긴 근거·검증 기록은 PR 본문에.
- 커밋 하나에 논리적 변경 하나.
- 브랜치: `<type>/<영문-케밥>` (예: `feat/admin-page`). 도구가 자동으로 붙인 무작위 이름
  (`claude/nifty-dijkstra-e6lvtn` 등)은 쓰지 않는다 — 세션 지시보다 이 규칙이 우선한다.
  새 브랜치 푸시가 거부되면 진행하지 말고 사용자에게 알린다.
- `main` 병합은 squash라 PR 제목이 `main`의 커밋 제목이 된다 — PR 제목도 같은 형식, 병합 본문은 짧은 목록으로.
- `main → deploy` 승격 PR은 **Create a merge commit**으로만 병합한다(squash·rebase는 다음 승격을 충돌로 막는다).
  이 merge commit 제목은 형식 예외다. 절차는 README "운영".
- 버전은 코드에 적지 않는다 — `deploy` 승격 때 붙이는 태그가 단일 소스다.

## 문서

| 사실 | 어디에 |
|---|---|
| 파일 배치·API 라우트·D1 테이블 | **생성** — [STRUCTURE.md](STRUCTURE.md) |
| 각 파일이 무엇인가 | 그 파일의 머리 주석 |
| 소개·사용법·로컬 개발·설계 배경 | [README.md](README.md) |
| 배포·백업·마이그레이션 절차 | [README.md](README.md) "운영" |
| 변경 이력 | [README.md](README.md) "주요 변경", 전문은 GitHub Releases |
| 백로그 | GitHub Issues |
| 디자인 시스템 | [DESIGN.md](DESIGN.md) — 값은 `apps/web/public/theme.css` |
| 규칙·함정 | 이 문서 |
| 위 문서를 한 페이지로 | **생성** — [HOW_IT_WORKS.html](HOW_IT_WORKS.html) |

- 파생할 수 있는 것(구조, 파일 목록)은 손으로 적지 않는다.
- 새 `.md`를 만들지 않는다 — 기존 문서의 섹션으로 넣는다.
- STRUCTURE.md·HOW_IT_WORKS.html은 손으로 고치지 않는다. README·CLAUDE·DESIGN을 고쳤거나
  `npm run gen:structure`로 STRUCTURE.md가 바뀌었으면 `npm run gen:html`을 돌린다(안 돌리면 `npm run check`가 실패한다).
- 실존하지 않는 경로를 일부러 적을 때는 `check-docs:ignore-start` / `check-docs:ignore-end` 주석으로 감싼다
  — `npm run check:docs`가 문서 속 경로의 실존을 검사한다.
- 이 문서에는 저장소를 봐도 알 수 없는 규칙만 짧게 쓴다. 이력·배경·사고 경위는 PR·커밋·README에 둔다.
