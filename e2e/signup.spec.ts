// 랩 가입 탭과 가입 모드 — 초대코드를 화면이 아니라 서버가 판정하는지 본다.
//
// 화면이 초대코드를 필수로 막아서 "누구나(open)" 모드에서도 빈 칸이면 가입이 안 됐다. 모드는 서버만 알므로
// 화면은 PIN 형식만 보고 보내며, invite 모드의 거절은 서버 메시지가 그대로 뜬다. 가입 모드는 서버 전역
// 상태다 — open으로 바꾼 테스트는 끝나면 invite(e2e 기본)로 되돌린다. open 동안 다른 스펙의 가입도 열린
// 가입 한도(IP당 3회)를 함께 쓰므로 여기서는 한 번만 가입한다. closed는 다른 스펙의 가입을 막아 다루지 않는다.
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

async function openSignupTab(page: Page): Promise<void> {
  await page.goto("/lab/");
  await page.getByRole("button", { name: "가입", exact: true }).click();
}

async function signup(page: Page, invite: string): Promise<void> {
  await page.getByLabel("초대코드 (받은 경우)").fill(invite);
  await page.getByPlaceholder("0000").fill("1234");
  await page.getByRole("button", { name: "가입 — 유저코드 발급" }).click();
}

/** 시드 관리자 TEST로 로그인하고 관리 잠금을 풀어 가입 모드를 바꾼다 */
async function setSignupMode(request: APIRequestContext, mode: "invite" | "open"): Promise<void> {
  const login = await request.post("/api/login", { data: { usercode: "TEST", password: "0000" } });
  const { token } = (await login.json()) as { token: string };
  const auth = { Authorization: `Bearer ${token}` };
  const unlock = await request.post("/api/admin/unlock", { headers: auth, data: { key: "e2e-admin-key" } });
  const { token: adminToken } = (await unlock.json()) as { token: string };
  const res = await request.put("/api/admin/settings", {
    headers: { ...auth, "X-Admin-Token": adminToken },
    data: { signup_mode: mode },
  });
  expect(res.ok()).toBe(true);
}

test("가입(invite 모드): 초대코드를 비우면 서버의 거절 메시지가 뜨고, 맞는 코드면 가입된다", async ({
  page,
}) => {
  await openSignupTab(page);
  await signup(page, "");
  await expect(page.getByText("초대코드가 올바르지 않습니다.")).toBeVisible();
  await expect(page.locator("#recovery-box")).toHaveCount(0);

  await signup(page, "e2e-invite");
  await expect(page.locator("#recovery-box")).toBeVisible();
});

test("가입(open 모드): 초대코드를 비워도 가입된다", async ({ page, request }) => {
  await setSignupMode(request, "open");
  try {
    await openSignupTab(page);
    await signup(page, "");
    await expect(page.locator("#recovery-box")).toBeVisible();
  } finally {
    await setSignupMode(request, "invite");
  }
});
