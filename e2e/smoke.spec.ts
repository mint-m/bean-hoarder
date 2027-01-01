// 스모크 e2e — 서비스의 핵심 동선이 실제 브라우저에서 끝까지 동작하는지 확인한다.
// DB는 e2e 전용 persist 디렉터리(.wrangler-e2e)라 라이브·로컬 개발 데이터와 격리된다.
import { readFile, writeFile } from "node:fs/promises";
import { expect, type Locator, type Page, test } from "@playwright/test";

/** 인증 화면의 상태 줄 — 설정 서랍 등 다른 status와 섞이지 않게 인증 화면 안에서만 찾는다 */
const authStatus = (page: Page) => page.locator(".auth-view").getByRole("status");

/** 시드의 TEST 계정으로 랩에 로그인한다 */
async function login(page: Page): Promise<void> {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
}

// 확인 시트(#197) — 브라우저 기본 confirm() 대신 뜨는 서비스 확인 창. 이름(제목)으로 찾는다.
const RESTORE_SHEET = "백업으로 복원할까요?";
const DUP_SHEET = "이미 같은 원두가 등록돼 있습니다";
const OVERWRITE_SHEET = "복원한 값을 덮어쓸까요?";

/** 확인 시트의 버튼을 누르고 시트가 닫힐 때까지 기다린다 */
async function answerSheet(page: Page, title: string, button: string): Promise<void> {
  const sheet = page.getByRole("dialog", { name: title });
  await sheet.getByRole("button", { name: button, exact: true }).click();
  await expect(sheet).toHaveCount(0);
}

/** 설정 서랍에서 백업 CSV를 고르고 복원 확인 시트에 "복원"으로 답한다 */
async function restoreFrom(page: Page, file: Parameters<Page["setInputFiles"]>[1]): Promise<void> {
  await page.getByLabel("복원할 CSV 파일").setInputFiles(file);
  await answerSheet(page, RESTORE_SHEET, "복원");
}

/**
 * 같은 원두가 이미 있으면 뜨는 중복 확인 시트에 "그래도 새로 등록"으로 답한다. 재시도나 같은 값을 쓰는
 * 다른 테스트 때문에 뜰 수도 안 뜰 수도 있어 뜰 때만 답한다 — 예전 page.on("dialog", (d) => d.accept())의 자리다.
 */
async function acceptDuplicateSheet(page: Page): Promise<Locator> {
  const sheet = page.getByRole("dialog", { name: DUP_SHEET });
  await page.addLocatorHandler(sheet, async (s) => {
    await s.getByRole("button", { name: "그래도 새로 등록", exact: true }).click();
  });
  return sheet; // removeLocatorHandler에 넘길 것
}

test("공개 조회: QR 상세 카드가 렌더링된다", async ({ page }) => {
  await page.goto("/TEST26-001");
  await expect(page.locator("body")).toContainText("ETHIOPIA");
  await expect(page.locator("body")).toContainText("E2E FIXTURE");
  // D+N 배지는 무엇의 경과일인지 툴팁과 스크린리더용 글로 말한다(#204)
  const dday = page.locator("#f-dday");
  await expect(dday).toHaveAttribute("title", /^로스팅 후 \d+일$/);
  await expect(dday.locator(".sr-only")).toHaveText(/^로스팅 후 \d+일$/);
  await expect(dday.locator('[aria-hidden="true"]')).toHaveText(/^D\+\d+$/);
});

// 경로(/{KEY}) 외에 쿼리(?c={KEY})로도 조회할 수 있다 — 랩의 링크·수동 입력이 쓰는 진입.
// viewer.getCode()의 별도 분기라 경로 진입 테스트로는 덮이지 않는다.
test("공개 조회: ?c= 쿼리 진입도 같은 카드를 연다", async ({ page }) => {
  await page.goto("/?c=TEST26-001");
  await expect(page.locator("body")).toContainText("ETHIOPIA");
  await expect(page.locator("body")).toContainText("E2E FIXTURE");
});

// 퍼센트 인코딩이 깨진 경로 — 잘려서 스캔된 QR이나 손으로 친 주소가 여기로 온다.
// Pages 폴백이 매치 없는 모든 경로에 조회 페이지를 주므로, getCode()의 decodeURIComponent가
// 던지면 안내조차 못 띄우고 "불러오는 중…"에서 멈춘다(안내는 KEY_RE 검사 뒤에 있다).
test("공개 조회: 깨진 퍼센트 인코딩 경로에서도 안내가 뜬다", async ({ page }) => {
  await page.goto("/%E0%A4");
  await expect(page.locator("body")).toContainText("올바른 원두 KEY 형식이 아닙니다");
});

// 데모는 "정적"이 요점이다 — D1도 API도 타지 않아야 라이브와 어긋날 여지가 없다.
// 화면이 그려지는 것만 봐서는 그 요점이 지켜졌는지 알 수 없으므로(예전 구현도 그림은 그렸다)
// /api/** 를 통째로 끊어 놓고 덱과 카드가 멀쩡한지 확인한다.
test("데모: API를 전부 끊어도 덱과 카드가 그대로 뜬다", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());

  await page.goto("/demo");
  const cards = page.locator(".wcard");
  await expect(cards.first()).toBeVisible();

  const key = await cards.last().getAttribute("data-key");
  expect(key, "데모 카드에 KEY가 없다").toBeTruthy();
  expect(key as string, "데모 KEY는 예약 접두 DEMO로 시작해야 한다").toMatch(/^DEMO/);

  await page.goto(`/${key}`);
  await expect(page.locator("#bean")).toBeVisible();
  await expect(page.locator("body")).toContainText(key as string);
});

// 랜딩 간결화(#134): 데모 링크와 소개 문구(.tagline)는 지우고, 조회 입력과 덱·랩 링크만 남긴다.
// 데모 카드(DEMO26-001) 조회와 빈 칸 조회(/demo 이동)는 그대로 동작한다.
test("랜딩: 데모 링크와 소개 문구가 없고, DEMO26-001·빈 칸 조회는 그대로 동작한다", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#landing")).toBeVisible();
  await expect(page.locator(".tagline")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "데모 둘러보기" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "내 원두 덱" })).toBeVisible();
  await expect(page.getByRole("link", { name: /랩/ })).toBeVisible();

  // 입력칸의 스크린리더 이름이 placeholder("DEMO26-001")가 아니라 하는 일이어야 한다(#204)
  await expect(page.getByRole("textbox", { name: "원두 KEY로 조회" })).toBeVisible();
  await page.locator("#code-input").fill("DEMO26-001");
  await page.getByRole("button", { name: "조회" }).click();
  await expect(page).toHaveURL(/\/DEMO26-001$/);
  await expect(page.locator("#bean")).toBeVisible();
  await expect(page.locator("body")).toContainText("DEMO26-001");

  await page.goto("/");
  await page.getByRole("button", { name: "조회" }).click();
  await expect(page).toHaveURL(/\/demo$/);
});

test("랩: 로그인 → 순차 검증 입력 → 등록 → 인쇄 화면 → 덱에서 카드 확인", async ({ page }) => {
  // 같은 원두를 다시 등록하면 확인 시트가 뜬다(식별 필드가 전부 일치). e2e DB는 서버를 띄울 때마다 새로
  // 만들지만 재시도(retries)나 같은 값을 쓰는 다른 테스트로 걸릴 수 있다 — 계속 진행을 선택해 원래 동선을 검증한다.
  await acceptDuplicateSheet(page);
  await page.goto("/lab/");

  // 시드의 TEST 계정으로 로그인. 시드는 구형 해시라 세션 발급 + 무중단 업그레이드 경로까지 커버된다.
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  // 등록 동선은 인테이크(링크 붙여넣기)에서 시작한다 — 링크 없이 직접 입력으로 들어간다
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();

  // 스텝 1(로스터리·산지)은 열린 채로 시작
  await page.getByPlaceholder("SEY", { exact: true }).fill("E2E ROASTERY");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();

  // 스텝 2(가공·품종)로 자동 이동
  await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
  await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");

  // 스텝 3(날짜) — 로스팅일은 빼기 버튼을 겹쳐 누르는 계산기다. 누적되지 않으면 "한 달 전에서
  // 며칠 더" 같은 실제 사용이 성립하지 않으므로, 두 번 눌러 합이 맞는지 확인한다.
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  const roast = page.locator('input[type="date"]').first();
  const before = await roast.inputValue();
  await page.getByRole("button", { name: "일주일 전" }).click();
  await page.getByRole("button", { name: "1일 전" }).click();
  const after = await roast.inputValue();
  expect((Date.parse(before) - Date.parse(after)) / 86_400_000).toBe(8);

  // 되돌리기는 직전 한 번만 취소한다 — 연타 중 오탭의 대가가 "처음부터 다시"가 되지 않게 하는 장치다
  await page.getByRole("button", { name: "직전 선택 되돌리기" }).click();
  expect((Date.parse(before) - Date.parse(await roast.inputValue())) / 86_400_000).toBe(7);

  // 등록(KEY 서버 채번) — 날짜는 기본값이 채워져 있어 그대로 통과한다.
  // 성공하면 인쇄 화면으로 넘어간다(한 화면에 한 맥락).
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  const stage = page.locator(".print-stage");
  await expect(stage).toContainText("확정 KEY", { timeout: 15_000 });
  await expect(stage).toContainText("등록 완료");

  // 주 동선은 인쇄다 — 도안 설정과 QR 내려받기는 접혀 있고, 접힌 채로도 지금 도안(크기·글꼴)을 말한다
  await expect(stage.locator("summary", { hasText: "라벨 도안 바꾸기" })).toContainText("×");
  await expect(stage.getByText("인쇄 크기")).toBeHidden();

  // 확정 KEY로 만든 인쇄용 QR은 203dpi 실디코드 검증을 통과해야 한다 — 다른 프린터·양식을 쓰는 사람의 산출물
  await stage.locator("summary", { hasText: "QR만 내려받기" }).click();
  await expect(stage.getByText("인쇄 크기")).toBeVisible();
  await expect(stage.locator(".verify")).toContainText("인쇄해도 스캔됩니다", { timeout: 20_000 });

  // 소분 용량(#112)은 DB에 없어 기본값(20g)으로 시작하고 여기서 바로 바꾼다.
  // 버튼은 연결 방식마다 따로라, 이 브라우저가 지원하는 방식의 버튼만 켜지는지 본다.
  // (기기 연결 API가 없는 브라우저에선 비활성 버튼과 이유가 뜬다 — 어느 쪽이든 버튼은 있어야 한다)
  await expect(stage.getByRole("button", { name: /라벨 인쇄|Niimbot으로 인쇄/ }).first()).toBeVisible();
  const support = await page.evaluate(() => ({
    usb: window.isSecureContext && "serial" in navigator,
    bluetooth: window.isSecureContext && "bluetooth" in navigator,
  }));
  const transportButtons = [
    ...(support.usb ? [stage.getByRole("button", { name: /Niimbot · USB/ })] : []),
    ...(support.bluetooth ? [stage.getByRole("button", { name: /Niimbot · 블루투스/ })] : []),
  ];
  if (transportButtons.length) {
    const weight = stage.locator('.label-split input[placeholder="20"]');
    await expect(weight).toHaveValue("20");
    for (const b of transportButtons) await expect(b).toBeEnabled();
    await weight.fill("");
    for (const b of transportButtons) await expect(b).toBeDisabled();
    await weight.fill("20");
    for (const b of transportButtons) await expect(b).toBeEnabled();
  }

  // 같은 오리진 세션으로 덱에서 카드가 보인다
  await page.goto("/deck");
  await expect(page.locator(".wcard").first()).toBeVisible();
});

// 싱글/블렌드는 라벨 띠와 같은 판정을 따른다 — 구성 비율만 적혀도 블렌드고, 싱글을 잘못 눌렀다
// 블렌드로 되돌리면 접힌 상세 스텝의 비율까지 그대로 돌아온다.
test("랩: 블렌드 → 싱글 → 블렌드로 되돌려도 구성 비율을 잃지 않는다", async ({ page }) => {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();

  const single = page.getByRole("radio", { name: "싱글" });
  const blend = page.getByRole("radio", { name: "블렌드" });
  const origin = page.getByPlaceholder("ETHIOPIA", { exact: true });
  const identity = page.getByRole("button", { name: /로스터리 · 산지/ });
  const detail = page.getByRole("button", { name: /상세 \(선택\)/ });
  const ratio = page.getByRole("textbox", { name: /블렌드 구성/ });
  const RATIO = "Brazil 60%\nEthiopia 40%";

  await blend.click();
  await detail.click();
  await ratio.fill(RATIO);
  await identity.click();
  await single.click();
  await expect(single).toBeChecked();
  await expect(origin).toHaveValue("");
  await blend.click();
  await expect(origin).toHaveValue("블렌드");

  // 비율만으로 블렌드인 원두는 산지를 덮어쓰지 않는다
  await origin.fill("ETHIOPIA");
  await expect(blend).toBeChecked();
  await single.click();
  await expect(single).toBeChecked();
  await blend.click();
  await expect(origin).toHaveValue("ETHIOPIA");
  await detail.click();
  await expect(ratio).toHaveValue(RATIO);

  // 싱글로 바꾼 뒤 산지를 직접 고치면 다른 원두다 — 옛 비율이 되살아나지 않고, 산지도 비지 않는다
  for (const next of ["KENYA", ""]) {
    await identity.click();
    await single.click();
    await origin.fill("X");
    await origin.fill(next);
    await blend.click();
    await expect(origin).toHaveValue("블렌드");
    await detail.click();
    await expect(ratio).toHaveValue("");
    await ratio.fill(RATIO);
  }

  // 싱글로 바꾼 뒤 비율을 직접 고쳤다 비워도 마찬가지다 — 옛 비율은 버린다
  await identity.click();
  await origin.fill("ETHIOPIA");
  await single.click();
  await detail.click();
  await ratio.fill("X");
  await ratio.fill("");
  await identity.click();
  await blend.click();
  await expect(origin).toHaveValue("블렌드");
  await detail.click();
  await expect(ratio).toHaveValue("");

  // 산지 없이 비율만 있던 원두는 바로 되돌리면 비율을 살리면서 빈 산지도 채운다
  await ratio.fill(RATIO);
  await identity.click();
  await origin.fill("");
  await single.click();
  await blend.click();
  await expect(origin).toHaveValue("블렌드");
  await detail.click();
  await expect(ratio).toHaveValue(RATIO);
});

