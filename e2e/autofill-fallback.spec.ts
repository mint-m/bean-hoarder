// 붙여넣기 규칙 인식(AI가 응답하지 않을 때의 대체 경로)과 로스팅일 기본값 표시(#192) — 랩 화면에서 검증한다.
// 파서 자체의 경우는 packages/autofill/test가 맡고, 여기서는 그 결과가 폼·배지에 어떻게 보이는지를 본다.
import { expect, type Page, test } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
}

const datesHead = (page: Page) => page.locator(".step-head", { hasText: "로스팅일" });

test("랩: AI가 응답하지 않으면 규칙으로 채운 칸은 '규칙 채움'이고, 찾은 로스팅일이 기본값을 대신한다", async ({
  page,
}) => {
  // 서버 설정과 무관하게 "대행 장애"를 만든다 — 랩은 503을 받으면 규칙 기반으로 내려간다
  await page.route("**/api/extract", (route) =>
    route.fulfill({
      status: 503,
      json: { ok: false, error: "AI 인식이 설정되지 않았습니다.", fallback: true },
    }),
  );
  await login(page);

  await page
    .getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기")
    .fill("에티오피아 구지 함벨라\n로스팅일 2026.12.15\nWashed");
  await page.getByRole("button", { name: "채우기", exact: true }).click();

  await expect(page.getByText("AI 인식이 지금 응답하지 않아 간단한 규칙으로 채웠습니다.")).toBeVisible();
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("ETHIOPIA");
  await expect(page.locator(".ai-tag").first()).toHaveText("규칙 채움 — 확인");
  await expect(page.getByText("AI 채움 — 확인")).toHaveCount(0);

  await datesHead(page).click();
  await expect(page.locator('input[type="date"]').first()).toHaveValue("2026-12-15");
  await expect(page.locator(".ai-tag.estimate")).toHaveCount(0);
  await expect(datesHead(page)).not.toContainText("(추정)");
});

test("랩: 로스팅일을 못 찾았으면 기본값은 '추정값'으로 보이고, 날짜를 고르면 표시가 사라진다", async ({
  page,
}) => {
  await login(page);
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();

  await datesHead(page).click();
  await expect(page.locator(".ai-tag.estimate")).toHaveText("추정값 — 확인");
  await expect(page.locator(".roast-estimate")).toBeVisible();
  await expect(datesHead(page)).toContainText("(추정)");

  await page.getByRole("button", { name: "1일 전" }).click();
  await expect(page.locator(".ai-tag.estimate")).toHaveCount(0);
  await expect(page.locator(".roast-estimate")).toHaveCount(0);
  await expect(datesHead(page)).not.toContainText("(추정)");
});

// 같은 날짜를 다시 골라도 date 입력은 change를 내지 않는다 — 기본값이 실제로 맞으면 스텝 확인이 추정을 끈다
test("랩: 추정값 로스팅일을 그대로 '확인하고 다음'으로 넘기면 추정 표시가 꺼진다", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();

  await datesHead(page).click();
  await expect(page.locator(".ai-tag.estimate")).toHaveText("추정값 — 확인");
  await page.getByRole("button", { name: /확인하고 다음/ }).click();
  await expect(datesHead(page)).not.toContainText("(추정)");
  await expect(datesHead(page)).toContainText("✓");
});

// AI가 달력에 없는 로스팅일을 주면 채우지 않는다 — 채우면 date 칸은 빈 채로 추정 표시만 꺼진다(#212 리뷰)
test("랩: AI가 준 로스팅일이 달력에 없는 날짜면 버리고 추정값 표시를 유지한다", async ({ page }) => {
  await page.route("**/api/extract", (route) =>
    route.fulfill({
      json: {
        ok: true,
        fields: { ROASTERY: "MOCK ROASTERY", ORIGIN: "ETHIOPIA", ROAST_DATE: "2026-02-30" },
        remaining: 5,
      },
    }),
  );
  await login(page);
  await page.getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기").fill("MOCK ROASTERY Ethiopia");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("ETHIOPIA");
  await expect(page.locator(".ai-tag").first()).toHaveText("AI 채움 — 확인");

  await datesHead(page).click();
  await expect(page.locator(".ai-tag.estimate")).toHaveText("추정값 — 확인");
  await expect(page.locator('input[type="date"]').first()).not.toHaveValue("");
  await expect(page.locator('input[type="date"]').first()).not.toHaveValue("2026-02-30");
});

// 채울 수 있는 것이 하나도 없으면 "이미 다 채워져 있다"가 아니라 "못 찾았다"고 말한다
test("랩: AI가 달력에 없는 로스팅일만 주면 원두 정보를 찾지 못했다고 안내한다", async ({ page }) => {
  await page.route("**/api/extract", (route) =>
    route.fulfill({ json: { ok: true, fields: { ROAST_DATE: "2026-02-30" }, remaining: 5 } }),
  );
  await login(page);
  await page.getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기").fill("roasted 2026-02-30");
  await page.getByRole("button", { name: "채우기", exact: true }).click();
  await expect(page.locator(".intake-status")).toContainText("원두 정보를 찾지 못했습니다");
});

