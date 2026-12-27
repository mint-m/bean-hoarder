// 랩 가입 탭과 가입 모드 — 초대코드를 화면이 아니라 서버가 판정하는지 본다.
//
// 화면이 초대코드를 필수로 막아서 "누구나(open)" 모드에서도 빈 칸이면 가입이 안 됐다. 모드는 서버만 알므로
// 화면은 PIN 형식만 보고 보내며, invite·closed 모드의 거절은 서버 메시지가 그대로 뜬다. 가입 모드는 서버
// 전역 상태라 이 스펙은 global-state 프로젝트로 다른 스펙이 끝난 뒤 혼자 돈다(playwright.config.ts).
// e2e D1은 서버를 띄울 때(e2e:server) 통째로 새로 만든다 — 지난 실행의 가입 모드·시도 제한이 남지 않는다.
// 같은 실행의 다른 테스트가 바뀐 모드를 만나지 않게 테스트마다 invite(e2e 기본)로 되돌린다.
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

type SignupMode = "invite" | "open" | "closed";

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
async function setSignupMode(request: APIRequestContext, mode: SignupMode): Promise<void> {
  const login = await request.post("/api/login", { data: { usercode: "TEST", password: "0000" } });
  expect(login.ok(), `login ${login.status()}`).toBe(true);
  const { token } = (await login.json()) as { token: string };
  const auth = { Authorization: `Bearer ${token}` };
  const unlock = await request.post("/api/admin/unlock", { headers: auth, data: { key: "e2e-admin-key" } });
  expect(unlock.ok(), `admin unlock ${unlock.status()}`).toBe(true);
  const { token: adminToken } = (await unlock.json()) as { token: string };
  const res = await request.put("/api/admin/settings", {
    headers: { ...auth, "X-Admin-Token": adminToken },
    data: { signup_mode: mode },
  });
  expect(res.ok(), `settings ${res.status()}`).toBe(true);
}

// 본문이 시간 초과로 끊겨도 afterEach는 자기 시간과 픽스처로 돈다 — 모드를 바꾼 채 남기지 않는다
test.afterEach(async ({ request }) => {
  await setSignupMode(request, "invite");
});

test("가입(invite 모드): 초대코드를 비우면 서버의 거절 메시지가 뜨고, 맞는 코드면 가입된다", async ({
  page,
  request,
}) => {
  await setSignupMode(request, "invite");
  await openSignupTab(page);
  await signup(page, "");
  await expect(page.getByText("초대코드가 올바르지 않습니다.")).toBeVisible();
  await expect(page.locator("#recovery-box")).toHaveCount(0);

  await signup(page, "e2e-invite");
  await expect(page.locator("#recovery-box")).toBeVisible();
});

test("가입(open 모드): 초대코드를 비워도 가입된다", async ({ page, request }) => {
  await setSignupMode(request, "open");
  await openSignupTab(page);
  await signup(page, "");
  await expect(page.locator("#recovery-box")).toBeVisible();
});

test("가입(closed 모드): 서버의 거절 메시지가 뜬다", async ({ page, request }) => {
  await setSignupMode(request, "closed");
  await openSignupTab(page);
  await signup(page, "");
  await expect(page.getByText("지금은 가입을 받지 않습니다.")).toBeVisible();
  await expect(page.locator("#recovery-box")).toHaveCount(0);
});