// 프린터 연결 API가 없는 브라우저(Safari·Firefox·iPhone): 인쇄 버튼은 꺼진 채 이유를 말하고,
// 같은 화면에서 PNG로 내려받는 길은 열려 있다.
test("랩: 연결 API가 없는 브라우저에선 인쇄가 꺼지고 PNG로 받을 수 있다", async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of ["serial", "bluetooth"]) {
      delete (Navigator.prototype as unknown as Record<string, unknown>)[k];
    }
  });
  await login(page);
  await page.goto("/lab/?print=TEST26-001");

  const stage = page.locator(".print-stage");
  await expect(stage.getByRole("button", { name: "Niimbot으로 인쇄" })).toBeDisabled();
  await expect(stage.getByText(/Chrome이나 Edge/)).toBeVisible();
  await expect(stage.getByText(/beacio/)).toHaveCount(0);
  await expect(stage.getByRole("button", { name: "PNG 내려받기" })).toBeEnabled();
});

// 재인쇄는 덱에서 시작한다(#141) — 카드 메뉴 → 라벨 인쇄, 두 번이면 인쇄 버튼 앞이다. 수정 폼은 거치지 않고,
// 뒤로가기는 등록 화면이 아니라 떠나온 덱으로 돌아간다.
test("재인쇄: 덱 카드 메뉴에서 인쇄 화면으로 바로 가고, 뒤로가기는 덱으로 돌아온다", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "덱 →", exact: true }).click();
  await expect(page).toHaveURL(/\/deck$/);

  await page.locator("#filter").fill("TEST26-001");
  await page.locator('.wcard[data-key="TEST26-001"] .wcard-menu').click();
  await page.getByRole("button", { name: "라벨 인쇄 →" }).click();

  const stage = page.locator(".print-stage");
  await expect(stage).toContainText("TEST26-001");
  await expect(stage.locator(".preview-wrap img")).toBeVisible();
  await expect(page.locator(".register-bar")).toHaveCount(0); // 수정 폼을 거치지 않았다
  expect(new URL(page.url()).search, "주소를 정리해 새로고침에 되살아나지 않는다").toBe("");
  const print = stage.getByRole("button", { name: /라벨 인쇄|Niimbot으로 인쇄/ }).first();
  const png = stage.getByRole("button", { name: "PNG 내려받기" });
  await expect(print).toBeVisible();
  const [pb, nb] = [await print.boundingBox(), await png.boundingBox()];
  expect(pb && nb && pb.y < nb.y, "인쇄가 다운로드보다 위").toBeTruthy();

  await page.goBack();
  await expect(page).toHaveURL(/\/deck$/);
});

// 필수칸 오류가 사라질 때 아래 버튼이 위로 밀려, 누르려던 손가락 밑에서 버튼이 움직였다(#204).
test("랩: 막힌 스텝의 필수칸 문구는 칸을 채워 사라져도 자리를 지켜 버튼이 움직이지 않는다", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  const next = page.getByRole("button", { name: /확인하고 다음/ });
  await next.click();
  const blocked = page.locator(".step-blocked");
  await expect(blocked).toContainText("필수");
  const before = await next.boundingBox();
  await page.getByPlaceholder("SEY", { exact: true }).fill("LAYOUT ROASTERY");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
  await expect(blocked).toHaveText("");
  expect((await next.boundingBox())?.y).toBe(before?.y);
});

// 정보 수정도 덱에서 시작한다 — 이미 입력 칸으로 열리므로 기록을 더 쌓지 않아, 뒤로가기 한 번에 덱으로 돌아간다.
test("정보 수정: 덱 카드 메뉴에서 편집으로 열고, 뒤로가기 한 번에 덱으로 돌아온다", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "덱 →", exact: true }).click();
  await expect(page).toHaveURL(/\/deck$/);

  await page.locator("#filter").fill("TEST26-001");
  await page.locator('.wcard[data-key="TEST26-001"] .wcard-menu').click();
  await page.getByRole("button", { name: "정보 수정 →" }).click();
  await expect(page.locator(".register-bar")).toContainText("TEST26-001 를 수정 중입니다");

  await page.goBack();
  await expect(page).toHaveURL(/\/deck$/);
});

// 삭제는 되돌릴 수 없고 인쇄된 라벨의 QR까지 죽인다(#197). 브라우저 confirm 대신 확인 시트로 묻고, 같은 시트에서
// 덜 파괴적인 숨기기를 권한다. 취소·Esc는 아무것도 바꾸지 않고 포커스를 연 카드 메뉴(⋯)로 돌려준다.
test("덱: 삭제는 확인 시트로 묻고, 취소·Esc는 그대로 두며, 보관을 함께 권한다", async ({ page }) => {
  const native: string[] = [];
  page.on("dialog", (d) => {
    native.push(d.message());
    void d.dismiss();
  });
  await login(page);
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  const res = await page.request.post("/api/beans", {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      ROASTERY: "SHEET ROASTERY",
      ORIGIN: "KENYA",
      COFFEE_NAME: `Sheet ${Date.now().toString(36)}`,
      VARIETY: "SL28",
      PROCESS: "Washed",
      ROAST_DATE: "26.06.01",
    },
  });
  const { key } = (await res.json()) as { key: string };
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "DELETE" || r.method() === "PATCH")
      writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });

  await page.goto("/deck");
  await page.locator("#filter").fill(key);
  const card = page.locator(`.wcard[data-key="${key}"]`);
  const menu = card.locator(".wcard-menu");
  const sheet = page.getByRole("dialog", { name: `${key} 를 삭제할까요?` });
  const menuSheet = page.locator("#sheet-backdrop");
  const archiveItem = menuSheet.locator('[data-act="archive"]');

  // 카드 메뉴의 보관 버튼은 이름이 "보관"이고, 공개 유지 안내는 설명으로 읽힌다
  await menu.click();
  await expect(archiveItem).toHaveAccessibleName("보관");
  await expect(archiveItem).toHaveAccessibleDescription("보관해도 QR 카드는 계속 공개돼요");
  await expect(archiveItem.locator(".sheet-sub")).toBeVisible();
  await menuSheet.getByRole("button", { name: "취소", exact: true }).click();
  const openDelete = async () => {
    await menu.click();
    await page.locator("#sheet-backdrop").getByRole("button", { name: "삭제", exact: true }).click();
    await expect(sheet).toBeVisible();
  };

  // 되돌릴 수 없는 동작 앞이라 처음 포커스는 취소 — 엔터 한 번에 지워지지 않는다
  await openDelete();
  await expect(sheet).toContainText("라벨을 이미 인쇄했다면 보관을 권합니다");
  await expect(sheet.getByRole("button", { name: "취소" })).toBeFocused();
  await sheet.getByRole("button", { name: "취소" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(menu).toBeFocused();

  await openDelete();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(menu).toBeFocused();
  expect(writes, "취소·Esc는 아무것도 바꾸지 않는다").toEqual([]);

  // 보관은 덱의 보관 동작 그대로 — 카드는 남고 흐리게 맨 아래로 간다
  await openDelete();
  await sheet.getByRole("button", { name: "보관", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(card).toHaveClass(/archived/);
  expect(writes).toEqual([`PATCH /api/bean/${key}/archive`]);
  expect((await page.request.get(`/api/bean/${key}`)).status(), "보관한 원두의 QR은 그대로 열린다").toBe(200);

  // 보관한 뒤 카드 메뉴는 "보관 해제"가 되고, "보관해도…" 안내는 보이지도 읽히지도 않는다
  await menu.click();
  await expect(archiveItem).toHaveAccessibleName("보관 해제");
  await expect(archiveItem).toHaveAccessibleDescription("");
  await expect(archiveItem.locator(".sheet-sub")).toBeHidden();

  // 보관을 풀고 다시 열면 같은 시트에 안내와 설명 연결이 되살아난다 — 그 뒤 다시 보관해 둔다
  await archiveItem.click();
  await expect(card).not.toHaveClass(/archived/);
  await menu.click();
  await expect(archiveItem).toHaveAccessibleName("보관");
  await expect(archiveItem).toHaveAccessibleDescription("보관해도 QR 카드는 계속 공개돼요");
  await expect(archiveItem.locator(".sheet-sub")).toBeVisible();
  await archiveItem.click();
  await expect(card).toHaveClass(/archived/);

  // 이미 보관한 원두에는 보관을 권하지 않는다 — 덱의 보관은 토글이라 그 버튼은 보관을 푼다
  await openDelete();
  await expect(sheet.getByRole("button", { name: "보관", exact: true })).toHaveCount(0);
  await expect(sheet).not.toContainText("권합니다");
  await sheet.getByRole("button", { name: "삭제", exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(writes).toEqual([
    `PATCH /api/bean/${key}/archive`,
    `PATCH /api/bean/${key}/archive`,
    `PATCH /api/bean/${key}/archive`,
    `DELETE /api/bean/${key}`,
  ]);
  expect((await page.request.get(`/api/bean/${key}`)).status()).toBe(404);
  expect(native, "브라우저 기본 확인 창을 띄웠다").toEqual([]);
});

// 숨기기·삭제 실패는 alert() 대신 토스트로 알린다(#197) — 화면을 막지 않고, 스크린리더엔 바로 읽힌다.
test("덱: 보관이 실패하면 브라우저 alert 대신 토스트로 알린다", async ({ page }) => {
  const native: string[] = [];
  page.on("dialog", (d) => {
    native.push(d.message());
    void d.dismiss();
  });
  await login(page);
  await page.route("**/api/bean/TEST26-001/archive", (r) =>
    r.fulfill({ status: 500, json: { ok: false, error: "숨기기 서버 오류" } }),
  );
  await page.goto("/deck");
  await page.locator("#filter").fill("TEST26-001");
  await page.locator('.wcard[data-key="TEST26-001"] .wcard-menu').click();
  await page.locator("#sheet-backdrop").getByRole("button", { name: "보관", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("숨기기 서버 오류");
  await expect(page.locator('.wcard[data-key="TEST26-001"]')).not.toHaveClass(/archived/);
  expect(native, "브라우저 기본 alert를 띄웠다").toEqual([]);
});

test("랩: 덱에서 넘어온 KEY가 없으면 빈 화면 대신 이유를 말한다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-999");
  await expect(page.getByText(/TEST26-999 를 찾을 수 없습니다/)).toBeVisible();
  await expect(page.locator(".print-stage")).toHaveCount(0);
});

// 수정하다 저장하지 않고 인쇄로 넘어가면 라벨은 새 값, QR이 여는 조회 페이지는 옛 값이 된다 — 저장이 먼저다.
test("랩: 저장하지 않은 수정이 있으면 인쇄 화면으로 넘어가지 못한다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  const toPrint = page.getByRole("button", { name: "라벨 인쇄 →" });
  await expect(toPrint).toBeEnabled();

  const memo = page.locator(".register-bar"); // 화면이 편집 상태로 열렸다
  await expect(memo).toContainText("수정 중입니다");
  await page.locator(".step-head").first().click(); // 편집은 모든 스텝이 접힌 채 열린다 — 첫 스텝(로스터리)을 편다
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  const before = await roastery.inputValue();
  await roastery.fill(`${before}X`);
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 먼저 수정 저장" })).toBeDisabled();

  await roastery.fill(before); // 되돌리면 다시 갈 수 있고, 입력 화면의 문구는 따라오지 않는다
  await toPrint.click();
  await expect(page.locator(".print-stage")).toBeVisible();
  await expect(page.locator(".print-stage")).not.toContainText("수정 중입니다");
});

// 브라우저 뒤로·앞으로가기도 버튼과 같은 규칙이어야 한다 — 그렇지 않으면 버튼만 막고 길은 열려 있다.
test("랩: 저장하지 않은 수정은 뒤로가기로도 인쇄 화면에 들어가지 못한다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-001");
  await page.getByRole("button", { name: "← 입력으로" }).click();
  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  await roastery.fill(`${await roastery.inputValue()}X`);

  await page.goBack();
  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByText(/저장하지 않은 수정이 있어 인쇄 화면을 열지 않았습니다/)).toBeVisible();
  await expect(roastery).toHaveValue(/X$/);
});

// 복원은 어느 화면에서든 서랍으로 한다 — 열어 둔 원두가 바뀌었으면 미리보기도 복원한 값이어야 옛 값이 인쇄되지 않는다.
test("랩: 인쇄 화면을 열어 둔 채 CSV를 복원하면 그 원두를 다시 읽는다", async ({ page }, info) => {
  await login(page);
  const stamp = Date.now().toString(36);
  const [before, after] = [`Restore Before ${stamp}`, `Restore After ${stamp}`];
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  const res = await page.request.post("/api/beans", {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      ROASTERY: "SYNC ROASTERY",
      ORIGIN: "KENYA",
      COFFEE_NAME: before,
      VARIETY: "SL28",
      PROCESS: "Washed",
      ROAST_DATE: "26.06.01",
    },
  });
  const { key } = (await res.json()) as { key: string };

  await page.goto(`/lab/?print=${key}`);
  const preview = page.locator(".print-stage .preview-wrap img");
  await expect(preview).toHaveAttribute("alt", new RegExp(before));

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  expect(csv).toContain(before);
  const edited = info.outputPath("restore.csv");
  await writeFile(edited, csv.replace(before, after));

  await restoreFrom(page, edited);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await expect(preview).toHaveAttribute("alt", new RegExp(after));
  await expect(page.locator(".print-stage")).toContainText(`복원한 값으로 ${key} 를 다시 불러왔습니다`);
});

