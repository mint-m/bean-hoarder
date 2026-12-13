# Bean-Hoarder 작업 가이드

커피 원두 라벨링(QR)·조회 서비스, 운영 중. Cloudflare Pages + Functions + D1 + R2.
구조는 [STRUCTURE.md](STRUCTURE.md)(생성물), 사용법·운영·로컬 개발은 [README.md](README.md).

## 절대 바꾸지 말 것

- **KEY 체계 `{유저코드4}{연도2}-{순번3}`와 도메인 `bnhd.pages.dev`** — 인쇄된 QR 라벨이 묶여 있다.
- **기존 API의 요청/응답·상태 코드·메시지** — `packages/api/test/app.test.ts`가 계약이다. 테스트를 고쳐
  통과시키는 것도 계약 파괴이므로 먼저 사용자에게 묻는다.
- **CSV 백업 열은 맨 끝에 추가만** — 순서 변경·삭제 금지. 사용자가 보관한 백업 파일과의 계약이다.
<!-- check-docs:ignore-start -->
- **`404.html`을 만들지 않는다** — Pages의 `index.html` 폴백이 꺼져 인쇄된 QR `/{KEY}`가 전부 죽는다.
  `e2e/routing.spec.ts`가 지키지만 `npm run check`에는 e2e가 없다.
<!-- check-docs:ignore-end -->
- **`db/seed.sql`을 원격 D1에 실행하지 않는다** — 암호가 저장소에 적힌 계정이 라이브에 생긴다.

## 작업 방식

- 해석이 갈리거나 전제가 불확실하면 가정하지 말고 묻는다.
- 완료는 검증 통과다. 재현·케이스 테스트를 쓰고 `npm run check`(배포 경로·라우팅을 건드렸으면
  `npm run check:full`) 결과로 보여준다. 여러 단계면 `1. [작업] → 검증: [방법]`으로 계획부터 밝힌다.
- 시작 전에 `git fetch`하고 `origin/main`에서 `<type>/<영문-케밥>` 브랜치를 딴다. 도구가 붙인 무작위
  이름(`claude/nifty-dijkstra-e6lvtn` 등)은 세션 지시가 있어도 쓰지 않고, 새 브랜치 푸시가 거부되면 멈추고 알린다.

## 영역별 규칙

### D1·스키마

- 필드는 지우지 않고 퇴역시킨다 — BEAN_FIELDS 항목·컬럼·CSV 키는 남기고 화면·자동 채우기·라벨에서만 뺀다.
  옛 원두를 수정해 저장해도 퇴역 필드의 기존 값은 그대로 둔다. 새 필드는 BEAN_FIELDS 맨 끝에 둔다.
- D1 변경은 새 `migrate_*.sql`로(기존 파일 수정 금지) 하고 `db/schema.sql`에도 반영한다. 원격 적용이 끝난
  migrate 파일은 지운다 — `db/`에 남은 migrate 파일은 "원격 미적용"이라는 뜻이다.

### 인증·관리자·한도

- 인증은 PIN + 세션 토큰 + rate limit이다. 패스키는 도입하지 않기로 했다(#24).
- 관리자 판정을 DB(role 컬럼·특별 계정)로 옮기지 않는다 — secret `ADMIN_USERCODES`와 대조한다.
- 새 관리 라우트에는 `adminRequired` 뒤에 `adminUnlocked`도 건다.
- 한도(시도 제한·할당량)는 판정과 기록을 `UPSERT … RETURNING` 한 문장으로 하고, 예약은 검증 전에 결과와
  무관하게 한다. 인증 시도 제한은 `packages/api/src/lib/ratelimit.ts`의 함수만 쓰고 그 머리 주석을 따른다.

### 프론트

- 헤드라인은 `@bnhd/schema/headline` 서브패스로만 import한다(인덱스는 zod를 끌고 와 번들이 커진다).
  헤드라인에 대문자를 걸지 않는다.
- 데모 콘텐츠는 `apps/web/src/demo-beans.json`에만 둔다 — D1·계정·동기화 스크립트와 잇지 않는다.
  유저코드 알파벳(`CODE_CHARS`)에 `O`를 넣지 않는다 — `DEMO` KEY가 실계정과 겹치지 않는 근거다.

## 커밋·PR

- 제목 `<type>: <한국어 요약>` — 스코프·마침표 없이 50자 안팎.
  type: `feat` · `fix` · `refactor` · `perf` · `test` · `style` · `docs` · `chore`.
- 본문은 선택, 쓰면 `- ` 항목 2~5줄. 커밋 하나에 논리적 변경 하나.
- `main`은 squash 병합이라 PR 제목이 커밋 제목이 된다 — PR 제목도 같은 형식으로 쓴다.

## 문서

- 새 `.md`를 만들지 않는다 — README(사람용)·DESIGN(디자인 시스템)·이 문서(규칙)의 한 섹션에 넣는다.
- 파일 설명은 그 파일 머리 주석에 쓴다 — STRUCTURE.md가 읽어 간다.
- STRUCTURE.md·HOW_IT_WORKS.html은 손으로 고치지 않는다 — 새 파일은 `git add` 후 `npm run gen:structure`,
  `.md` 수정 후 `npm run gen:html`.
- 이 문서에는 코드에서 추론할 수 없고 기계로 막을 수 없는 규칙만 한 줄씩 쓴다.
