# Bean-Hoarder

여러 로스터리에서 원두를 사 모으는 **원두 호더**를 위한 라벨링 & 조회 서비스.
원두마다 QR을 붙이고 스캔하면 그 원두의 상세 정보가 뜬다. **원두 데이터에는 소분을 저장하지 않는다 — 원두 하나에 KEY 하나, 소분 용량(`NET`)과 소분일(`PKGD`)은 라벨을 출력할 때만 입력한다.** 서비스가 책임지는 것은 세 가지다 —
**① 최적화된 정보 입력**(상품 페이지 링크를 넣으면 AI가 채우고, 우선순위대로 확인만 하면 된다)
**② 인쇄에 최적화된 QR**(감열 203dpi 도트 격자에 맞춘 크기, 콰이엇존 포함 PNG·SVG)
**③ 유지관리**(수정·삭제·CSV 백업). 라벨 도안까지 원하면 3종(40×20 / 50×30 / 50×60mm)을 만들어 주지만,
쓰는 양식과 프린터가 제각각이라 **선택 기능**으로 둔다.
Cloudflare Pages + Functions + D1 하나로 동작하며 **총 운영 비용 0원**.

| | |
|---|---|
| 조회 (QR 스캔 대상) | **[bnhd.pages.dev](https://bnhd.pages.dev)** — 인증 없음 |
| 랩 (등록·QR 발급) | **[bnhd.pages.dev/lab](https://bnhd.pages.dev/lab)** — 가입/로그인 필요 |
| 덱 (내 원두 카드) | **[bnhd.pages.dev/deck](https://bnhd.pages.dev/deck)** — 로그인 필요 |
| 데모 (로그인 없이 둘러보기) | **[bnhd.pages.dev/demo](https://bnhd.pages.dev/demo)** — 정적 페이지 |
| 문서 한 장 (사람용 — 아래 문서 넷을 렌더한 생성물) | [HOW_IT_WORKS.html](HOW_IT_WORKS.html) |
| 디자인 시스템 · 저장소 구조 · 작업 원칙 | [DESIGN.md](DESIGN.md) · [STRUCTURE.md](STRUCTURE.md) · [CLAUDE.md](CLAUDE.md) |

## 왜 이렇게 만들었나

AI 에이전트와 함께 만든 프로젝트다. 코드를 한 줄씩 읽는 대신, 문제가 생기면 걸러지는 장치와 낡지 않는 문서를 먼저 두었다.

- **검증 게이트** — lint·typecheck·Vitest·Playwright e2e를 통과해야 배포된다(아래 "운영"). 사람이 보는 건 결과물과 AI의 보고, 테스트 결과다.
- **한 곳에서만 갱신(SSOT)** — 저장소 구조는 코드에서 생성([STRUCTURE.md](STRUCTURE.md)), 버전은 태그 하나, 디자인 값은 `theme.css` 하나. 문서 파일을 늘리지 않는다는 원칙은 [CLAUDE.md](CLAUDE.md) "문서 관리 원칙"에 있다. 여러 에이전트·모델이 번갈아 일해도 같은 곳을 보고 같은 곳을 고친다.
- **정석을 덜어내기** — AI가 내놓는 구조는 정석대로라 이 규모에는 과한 경우가 있다. v1 잔재를 걷어내 디렉터리를 평탄화했고, 조회·덱·랩이 한 빌드에서 나오게 바꿨다(아래 "주요 변경").
- **명세가 먼저** — 요구와 기준을 문서로 정리해 지시한다. 화면의 색과 규칙은 [DESIGN.md](DESIGN.md)에 있다.

## 사용 흐름

1. **가입** — 운영자에게 받은 초대코드 + 내가 정한 숫자 4자리 암호 → 유저코드(4자리) 자동 발급 + **복구키**(오프라인 백업용, 1회만 표시) 발급. 브라우저에 저장되며, 유저코드+암호만 기억하면 어느 기기에서든 로그인. 복구키는 유저코드·암호를 모두 잊었을 때 재설정하는 유일한 수단.
2. **입력** — 상품 페이지 **링크를 붙여넣으면 AI가 초안을 채운다**. 그다음은 **순서대로 확인만** 하면 된다 — 로스터리·산지 → 가공·품종 → 로스팅일 → 플레이버·이름 → 로스팅 레벨 → 상세(선택) 순으로 한 번에 한 단계씩 열리고, **각 단계는 건너뛸 수 있다**. 칸마다 추천 칩(산지·가공·품종·로스팅일 스테퍼·로스팅 레벨 등)이 붙어 대부분 타이핑 없이 채워지고, AI가 채운 칸에는 "확인" 표시가 남아 무엇을 검토해야 하는지 드러난다. 링크가 막히는 사이트는 같은 칸에 페이지 내용을 그대로 붙여넣으면 된다 — 링크든 본문이든 한 칸에서 받는다. 같은 상품 페이지로 이미 등록한 원두가 있으면 가져오기 전에 알려 준다. 등록 버튼을 누르면 서버가 KEY(`{유저코드}{연도}-{순번}`)를 채번한다. 언제든 "처음부터"(입력 화면)나 "새 원두 등록"(QR 화면)으로 다시 시작할 수 있다.
   - **자동 채우기**: 상품 페이지 URL 또는 붙여넣은 텍스트에서 휴리스틱 파서가 빈 칸을 채움 — "라벨: 값"이 한 줄에 붙은 형식뿐 아니라, 라벨과 값이 서로 다른 블록(줄)으로 나뉘는 사이트 구조도 인식한다. **AI 인식은 키가 없어도 하루 10번**(계정별) 쓸 수 있다 — 서비스 키로 서버가 대신 부른다. 더 쓰려면 설정에서 본인 Google AI 키를 넣으면 되고, 그 경우 브라우저에서 Google로 직접 전송돼 제한이 없다(키는 브라우저에만 저장). 한도를 다 쓰면 규칙 기반 인식으로 자동으로 내려간다 — 어느 경우에도 채우기는 동작한다.
   - **로고 재사용**: 로스터리 이름을 입력한 상태에서 로고를 올리면 서버(D1)에 저장되어, 다음부터 어느 기기에서든 이름만 입력하면 자동 적용. 로스터리 이름도 내 등록 이력에서 자동 제안.
   - **기타 정보**: 개인 감상평이 아니라 산지·로스터리·생산자의 스토리나 배경 정보를 적는 칸(예: "About Beans" 형식의 소개글) — QR 조회 페이지에 공개 표시된다. 자동 채우기가 상품 페이지의 소개글(About/Description/Story 등)도 후보로 인식한다.
3. **QR 발급** — 등록으로 KEY가 확정되면 인쇄용 QR을 받는다. 인쇄 크기는 **203dpi 도트 격자의 정수배**(약 9.4 / 12.5 / 15.6mm)로만 제시해 모듈 경계가 픽셀에 정확히 떨어지고, **최소 여백(2모듈)이 이미지에 포함**돼 어떤 라벨 소프트웨어에 얹어도 그대로 쓸 수 있다(주변은 흰 바탕이어야 한다 — 라벨의 흰 여백이 나머지를 대신한다). PNG·**SVG(벡터)** 다운로드와 QR 이미지·상세 URL 복사를 제공하며, KEY나 인쇄 크기가 바뀔 때마다 203dpi로 래스터화해 **실제 디코드되는지 자동 검증**한다(타이핑마다 돌지 않는다 — 검증 대상이 라벨 도안이 아니라 QR이기 때문). QR은 KEY를 담으므로 등록 전(예상 KEY)에는 내보내지 않는다 — 확정 전 QR을 인쇄하면 없는 곳을 가리키게 된다.
4. **라벨 이미지 — 선택** — 직접 쓰는 라벨 양식이 있으면 위 QR만 가져다 쓰면 되고, 도안까지 필요할 때만 편다. **소분 용량(`NET`, 필수)**과 **소분일(`PKGD`, 기본값 오늘)**은 DB에 저장하지 않고 이 화면에서만 입력해 라벨에 인쇄하므로, 같은 KEY로 용량만 바꿔 여러 장 바로 뽑을 수 있다. 사이즈는 40×20(기본)·50×30(여유형)·50×60(카드형) 중 선택. 사이즈가 커질수록 부제목·스펙 칸에 기본으로 더 많은 정보(품종·고도 등)를 표시한다(직접 커스터마이즈한 항목은 사이즈를 바꿔도 유지). 인쇄 색상은 컬러(레드+블랙)·흑백 중 선택 가능하며 **기본값은 흑백**(2도 인쇄를 지원하지 않는 감열 프린터가 많음). 부제목 줄(지역·랏·워싱스테이션·생산자 중 최대 3개)은 라벨의 핵심 정보라 **절대 잘리지 않고** 필요하면 여러 줄로 줄바꿈해 전문을 싣는다. 하단 스펙 칸(용량·가공·품종·로스팅 레벨·고도·수확시기)에 표시할 정보는 값이 있는 항목만 선택 가능(빈 항목은 체크박스 비활성화)하고 ↑↓ 버튼으로 **표시 우선순위를 직접 조정**할 수 있으며 기본 순위는 용량·가공·품종·로스팅 레벨·고도·수확시기 순. 값이 길면 자동으로 줄바꿈되며, 공간이 부족하면 잘리는 대신 우선순위 낮은 스펙부터 자동으로 숨겨진다(부제목·날짜·노트는 유지). 테이스팅 노트는 스펙 칸 아래·날짜 바로 위에 **한 줄만** 표시하고, 콤마로 구분된 항목 중 그 줄에 다 들어가는 항목까지만 보여준다(중간에서 말줄임(…)으로 자르지 않음) — 남는 공간이 있으면 항상 표시. 로스팅일·소분일은 고정 푸터로 표시(소분일이 비어 있으면 로스팅일만) — 가로형(40×20·50×30)은 라벨 최하단에 한 줄(2열)로, 카드형(50×60)은 QR 좌측에 "RSTD26.06.29 PKGD26.07.09" 식으로 한 줄에 촘촘히 이어 QR 하단과 맞춰 배치한다. 특히 가장 작은 40×20은 감열 인쇄 가독성을 위해 글자를 키우고 표시 정보량을 줄였다 — 자세한 정보는 QR로 확인. QR은 스캔에 필요한 크기(약 9.4mm)로 3사이즈 모두 동일하게 고정 — 커진 여백은 QR 확대가 아니라 표시 정보량 차이로 쓴다.
5. **유지관리** — "내 원두 목록"에서 수정·삭제·URL 복사. 덱(`/deck`)의 카드 메뉴에서 "정보 수정"을 고르면 랩이 그 원두의 편집 상태로 바로 열린다. **CSV 백업 다운로드 / 백업 복원**(내 유저코드 KEY만, 같은 KEY는 백업 내용으로 덮어쓰기 — 실수 삭제·악의적 변조를 백업 시점으로 되돌림).
6. **조회** — QR 스캔 → `bnhd.pages.dev/{KEY}` → 원두 카드(테이스팅 노트·기타 정보 포함). 누구나 볼 수 있고 빈 필드는 자동 숨김. 코드 없이 접속하면 랩(`/lab`)으로 안내. 조회 카드와 덱(`/deck`)은 **산지 시그니처 색(작은 스와치·닷)**과 **향미 무드 그라데이션**으로 원두를 구별한다 — 라벨 인쇄 색과는 무관한 화면 전용 표시다([DESIGN.md](DESIGN.md) §3).

## 구조

Cloudflare Pages 프로젝트 하나에 D1(`bnhd-v2`)과 R2(`bnhd-logos`)가 붙은 단일 서비스다.

저장소 배치·API 라우트·D1 테이블은 저장소에서 생성되는 **[STRUCTURE.md](STRUCTURE.md)** 에 있다.
작업 시 지켜야 할 원칙과 함정은 [CLAUDE.md](CLAUDE.md). 이 문서 넷을 한 페이지로 렌더한 사람용 생성물이
[HOW_IT_WORKS.html](HOW_IT_WORKS.html)이다(`npm run gen:html`).

- 쓰기(등록·수정·삭제·백업·복원·로고)는 **세션 토큰** 인증(`POST /api/login`으로 발급, 90일 만료, 서버엔 SHA-256 해시만 저장), 읽기(QR 조회)는 공개. 브라우저는 암호를 저장하지 않고 세션 토큰만 보관하며, 구버전이 저장해 둔 암호는 첫 방문 시 세션으로 자동 교환된다. 레거시 `Bearer 유저코드:암호` 인증도 이행기 동안 동작.
- 암호는 탈취돼도 무방한 편의용(무단 등록·수정 방지 수준) — PBKDF2 해시만 저장 (구형 SHA-256 해시는 로그인 시 자동 업그레이드). **인증 실패는 D1 기반 rate limit**(유저코드당 10회/10분, IP당 30회/10분 — 초과 시 429)으로 4자리 암호 전수 대입을 차단
- 복구키는 계정 복구 전용 고엔트로피 값 — 해시만 저장, 사용 시(재설정 성공 시) 자동 회전(1회용)
- 수정·삭제·복원은 KEY 앞 4자리가 내 유저코드인 원두만 가능
- CSV 내보내기는 스프레드시트 수식 인젝션 가드(`'` 접두) 적용, 복원 시 자동 복원

## 운영

- **배포(자동)**: `main`과 `deploy` 푸시 모두 GitHub Actions(`.github/workflows/deploy.yml`)가 lint·테스트(Vitest)·랩 빌드 + **Playwright e2e 통과**를 게이트로 `wrangler pages deploy`를 실행하되, 도착지가 다르다.
  - `main` 푸시 → **프리뷰** `preview.bnhd.pages.dev` (개발 중 확인용)
  - `deploy` 푸시 → **프로덕션** `bnhd.pages.dev` (실 서비스 — `main → deploy` PR을 **Create a merge commit**으로 승격)
  - 필요 시 Actions 탭에서 `workflow_dispatch`로 수동 재배포도 가능.
  - 최초 1회 리포 secret 등록 필요: `CLOUDFLARE_API_TOKEN`(Pages 편집 권한), `CLOUDFLARE_ACCOUNT_ID` — 둘 중 하나라도 누락되면 배포 잡이 실패한다(테스트 잡은 별개로 통과).
- **프로덕션 승격 절차** — `main`을 `deploy`로 올릴 때 순서를 지킨다. 배포가 먼저 나가면 스키마가 없어 깨진다.
  1. **원격 D1에 미적용 마이그레이션이 있는지 먼저 확인한다.** 아래 "스키마" 항목의 목록과 대조:
     `npx wrangler d1 execute bnhd-v2 --remote --command "PRAGMA table_info(beans);"`,
     `npx wrangler d1 execute bnhd-v2 --remote --command "SELECT name FROM sqlite_master WHERE type='table';"`
     — v1.2.0 승격 때 `r2_usage`·`coffee_name` 둘 다 빠져 있었다. 마이그레이션은 전부 비파괴라
     **배포 전에 미리 적용해도 안전하다** (구 코드는 새 컬럼·테이블을 모르고도 동작한다).
  2. 승격 → `deploy` 푸시가 프로덕션 배포를 트리거한다.
  3. 배포된 커밋에 **버전 태그**를 달고 **릴리스 노트**를 쓴다 (아래 "릴리스").
  4. 라이브에서 조회·로그인·등록·로고 저장을 한 번씩 확인한다.
- **릴리스** — 버전은 **프로덕션에 나간 단위**다. `main` 병합이 아니라 `deploy` 승격 시점에 붙으므로
  한 릴리스가 여러 변경을 묶는다. semver를 쓰되 판단 기준은 **사용자·API 관점**이다 —
  필드나 기능 추가는 minor, API 계약 파괴는 major(QR 호환 때문에 사실상 없다), 저장소 구조 변경만으로는
  올리지 않는다. 태그는 실제 배포된 커밋에 달고(`git tag -a vX.Y.Z <sha>`), 노트는 GitHub Releases에 쓴다
  (README "주요 변경" 표에는 한 줄만 남기고 전문은 릴리스로). 버전을 코드에 적지는 않는다 —
  루트 `package.json`은 `private`이고 태그가 단일 소스다.
- **브랜치 보호 규칙** (GitHub Settings > Rules > Rulesets):
  - `main` — PR 없이 직접 push 허용, 삭제만 방지(Restrict deletions).
  - `deploy` — PR 필수 + **병합 방식은 merge commit만** + 필수 검사(`unit`·`e2e`) + 삭제·강제푸시 방지.
    승격 PR은 반드시 **Create a merge commit**으로 병합한다 — Squash·Rebase는 규칙이 막는다.
  - **왜 merge commit인가 (Squash를 쓰면 안 되는 이유).** squash와 rebase는 새 커밋 객체를 만들어
    `main`의 커밋을 `deploy`의 조상으로 남기지 않는다. 그래서 승격을 반복하면 두 브랜치의
    merge-base가 옛날에 묶인 채 굳고, 다음 승격 PR이 **내용 다툼이 아닌 `add/add` 충돌 수십 건**으로
    막힌다 — v1.2.0 승격 때 충돌 36건으로 실제로 겪었고 `deploy`를 `main`과 같은 커밋으로 맞춰
    (계보 리셋) 풀어야 했다. merge commit은 부모가 둘이라 `main`의 HEAD가 그대로 조상이 되고,
    다음 승격의 merge-base가 이번 릴리스 지점이 되어 새 변경만 깔끔하게 보인다.
    릴리스마다 커밋이 하나씩 찍히므로 `git log deploy --first-parent`가 곧 릴리스 목록이다.
    `deploy`는 rebase·bisect 대상이 아니라 "지금 라이브가 무엇인가"를 가리키는 포인터라
    선형 이력이 사줄 게 없다.
  - ⚠️ **필수 검사의 "Require branches to be up to date before merging"은 켜지 않는다.**
    켜면 승격이 영구히 막힌다 — merge commit 방식에서는 병합 후 `deploy`에 `main`에 없는 병합
    커밋이 생기는데, 이 옵션은 head(`main`)가 base(`deploy`)의 최신 상태를 포함할 것을 요구하므로
    매번 `deploy`를 `main`으로 역병합해야 하고 그게 방금 없앤 계보 꼬임을 되살린다.
  - 승인 수는 0이다. 1인 저장소라 올릴 수 없다 — GitHub은 자기 PR 자가승인을 허용하지 않아
    1로 두면 승격 자체가 불가능해진다.
- **의존성 갱신**: `.github/dependabot.yml`이 매주 월요일 `main`으로 PR을 연다(액션은 월 1회). 자동 병합은 켜지 않는다 — `main` 푸시가 프리뷰 배포를 트리거하므로 사람이 검사 결과를 보고 병합한다. Cloudflare 툴체인(`wrangler`·`miniflare`·`@cloudflare/*`)은 한 PR로 묶여 오고, `hono`·`drizzle-orm`·`zod` 같은 런타임 의존성은 API 계약에 닿으므로 개별 PR로 온다.
- **AI 리뷰 루프**: `.github/workflows/ai-review.yml`이 PR마다 **Gemini 4 Neon**으로 리뷰한다(선정 근거·비용 예측은 #143). 열릴 때는 바뀐 파일 전문까지 실어 전체를, push마다 직전 라운드 이후의 증분을 보고, 앞 라운드 지적이 고쳐졌으면 답글을 달고 스레드를 닫는다. 검증된 수정안은 GitHub suggestion으로 달려 **Commit suggestion** 한 번으로 반영된다. 지적에 동의하지 않으면 **스레드에 이유를 답한다** — 리뷰어가 코드를 다시 보고 수긍(닫기)·하향·유지 중 하나로 답한다(스레드당 3회까지, 그 뒤는 사람 판단). 수렴 여부는 커밋 status **`AI Review`** — 열린 지적 중 `medium` 이상이 있으면 failure. 필수 검사가 아니라 병합을 막지는 않는다. 전체를 다시 보려면 PR에 `/gemini review` 코멘트. 틀린 지적 스레드를 직접 resolve했다면 `/gemini status`로 status를 다시 센다(모델 호출 없음 — 스레드 resolve는 Actions 이벤트가 아니라 자동으로는 안 돈다).
  - **키**: Neon은 무료 티어가 없어 키의 Google Cloud 프로젝트에 결제가 필요하다. 서비스 키와 섞이지 않게 Actions secret `GEMINI_API_KEY_CI`를 따로 두고, **Dependabot PR용으로 Dependabot secrets에도 같은 이름으로** 넣는다(Dependabot이 띄운 실행은 그쪽만 읽는다). 키가 없으면 리뷰 대신 status error가 남는다. 결제가 없는 키면 Neon이 한도 0으로 거절되고 Flash가 대신 리뷰한다(리뷰 하단에 표시).
  - **손잡이**(Actions 변수): `GEMINI_MODEL`(기본 `gemini-4-neon`) · `AI_REVIEW_THINKING`(`LOW`·`MEDIUM`·`HIGH`·`XHIGH`, 기본 `HIGH`) · `AI_REVIEW_FAIL_ON`(`critical`·`high`·`medium`·`low`·`nit`·`none` 중 차단 기준, 기본 `medium`). 리뷰마다 하단에 토큰 사용량이 찍힌다.
  - 포크 PR은 유료 쿼터 보호를 위해 자동으로 돌지 않는다 — 쓰기 권한자가 `/gemini review`로 부른다. 대화도 쓰기 권한자의 답글에만 반응한다.
  - **agy 리뷰 러너**(대안 백엔드): `.github/workflows/agy-review.yml`은 같은 루프를 맥북 self-hosted runner의 **agy(Antigravity CLI) 헤드리스 모드**로 돌린다 — Gemini API 키·쿼터 대신 agy에 로그인한 계정을 쓴다. 명령은 `/agy review`·`/agy status`. **두 워크플로 중 하나만 켠다**(둘 다 켜면 리뷰가 두 벌 달린다) — Actions 탭에서 쓰지 않는 쪽을 Disable.
    1. 맥북에 agy를 설치하고 러너를 돌릴 사용자로 **한 번 대화형 `agy`로 로그인**한다(헤드리스는 캐시된 인증만 쓴다). `agy -p "ping" --output-format json`이 `"status": "SUCCESS"`를 내는지 확인.
    2. agy CLI 설정(맥북 홈 폴더의 .gemini 아래 antigravity-cli 설정 파일)의 `agentMode`를 `default`로 두고 `permissions.allow`는 비운다 — 헤드리스는 기본이 `auto`라 셸 명령을 스스로 승인할 수 있다. 리뷰는 PR 글을 모델에 싣는 일이고 agy는 에이전트이므로, 승인 없는 도구 사용은 막혀(soft-deny) 있어야 한다. 스크립트도 늘 `--sandbox`를 건다. 가능하면 러너 전용 macOS 사용자로 돌린다.
    3. 저장소 Settings → Actions → Runners → **New self-hosted runner**(macOS)의 안내대로 받고, `./config.sh` 때 **라벨 `agy`**를 더한 뒤 `./svc.sh install && ./svc.sh start`로 상주시킨다. 서비스 PATH에 agy가 없으면 러너 폴더의 `.env`에 `AGY_BIN=/절대/경로/agy`.
    4. 손잡이(Actions 변수): `AGY_MODEL`(`agy models`의 이름, 비우면 agy 기본) · `AGY_EFFORT`(`low`~`max`) · `AI_REVIEW_FAIL_ON`.
    - 맥북이 꺼져 있으면 잡은 대기열에서 기다린다(24시간 뒤 GitHub가 취소 — 그때는 `/agy review`). 포크 PR과 Dependabot PR은 자동으로 돌지 않는다 — 공개 저장소의 self-hosted runner라 남의 글이 맥북의 에이전트에 닿는 길을 좁힌다.
- **배포(수동/로컬)**: `npx wrangler pages deploy public` — 긴급 핫픽스나 로컬 검증용, 정상 경로는 위 자동 배포.
- **초대코드**: Cloudflare **secret**으로 관리 — `npx wrangler pages secret put INVITE_CODE` (교체도 동일, 저장소에 커밋하지 않는다)
- **관리자**: `npx wrangler pages secret put ADMIN_USERCODES` — 관리자로 쓸 **본인 계정의 유저코드**를 콤마로 나열한다(예: `ABCD,EFGH`). DB에는 특별한 계정이 없다 — 관리자도 일반 계정으로 로그인하고, 서버가 요청마다 이 목록과 대조할 뿐이다. 목록에 있으면 랩 계정 칩과 메인 랜딩(로그인된 브라우저)에 **관리**가 뜨고(`/api/me`), 관리 화면의 주소는 **`/lab/#admin`**이다(북마크·새로고침 가능. 경로가 아니라 해시인 이유는 경로를 QR 폴백이 가져가기 때문). 아니면 `/api/admin/*`은 전부 404다(존재를 알리지 않는다). secret이 비어 있으면 관리자가 없다.
- **관리 키**: `npx wrangler pages secret put ADMIN_KEY` — 관리 화면에 들어갈 때 계정과 별개로 묻는 **두 번째 열쇠**. 계정 인증은 접근성을 위해 얕으므로(4자리 PIN) 그 계정이 새도 관리까지 넘어가지 않게 한다. 맞으면 그 로그인 세션에 묶인 1시간짜리 관리 토큰이 발급되고(로그아웃하거나 탭을 닫으면 사라진다), 틀리면 유저코드당 **10분에 5회**까지만 시도할 수 있다 — 그래서 키는 긴 무작위 문자열이 아니라 **기억할 수 있는 8~12자**면 된다(PIN과 다르게, 다른 곳에서 쓰지 않는 것으로). 비어 있으면 관리자여도 전부 잠긴다.
- **관리 토큰 서명 secret**: `openssl rand -hex 32 | npx wrangler pages secret put ADMIN_TOKEN_SECRET` — **기억할 값이 아니라 무작위 32자 이상**(짧으면 관리 기능이 잠긴다). 관리 키와 따로 두는 이유: 키는 짧아도 온라인 시도 횟수로 막히지만, 그 키로 토큰을 서명하면 토큰 하나가 새는 순간 rate limit 없이 오프라인으로 키를 추측할 수 있게 된다. 이 secret은 사람이 입력하지 않으므로 길어도 불편이 없다. 바꾸면 발급된 관리 토큰이 전부 무효가 된다(다시 잠금을 풀면 된다).
- **가입 모드 "누구나"**: 초대코드라는 문턱이 없는 대신 IP당 **성공 가입 3회/10분**으로 막는다(`OPEN_SIGNUP_LIMIT`, `packages/api/src/lib/ratelimit.ts`). 잠깐 문을 열 때만 쓰고 다시 닫는다.
- **가입 모드**: 관리 화면에서 **초대코드 / 누구나 / 받지 않음** 셋 중 하나 — D1 `settings` 테이블의 `signup_mode`. 초대코드 값 자체는 여전히 위 secret이고, 여기서 바꾸는 것은 "지금 문이 열려 있는가"뿐이다. 행이 없으면 초대코드(종전 동작).
- **향미 어휘 승격**: 관리 화면 "향미 승격 후보"가 어휘(`packages/schema/src/flavor.ts`)에 없는데 등록된 노트를 사용자 수 순으로, 건수와 함께 보여 준다. 어휘와 한두 글자 다른 말에는 "오타? →"가 붙는다. **승격은 PR로** — 그 파일에 한 줄 + `apps/web/src/lib/coffee-color.ts`의 노트 색. 색 없이 노트만 더하면 `flavor-coverage.test.ts`가 막는다. 오타 후보(`Bergamott`)는 승격하지 않는다.
- **AI 인식 키(선택)**: `npx wrangler pages secret put GEMINI_API_KEY` — 키를 넣지 않으면 AI 대행이 503으로 응답하고 클라이언트가 규칙 기반 인식으로 내려가므로 서비스는 그대로 동작한다. 하루 한도는 계정별 10회·전역 100회(`packages/api/src/lib/ai-quota.ts`) — 무료 등급을 넘겨 조용히 죽는 대신 코드가 먼저 막는다.
- **무차별 대입 완화**: 코드 레벨 rate limit 내장(인증 실패 유저코드당 10회/10분·IP당 30회/10분 → 429, D1 카운터). Cloudflare 대시보드 Rate Limiting 룰은 추가 방어층으로 선택 적용.
- **R2 비용 백스톱**: 로고 저장(`PUT /api/logos`)에 서비스 전역 물리적 상한 내장(`packages/api/src/lib/budget.ts`) — 월간 R2 쓰기 10만 회·R2 저장 로고 2만 개 초과 시 503으로 저장 거부(무료 티어를 넘겨 과금되기 전에 차단). 삭제는 무과금이라 제한하지 않는다(한도에 걸려도 삭제로 공간 확보 가능). 코드 밖 안전망으로 **Cloudflare 대시보드 → R2/Billing 사용량 알림**을 별도로 설정할 것(대시보드 예산은 서비스를 멈추지 않는 알림뿐이라 코드 백스톱이 실제 상한).
- **DB 백업 (3중 안전망)**:
  1. **D1 Time Travel** — 최근 30일 내 임의 시점 복구: `npx wrangler d1 time-travel info bnhd-v2`로 북마크 확인, `npx wrangler d1 time-travel restore bnhd-v2 --timestamp=<unix|ISO>`로 복구.
  2. **자동 덤프** — `.github/workflows/backup.yml`이 매일 04:17 KST에 `wrangler d1 export`를 실행해 **age 공개키로 암호화한 뒤** Actions artifact(30일 보관)로 저장. 저장소가 공개라 artifact는 누구나 받을 수 있으므로 평문은 올리지 않는다 — 공개키는 저장소 변수 `BACKUP_AGE_RECIPIENT`, 개인키는 운영자만 저장소 밖(비밀번호 관리자 등)에 보관한다. 키 만들기: `age-keygen -o bnhd-backup.key`(출력의 `age1…`이 공개키) → `gh variable set BACKUP_AGE_RECIPIENT --body 'age1…'`. 복구: artifact의 `bnhd-v2-backup.sql.age`를 받아 `age -d -i bnhd-backup.key -o bnhd-v2-backup.sql bnhd-v2-backup.sql.age` → `npx wrangler d1 execute bnhd-v2 --remote --file=bnhd-v2-backup.sql` (덤프는 CREATE+INSERT 전체 스냅샷 — 빈 DB 기준. 기존 DB 위 복구는 Time Travel을 먼저 고려). 토큰에 D1 권한이 없어 잡이 실패하면 `CLOUDFLARE_API_TOKEN`에 D1:Edit 권한 추가.
  3. **사용자 셀프 백업** — 각자 랩에서 CSV 내보내기/복원.
  (R2 로고 원본은 백업 대상 제외 — 유실 시 사용자가 재업로드하는 트레이드오프 수용, D1 레거시 행은 덤프에 포함됨)
- **서버 로그**: 5xx는 구조화 JSON(`level/msg/stack/method/path`)으로 `console.error` — 실시간 확인은 `npx wrangler pages deployment tail`, 또는 대시보드 > Pages > bnhd > Real-time Logs.
- **스키마**: 새 환경은 `db/schema.sql` 하나로 생성. 기존 DB에는 `db/` 아래 남아 있는
  `migrate_*.sql`을 파일명 순서대로 적용한다 — **적용이 끝난 마이그레이션은 지운다**(이력은 git에
  남는다). 그래서 `db/`에 파일이 보인다는 것 자체가 "원격에 아직 안 넣었다"는 뜻이다.
  적용: `npx wrangler d1 execute bnhd-v2 --remote --file=<그 파일>`
  **코드보다 먼저 적용할 것** — 컬럼을 쓰는 코드가 먼저 뜨면 그 쿼리가 통째로 깨진다
  (컬럼을 없애는 마이그레이션이라면 반대로 코드를 먼저 올린다).
- **데모 갱신**: 데모는 DB가 아니라 **콘텐츠**다. 덱(`/demo`)도 카드(`/DEMO…`)도
  `apps/web/src/demo-beans.json` 하나로 그리는 정적 페이지라 D1을 전혀 타지 않는다.
  그 파일이 데모 콘텐츠가 존재하는 **유일한 곳**이다 — 고치고, `git diff`로 검토하고,
  배포하면 끝이다. 운영 중 손댈 것도, 동기화할 곳도 없다.

  손으로 쓰는 파일이라 형식은 `apps/web/src/demo-beans.test.ts`가 지킨다 — 필수 항목 누락,
  KEY 형식·`DEMO` 접두·중복, 알 수 없는 필드명을 `npm run check`가 잡는다.
  (`DEMO` 접두는 유저코드 알파벳에 `O`가 없어 실계정에 발급될 수 없는, 예약된 접두다.)

## 로컬 개발

**Node 22 이상**이 필요하다 — wrangler가 Node 20에서 실행을 거부해 아래 `wrangler` 명령과
`npm run e2e`가 모두 시작하지 못한다. 버전의 단일 소스는 `.nvmrc`이고 CI(setup-node)도
같은 파일을 읽으므로 **지우면 CI가 멈춘다**. nvm을 쓴다면 저장소 루트에서 `nvm use`로 맞춘다.
(루트 `package.json`의 `engines`는 npm이 경고를 내는 하한일 뿐이다.)

```bash
npm ci                                                        # 루트에서 1회 (npm workspaces)
npx wrangler d1 execute bnhd-v2 --local --file=db/schema.sql  # 로컬 D1 초기화 (1회)
npx wrangler d1 execute bnhd-v2 --local --file=db/seed.sql    # 로컬 계정 + e2e 픽스처 원두 (선택)
npm run build                                                 # dist/ 생성 (최초 1회·수정 후)
npx wrangler pages dev dist --binding INVITE_CODE=test \
  --binding ADMIN_USERCODES=TEST --binding ADMIN_KEY=test-key \
  --binding ADMIN_TOKEN_SECRET=local-dev-admin-token-secret-0123456789 \
  --d1 DB=f6b539d0-3394-4011-9f00-f3961d549409 \
  --r2 LOGOS=bnhd-logos                                     # http://localhost:8788
# (--d1/--r2 플래그: wrangler 4.x의 pages dev가 wrangler.toml의 바인딩을 붙여주지 않아 명시 필요)
# (ADMIN_USERCODES=TEST · ADMIN_KEY=test-key · ADMIN_TOKEN_SECRET: 시드 계정을 관리자로, 관리 잠금은 test-key로 — 로컬에서 관리 화면을 보려면. 서명 secret은 로컬 전용 값)
# /lab(랩)을 로컬에서 띄우려면 먼저 npm run build -w @bnhd/lab
```

- `db/seed.sql`의 `TEST` 계정(암호 `0000`)과 픽스처 원두는 **로컬·e2e 전용**이다.
  자격증명이 저장소에 적혀 있으므로 **원격 D1에 seed를 실행하지 않는다** — 실행하면 라이브에
  누구나 로그인할 수 있는 계정이 생긴다. 서비스에는 특별 취급되는 계정이 없다.
- 로그인 없이 둘러보는 화면은 정적 데모(`/demo`)가 맡는다 — 공개 계정도, 데모용 DB 행도 없다.
- 랩을 고치는 중이라면 `npm run dev -w @bnhd/lab`(Vite HMR)를 쓰고, 이때 위 wrangler는
  **`--port 8790`**으로 띄운다 — Vite 프록시가 8790을 본다. 8788은 e2e 전용이다.
- 검증: 저장소 루트에서 `npm run check` (lint + typecheck + test + 생성 문서·문서 참조 검증) — 커밋 전 필수.
  `npm run e2e`는 Playwright가 wrangler를 직접 띄우므로 별도 서버 기동이 필요 없다.

## 주요 변경

세부 이력은 커밋 히스토리를 본다. 여기에는 서비스의 성격이 바뀐 지점만 남긴다.

**버전**은 프로덕션에 실제로 나간 단위다 — `main`에 병합된 시점이 아니라 `deploy`로 승격된
시점에 붙으므로, 한 릴리스가 여러 행을 묶기도 한다. 전문은 [릴리스 노트](../../releases)에 있다.

| 버전 | 시기 | 무엇이 달라졌나 |
|---|---|---|
| [v0.1.0](../../releases/tag/v0.1.0) | 2026-07-03 | **v1 첫 배포** — 구글시트를 DB로 쓰는 정적 웹앱 + 파이썬 라벨 생성기. QR을 대문자 경로형 URL로 인코딩해 25×25 유지 |
| [v0.2.0](../../releases/tag/v0.2.0) | 2026-07-07 | **v2 제로베이스 재설계·교체** — Cloudflare D1 + Pages Functions로 재구축. 인증을 유저코드+4자리 암호로, 라벨 렌더러를 단일화하고 jsQR 브라우저 검증 도입 |
| [v1.0.0](../../releases/tag/v1.0.0) | 2026-07-08 | **개인 서비스로서의 기본기** — 오프라인 복구키, 라벨 3사이즈, 로스터리 로고 서버 저장, CSV 백업·복원, PBKDF2 해시, SSRF 가드, 단위 테스트 + CI, `deploy` 브랜치 승격 방식 |
| [v1.0.0](../../releases/tag/v1.0.0) | 2026-07-09~10 | **라벨·카드 표시 체계 확립** — 표시 우선순위(부제목 > 스펙 > 노트)와 자동 드롭 규칙, 감열 인쇄 가독성 대응, 덱을 월렛 카드 인터랙션으로 재구현, 보관(숨기기) 기능 |
| [v1.1.0](../../releases/tag/v1.1.0) | 2026-07-12~13 | **실서비스 전환 (Phase 0~4)** — 모노레포 + TypeScript + Hono + Drizzle 이식, 세션 토큰 인증과 D1 rate limit, 랩을 React로 재작성해 `/admin` 교체, 로고를 R2로 이전, 구조화 로깅, D1 자동 백업, Playwright e2e를 배포 게이트로 |
| [v1.2.0](../../releases/tag/v1.2.0) | 2026-07-19 | **원두 식별자 체계** — 헤드라인을 국가 + 최세부 장소로 조합하고, 시그니쳐·블렌드명을 위한 `coffee_name` 필드 신설 |
| [v1.2.0](../../releases/tag/v1.2.0) | 2026-07-24 | **R2 요금 백스톱** — 로고 저장에 서비스 전역 물리 상한을 걸어 무료 티어 초과 과금을 코드 레벨에서 차단 |
| [v1.2.0](../../releases/tag/v1.2.0) | 2026-07-29~30 | **문서 체계 정리** — 저장소 구조를 코드에서 생성([STRUCTURE.md](STRUCTURE.md))하고 문서 참조를 자동 검증. v1 잔재를 걷어내고 `v2/` 디렉터리를 루트로 평탄화 |
| [v1.3.0](../../releases/tag/v1.3.0) | 2026-08-16 | **MPA 전환** — 정적 페이지와 번들의 경계를 없애 조회·덱·랩이 한 빌드에서 나오게 하고, 헤드라인·세션 같은 공유 로직을 `packages/`로 내렸다 |
| [v1.3.0](../../releases/tag/v1.3.0) | 2026-08-24 | **디자인 리뉴얼과 서비스 목표 재정의** — 목표를 입력·QR·유지관리 셋으로 좁히고 디자인 시스템([DESIGN.md](DESIGN.md))을 세웠다. 라벨과 분리된 단독 QR 내보내기와, 본인 키 없이도 되는 AI 자동 채우기(서비스 키 서버 대행 + 계정·전역 한도) |
| [v1.3.0](../../releases/tag/v1.3.0) | 2026-08-26 | **데모를 계정에서 콘텐츠로** — 공개 `DEMO` 계정을 걷어내고, D1도 세션도 타지 않는 정적 데모 덱 `/demo`로 옮겼다 |
| [v1.4.0](../../releases/tag/v1.4.0) | 2026-09-04~12 | **모바일 덱과 향미 색** — 폰에서 덱을 훑고 등록 폼의 값을 치는 대신 고르게 했다. 향미 노트마다 제 색을 주고, 그라데이션이 계열 비중과 로스팅으로 원두의 톤을 미리 보여 준다 |
| [v1.4.0](../../releases/tag/v1.4.0) | 2026-10-21 | **관리자 페이지** — 가입 문 여닫기, 결정에 쓰이는 숫자만 둔 대시보드, 향미 어휘 승격 후보. 관리자는 DB가 아니라 secret으로 정하고, 계정과 별개의 관리 키로 한 번 더 잠근다 |

## 로드맵 / 남은 작업

남은 작업·백로그는 README가 아니라 **GitHub Issues**에서 관리한다.

### 👉 [열린 이슈 전체 보기](../../issues)

**번호를 여기 나열하지 않는다.** 예전엔 11개를 손으로 적어뒀는데 그중 7개가 닫힌 뒤에도 그대로
남아 있었다 — 목록의 절반 이상이 거짓이 되고서야 발견했다. `check:docs`는 경로만 검증하고 이슈가
살아 있는지는 보지 않으므로, 이 종류의 낡음은 기계가 잡아주지 못한다. 그래서 목록 대신 링크만 둔다.

저장소 안에 짝이 되는 파일이 있어 여기 적어둘 값이 있는 것만 예외로 남긴다:

- 🎨 [#32 디자인 리뉴얼](../../issues/32) — 전 Phase 완료. 디자인 시스템의 단일 소스는 [DESIGN.md](DESIGN.md)