// 고치던 중에 복원이 그 원두를 바꾸면 덮어쓰지 않고 알린다. 저장 기준은 복원한 값이 되므로, 고치던 칸을
// 원래대로 되돌려도 여전히 "저장 안 한 수정"이다 — 옛 값으로 인쇄되지 않는다.
test("랩: 고치던 중에 CSV를 복원하면 입력을 지키고 알리며, 인쇄는 저장 뒤에만 열린다", async ({
  page,
}, info) => {
  await login(page);
  const stamp = Date.now().toString(36);
  const [before, after] = [`Dirty Before ${stamp}`, `Dirty After ${stamp}`];
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  const res = await page.request.post("/api/beans", {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      ROASTERY: "DIRTY ROASTERY",
      ORIGIN: "KENYA",
      COFFEE_NAME: before,
      VARIETY: "SL28",
      PROCESS: "Washed",
      ROAST_DATE: "26.06.01",
    },
  });
  const { key } = (await res.json()) as { key: string };

  await page.goto(`/lab/?edit=${key}`);
  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  await roastery.fill("DIRTY ROASTERYX");

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const csv = await readFile(await (await downloading).path(), "utf8");
  const edited = info.outputPath("restore-dirty.csv");
  await writeFile(edited, csv.replace(before, after));
  await restoreFrom(page, edited);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  await expect(page.getByText(`복원으로 ${key} 의 저장된 값이 바뀌었습니다`)).toBeVisible();
  await expect(roastery).toHaveValue("DIRTY ROASTERYX"); // 고치던 입력은 그대로

  await roastery.fill("DIRTY ROASTERY"); // 원래대로 되돌려도 코스 이름이 복원 값과 달라 여전히 저장이 먼저다
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 먼저 수정 저장" })).toBeDisabled();
});

// 복원은 됐는데 다시 읽지 못하면 화면이 복원 전 값일 수 있다 — 인쇄 화면에서 물리고, 다시 읽을 때까지 인쇄를 막는다.
test("랩: 복원 뒤 원두를 다시 읽지 못하면 인쇄를 막고 덱에서 다시 열도록 안내한다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-001");
  await expect(page.locator(".print-stage")).toBeVisible();

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const file = await (await downloading).path();
  await page.route("**/api/beans", (r) => r.abort());
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByText(/복원 뒤 원두를 다시 읽지 못했습니다 — 덱에서/)).toBeVisible();
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 덱에서 다시 열기" })).toBeDisabled();
});

// 다시 읽기가 한 번 실패한 뒤 다시 복원해 성공하면, 원두 값이 그대로여도 실패 문구가 남아 풀린 인쇄 버튼과 어긋나지 않는다.
test("랩: 복원 뒤 다시 읽기가 실패했다가 다음 복원에서 성공하면 실패 문구를 지운다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const file = await (await downloading).path();
  await page.route("**/api/beans", (r) => r.abort());
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByText(/복원 뒤 원두를 다시 읽지 못했습니다/)).toBeVisible();

  await page.unroute("**/api/beans");
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/beans", async (r) => {
    await gate;
    await r.continue();
  });
  await page.getByRole("button", { name: "설정" }).click();
  // 첫 복원의 "복원 완료"가 서랍에 남아 있다 — 문구가 아니라 두 번째 복원의 응답을 기다린다
  const imported = page.waitForResponse(
    (r) => r.url().includes("/api/import") && r.request().method() === "POST",
  );
  await restoreFrom(page, file); // 같은 백업 — 이 원두의 값은 바뀌지 않는다
  await imported;
  await page.keyboard.press("Escape");
  // 실패가 남아 있어도 지금은 다시 확인하는 중이다 — 덱으로 보내지 않고 확인 중이라고 말한다
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 복원한 값 확인 중" })).toBeDisabled();
  release();

  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
  await expect(page.getByText(/복원 뒤 원두를 다시 읽지 못했습니다/)).toHaveCount(0);
});

// 복원은 끝났지만 다시 읽기 응답이 오기 전에는 화면이 복원 전 값이다 — 그 사이 인쇄·내려받기·저장을 막는다.
test("랩: 복원 뒤 다시 읽기 응답이 오기 전에는 인쇄와 저장을 막는다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-001");
  const stage = page.locator(".print-stage");
  await expect(stage.getByRole("button", { name: "PNG 내려받기" })).toBeEnabled();

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const file = await (await downloading).path();
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/beans", async (r) => {
    await gate;
    await r.continue();
  });
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  // 인쇄 화면에서 쫓아내지는 않되 내려받기는 막는다
  await expect(stage).toBeVisible();
  await expect(stage.getByText(/복원한 값을 확인하는 중입니다/)).toBeVisible();
  await expect(stage.getByRole("button", { name: "PNG 내려받기" })).toBeDisabled();

  await page.getByRole("button", { name: "← 입력으로" }).click();
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 복원한 값 확인 중" })).toBeDisabled();
  // 뒤로가기로도 인쇄 화면에 다시 들어가지 못한다
  await page.goBack();
  await expect(stage).toHaveCount(0);
  await expect(page.getByText(/복원한 값을 확인하는 중입니다 — 잠시 뒤/)).toBeVisible();
  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") puts.push(r.url());
  });
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect(page.getByText(/복원한 값을 확인하는 중입니다 — 잠시 뒤/)).toBeVisible();
  expect(puts, "응답 전에는 저장 요청을 보내지 않는다").toEqual([]);

  release();
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
  // 같은 백업이라 이 원두는 그대로다 — 할 말이 없어도 "확인 중" 문구는 틀린 말이 되니 지운다
  await expect(page.getByText(/복원한 값을 확인하는 중입니다/)).toHaveCount(0);
});

// 복원 확인 잠금은 열어 둔 원두의 것이다 — 처음부터 새 원두를 등록하면 옛 응답을 기다리지 않고 인쇄할 수 있다.
test("랩: 복원 확인 중에 처음부터 새 원두를 등록하면 그 원두는 바로 인쇄할 수 있다", async ({ page }) => {
  await acceptDuplicateSheet(page);
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const file = await (await downloading).path();
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/beans", async (r) => {
    if (r.request().method() !== "GET") return r.continue(); // 등록(POST)은 막지 않는다
    await gate;
    await r.continue();
  });
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 복원한 값 확인 중" })).toBeDisabled();

  await page.getByRole("button", { name: "처음부터" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByPlaceholder("SEY", { exact: true }).fill("E2E SYNC");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
  await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  const stage = page.locator(".print-stage");
  await expect(stage).toContainText("등록 완료", { timeout: 15_000 });
  await expect(stage.getByRole("button", { name: "PNG 내려받기" })).toBeEnabled();
  await expect(stage.getByText(/복원한 값을 확인하는 중입니다/)).toHaveCount(0);
  release();
});

/** 설정 서랍에서 지금 백업을 내려받아 그 파일 경로를 준다 — 같은 백업으로 복원하면 원두는 그대로다 */
async function backupFile(page: Page): Promise<string> {
  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  return (await (await downloading).path()) as string;
}

// 복원 요청이 도는 동안 서버의 원두는 덮어써지는 중이다 — "복원 완료" 전에도 열어 둔 원두의 인쇄·저장을 막는다.
test("랩: CSV 복원 요청이 도는 동안에도 인쇄와 저장을 막는다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-001");
  const stage = page.locator(".print-stage");
  await expect(stage.getByRole("button", { name: "PNG 내려받기" })).toBeEnabled();

  const file = await backupFile(page);
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/import", async (r) => {
    await gate;
    await r.continue();
  });
  await restoreFrom(page, file);
  await expect(page.getByText("복원 중…")).toBeVisible();
  await page.keyboard.press("Escape");

  await expect(stage.getByRole("button", { name: "PNG 내려받기" })).toBeDisabled();
  await page.getByRole("button", { name: "← 입력으로" }).click();
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 복원한 값 확인 중" })).toBeDisabled();
  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") puts.push(r.url());
  });
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect(page.getByText(/복원한 값을 확인하는 중입니다 — 잠시 뒤/)).toBeVisible();
  expect(puts, "복원 요청이 도는 동안에는 저장 요청을 보내지 않는다").toEqual([]);

  release();
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled({ timeout: 15_000 });
});

// 복원은 50개씩 나눠 쓰므로 실패해도 앞 묶음은 덮어썼을 수 있다 — 실패해도 다시 읽고, 잠금은 그 응답이 푼다.
test("랩: CSV 복원이 실패해도 열어 둔 원두를 다시 읽고 잠금을 푼다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();

  const file = await backupFile(page);
  await page.route("**/api/import", (r) =>
    r.fulfill({ status: 500, json: { ok: false, error: "복원 서버 오류" } }),
  );
  const reread = page.waitForRequest((r) => r.method() === "GET" && r.url().endsWith("/api/beans"));
  await restoreFrom(page, file);
  await expect(page.getByText("복원 서버 오류")).toBeVisible();
  await reread;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
});

// 복원한 목록에 열어 둔 원두가 없으면(다른 화면에서 지움) 잠금만 풀고 남으면 없는 KEY의 QR을 인쇄하게 된다.
test("랩: 복원 뒤 열어 둔 원두가 목록에 없으면 인쇄를 막고 알린다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-001");
  await expect(page.locator(".print-stage")).toBeVisible();

  const file = await backupFile(page);
  await page.route("**/api/beans", async (r) => {
    if (r.request().method() !== "GET") return r.continue();
    const res = await r.fetch();
    const json = (await res.json()) as { beans: { KEY: string }[] };
    json.beans = json.beans.filter((b) => b.KEY !== "TEST26-001");
    await r.fulfill({ response: res, json });
  });
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByText(/TEST26-001 가 원두 목록에 없습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 목록에 없는 원두" })).toBeDisabled();
  // 지워진 KEY로 저장을 보내지 않고, "다시 읽지 못했다"는 엉뚱한 안내도 하지 않는다
  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") puts.push(r.url());
  });
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect(page.getByText(/TEST26-001 가 원두 목록에 없습니다/)).toBeVisible();
  await expect(page.getByText(/다시 읽지 못했습니다/)).toHaveCount(0);
  expect(puts).toEqual([]);
});

/** 편집 화면의 수정 저장(PUT)을 release()까지 붙잡는다 — puts는 보낸 저장 요청 */
async function holdSave(page: Page) {
  const puts: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/bean/TEST26-001", async (r) => {
    if (r.request().method() !== "PUT") return r.continue();
    puts.push(r.request().url());
    await gate;
    await r.continue();
  });
  return { puts, release: () => release() };
}

// 응답을 기다리는 동안 고친 칸은 서버에 없다 — 인쇄 화면으로 넘기면 라벨과 QR 조회 페이지가 어긋난다.
test("랩: 저장 응답을 기다리는 동안 고친 칸이 있으면 인쇄로 넘기지 않고, 두 번 눌러도 한 번만 보낸다", async ({
  page,
}) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  const before = await roastery.inputValue();

  const { puts, release } = await holdSave(page);
  const save = page.getByRole("button", { name: /^수정 저장/ });
  await save.click();
  await expect.poll(() => puts.length).toBe(1);
  await save.click();
  await roastery.fill(`${before}X`);
  release();

  await expect(page.getByText(/저장하는 동안 고친 내용은 아직 저장되지 않았습니다/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 먼저 수정 저장" })).toBeDisabled();
  expect(puts, "응답을 기다리는 동안 다시 눌러도 저장 요청은 하나다").toHaveLength(1);
  await roastery.fill(before);
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
});

// 저장 응답 전에는 서버 값이 정해지지 않았다 — 칸을 되돌려 "수정 없음"이 돼도 인쇄 화면에 들이지 않는다.
test("랩: 저장 응답을 기다리는 동안에는 인쇄 화면에 들어가지 못한다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  const before = await roastery.inputValue();
  await roastery.fill(`${before}X`);

  const { puts, release } = await holdSave(page);
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect.poll(() => puts.length).toBe(1);
  await roastery.fill(before); // 되돌려도 서버에는 X가 붙은 값이 가는 중이다
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 저장 중" })).toBeDisabled();
  release();
  await expect(page.getByText(/저장하는 동안 고친 내용은 아직 저장되지 않았습니다/)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator(".print-stage")).toHaveCount(0);
  // 되돌린 값으로 다시 저장해 시드를 원래대로 둔다
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect(page.locator(".print-stage")).toBeVisible({ timeout: 15_000 });
});

// 저장과 복원이 서버에서 겹치면 어느 쪽이 나중에 썼는지 몰라 화면을 맞출 수 없다 — 둘은 서로 배제한다.
test("랩: 저장 응답을 기다리는 동안에는 CSV 복원을 묻지도 보내지도 않는다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();

  const file = await backupFile(page);
  await page.keyboard.press("Escape");
  const imports: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/import")) imports.push(r.url());
  });
  const { puts, release } = await holdSave(page);
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect.poll(() => puts.length).toBe(1);
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByLabel("복원할 CSV 파일").setInputFiles(file);
  await expect(page.getByText(/원두를 저장하는 중입니다 — 저장이 끝나면 다시 복원해 주세요/)).toBeVisible();
  expect(imports, "저장 중에는 복원 요청을 보내지 않는다").toEqual([]);
  // 저장이 도는 중에 묻고 나서 "복원"을 거절하지 않는다 — 아예 묻지 않는다
  await expect(
    page.getByRole("dialog", { name: RESTORE_SHEET }),
    "저장 중에는 복원을 묻지 않는다",
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  release();
  await expect(page.locator(".print-stage")).toBeVisible({ timeout: 15_000 });
  // 저장이 끝나면 복원할 수 있다
  await page.getByRole("button", { name: "설정" }).click();
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
});