// 풀리는 때가 달라 문구도 다르다 — 이번 달 몫을 다 쓴 사람에게 "오늘"이라고 하면 내일 풀린다고 읽힌다
for (const [scope, words] of [
  ["day", "오늘의 AI 샷을 다 내렸어요"],
  ["month", "이번 달 AI 샷을 다 내렸어요"],
  ["service", "오늘 준비한 AI 원두가 다 떨어졌어요"],
] as const) {
  test(`랩: AI 한도(${scope})에 닿으면 무엇이 끝났는지 말하고 규칙 인식으로 채운다`, async ({ page }) => {
    await page.route("**/api/extract", (route) =>
      route.fulfill({ status: 429, json: { ok: false, error: "한도", fallback: true, scope } }),
    );
    await login(page);
    await page
      .getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기")
      .fill("에티오피아 구지 함벨라\n로스팅일 2026.12.15\nWashed");
    await page.getByRole("button", { name: "채우기", exact: true }).click();
    const modal = page.getByRole("dialog");
    await expect(modal).toContainText(words);
    // 저절로 사라지지 않고 X로 닫는다. 닫으면 채운 폼만 남는다 — 같은 말이 화면 안에 또 끼어들지 않는다
    await modal.getByRole("button", { name: "닫기" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator(".ai-nudge")).toHaveCount(0);
    await expect(page.getByPlaceholder("ETHIOPIA", { exact: true })).toHaveValue("ETHIOPIA");
  });
}

// 쓸 때마다 남은 횟수를 띄우면 소음이다 — 3번·1번 남은 순간에만 알리고, 그 사이에는 조용하다
test("랩: 남은 AI 횟수는 3번·1번 남았을 때만 알린다", async ({ page }) => {
  let remaining = 0;
  await page.route("**/api/extract", (route) =>
    route.fulfill({ json: { ok: true, fields: { ORIGIN: "KENYA" }, remaining } }),
  );
  page.on("dialog", (d) => d.accept());
  await login(page);
  for (const [left, shown] of [
    [4, false],
    [3, true],
    [2, false],
    [1, true],
  ] as const) {
    remaining = left;
    await page.getByPlaceholder("원두 [링크] · [정보/노트] · [사진] 붙여넣기").fill("Kenya AA");
    await page.getByRole("button", { name: "채우기", exact: true }).click();
    await expect(page.locator(".intake-done")).toContainText("항목을 채웠습니다");
    if (shown) {
      await expect(page.getByRole("dialog")).toContainText(`무료 AI 인식이 ${left}번 남았어요`);
      await page.keyboard.press("Escape");
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "다시 가져오기" }).click();
  }
});

// 무료 횟수 안에서 쓰는 서비스로 보여야 한다 — 본인 키는 개발자 기능이거나 이미 넣어 둔 사람에게만 보인다
test("랩: 본인 키 칸은 평소 설정에 없고, 개발자 기능이거나 저장된 키가 있을 때만 보인다", async ({
  page,
}) => {
  const keyInput = page.getByPlaceholder("AIza…");
  await login(page);
  await page.getByRole("button", { name: "설정" }).click();
  await expect(page.getByText("무료 횟수 보기")).toBeVisible();
  await expect(keyInput).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem("bh_gemini_key", "AIza-old"));
  await page.reload();
  await page.getByRole("button", { name: "설정" }).click();
  await expect(keyInput).toHaveValue("AIza-old");
  await keyInput.fill(""); // 지우는 동안에도 칸이 사라지지 않는다
  await expect(keyInput).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("bh_gemini_key"))).toBe("");

  await page.goto("/lab/?dev=1");
  await page.getByRole("button", { name: "설정" }).click();
  await expect(keyInput).toBeVisible();
});

// 고른 날짜는 고른 날짜로, 손대지 않은 기본값은 추정으로 — 세션이 끊겼다 돌아와도 쓰던 때 그대로다
for (const picks of [true, false]) {
  test(`랩: 세션 만료 뒤 되살린 초안의 로스팅일은 ${picks ? "직접 골랐으면 추정이 아니다" : "손대지 않았으면 여전히 추정이다"}`, async ({
    page,
  }) => {
    await login(page);
    await page.getByRole("button", { name: /직접 입력으로 시작하기/ }).click();
    // 등록이 401을 만나려면 필수 칸이 다 차 있어야 한다
    await page
      .getByPlaceholder("SEY", { exact: true })
      .fill(`PICKED ${Date.now().toString(36).toUpperCase()}`);
    await page.getByPlaceholder("ETHIOPIA", { exact: true }).fill("KENYA");
    await page.getByRole("button", { name: /확인하고 다음/ }).click();
    await page.getByPlaceholder("Washed", { exact: true }).fill("Washed");
    await page.getByPlaceholder("SL9", { exact: true }).fill("SL28");
    await datesHead(page).click();
    if (picks) await page.getByRole("button", { name: "1일 전" }).click();
    const date = await page.locator('input[type="date"]').first().inputValue();

    const token = await page.evaluate(() => localStorage.getItem("bh_session"));
    await page.request.delete("/api/session", { headers: { Authorization: `Bearer ${token}` } });
    await page.getByRole("button", { name: "등록 — KEY 발급받기" }).click();
    await expect(page.locator(".auth-notice")).toContainText("로그인이 만료되었습니다");
    await page.getByPlaceholder("0000").fill("0000");
    await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();

    await expect(page.getByText("아까 쓰던 내용을 되살렸습니다")).toBeVisible();
    await datesHead(page).click();
    await expect(page.locator('input[type="date"]').first()).toHaveValue(date);
    await expect(page.locator(".ai-tag.estimate")).toHaveCount(picks ? 0 : 1);
  });
}
