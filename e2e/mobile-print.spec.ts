// 폰에서 Niimbot 인쇄(#164) — 안드로이드 Chrome 화면·터치로 블루투스 연결부터 전송까지, iPhone은 PNG 안내까지 본다.
// 프린터는 가짜(fake-niimbot.ts)라 전파·용지·농도는 실기기로 따로 확인한다.
import { devices, expect, type Page, test } from "@playwright/test";
import jsQR from "jsqr";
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
    let delayed = 0;
    await page.route(/\/lab\/assets\/cjs-.*\.js$/, async (route) => {
      delayed += 1;
      await new Promise((r) => setTimeout(r, 7_000));
      await route.continue();
    });
    const stage = await openAndroidPrint(page);
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap({ timeout: 20_000 });
    // 이 동안 화면을 확인하지 않는다 — Playwright의 확인은 사용자 조작으로 쳐서 누른 효력을 되살린다
    await new Promise((r) => setTimeout(r, 8_500));
    // 빌드가 파일 이름을 바꾸면 아무것도 늦추지 못한 채 통과한다 — 늦춘 요청이 있었는지부터 본다
    expect(delayed).toBeGreaterThan(0);
    expect((await fakeState(page)).chooserOpened).toBe(1);
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });
  });

  test("인쇄 화면을 다시 열 때는 준비 문구 없이 바로 연결할 수 있다", async ({ page }) => {
    const stage = await openAndroidPrint(page);
    const connect = stage.getByRole("button", { name: /Niimbot · 블루투스/ });
    await expect(connect).toBeEnabled();
    await page.getByRole("button", { name: "← 입력으로" }).tap();
    await expect(stage).toHaveCount(0);

    // 잠깐 떴다 사라지는 것도 잡게 화면이 바뀔 때마다 본다
    await page.evaluate(() => {
      const w = window as unknown as { sawPreparing: boolean };
      w.sawPreparing = false;
      new MutationObserver(() => {
        if (document.body.textContent?.includes("프린터 연결 준비 중")) w.sawPreparing = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.getByRole("button", { name: "라벨 인쇄 →" }).tap();
    await expect(connect).toBeEnabled();
    expect(await page.evaluate(() => (window as unknown as { sawPreparing: boolean }).sawPreparing)).toBe(
      false,
    );
  });

  test("인쇄 도중 연결이 끊기면 실패를 알리고 다시 연결할 수 있다", async ({ page }) => {
    const stage = await openAndroidPrint(page, { dropAfterRows: 40 });
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap();
    await expect(stage.getByText(/인쇄 실패/)).toBeVisible({ timeout: 30_000 });
    await expect(stage.getByRole("button", { name: /Niimbot · 블루투스/ })).toBeEnabled();
  });
});

/** API로 원두를 하나 등록하고 KEY를 돌려준다 */
async function createBean(page: Page, name: string): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  const res = await page.request.post("/api/beans", {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      ROASTERY: "QUEUE ROASTERY",
      ORIGIN: "KENYA",
      COFFEE_NAME: `${name} ${Date.now().toString(36)}`,
      VARIETY: "SL28",
      PROCESS: "Washed",
      ROAST_DATE: "26.06.01",
    },
  });
  return ((await res.json()) as { key: string }).key;
}