test("랩: CSV 복원이 도는 동안에는 새 원두 등록을 묻지도 보내지도 않는다", async ({ page }) => {
  await login(page);
  const fillGateBean = async () => {
    await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
    await page.getByPlaceholder("SEY", { exact: true }).fill("E2E GATE");
    await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
    await page.getByRole("button", { name: /확인하고 다음/ }).click();
    await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
    await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");
  };
  // 같은 원두를 먼저 등록해 둔다 — 아래의 등록은 중복 확인 시트가 뜰 자리다.
  // (e2e DB가 실행 간 유지돼 이 첫 등록도 두 번째 실행부터는 중복으로 걸린다 — 그때만 답한다)
  const dupSheet = await acceptDuplicateSheet(page);
  await fillGateBean();
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  await expect(page.locator(".print-stage")).toContainText("등록 완료", { timeout: 15_000 });
  await page.removeLocatorHandler(dupSheet);
  await page.getByRole("button", { name: "새 원두 등록" }).click();

  const file = await backupFile(page);
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/import", async (r) => {
    await gate;
    await r.continue();
  });
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/beans")) posts.push(r.url());
  });
  await restoreFrom(page, file);
  await expect(page.getByText("복원 중…")).toBeVisible();
  await page.keyboard.press("Escape");

  await fillGateBean();
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  await expect(page.getByText(/CSV 복원이 도는 중입니다 — 복원이 끝나면 다시 눌러 주세요/)).toBeVisible();
  expect(posts, "복원 중에는 등록 요청을 보내지 않는다").toEqual([]);
  // 복원이 도는 중에 중복을 묻고 나서 등록을 거절하지 않는다 — 아예 묻지 않는다
  await expect(dupSheet, "복원 중에는 중복을 묻지 않는다").toHaveCount(0);

  // 복원이 끝나면(잠금이 풀린 뒤 일어나는 다시 읽기로 확인) 한 번만 눌러 등록한다
  const reread = page.waitForRequest((r) => r.method() === "GET" && r.url().endsWith("/api/beans"));
  release();
  await reread;
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  // 복원이 끝나면 중복을 묻는다 — 답하기 전에는 보내지 않는다
  await expect(dupSheet).toBeVisible();
  expect(posts, "중복 확인에 답하기 전에 등록을 보냈다").toEqual([]);
  await answerSheet(page, DUP_SHEET, "그래도 새로 등록");
  await expect.poll(() => posts.length).toBeGreaterThan(0);
  await expect(page.locator(".print-stage")).toContainText("등록 완료", { timeout: 15_000 });
});

// 새 원두 입력 중에 끝난 복원은 맞출 원두가 없다 — 그 다시 읽기 응답 전에 등록한 새 원두에 복원 맞추기를 걸지 않는다.
test("랩: 새 원두 입력 중 복원이 끝나고 다시 읽기 전에 등록해도 새 원두를 복원 맞추기로 잠그지 않는다", async ({
  page,
}) => {
  await acceptDuplicateSheet(page);
  await login(page);
  const file = await backupFile(page);
  let gets = 0;
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/beans", async (r) => {
    if (r.request().method() !== "GET") return r.continue();
    gets += 1;
    if (gets === 1) {
      await gate; // 복원 뒤 다시 읽기 — 등록이 끝날 때까지 잡아 둔다
      return r.continue();
    }
    return r.fulfill({ status: 500, json: { ok: false, error: "목록 오류" } }); // 등록 뒤 다시 읽기는 실패
  });
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => gets).toBe(1);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByPlaceholder("SEY", { exact: true }).fill("E2E LATE");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
  await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  const stage = page.locator(".print-stage");
  await expect(stage).toContainText("등록 완료", { timeout: 15_000 });
  await expect.poll(() => gets).toBe(2);
  await page.waitForTimeout(300); // 실패한 다시 읽기가 반영될 틈
  await expect(stage).toBeVisible();
  await expect(page.getByText(/복원 뒤 원두를 다시 읽지 못했습니다/)).toHaveCount(0);
  release();
});

// 로그아웃하면 설정 서랍이 사라진다 — 그 전에 보낸 복원이 같은 계정으로 다시 로그인한 뒤에 끝나면,
// 새 화면은 복원 전 목록을 들고 있으니 다시 읽어야 한다.
test("랩: 로그아웃 전에 보낸 복원이 같은 계정으로 다시 로그인한 뒤 끝나면 원두를 다시 읽는다", async ({
  page,
}) => {
  await login(page);
  const file = await backupFile(page);
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let served = () => {};
  const atServer = new Promise<void>((r) => {
    served = r;
  });
  await page.route("**/api/import", async (r) => {
    // 서버는 로그아웃 전에 복원을 끝냈고, 응답만 늦게 도착한다(로그아웃 뒤에 보내면 폐기된 세션이라 401)
    const res = await r.fetch();
    served();
    await gate;
    await r.fulfill({ response: res });
  });
  await restoreFrom(page, file);
  await atServer;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "로그아웃" }).click();
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  const firstRead = page.waitForResponse(
    (r) => r.request().method() === "GET" && r.url().endsWith("/api/beans"),
  );
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await firstRead;

  const reads: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().endsWith("/api/beans")) reads.push(r.url());
  });
  release();
  await expect
    .poll(() => reads.length, { message: "늦게 끝난 복원 뒤에 다시 읽지 않았다" })
    .toBeGreaterThan(0);
});

// 응답이 늦게 와도 그사이 처음부터 시작한 화면을 앞 원두의 인쇄 화면으로 바꾸지 않는다.
test("랩: 저장 응답을 기다리는 동안 처음부터 누르면 늦게 온 응답이 새 화면을 바꾸지 않는다", async ({
  page,
}) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();

  const { puts, release } = await holdSave(page);
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect.poll(() => puts.length).toBe(1);
  await page.getByRole("button", { name: "처음부터" }).click();
  await expect(page.getByRole("button", { name: /직접 입력으로 시작하기/ })).toBeVisible();
  const answered = page.waitForResponse((r) => r.request().method() === "PUT");
  release();
  await answered;

  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /직접 입력으로 시작하기/ })).toBeVisible();
});

// 다시 읽기에 실패한 동안은 앞으로가기로도 인쇄 화면에 가지 못하고, 수정 저장은 복원 값을 덮어쓰기 전에 묻는다.
test("랩: 복원 뒤 다시 읽지 못하면 앞으로가기도 막고, 저장은 덮어쓰기 전에 묻는다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await page.getByRole("button", { name: "라벨 인쇄 →" }).click();
  await expect(page.locator(".print-stage")).toBeVisible();
  await page.goBack(); // 앞으로가기 기록에 인쇄 화면을 남겨 둔다

  await page.getByRole("button", { name: "설정" }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const file = await (await downloading).path();
  await page.route("**/api/beans", (r) => r.abort());
  await restoreFrom(page, file);
  await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  // 다시 읽기 실패가 반영된 뒤에 탐색한다 — 그 전이면 뒤로가기 차단이 아니라 실패 처리가 화면을 되돌려 거짓 통과한다
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 덱에서 다시 열기" })).toBeDisabled();

  await page.goForward();
  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByText(/복원 뒤 원두를 다시 읽지 못했습니다/)).toBeVisible();

  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") puts.push(r.url());
  });
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect(page.getByRole("dialog", { name: OVERWRITE_SHEET })).toContainText("방금 복원한 값을");
  await answerSheet(page, OVERWRITE_SHEET, "취소");
  await expect(page.getByText(/복원 뒤 원두를 다시 읽지 못했습니다/)).toBeVisible();
  expect(puts, "거절하면 저장 요청을 보내지 않는다").toEqual([]);

  // 받아들이면 저장하고, 저장한 값이 서버의 값이 되므로 잠금이 풀려 인쇄 화면으로 넘어간다.
  // 거절한 뒤에도 다시 묻는다 — 두 번째 저장도 시트에 답해야 나간다
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await answerSheet(page, OVERWRITE_SHEET, "덮어쓰고 저장");
  await expect(page.locator(".print-stage")).toBeVisible({ timeout: 15_000 });
  expect(puts.filter((u) => u.endsWith("/api/bean/TEST26-001"))).toHaveLength(1);

  // 인쇄 화면에서 입력으로 돌아와도 잠금이 풀려 있다
  await page.getByRole("button", { name: "← 입력으로" }).click();
  await expect(page.getByRole("button", { name: "라벨 인쇄 →" })).toBeEnabled();
});

// 새 원두를 쓰는 중이면 인쇄 화면은 원래 없다 — 뒤로가기가 그 기록에 닿아도 말없이 입력에 머문다.
test("랩: 새 원두를 쓰다 뒤로가기로 인쇄 기록에 닿으면 조용히 입력에 머문다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?print=TEST26-001");
  await page.getByRole("button", { name: "새 원두 등록" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByPlaceholder("SEY", { exact: true }).fill("NEWBEAN");

  await page.goBack();
  await expect(page.locator(".print-stage")).toHaveCount(0);
  await expect(page.getByPlaceholder("SEY", { exact: true })).toHaveValue("NEWBEAN");
  await expect(page.getByText(/저장하지 않은 수정이 있어/)).toHaveCount(0);
});

// 앞으로가기로 인쇄 화면에 갈 때도 버튼과 같이 입력 화면의 문구(오류 포함)를 끌고 가지 않는다.
test("랩: 앞으로가기로 인쇄 화면에 가면 입력 화면의 문구가 따라오지 않는다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await page.getByRole("button", { name: "라벨 인쇄 →" }).click();
  await expect(page.locator(".print-stage")).toBeVisible();
  await page.goBack();

  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  const before = await roastery.inputValue();
  await roastery.fill("");
  await page.getByRole("button", { name: /^수정 저장/ }).click();
  await expect(page.getByText(/필수 항목을 입력하세요/)).toBeVisible();
  await roastery.fill(before);

  await page.goForward();
  await expect(page.locator(".print-stage")).toBeVisible();
  await expect(page.getByText(/필수 항목을 입력하세요/)).toHaveCount(0);
});

// 목록 조회가 잠깐 실패했으면 새로고침이 곧 재시도여야 한다 — 덱에서 받은 주소를 지우지 않는다.
test("랩: 원두를 불러오지 못하면 덱에서 받은 주소를 남겨 새로고침으로 다시 연다", async ({ page }) => {
  await login(page);
  await page.route("**/api/beans", (r) => r.abort());
  await page.goto("/lab/?print=TEST26-001");
  await expect(page.getByText(/원두를 불러오지 못해 TEST26-001/)).toBeVisible();
  expect(new URL(page.url()).search).toBe("?print=TEST26-001");

  await page.unroute("**/api/beans");
  await page.reload();
  await expect(page.locator(".print-stage")).toContainText("TEST26-001");
});

// 덱은 다른 페이지라 넘어가면 쓰던 폼이 사라진다 — 저장 안 한 입력이 있을 때만 붙잡는다.
test("랩: 저장하지 않은 입력이 있을 때만 덱으로 떠나기 전에 묻는다", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  await roastery.fill("UNSAVED");

  const asked: string[] = [];
  page.once("dialog", (d) => {
    asked.push(d.type());
    void d.dismiss();
  });
  await page.getByRole("link", { name: "덱 →", exact: true }).click();
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expect(roastery).toHaveValue("UNSAVED"); // 남기로 하면 입력이 그대로다

  await roastery.fill("");
  page.on("dialog", (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await page.getByRole("link", { name: "덱 →", exact: true }).click();
  await expect(page).toHaveURL(/\/deck$/);
  expect(asked).toEqual(["beforeunload"]);
});

// CSV 백업·복원은 설정 서랍에 있다(#141). 결과 문구는 서랍을 닫았다 열어도 남아야 한다.
test("랩: 설정 서랍에서 CSV를 내려받고 그 파일로 복원한다", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "설정" }).click();

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toBe("bean_sheet_TEST.csv");
  await expect(page.getByText("CSV 백업 저장 완료")).toBeVisible();

  await restoreFrom(page, await file.path());
  await expect(page.getByText(/복원 완료 — 추가 0 · 덮어쓰기 \d+/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "설정" })).toHaveCount(0);
  await page.getByRole("button", { name: "설정" }).click();
  await expect(page.getByText(/복원 완료/)).toBeVisible();
});

// 확인 시트에서 취소하면 아무 일도 없다(#197). 시트는 서랍 위에 뜨지만 시트를 누르거나 Esc를 눌러도 서랍까지
// 닫히지 않는다 — 묻던 자리(서랍)에 그대로 머문다.
test("랩: 복원 확인 시트에서 취소하거나 Esc를 누르면 복원하지 않고 서랍에 머문다", async ({ page }) => {
  await login(page);
  const file = await backupFile(page);
  const imports: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/import")) imports.push(r.url());
  });
  const sheet = page.getByRole("dialog", { name: RESTORE_SHEET });
  const drawer = page.getByRole("dialog", { name: "설정" });

  // 사람처럼 "백업 복원"을 눌러 파일을 고른다 — 닫으면 포커스가 이 버튼으로 돌아와야 한다
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "백업 복원" }).click();
  await (await chooser).setFiles(file);
  await expect(sheet).toContainText("백업 내용으로 덮어씁니다");
  await expect(sheet.getByRole("button", { name: "취소" })).toBeFocused(); // 덮어쓰기 앞이라 취소가 먼저
  await answerSheet(page, RESTORE_SHEET, "취소");
  await expect(drawer).toBeVisible();
  await expect(page.getByRole("button", { name: "백업 복원" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "백업 복원" })).toBeFocused(); // 연 자리로 돌아온다

  await page.getByLabel("복원할 CSV 파일").setInputFiles(file);
  await expect(sheet).toBeVisible();
  // 제목을 눌러 포커스가 버튼에서 빠져도 Esc는 시트만 닫는다 — 뒤의 서랍까지 닫히면 묻던 자리를 잃는다
  await sheet.getByRole("heading").click();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(drawer).toBeVisible();
  expect(imports, "취소하면 복원을 보내지 않는다").toEqual([]);
});

