// 폰에서 Niimbot 인쇄(#164) — 안드로이드 Chrome 화면·터치로 블루투스 연결부터 전송까지, iPhone은 PNG 안내까지 본다.
// 프린터는 가짜(fake-niimbot.ts)라 전파·용지·농도는 실기기로 따로 확인한다.
import { devices, expect, type Page, test } from "@playwright/test";
import { decodePrinted, type FakePrinterOptions, fakeState, installFakeNiimbot } from "./fake-niimbot";

const { defaultBrowserType: _android, ...pixel } = devices["Pixel 7"];

async function openPrint(page: Page) {
  await page.goto("/lab/");
  await page.getByPlaceholder("ABCD").fill("TEST");
  await page.getByPlaceholder("0000").fill("0000");
  await page.getByRole("button", { name: "이 브라우저에 로그인" }).click();
  await expect(page.getByRole("button", { name: "로그아웃" })).toBeVisible();
  await page.goto("/lab/?print=TEST26-001");
  const stage = page.locator(".print-stage");
  await expect(stage).toContainText("TEST26-001");
  return stage;
}

async function openAndroidPrint(page: Page, options?: FakePrinterOptions) {
  await installFakeNiimbot(page, options);
  return openPrint(page);
}

test.describe("안드로이드 Chrome", () => {
  test.use(pixel);

  test("블루투스로 연결해 인쇄하고, 두 번째 장은 다시 고르지 않는다", async ({ page }) => {
    const stage = await openAndroidPrint(page);
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap();
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });

    await stage.getByRole("button", { name: /라벨 인쇄 \(B1 PRO · 블루투스\)/ }).tap();
    await expect.poll(async () => (await fakeState(page)).pages.length).toBe(2);
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });

    const state = await fakeState(page);
    expect(state.chooserOpened).toBe(1);
    for (const printed of state.pages) expect(decodePrinted(printed)).toMatch(/\/TEST26-001$/);
    // BLE 한 번 쓰기의 상한(ATT 값 512바이트)을 넘으면 폰에서 전송이 통째로 실패한다
    expect(state.maxWrite).toBeLessThanOrEqual(512);
  });

  test("헤드보다 넓은 50×30도 블루투스로 찍힌 QR이 읽힌다", async ({ page }) => {
    const stage = await openAndroidPrint(page);
    await stage.locator("summary", { hasText: "라벨 도안 바꾸기" }).tap();
    await stage.getByRole("radio", { name: "50×30" }).check();
    await stage.getByRole("button", { name: /50×30 라벨 인쇄 \(Niimbot · 블루투스\)/ }).tap();
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });
    const [printed] = (await fakeState(page)).pages;
    expect(printed?.cols).toBe(568);
    expect(printed && decodePrinted(printed)).toMatch(/\/TEST26-001$/);
  });

  test("폰에서는 블루투스 버튼이 먼저 온다", async ({ page }) => {
    const stage = await openAndroidPrint(page);
    await expect(stage.getByRole("button", { name: /라벨 인쇄 \(Niimbot/ }).first()).toContainText(
      "블루투스",
    );
  });

  // 기기 선택 창은 누른 효력(약 5초) 안에서만 열린다 — 인쇄 코드를 누른 뒤에 받으면 느린 회선에서 창이 안 뜬다
  test("인쇄 코드가 늦게 와도 첫 탭에 기기 선택 창이 열린다", async ({ page }) => {
    await page.route(/\/lab\/assets\/cjs-.*\.js$/, async (route) => {
      await new Promise((r) => setTimeout(r, 7_000));
      await route.continue();
    });
    const stage = await openAndroidPrint(page);
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap({ timeout: 20_000 });
    // 이 동안 화면을 확인하지 않는다 — Playwright의 확인은 사용자 조작으로 쳐서 누른 효력을 되살린다
    await new Promise((r) => setTimeout(r, 8_500));
    expect((await fakeState(page)).chooserOpened).toBe(1);
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });
  });

  test("인쇄 도중 연결이 끊기면 실패를 알리고 다시 연결할 수 있다", async ({ page }) => {
    const stage = await openAndroidPrint(page, { dropAfterRows: 40 });
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap();
    await expect(stage.getByText(/인쇄 실패/)).toBeVisible({ timeout: 30_000 });
    await expect(stage.getByRole("button", { name: /Niimbot · 블루투스/ })).toBeEnabled();
  });
});