/** 다른 탭에서 지운 것처럼 — 랩 화면은 모르게 API로 지운다 */
async function deleteBean(page: Page, key: string): Promise<void> {
  const token = await page.evaluate(() => localStorage.getItem("bh_session"));
  const res = await page.request.delete(`/api/bean/${key}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(res.ok()).toBe(true);
}

test.describe("연속 인쇄(#202)", () => {
  test.use(pixel);

  test("덱에서 여러 장 골라 프린터를 한 번만 연결하고 차례로 인쇄한다", async ({ page }) => {
    await openAndroidPrint(page);
    const second = await createBean(page, "Queue");

    await page.goto("/deck");
    const card = (key: string) => page.locator(`.wcard[data-key="${key}"]`);
    await page.locator("#filter").fill("TEST26-001");
    await card("TEST26-001").locator(".wcard-menu").tap();
    await page.getByRole("button", { name: "여러 장 골라 인쇄" }).tap();
    await expect(page.locator("#pick-count")).toHaveText("1개 골랐습니다");
    // 검색으로 카드를 다시 그려도 먼저 고른 것은 남고, 카드를 눌러도 상세로 떠나지 않는다
    await page.locator("#filter").fill(second);
    await card(second).tap();
    await expect(card(second)).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("#pick-count")).toHaveText("2개 골랐습니다");
    await page.getByRole("button", { name: "인쇄 화면으로 →" }).tap();

    const stage = page.locator(".print-stage");
    await expect(stage).toContainText("2개 중 1번째");
    await expect(stage).toContainText("확정 KEY TEST26-001");
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap();
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });

    // 내려가 있던 화면이 맨 위로 돌아오는지 보려면 먼저 내려가 있어야 한다
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await stage.getByRole("button", { name: /^다음 원두/ }).tap();
    await expect(stage).toContainText(`확정 KEY ${second}`);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(stage).toContainText("2개 중 2번째 · 1개 인쇄함");
    await expect(stage.getByRole("button", { name: /^다음 원두/ })).toHaveCount(0);
    await stage.getByRole("button", { name: /라벨 인쇄 \(B1 PRO · 블루투스\)/ }).tap();
    await expect(stage).toContainText("2개 인쇄함", { timeout: 30_000 });

    const state = await fakeState(page);
    expect(state.chooserOpened).toBe(1);
    expect(state.pages.map(decodePrinted)).toEqual([
      expect.stringMatching(/\/TEST26-001$/),
      expect.stringMatching(new RegExp(`/${second}$`)),
    ]);

    // 넘겨도 기록을 쌓지 않아 뒤로가기 한 번에 덱이다
    await page.goBack();
    await expect(page).toHaveURL(/\/deck$/);
  });

  test("고른 원두 중 지워진 것은 빼고 알리며, 한 장만 열면 목록이 없다", async ({ page }) => {
    await openAndroidPrint(page);
    const second = await createBean(page, "Gone");
    await page.goto(`/lab/?print=TEST26-998,TEST26-001,${second}`);
    const stage = page.locator(".print-stage");
    await expect(stage).toContainText("TEST26-998 는 찾을 수 없어 뺐습니다");
    await expect(stage).toContainText("2개 중 1번째");

    await page.goto("/lab/?print=TEST26-001");
    await expect(stage).toContainText("확정 KEY TEST26-001");
    await expect(stage.getByRole("navigation", { name: "연속 인쇄" })).toHaveCount(0);
  });

  test("고른 원두가 모두 없으면 고른 KEY를 전부 알린다", async ({ page }) => {
    await openAndroidPrint(page);
    await page.goto("/lab/?print=TEST26-997,TEST26-998");
    await expect(page.getByText("TEST26-997, TEST26-998 를 찾을 수 없습니다")).toBeVisible();
  });

  test("다른 탭에서 지운 원두는 수정 저장 뒤 목록에서 빠진다", async ({ page }) => {
    await openAndroidPrint(page);
    const first = await createBean(page, "Save First");
    const gone = await createBean(page, "Save Gone");
    const last = await createBean(page, "Save Last");
    await page.goto(`/lab/?print=${first},${gone},${last}`);
    const stage = page.locator(".print-stage");
    await expect(stage).toContainText("3개 중 1번째");
    await deleteBean(page, gone);

    await page.getByRole("button", { name: "← 입력으로" }).tap();
    await page.locator(".step-head").first().tap();
    await page.getByPlaceholder("SEY", { exact: true }).fill("QUEUE ROASTERY 2");
    await page.getByRole("button", { name: /^수정 저장/ }).tap();
    await expect(stage).toContainText("2개 중 1번째");
    await stage.getByRole("button", { name: /^다음 원두/ }).tap();
    await expect(stage).toContainText(`확정 KEY ${last}`);
  });

  test("인쇄 도중 복원으로 사라진 원두는 건너뛰고 다음 원두로 넘어간다", async ({ page }) => {
    await openAndroidPrint(page);
    const gone = await createBean(page, "Restore Gone");
    const last = await createBean(page, "Restore Last");
    await page.goto(`/lab/?print=TEST26-001,${gone},${last}`);
    const stage = page.locator(".print-stage");
    await expect(stage.getByRole("button", { name: /^다음 원두/ })).toContainText("Restore Gone");

    await deleteBean(page, gone);
    await page.getByRole("button", { name: "설정" }).tap();
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "백업 다운로드" }).tap();
    const file = await (await downloading).path();
    await page.getByLabel("복원할 CSV 파일").setInputFiles(file);
    await page
      .getByRole("dialog", { name: "백업으로 복원할까요?" })
      .getByRole("button", { name: "복원", exact: true })
      .tap();
    await expect(page.getByText(/복원 완료/)).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");

    await expect(stage).toContainText("2개 중 1번째");
    await stage.getByRole("button", { name: /^다음 원두/ }).tap();
    await expect(stage).toContainText(`확정 KEY ${last}`);
  });

  test("덱: 고르기를 취소하면 카드가 다시 상세로 열린다", async ({ page }) => {
    await openAndroidPrint(page);
    await page.goto("/deck");
    await page.locator("#filter").fill("TEST26-001");
    const card = page.locator('.wcard[data-key="TEST26-001"]');
    await card.locator(".wcard-menu").tap();
    await page.getByRole("button", { name: "여러 장 골라 인쇄" }).tap();
    await card.tap();
    await expect(page.getByRole("button", { name: "인쇄 화면으로 →" })).toBeDisabled();
    await page.locator("#pick-bar").getByRole("button", { name: "취소" }).tap();
    await expect(page.locator("#pick-bar")).toBeHidden();
    await expect(card).toHaveAttribute("role", "link");
    await card.tap();
    await expect(page).toHaveURL(/\/TEST26-001$/);
  });
});

// 엔진은 Chromium이다 — 여기서는 iPhone의 조건(연결 API 없음·UA)에서 안내와 버튼만 본다
test.describe("iPhone", () => {
  const { defaultBrowserType: _ios, userAgent, ...iphone } = devices["iPhone 15"];
  test.use(iphone);

  for (const [browser, ua] of [
    ["Safari", userAgent],
    ["Chrome", userAgent.replace(/Version\/[\d.]+/, "CriOS/148.0.0.0")],
  ] as const) {
    test.describe(browser, () => {
      test.use({ userAgent: ua });
      test(`${browser}: Chrome을 권하지 않고 PNG를 주 버튼으로 둔다`, async ({ page }) => {
        await page.addInitScript(() => {
          for (const k of ["serial", "bluetooth"])
            delete (Navigator.prototype as unknown as Record<string, unknown>)[k];
        });
        const stage = await openPrint(page);
        await expect(stage.getByText(/iPhone·iPad에서 바로 인쇄하려면 Safari에 beacio/)).toBeVisible();
        await expect(stage.getByText(/Chrome이나 Edge/)).toHaveCount(0);
        await stage.getByText("beacio로 바로 인쇄하는 방법").tap();
        await expect(stage.getByRole("link", { name: /beacio 설치/ })).toHaveAttribute(
          "href",
          "https://apps.apple.com/app/id6761301368",
        );
        const png = stage.getByRole("button", { name: "PNG 내려받기" });
        await expect(png).toHaveClass(/primary/);
        const [file] = await Promise.all([page.waitForEvent("download"), png.tap()]);
        expect(file.suggestedFilename()).toBe("TEST26-001_40x20.png");
      });
    });
  }

  // Safari의 블루투스 확장 프로그램(beacio 등)은 화면이 뜬 뒤에 navigator.bluetooth를 넣기도 한다
  test("화면이 뜬 뒤에 블루투스가 생겨도 새로고침 없이 인쇄한다", async ({ page }) => {
    await installFakeNiimbot(page);
    await page.addInitScript(() => {
      const late = Object.getOwnPropertyDescriptor(navigator, "bluetooth") as PropertyDescriptor;
      for (const k of ["serial", "bluetooth"]) {
        delete (navigator as unknown as Record<string, unknown>)[k];
        delete (Navigator.prototype as unknown as Record<string, unknown>)[k];
      }
      (window as unknown as { __enable: () => void }).__enable = () =>
        Object.defineProperty(navigator, "bluetooth", late);
    });
    const stage = await openPrint(page);
    await expect(stage.getByRole("button", { name: "Niimbot으로 인쇄" })).toBeDisabled();
    await page.evaluate(() => (window as unknown as { __enable: () => void }).__enable());
    await stage.getByRole("button", { name: /Niimbot · 블루투스/ }).tap();
    await expect(stage.getByText("beacio로 바로 인쇄하는 방법")).toHaveCount(0);
    await expect(stage.getByText("인쇄했습니다.")).toBeVisible({ timeout: 30_000 });
    await expect(stage.getByRole("button", { name: "PNG 내려받기" })).not.toHaveClass(/primary/);
  });

  // 다크 모드 확장 프로그램은 페이지에 넣은 SVG의 fill을 바꾼다 — 잉크와 바탕이 같은 색이 돼 라벨이 하얗게만 보였다
  test("확장 프로그램이 SVG 색을 바꿔도 미리보기의 QR이 읽힌다", async ({ page }) => {
    const stage = await openPrint(page);
    await page.addStyleTag({ content: "svg, svg * { fill: #e8e7e3 !important; }" });
    const shot = (await stage.locator(".preview-wrap").screenshot()).toString("base64");
    const { data, width, height } = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [img.width, img.height];
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height);
      return { data: Array.from(px.data), width: px.width, height: px.height };
    }, shot);
    expect(jsQR(Uint8ClampedArray.from(data), width, height)?.data).toMatch(/\/TEST26-001$/);
  });

  test("내려받기 창에서 '보기'로 연 PNG는 새로고침해도 남아 있다", async ({ page }) => {
    await page.addInitScript(() => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (o: Blob) => {
        const url = create(o);
        if (o.type === "image/png") (window as unknown as { __png: string }).__png = url;
        return url;
      };
    });
    const stage = await openPrint(page);
    await Promise.all([
      page.waitForEvent("download"),
      stage.getByRole("button", { name: "PNG 내려받기" }).tap(),
    ]);
    await page.waitForTimeout(1000);
    const size = await page.evaluate(async () => {
      const res = await fetch((window as unknown as { __png: string }).__png);
      return (await res.blob()).size;
    });
    expect(size).toBeGreaterThan(0);
  });
});