// 같은 원두를 또 등록하려 하면 확인 시트로 묻고, "등록 취소"면 보내지 않고 기존 KEY를 알려 준다.
test("랩: 중복 확인 시트에서 등록을 취소하면 보내지 않고 기존 KEY를 알린다", async ({ page }) => {
  await login(page);
  const roastery = `E2E CANCEL ${Date.now().toString(36)}`.toUpperCase();
  const fill = async () => {
    await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
    await page.getByPlaceholder("SEY", { exact: true }).fill(roastery);
    await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
    await page.getByRole("button", { name: /확인하고 다음/ }).click();
    await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
    await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");
  };
  await fill();
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  const stage = page.locator(".print-stage");
  await expect(stage).toContainText("등록 완료", { timeout: 15_000 });
  const key = (await stage.textContent())?.match(/TEST\d{2}-\d{3}/)?.[0] as string;
  await page.getByRole("button", { name: "새 원두 등록" }).click();

  await fill();
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/api/beans")) posts.push(r.url());
  });
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  await expect(page.getByRole("dialog", { name: DUP_SHEET })).toContainText(key);
  await answerSheet(page, DUP_SHEET, "등록 취소");
  await expect(page.getByText(`등록을 취소했습니다 — 기존 ${key}는`)).toBeVisible();
  await expect(stage).toHaveCount(0);
  expect(posts, "취소하면 등록을 보내지 않는다").toEqual([]);
});

// 모바일 클라우드 파일은 읽기가 실패할 수 있다 — 조용히 끝내지 않고 알리며, 버튼 잠금도 풀린다.
test("랩: 백업 파일을 읽지 못하면 알리고 다시 고를 수 있다", async ({ page }) => {
  await page.addInitScript(() => {
    File.prototype.text = () => Promise.reject(new Error("NotReadableError"));
  });
  await login(page);
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByLabel("복원할 CSV 파일").setInputFiles({
    name: "b.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("KEY\n"),
  });
  await expect(page.getByText(/파일을 읽지 못했습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: "백업 복원" })).toBeEnabled();
});

// 백업 내려받기 응답이 로그아웃 뒤에 와도, 이전 계정의 파일을 내려받지 않는다.
test("랩: 로그아웃 전에 누른 백업 다운로드가 늦게 끝나도 파일을 내려받지 않는다", async ({ page }) => {
  await login(page);
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let answered = () => {};
  const done = new Promise<void>((r) => {
    answered = r;
  });
  await page.route("**/api/export.csv", async (r) => {
    await gate;
    // 서버로 넘기면 로그아웃으로 폐기된 세션이라 401이 된다 — 로그아웃 전에 서버가 이미 답한 상황을 만든다
    await r.fulfill({ status: 200, contentType: "text/csv", body: "KEY\n" });
    answered();
  });
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.getByRole("button", { name: "설정" }).click();
  const sent = page.waitForRequest((r) => r.url().includes("/api/export.csv"));
  await page.getByRole("button", { name: "백업 다운로드" }).click();
  await sent;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(page.getByRole("button", { name: "이 브라우저에 로그인" })).toBeVisible();

  release();
  await done;
  await page.waitForTimeout(500); // 버려야 할 내려받기가 돌 틈
  expect(downloads, "로그아웃 뒤에 이전 계정의 백업을 내려받았다").toEqual([]);
});

// 큰 파일을 읽는 동안 로그아웃하면, 읽기가 끝나도 묻거나 이전 계정 토큰으로 복원을 보내지 않는다.
test("랩: 로그아웃 전에 고른 백업 파일 읽기가 늦게 끝나도 복원하지 않는다", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { finishRead?: () => void };
    File.prototype.text = () =>
      new Promise<string>((res) => {
        w.finishRead = () => res("KEY\n");
      });
  });
  const imports: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/import")) imports.push(r.url());
  });
  await login(page);
  await page.getByRole("button", { name: "설정" }).click();
  await page.getByLabel("복원할 CSV 파일").setInputFiles({
    name: "b.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("KEY\n"),
  });
  await page.waitForFunction(
    () => typeof (window as unknown as { finishRead?: () => void }).finishRead === "function",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(page.getByRole("button", { name: "이 브라우저에 로그인" })).toBeVisible();

  await page.evaluate(() => (window as unknown as { finishRead: () => void }).finishRead());
  await page.waitForTimeout(500); // 버려야 할 확인 창·요청이 돌 틈
  await expect(
    page.getByRole("dialog", { name: RESTORE_SHEET }),
    "로그인 화면 위에 복원을 물었다",
  ).toHaveCount(0);
  expect(imports, "이전 계정 토큰으로 복원을 보냈다").toEqual([]);
});

// 로그아웃하고 다시 로그인한 뒤에 이전 세션의 복원이 401로 끝나도, 새 세션을 로그아웃시키지 않는다.
test("랩: 로그아웃 전에 보낸 복원이 늦게 401로 끝나도 새 세션은 그대로다", async ({ page }) => {
  await login(page);
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let answered = () => {};
  const done = new Promise<void>((r) => {
    answered = r;
  });
  await page.route("**/api/import", async (r) => {
    await gate;
    await r.fulfill({
      status: 401,
      contentType: "application/json",
      body: '{"ok":false,"error":"unauthorized"}',
    });
    answered();
  });
  await page.getByRole("button", { name: "설정" }).click();
  const sent = page.waitForRequest((r) => r.url().includes("/api/import"));
  await restoreFrom(page, {
    name: "b.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("KEY\n"),
  });
  await sent;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "로그아웃" }).click();
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  release();
  await done;
  await page.waitForTimeout(300); // 버려야 할 콜백이 돌 틈
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
  await expect(page.locator(".auth-notice")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("bh_session"))).not.toBeNull();
});

// 필수 항목의 강제 지점은 두 곳이다. "확인하고 다음"은 이 스텝을 봤다는 선언이라 빈 채로 통과하면
// 그 선언이 거짓이 되고, 등록은 서버가 어차피 막으므로 사용자를 그 칸까지 데려다주는 것이 일이다.
// 반면 헤더로 다른 스텝을 여는 길은 계속 열려 있어야 한다 — 뒤를 보고 앞을 정하는 것이 이 화면의 일이다.
test("랩: 필수 칸이 비면 확인이 막히고, 등록은 그 스텝으로 데려간다", async ({ page }) => {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();

  // 산지를 비운 채 확인 → 막히고 이유가 그 자리에 뜬다
  await page.getByPlaceholder("SEY", { exact: true }).fill("BLOCK TEST");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await expect(page.getByText(/필수 1칸을 채워야 확인할 수 있습니다/)).toBeVisible();
  // 다음 스텝으로 넘어가지 않았다 — 스텝 1이 그대로 열려 있다
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toBeVisible();

  // 채우면 통과하고 다음 스텝이 열린다
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await expect(page.getByPlaceholder("Washed", { exact: true })).toBeVisible();

  // 품종을 비운 채 다른 스텝(상세)으로 옮겨 간다 — 헤더 점프는 막지 않는다
  await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
  await page.getByRole("button", { name: /상세 \(선택\)/ }).click();
  await expect(page.getByPlaceholder("SL9", { exact: true })).toBeHidden();

  // 등록 → 문구만 띄우는 게 아니라 비어 있는 칸이 있는 스텝을 열어 준다
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  await expect(page.getByPlaceholder("SL9", { exact: true })).toBeVisible();
});

// 세션 토큰은 90일 고정 만료라, 실서비스 전환 시점에 로그인한 세션들이 한꺼번에 만료된다.
// 예전엔 랩에 401 처리 경로가 없어 목록이 조용히 비고 저장 때마다 "인증 실패 — 유저코드와
// 암호를 확인하세요"만 떴다(덱은 처리하는데 랩만 빠져 있었다).
// 한글은 조합 중에 친 Enter가 "글자 확정"이다. Chrome은 그 keydown(isComposing)과 확정 뒤 keydown을 둘 다
// 보내므로, 조합 중 Enter를 "담기"로 받으면 Enter 한 번에 노트가 둘 담긴다(남은 글자나 첫 후보 Floral).
// 실제 IME는 띄울 수 없어 브라우저가 보내는 두 keydown을 그대로 재현한다.
test("랩: 향미 피커는 한글 조합 중의 Enter를 담기로 받지 않는다", async ({ page }) => {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByRole("button", { name: /플레이버 · 커피 이름/ }).click();

  const search = page.getByRole("combobox", { name: "향미 검색" });
  await search.fill("자스민");
  await expect(page.getByRole("option", { name: /Jasmine/ })).toBeVisible();

  // ① 조합 중 Enter — 아무것도 담기지 않고 친 글자도 그대로다
  await search.evaluate((node) =>
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true })),
  );
  await expect(page.locator(".note-token")).toHaveCount(0);
  await expect(search).toHaveValue("자스민");

  // ② 확정 뒤 Enter — 그제야 한 번 담긴다
  await search.press("Enter");
  await expect(page.locator(".note-token")).toHaveCount(1);
  await expect(page.locator(".note-token")).toContainText("Jasmine");
  await expect(search).toHaveValue("");
});

// 어휘와 한두 글자 다른 말은 담기 전에 "혹시 …인가요?"를 내민다(#125). Enter는 제안을 담고,
// 어휘에 없는 진짜 새 말일 수 있으니 "그대로 담기"도 함께 남는다(강제하지 않는다).
test("랩: 향미 피커는 오타에 어휘 표기를 제안하고, 그대로 담기도 남긴다", async ({ page }) => {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByRole("button", { name: /플레이버 · 커피 이름/ }).click();

  const search = page.getByRole("combobox", { name: "향미 검색" });
  const tokens = page.locator(".note-token");

  // ① 제안을 받아들이면(Enter) 어휘 표기로 담긴다
  await search.fill("Bergamott");
  await expect(page.getByRole("option", { name: /혹시 Bergamot인가요\?/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /그대로 담기/ })).toBeVisible();
  await search.press("Enter");
  await expect(tokens).toHaveCount(1);
  await expect(tokens.first()).toHaveText(/^Bergamot\b/);

  // ② 거절하면 친 그대로 담긴다
  await search.fill("Lycheee");
  await expect(page.getByRole("option", { name: /혹시 Lychee인가요\?/ })).toBeVisible();
  await page.getByRole("option", { name: /그대로 담기/ }).click();
  await expect(tokens).toHaveCount(2);
  await expect(tokens.nth(1)).toHaveText(/^Lycheee\b/);

  // ③ 비슷한 어휘가 없는 말에는 제안이 없다
  await search.fill("Yakult");
  await expect(page.getByRole("option", { name: /그대로 담기/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /혹시/ })).toHaveCount(0);
});

// 상세 스텝은 값이 있거나 꺼낸 칸만 그린다(#77). 고정 칸을 다 펼치면 대부분 빈 채로 남기 때문이다.
test("랩: 상세 칸은 '+ 항목 추가'로 꺼내고, 빈 채로 꺼낸 칸은 닫을 수 있다", async ({ page }) => {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByRole("button", { name: /상세 \(선택\)/ }).click();

  // 처음엔 아무 칸도 없다 — 추가 목록만
  const add = page.getByRole("combobox", { name: "상세 항목 추가" });
  await expect(add).toBeVisible();
  await expect(page.getByPlaceholder("Finca El Paraiso")).toHaveCount(0);

  // 꺼내면 그 칸이 생기고 포커스가 간다. 꺼낸 칸은 목록에서 빠진다
  await add.selectOption({ label: "농장" });
  const farm = page.getByPlaceholder("Finca El Paraiso");
  await expect(farm).toBeFocused();
  await expect(add.locator("option", { hasText: "농장" })).toHaveCount(0);

  // 값이 있으면 닫기 단추가 없고, 지우는 중에도 칸이 사라지지 않는다
  await farm.fill("La Cabaña");
  await expect(page.getByRole("button", { name: "농장 칸 닫기" })).toHaveCount(0);
  // 스텝을 접었다 다시 열어도 꺼낼 때의 autoFocus가 다시 발동해 포커스를 빼앗지 않는다
  const detailHead = page.getByRole("button", { name: /상세 \(선택\)/ });
  await detailHead.click();
  await expect(farm).toHaveCount(0);
  await detailHead.click();
  await expect(farm).toBeVisible();
  await expect(farm).not.toBeFocused();
  await farm.fill("");
  await expect(farm).toBeVisible();
  await page.getByRole("button", { name: "농장 칸 닫기" }).click();
  await expect(farm).toHaveCount(0);
  await expect(add.locator("option", { hasText: "농장" })).toHaveCount(1);
});

// 블렌드 구성은 여러 줄이 정상이다(#77) — 랩 입력 → 저장 → 조회 카드까지 줄이 살아 있어야 한다.
test("랩: 블렌드 원두를 끝까지 등록하면 조회 카드에 구성이 줄 그대로 뜬다", async ({ page }) => {
  await acceptDuplicateSheet(page);
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();

  await page.getByPlaceholder("SEY", { exact: true }).fill("E2E BLEND");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("블렌드"); // 가공·품종이 블렌드로 따라온다
  await page.getByRole("button", { name: /상세 \(선택\)/ }).click();
  // 블렌드면 구성 칸이 기본으로 꺼내져 있고, 늘 펼쳐 두는 칸이라 닫기 단추가 없다
  await expect(page.getByRole("button", { name: "블렌드 구성 칸 닫기" })).toHaveCount(0);
  await page
    .getByRole("textbox", { name: /블렌드 구성/ })
    .fill("Ethiopia West Arsi 50%\nEthiopia Karamo 50%");
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  await expect(page.locator(".print-stage")).toContainText("확정 KEY", { timeout: 15_000 });
  const key = (await page.locator(".print-stage").textContent())?.match(/TEST\d{2}-\d{3}/)?.[0];
  expect(key).toBeTruthy();

  await page.goto(`/${key}`);
  const blend = page.locator("#f-blend");
  await expect(blend).toBeVisible();
  expect(await page.locator("#f-blend-body").textContent()).toBe(
    "Ethiopia West Arsi 50%\nEthiopia Karamo 50%",
  );
  // 구성은 스펙 목록에 섞이지 않는다
  await expect(page.locator("#f-specs")).not.toContainText("Karamo");
});

