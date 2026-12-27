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
  await expect(page.getByRole("button", { name: "내 Gemini API 키 넣기 →" })).toBeVisible();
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