test("랩: 세션이 만료되면 안내와 함께 로그인 화면으로 돌아간다", async ({ page }) => {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  // 형식은 맞지만 서버가 모르는 토큰 — 만료됐거나 다른 기기에서 로그아웃해 폐기된 상태와 같다
  await page.evaluate(() => localStorage.setItem("bh_session", `bhs_${"0".repeat(32)}`));
  await page.reload();

  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  await expect(page.getByRole("button", { name: "이 브라우저에 로그인" })).toBeVisible();
  // 죽은 토큰이 남아 있으면 다음 방문에도 같은 일이 반복된다
  expect(await page.evaluate(() => localStorage.getItem("bh_session"))).toBeNull();
});

// 인증 폼(#194) — 보통의 로그인 폼처럼 Enter로 보내고, 라벨로 읽히고, 비밀번호 관리자가 저장할 수 있다.
// 틀린 PIN은 서버의 시도 한도(시드 TEST·e2e IP 공유)를 깎으므로, 오류는 서버까지 가지 않는 형식 오류로 만든다.
test("랩 인증: 라벨로 찾은 칸에 입력하고 Enter만 눌러도 로그인되며, 자동완성 힌트가 붙어 있다", async ({
  page,
}) => {
  await page.goto("/lab/");
  const usercode = page.getByLabel("유저코드", { exact: true });
  const pin = page.getByLabel("암호 (숫자 4자리)", { exact: true });
  await expect(usercode).toHaveAttribute("autocomplete", "username");
  await expect(pin).toHaveAttribute("autocomplete", "current-password");
  await expect(pin).not.toHaveAttribute("passwordrules"); // 생성 규칙은 새 암호 칸에만
  await usercode.fill("TEST");
  await pin.fill("0000");
  await pin.press("Enter");
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
});

test("랩 인증: 탭은 tab 역할이고, PIN은 탭마다 따로라 로그인에서 친 값이 가입·복구로 넘어가지 않는다", async ({
  page,
}) => {
  await page.goto("/lab/");
  await expect(page.getByRole("tablist")).toBeVisible();
  const loginTab = page.getByRole("tab", { name: "로그인", exact: true });
  const signupTab = page.getByRole("tab", { name: "가입", exact: true });
  const recoverTab = page.getByRole("tab", { name: "계정 복구", exact: true });
  await expect(loginTab).toHaveAttribute("aria-selected", "true");
  await page.getByLabel("암호 (숫자 4자리)", { exact: true }).fill("1111");

  await signupTab.click();
  await expect(signupTab).toHaveAttribute("aria-selected", "true");
  await expect(loginTab).toHaveAttribute("aria-selected", "false");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "auth-tab-signup");
  const signupPin = page.getByLabel("사용할 암호 (숫자 4자리)", { exact: true });
  await expect(signupPin).toHaveValue("");
  await expect(signupPin).toHaveAttribute("autocomplete", "new-password");
  // 암호 생성기는 숫자 4자리만, 초대코드는 1회용이라 비밀번호 관리자가 아이디로 묶지 않는다
  await expect(signupPin).toHaveAttribute("passwordrules", /maxlength: 4; required: digit/);
  await expect(page.getByLabel("초대코드 (받은 경우)")).toHaveAttribute("autocomplete", "one-time-code");
  // 가입도 Enter로 보낸다 — 빈 PIN은 서버에 가기 전에 형식 오류로 멈춘다
  await signupPin.press("Enter");
  await expect(authStatus(page)).toHaveText("암호는 숫자 4자리여야 합니다.");

  // 화살표 키로 탭을 옮긴다(WAI-ARIA 탭 패턴) — 탭을 바꾸면 이전 탭의 오류도 지운다
  await signupTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(recoverTab).toHaveAttribute("aria-selected", "true");
  await expect(recoverTab).toBeFocused();
  await expect(page.getByText("암호는 숫자 4자리여야 합니다.")).toHaveCount(0);
  const recoverPin = page.getByLabel("새 암호 (숫자 4자리)", { exact: true });
  await expect(recoverPin).toHaveValue("");
  await expect(recoverPin).toHaveAttribute("autocomplete", "new-password");
  await expect(page.getByLabel("복구키", { exact: true })).toHaveAttribute("autocomplete", "one-time-code");
  await recoverPin.press("Enter"); // 복구도 Enter로 보낸다 — 빈 복구키는 서버에 가기 전에 멈춘다
  await expect(authStatus(page)).toHaveText("복구키를 입력하세요.");

  // 보조 키 조합(Alt/Cmd+← 뒤로 가기 등)은 브라우저 몫이다 — 탭을 바꾸지 않는다(실제 뒤로 가지 않는 조합으로 본다)
  await recoverTab.focus();
  for (const key of ["Alt+ArrowRight", "Shift+ArrowLeft", "Control+Home"]) {
    await page.keyboard.press(key);
    await expect(recoverTab).toHaveAttribute("aria-selected", "true");
  }
  await page.keyboard.press("Home");
  await expect(loginTab).toHaveAttribute("aria-selected", "true");
  await expect(loginTab).toBeFocused();
  // Meta+End는 첫 탭에서 눌러야 가드가 빠졌을 때 마지막 탭으로 뛰어 드러난다
  await page.keyboard.press("Meta+End");
  await expect(loginTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("암호 (숫자 4자리)", { exact: true })).toHaveValue("1111"); // 제 탭의 값은 남는다
});

// Enter는 연타가 쉽다 — 응답 전 두 번째 제출은 시도 한도만 깎고, 그새 탭을 바꾸면 응답의 오류가 다른 탭에 뜬다.
// /api/login을 붙잡아 두므로 서버의 시도 한도는 깎이지 않는다.
test("랩 인증: 응답 전에는 다시 제출하거나 탭을 바꿀 수 없고, 응답이 오면 풀린다", async ({ page }) => {
  let calls = 0;
  let release: () => void = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/login", async (route) => {
    calls++;
    await held;
    await route.fulfill({
      status: 401,
      json: { ok: false, error: "유저코드 또는 암호가 올바르지 않습니다." },
    });
  });
  await page.goto("/lab/");
  await page.getByLabel("유저코드", { exact: true }).fill("ZZZZ");
  const pin = page.getByLabel("암호 (숫자 4자리)", { exact: true });
  await pin.fill("1234");
  await pin.press("Enter");
  const submit = page.getByRole("button", { name: "이 브라우저에 로그인" });
  await expect(submit).toBeDisabled();
  await expect.poll(() => calls).toBe(1); // 첫 요청이 붙잡힌 뒤에 재제출을 시도한다
  await pin.press("Enter");
  const loginTab = page.getByRole("tab", { name: "로그인", exact: true });
  await page.getByRole("tab", { name: "가입", exact: true }).click();
  await loginTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(loginTab).toHaveAttribute("aria-selected", "true");
  expect(calls).toBe(1);

  release();
  await expect(authStatus(page)).toHaveText("유저코드 또는 암호가 올바르지 않습니다.");
  await expect(submit).toBeEnabled();
  expect(calls).toBe(1);
  await page.getByRole("tab", { name: "가입", exact: true }).click();
  await expect(page.getByRole("tab", { name: "가입", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("랩 인증: 만료 안내는 다른 오류가 나거나 탭을 바꾸면 지운다", async ({ page }) => {
  // 형식은 맞지만 서버가 모르는 토큰 — 만료된 세션과 같다(아래 만료 테스트 참고)
  const expire = async () => {
    await page.evaluate(() => {
      localStorage.setItem("bh_usercode", "TEST");
      localStorage.setItem("bh_session", `bhs_${"0".repeat(32)}`);
    });
    await page.reload();
    await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  };
  await page.goto("/lab/");

  await expire();
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click(); // 빈 칸 — 형식 오류
  await expect(authStatus(page)).toHaveText("유저코드 4자리와 숫자 암호 4자리를 입력하세요.");
  await expect(page.locator(".auth-notice")).toHaveCount(0);

  await expire();
  await page.getByRole("tab", { name: "가입", exact: true }).click();
  await expect(page.locator(".auth-notice")).toHaveCount(0);
});

// 세션은 90일 만료·계정 복구로 끝난다. 예전엔 그 순간 랩이 등록 화면을 내려 쓰던 입력이 통째로 사라졌고,
// 다시 로그인해도 빈 "원두 등록"에 유저코드 칸까지 비어 있었다(#193).
test("랩: 등록 중 세션이 만료돼도 다시 로그인하면 쓰던 입력이 돌아오고 유저코드가 채워져 있다", async ({
  page,
}) => {
  await login(page);
  const roasteryName = `DRAFT ${Date.now().toString(36).toUpperCase()}`;
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  // 직접 입력 중엔 가져온 것이 없다 — "다시 가져오기"를 보이지 않는다
  await expect(page.locator(".intake-done")).toContainText("직접 입력 중");
  await expect(page.getByRole("button", { name: "다시 가져오기" })).toHaveCount(0);
  await page.getByPlaceholder("SEY", { exact: true }).fill(roasteryName);
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
  await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");

  // 서버 세션을 폐기한다 — 만료와 같다. 브라우저의 토큰은 그대로라 등록을 눌러야 401을 만난다
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  await page.request.delete("/api/session", { headers: { Authorization: `Bearer ${token}` } });
  await page.getByRole("button", { name: "등록 — KEY 발급받기" }).click();

  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  await expect(page.getByPlaceholder("ABCD")).toHaveValue("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();

  await expect(page.getByText("아까 쓰던 내용을 되살렸습니다")).toBeVisible();
  await expect(page.getByPlaceholder("SEY", { exact: true })).toHaveValue(roasteryName);
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("KENYA");
});

// 수정 중에 세션이 끝나도 고치던 값은 그 원두의 서버 값 위에 되살아나고, 저장 전이라 인쇄는 막힌다(#193).
test("랩: 수정 중 세션이 만료돼도 다시 로그인하면 고치던 값이 돌아오고 수정 저장 전까지 인쇄가 막힌다", async ({
  page,
}) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.locator(".register-bar")).toContainText("TEST26-001 를 수정 중입니다");
  await page.locator(".step-head").first().click(); // 편집은 모든 스텝이 접힌 채 열린다
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  const changed = `${await roastery.inputValue()} DRAFTED`;
  await roastery.fill(changed);

  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  await page.request.delete("/api/session", { headers: { Authorization: `Bearer ${token}` } });
  await page.getByRole("button", { name: "수정 저장 (TEST26-001)" }).click();

  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();

  await expect(page.locator(".register-bar")).toContainText("아까 고치던 값을 되살렸습니다");
  await expect(page.getByRole("button", { name: "라벨 인쇄 — 먼저 수정 저장" })).toBeDisabled();
  await page.locator(".step-head").first().click();
  await expect(roastery).toHaveValue(changed);
});

/** 지금 탭 세션을 서버에서 폐기한다 — 다음 요청이 401(세션 만료)을 받는다 */
async function revokeSession(page: Page): Promise<void> {
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  await page.request.delete("/api/session", { headers: { Authorization: `Bearer ${token}` } });
}

/** 수정 중인 TEST26-001의 로스터리를 고친 채 세션이 만료돼 로그인 화면에 선다 — 고친 값을 돌려준다 */
async function expireWhileEditing(page: Page): Promise<string> {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.locator(".register-bar")).toContainText("TEST26-001 를 수정 중입니다");
  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  const changed = `${await roastery.inputValue()} DRAFTED`;
  await roastery.fill(changed);
  await revokeSession(page);
  await page.getByRole("button", { name: "수정 저장 (TEST26-001)" }).click();
  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  return changed;
}

// 만료 뒤 같은 탭에 다른 계정이 들어오면 앞 계정이 고치던 원두의 주소를 물려받지 않는다 — 물려받으면 그 KEY를
// 열려다 "찾을 수 없습니다"로 앞 계정의 KEY를 드러냈다.
test("랩: 수정 중 만료 뒤 다른 계정으로 로그인하면 앞 계정의 ?edit=KEY를 지운다", async ({ page }) => {
  await expireWhileEditing(page);
  const res = await page.request.post("/api/signup", { data: { invite: "e2e-invite", password: "1234" } });
  const { usercode } = (await res.json()) as { usercode: string };
  await signInAs(page, usercode, "1234");
  await expect(page).not.toHaveURL(/edit=/);
  await expect(page.getByText("찾을 수 없습니다")).toHaveCount(0);
  await expect(page.getByText("되살렸습니다")).toHaveCount(0);
});

/** 로그인 화면에서 그 계정으로 들어가 원두 목록 응답까지 기다린다 — 목록 뒤에 뜨는 안내까지 단언할 수 있게 */
async function signInAs(page: Page, usercode: string, pin: string): Promise<void> {
  await page.getByPlaceholder("ABCD").fill(usercode);
  await page.getByPlaceholder("0000").fill(pin);
  const beansLoaded = page.waitForResponse(
    (r) => r.request().method() === "GET" && r.url().endsWith("/api/beans"),
  );
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
  // 응답 헤더가 아니라 본문까지 받은 뒤, 목록을 반영한 렌더·효과가 돌 틈을 둔다 — 그래야 "안 뜬다" 단언이 뜻을 가진다
  await (await beansLoaded).finished();
  await page.waitForTimeout(300);
}

// 재인쇄 링크(?print=KEY)도 목록을 받기 전에 만료되면 주소에 남는다 — 다른 계정이 들어오면 지운다
test("랩: 재인쇄 링크를 열다 만료된 뒤 다른 계정으로 로그인하면 ?print=KEY를 지운다", async ({ page }) => {
  // 로그인 직후의 첫 목록 요청까지 끝낸 뒤 401을 건다 — 아니면 한 번짜리 401을 그 요청이 먹는다
  await page.goto("/lab/");
  await signInAs(page, "TEST", "0000");
  await page.route(
    "**/api/beans",
    (route) => route.fulfill({ status: 401, json: { ok: false, error: "만료" } }),
    {
      times: 1,
    },
  );
  await page.goto("/lab/?print=TEST26-001");
  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  await expect(page).toHaveURL(/\?print=TEST26-001$/);

  const res = await page.request.post("/api/signup", { data: { invite: "e2e-invite", password: "1234" } });
  const { usercode } = (await res.json()) as { usercode: string };
  await signInAs(page, usercode, "1234");
  await expect(page).not.toHaveURL(/print=/);
  await expect(page.getByText("찾을 수 없습니다")).toHaveCount(0);
});

// 로그아웃이 서버 세션 폐기를 기다리는 동안 다른 요청이 받은 401은 만료가 아니다 — 만료 안내로 로그인 화면을
// 먼저 띄우지 않고, 로그아웃은 한 번만 가며, 끝나면 주소의 원두 링크를 지운다.
test("랩: 로그아웃 도중 온 401은 만료로 치지 않고, 연타해도 세션 폐기는 한 번만 간다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.locator(".register-bar")).toContainText("TEST26-001 를 수정 중입니다");
  await page.locator(".step-head").first().click();
  const roastery = page.getByPlaceholder("SEY", { exact: true });
  await roastery.fill(`${await roastery.inputValue()} X`);

  let deletes = 0;
  let releaseDelete: () => void = () => {};
  const held = new Promise<void>((r) => {
    releaseDelete = r;
  });
  await page.route("**/api/session", async (route) => {
    if (route.request().method() !== "DELETE") return route.continue();
    deletes++;
    await held;
    await route.continue();
  });
  await page.route("**/api/bean/TEST26-001", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 401, json: { ok: false, error: "만료" } })
      : route.continue(),
  );

  const logout = page.getByRole("button", { name: "로그아웃" });
  await logout.click();
  await logout.click();
  const put = page.waitForResponse((r) => r.request().method() === "PUT");
  await page.getByRole("button", { name: "수정 저장 (TEST26-001)" }).click();
  await (await put).finished();
  await page.waitForTimeout(300); // 무시돼야 할 401의 처리·렌더가 돌 틈 — 그 뒤에도 로그인 화면이 아니어야 한다
  await expect(page.locator(".auth-notice")).toHaveCount(0);
  await expect(logout).toBeVisible();

  releaseDelete();
  await expect(page.getByRole("button", { name: "이 브라우저에 로그인" })).toBeVisible();
  await expect(page.locator(".auth-notice")).toHaveCount(0);
  await expect(page).toHaveURL(/\/lab\/$/);
  expect(deletes).toBe(1);
});

// 목록을 못 읽어 "새로고침해 보세요"가 뜨면 주소와 고치던 초안을 남겨, 안내대로 새로고침하면 그대로 돌아온다.
// 그 상태에서 다른 일(직접 입력)을 시작하면 주소와 초안을 놓는다 — 옛 초안이 새 입력을 덮지 않게.
test("랩: 목록을 못 읽으면 고치던 초안과 주소를 새로고침까지 남기고, 다른 일을 시작하면 놓는다", async ({
  page,
}) => {
  const changed = await expireWhileEditing(page);
  await page.route("**/api/beans", (route) =>
    route.fulfill({ status: 500, json: { ok: false, error: "일시 오류" } }),
  );
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByText("TEST26-001 를 열 수 없습니다")).toBeVisible();
  await expect(page).toHaveURL(/\?edit=TEST26-001$/);

  // 안내대로 새로고침 — 이번엔 목록이 온다
  await page.unroute("**/api/beans");
  await page.reload();
  await expect(page.locator(".register-bar")).toContainText("아까 고치던 값을 되살렸습니다");
  await page.locator(".step-head").first().click();
  await expect(page.getByPlaceholder("SEY", { exact: true })).toHaveValue(changed);
});

test("랩: 목록 실패로 원두를 못 연 채 직접 입력을 시작하면 주소와 보관한 초안을 놓는다", async ({ page }) => {
  await expireWhileEditing(page);
  await page.route("**/api/beans", (route) =>
    route.fulfill({ status: 500, json: { ok: false, error: "일시 오류" } }),
  );
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByText("TEST26-001 를 열 수 없습니다")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("bh_lab_draft"))).not.toBeNull();

  await page.getByRole("button", { name: "직접 입력으로 시작하기 →" }).click();
  await expect(page).not.toHaveURL(/edit=/);
  expect(await page.evaluate(() => sessionStorage.getItem("bh_lab_draft"))).toBeNull();
});

// AI 대행이 401(세션 만료)을 받으면 규칙 기반으로 내려가지 않는다 — 내려가면 그 부실한 값이 폼을 채운 채
// 초안으로 보관돼, 다시 로그인했을 때 "되살렸습니다"로 돌아왔다.
test("랩: AI 대행이 세션 만료를 받으면 규칙으로 채운 값을 초안으로 남기지 않는다", async ({ page }) => {
  await login(page);
  await page.route("**/api/extract", (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: "로그인이 필요합니다" } }),
  );
  await page.getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기").fill("Kenya AA washed");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  expect(await page.evaluate(() => sessionStorage.getItem("bh_lab_draft"))).toBeNull();

  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
  await expect(page.getByText("되살렸습니다")).toHaveCount(0);
});

// 링크로 가져오기는 페이지를 받은 순간 SOURCE_URL을 채운다 — 이어진 인식이 401로 끝나 화면이 내려가도
// 그 한 칸만 든 초안을 남기지 않는다. 남기면 다시 로그인했을 때 인테이크를 건너뛰고 빈 폼이 "되살렸습니다"로 떴다.
test("랩: 링크를 가져온 뒤 인식이 세션 만료로 끝나면 링크만 든 초안을 남기지 않고 인테이크로 돌아온다", async ({
  page,
}) => {
  await login(page);
  await page.route("**/api/fetch", (route) =>
    route.fulfill({ json: { ok: true, kind: "text", text: "Kenya AA washed" } }),
  );
  await page.route("**/api/extract", (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: "로그인이 필요합니다" } }),
  );
  await page
    .getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기")
    .fill("https://example.com/products/intake-draft");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
  expect(await page.evaluate(() => sessionStorage.getItem("bh_lab_draft"))).toBeNull();

  await page.unroute("**/api/fetch");
  await page.unroute("**/api/extract");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
  await expect(page.getByText("되살렸습니다")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "채우기", exact: true })).toBeVisible();
});

// 같은 경로에서 인식이 0건으로 끝나면 인테이크 화면에 머문다 — 링크만 채워진 폼이라 덱으로 떠날 때 붙잡지 않는다.
test("랩: 링크를 가져온 뒤 인식이 0건이면 인테이크에 머물고, 떠날 때 이탈 경고를 띄우지 않는다", async ({
  page,
}) => {
  await login(page);
  await page.route("**/api/fetch", (route) =>
    route.fulfill({ json: { ok: true, kind: "text", text: "zzz" } }),
  );
  await page.route("**/api/extract", (route) =>
    route.fulfill({ json: { ok: true, fields: {}, remaining: 9 } }),
  );
  await page
    .getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기")
    .fill("https://example.com/products/intake-zero");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.getByText("원두 정보를 찾지 못했습니다")).toBeVisible();
  await expect(page.getByRole("button", { name: "채우기", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "처음부터" })).toHaveCount(0);

  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.type());
    void d.accept();
  });
  await page.getByRole("link", { name: "덱 →", exact: true }).click();
  await expect(page).toHaveURL(/\/deck$/);
  expect(asked).toEqual([]);
});

// 로그아웃하면 주소의 수정 표시를 지운다 — 다음 사람이 앞 사람의 원두 수정 화면으로 끌려가지 않게
test("랩: 로그아웃하면 주소의 ?edit=KEY를 지운다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page).toHaveURL(/\?edit=TEST26-001$/);
  await page.getByRole("button", { name: "로그아웃" }).click();
  await expect(page.getByRole("button", { name: "이 브라우저에 로그인" })).toBeVisible();
  await expect(page).toHaveURL(/\/lab\/$/);
});

// "처음부터" 뒤에 브라우저 뒤로가기를 하면 그 기록 칸의 옛 주소(?edit=KEY)가 돌아왔다 — 화면은 빈 새 원두인데
// 새로고침하면 옛 원두가 열렸다. 뒤로가기 뒤에도 주소를 화면에 맞춘다.
test("랩: 처음부터 뒤 뒤로가기를 해도 주소가 화면(새 원두)과 맞는다", async ({ page }) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.getByRole("button", { name: "수정 저장 (TEST26-001)" })).toBeVisible();
  await page.getByRole("button", { name: "처음부터" }).click();
  await expect(page).toHaveURL(/\/lab\/$/);
  await page.goBack();
  await expect(page.getByRole("button", { name: "수정 저장 (TEST26-001)" })).toHaveCount(0);
  await expect(page).not.toHaveURL(/edit=/);
});

// 수정 중 새로고침하면 빈 등록 화면이 됐다 — 덱 링크(?edit=KEY)를 열자마자 주소에서 지웠기 때문이다(#193).
test("랩: 수정 중인 원두는 주소에 남아 새로고침해도 같은 수정 화면이고, 상단에 수정 중임을 보인다", async ({
  page,
}) => {
  await login(page);
  await page.goto("/lab/?edit=TEST26-001");
  await expect(page.locator(".register-bar")).toContainText("TEST26-001 를 수정 중입니다");
  await expect(page).toHaveURL(/\/lab\/\?edit=TEST26-001$/);
  await expect(page.locator(".intake-done")).toContainText("TEST26-001 수정 중");
  await expect(page.getByRole("button", { name: "다시 가져오기" })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("button", { name: "수정 저장 (TEST26-001)" })).toBeVisible();

  // 새 원두로 넘어가면 주소의 수정 표시도 지운다 — 새로고침이 옛 원두를 다시 열지 않게
  await page.getByRole("button", { name: "처음부터" }).click();
  await expect(page).toHaveURL(/\/lab\/$/);
});

test("랩: 저장하지 않은 입력이 있으면 페이지를 떠날 때 브라우저가 묻는다", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByPlaceholder("SEY", { exact: true }).fill("LEAVE ME");
  const dialog = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const d = await dialog;
  expect(d.type()).toBe("beforeunload");
  await d.dismiss();
});

// 설정 서랍의 "오늘 N번 남음"은 로그인 때 한 번 받은 값이었다 — AI 대행을 써도 줄지 않았다(#103).
// e2e 서버엔 서비스 키가 없으므로 /api/extract 응답만 가로채 "서버가 7번 남았다고 답했다"를 만든다.
test("랩: AI 대행을 쓰면 설정 서랍의 남은 횟수가 서버가 준 값으로 바뀐다", async ({ page }) => {
  await page.route("**/api/extract", (route) =>
    route.fulfill({
      json: { ok: true, fields: { ROASTERY: "MOCK ROASTERY", ORIGIN: "KENYA" }, remaining: 7 },
    }),
  );
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  await page
    .getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기")
    .fill("MOCK ROASTERY Kenya AA washed");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("KENYA");

  await page.getByRole("button", { name: "설정" }).click();
  await page.getByText("무료 횟수 보기").click();
  await expect(page.getByText("오늘 7번 남음", { exact: false })).toBeVisible();
});

// 위 테스트의 반대 순서 — AI 대행 응답이 로그인 직후의 /api/me보다 **먼저** 오는 경우. CI가 느리면 실제로
// 이 순서가 되어, 갱신이 버려지거나 뒤늦은 /api/me의 옛 값(10번)이 덮어썼다. /api/me를 붙잡아 순서를 고정한다.
test("랩: /api/me가 AI 대행보다 늦게 와도 남은 횟수는 더 새 값(AI 대행 응답)을 따른다", async ({ page }) => {
  let releaseMe: () => void = () => {};
  const meHeld = new Promise<void>((r) => {
    releaseMe = r;
  });
  await page.route("**/api/me", async (route) => {
    await meHeld;
    await route.continue();
  });
  await page.route("**/api/extract", async (route) => {
    await route.fulfill({
      json: { ok: true, fields: { ROASTERY: "MOCK ROASTERY", ORIGIN: "KENYA" }, remaining: 7 },
    });
    releaseMe();
  });
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  await page
    .getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기")
    .fill("MOCK ROASTERY Kenya AA washed");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("KENYA");

  await page.getByRole("button", { name: "설정" }).click();
  await page.getByText("무료 횟수 보기").click();
  await expect(page.getByText("오늘 7번 남음", { exact: false })).toBeVisible();
});

// 사진 인식(#1) — e2e 서버엔 서비스 키가 없으므로 /api/extract 응답만 가로챈다. 파일 선택 → 축소(JPEG) →
// 대행 요청 → 폼 채움까지 한 줄로 이어지는지, 한도 소진 때 상태 줄과 배너가 서로 맞는 말을 하는지 본다.
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function labLogin(page: Page) {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
}

test("랩: 사진으로 채우기 — JPEG로 줄여 대행에 보내고 폼을 채운다", async ({ page }) => {
  const sent: { image?: { mimeType?: string; data?: string }; text?: unknown }[] = [];
  await page.route("**/api/extract", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      json: { ok: true, fields: { ROASTERY: "MOCK ROASTERY", ORIGIN: "KENYA" }, remaining: 7 },
    });
  });
  await labLogin(page);
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "bag.png", mimeType: "image/png", buffer: PNG_1PX });
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("KENYA");
  // PNG로 골라도 JPEG(접두어 없는 base64)로 바꿔 보낸다 — 서버의 형식·매직 바이트 검사를 통과하는 모양
  expect(sent.length).toBe(1);
  expect(sent[0]?.text).toBeUndefined();
  expect(sent[0]?.image?.mimeType).toBe("image/jpeg");
  expect(sent[0]?.image?.data?.startsWith("/9j/")).toBe(true);
});

test("랩: 사진 인식 중 한도가 바닥나면 상태 줄과 배너가 같은 말을 한다", async ({ page }) => {
  await page.route("**/api/extract", (route) =>
    route.fulfill({
      status: 429,
      json: { ok: false, error: "오늘 AI 인식 한도를 다 썼습니다.", fallback: true, scope: "day" },
    }),
  );
  await labLogin(page);
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "bag.png", mimeType: "image/png", buffer: PNG_1PX });
  await expect(page.locator(".intake-status")).toContainText("사진은 AI만 읽을 수 있어요");
  // 사진은 규칙으로 채우지 않았다 — "규칙으로 채웁니다"만 말하는 배너가 같이 뜨면 모순이다
  await expect(page.getByRole("dialog")).toContainText("사진은 잠시 쉬어요");
  await page.getByRole("button", { name: "닫기" }).click();
  // 입력 단계에 머문다 — 아무것도 못 채웠으니 검증 단계로 넘어가지 않는다
  await expect(page.getByRole("button", { name: "사진으로 채우기" })).toBeEnabled();
});

test("랩: 세로로 아주 긴 통이미지는 보내지 않고 부분 캡처를 안내한다", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/extract", (route) => {
    calls++;
    return route.fulfill({ json: { ok: true, fields: {}, remaining: 9 } });
  });
  await labLogin(page);
  // 860×6,000px 같은 상세 페이지 통이미지 — 긴 변 1,536px로 줄이면 가로가 200px 남짓이 된다
  const tall = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 6000;
    return c.toDataURL("image/png").split(",")[1] ?? "";
  });
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "detail.png", mimeType: "image/png", buffer: Buffer.from(tall, "base64") });
  await expect(page.locator(".intake-status")).toHaveText(
    "너무 긴 이미지는 줄이면 글자가 뭉개집니다 — 원두 정보 부분만 캡처해 올려 주세요.",
  );
  expect(calls).toBe(0);
});

test("랩: 조금만 줄이면 되는 가로 부분 캡처(Retina 1800×500)는 막지 않고 보낸다", async ({ page }) => {
  let calls = 0;
  await page.route("**/api/extract", (route) => {
    calls++;
    return route.fulfill({ json: { ok: true, fields: { ORIGIN: "KENYA" }, remaining: 9 } });
  });
  await labLogin(page);
  const wide = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1800;
    c.height = 500;
    return c.toDataURL("image/png").split(",")[1] ?? "";
  });
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "label.png", mimeType: "image/png", buffer: Buffer.from(wide, "base64") });
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("KENYA");
  expect(calls).toBe(1);
});

// 붙여넣기 경로 — 실제 클립보드 대신 paste 이벤트를 만들어 보낸다. times번을 **같은 틱에** 연달아 보내
// React가 다시 그리기(busy 반영) 전에 두 번째가 들어오게 할 수 있다.
// 만든 이벤트(isTrusted=false)는 막지 않아도 브라우저가 칸에 글자를 넣지 않는다 — 그래서 "칸이 비었다"로는
// 기본 붙여넣기를 막았는지 알 수 없고, 이벤트마다 defaultPrevented를 돌려받아 직접 본다.
const INTAKE_PLACEHOLDER = "원두 [링크] · [정보/노트] · [사진] 붙여넣기";
async function pasteImage(
  page: Page,
  opts: { name: string; text?: string; times?: number },
): Promise<boolean[]> {
  return await page.getByPlaceholder(INTAKE_PLACEHOLDER).evaluate(
    (el, { b64, name, text, times }) => {
      const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const prevented: boolean[] = [];
      for (let i = 0; i < times; i++) {
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], name, { type: "image/png" }));
        if (text != null) dt.setData("text/plain", text);
        const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        prevented.push(ev.defaultPrevented);
      }
      return prevented;
    },
    { b64: PNG_1PX.toString("base64"), name: opts.name, text: opts.text ?? null, times: opts.times ?? 1 },
  );
}

test("랩: 붙여넣기 — Finder 파일 복사(한글 이름이 NFD로 와도)는 사진으로, 글이 섞이면 글로 둔다", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/extract", (route) => {
    calls++;
    return route.fulfill({ status: 502, json: { ok: false, error: "x", fallback: true } });
  });
  await labLogin(page);
  // 웹 페이지 복사처럼 글과 이미지가 함께 오면 글을 붙여넣는 기본 동작을 따른다 — 사진 인식은 하지 않는다
  expect(await pasteImage(page, { name: "label.png", text: "Kenya AA Washed" })).toEqual([false]);
  await page.waitForTimeout(500);
  expect(calls).toBe(0);
  // Finder 복사: 글자는 파일 이름뿐이고, macOS는 한글 이름을 NFD로 줄 수 있다
  const name = "스크린샷 라벨.png";
  // 사진으로 가져가면 기본 붙여넣기를 막아야 한다 — 안 막으면 실제 브라우저에선 파일 이름이 칸에 들어간다
  expect(await pasteImage(page, { name, text: name.normalize("NFD") })).toEqual([true]);
  await expect.poll(() => calls).toBe(1);
});

// 사진 준비 중 브라우저 내부 예외(PhotoError가 아닌 것) — 영문 원문 대신 일반 안내를 보이고, 잠금도 풀린다.
// 버튼이 켜졌는지만 보면 진입 잠금(ref)이 남은 회귀를 놓친다 — 첫 번만 실패시키고 다시 골라 인식까지 나가는지 본다.
test("랩: 사진을 준비하다 예상 못 한 오류가 나면 일반 안내를 보이고 다시 고를 수 있다", async ({ page }) => {
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.toDataURL;
    let thrown = false;
    HTMLCanvasElement.prototype.toDataURL = function (
      this: HTMLCanvasElement,
      ...args: Parameters<typeof orig>
    ) {
      if (!thrown) {
        thrown = true;
        throw new Error("SecurityError: The operation is insecure.");
      }
      return orig.apply(this, args);
    };
  });
  let calls = 0;
  await page.route("**/api/extract", (route) => {
    calls++;
    return route.fulfill({ json: { ok: true, fields: {}, remaining: 9 } });
  });
  await labLogin(page);
  const input = page.locator('input[type="file"]');
  await input.setInputFiles({ name: "bag.png", mimeType: "image/png", buffer: PNG_1PX });
  await expect(page.locator(".intake-status")).toHaveText(
    "사진을 준비하지 못했습니다 — 다른 사진으로 해 보세요.",
  );
  await expect(page.getByRole("button", { name: "사진으로 채우기" })).toBeEnabled();
  expect(calls).toBe(0);
  await input.setInputFiles({ name: "bag2.png", mimeType: "image/png", buffer: PNG_1PX });
  await expect.poll(() => calls).toBe(1);
});

test("랩: 같은 순간 두 번 붙여넣어도 사진 인식은 한 번만 나가고, 끝나면 다시 할 수 있다", async ({
  page,
}) => {
  let calls = 0;
  let release: () => void = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/api/extract", async (route) => {
    calls++;
    await held;
    // 실패로 답해 입력 화면에 머물게 한다 — 그래야 잠금이 풀렸는지 다시 붙여넣어 볼 수 있다
    await route.fulfill({ status: 502, json: { ok: false, error: "x", fallback: true } });
  });
  await labLogin(page);
  await pasteImage(page, { name: "a.png", times: 2 });
  await expect.poll(() => calls).toBe(1);
  await page.waitForTimeout(500);
  expect(calls).toBe(1);
  release();
  await expect(page.getByRole("button", { name: "사진으로 채우기" })).toBeEnabled();
  await pasteImage(page, { name: "b.png" });
  await expect.poll(() => calls).toBe(2);
});

// 퇴역(#112) 값 통과·기본값 검증: UI에서 걷어 낸 용량·소분일이
// ① 새 원두에는 빈 문자열로 저장되고 (숨겨진 "오늘"이 새 원두마다 찍히면 안 된다),
// ② 옛 원두를 수정 저장할 때는 PUT 덮어쓰기로 조용히 지워지지 않고 원문이 보존된다.
test("랩: 퇴역한 용량·소분일은 새 원두엔 비어 있고, 옛 원두 수정 시에는 기존 값이 보존된다", async ({
  page,
}) => {
  await acceptDuplicateSheet(page);
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();

  // ① 새 원두 등록 → API 응답에 PACKAGE_DATE·NET_WEIGHT가 모두 빈 문자열
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
  await page.getByPlaceholder("SEY", { exact: true }).fill("RETIRE CHECK");
  await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("PANAMA");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await page.getByPlaceholder("Washed", { exact: true }).fill("Natural");
  await page.getByPlaceholder("SL9", { exact: true }).fill("Gesha");
  await page.getByRole("button", { name: /등록 — KEY 발급받기/ }).click();
  await expect(page.locator(".print-stage")).toContainText("확정 KEY", { timeout: 15_000 });
  const newKeyText = (await page.locator(".print-stage").textContent()) ?? "";
  const newKey = /TEST\d{2}-\d{3}/.exec(newKeyText)?.[0];
  expect(newKey).toBeTruthy();

  const created = (await (await page.request.get(`/api/bean/${newKey}`)).json()) as {
    bean: { PACKAGE_DATE: string; NET_WEIGHT: string };
  };
  expect(created.bean.PACKAGE_DATE).toBe("");
  expect(created.bean.NET_WEIGHT).toBe("");

  // ①-b 인쇄 화면: 소분일(PACKED)은 오늘 자동 지정, 소분 용량(NET)은 필수 입력(DB에는 저장되지 않음)
  const dlBtn = page.getByRole("button", { name: "PNG 내려받기" });
  const weightInput = page.locator('.label-split input[placeholder="20"]');
  await expect(weightInput).toHaveValue("20"); // 기본 20g
  await weightInput.fill("");
  await expect(dlBtn).toBeDisabled();
  await expect(page.getByText("라벨을 출력하려면 소분 용량(g)을 입력하세요.")).toBeVisible();
  const packDateVal = await page.locator('.label-split input[type="date"]').inputValue();
  expect(packDateVal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // 기본 스타일은 분류 띠(band) — 소분일("Packed")·용량("20g")이 표시되고, 베이직 전환도 동작한다
  await expect(page.locator(".preview-wrap img")).toHaveAttribute("alt", /Packed/);

  await page.locator('.label-split input[placeholder="20"]').fill("20");
  await expect(dlBtn).toBeEnabled();
  await expect(page.locator(".preview-wrap img")).toHaveAttribute("alt", /20g/);

  // 기본 화면에서는 분류 띠 라벨만 사용하며 베이직 유형·색상·글자 크기·로고는 실험·개발자 기능으로 숨긴다
  await expect(page.getByLabel("베이직")).toHaveCount(0);

  // 인쇄 시점 입력은 DB에 저장되지 않는다
  const afterLabel = (await (await page.request.get(`/api/bean/${newKey}`)).json()) as {
    bean: { PACKAGE_DATE: string; NET_WEIGHT: string };
  };
  expect(afterLabel.bean.PACKAGE_DATE).toBe("");
  expect(afterLabel.bean.NET_WEIGHT).toBe("");

  // ② 용량·소분일이 있는 옛 원두를 API로 만든 뒤 랩 편집 화면(?edit=KEY)에서 수정 저장 → 두 값 모두 보존
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  const legacyRes = await page.request.post("/api/beans", {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      ROASTERY: "LEGACY ROASTERY",
      ORIGIN: "GUATEMALA",
      VARIETY: "Bourbon",
      PROCESS: "Washed",
      ROAST_DATE: "26.06.01",
      PACKAGE_DATE: "26.06.10",
      NET_WEIGHT: "150g",
    },
  });
  const { key: legacyKey } = (await legacyRes.json()) as { key: string };

  await page.goto(`/lab/?edit=${legacyKey}`);
  await expect(page.getByText(`${legacyKey} 를 수정 중입니다`)).toBeVisible();
  await page.getByRole("button", { name: /수정 저장/ }).click();
  await expect(page.locator(".print-stage")).toContainText(legacyKey, { timeout: 15_000 });

  const afterEdit = (await (await page.request.get(`/api/bean/${legacyKey}`)).json()) as {
    bean: { PACKAGE_DATE: string; NET_WEIGHT: string };
  };
  expect(afterEdit.bean.PACKAGE_DATE).toBe("26.06.10");
  expect(afterEdit.bean.NET_WEIGHT).toBe("150g");

  // ②-b 재인쇄: 옛 용량은 라벨 칸의 초깃값으로 들어오고(바로 출력 가능), 소분일은 옛 값이 아니라 오늘이다
  await expect(page.locator('.label-split input[placeholder="20"]')).toHaveValue("150");
  await expect(page.locator('.label-split input[type="date"]')).toHaveValue(packDateVal);
  await expect(page.getByRole("button", { name: "PNG 내려받기" })).toBeEnabled();
  await expect(page.locator(".preview-wrap img")).toHaveAttribute("alt", /150g/);

  // ③ "생략" 칩으로 소분일을 비우면 라벨에서 소분일(Packed)이 빠진다
  await page.getByRole("group", { name: "소분일 추천" }).getByRole("button", { name: "생략" }).click();
  await expect(page.locator('.label-split input[type="date"]')).toHaveValue("");
  await expect(page.locator(".preview-wrap img")).not.toHaveAttribute("alt", /Packed/);
});
