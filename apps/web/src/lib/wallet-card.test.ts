// 월렛 카드 마크업 검증 — 덱(/deck)과 정적 데모(/demo)가 함께 쓰는 한 벌이다.
//
// 카드가 그리는 값은 전부 escapeHtml을 지나야 한다. KEY만 예외였는데, 서버 채번과
// demo-beans.test.ts의 KEY_RE라는 "바깥 보장"에 기대는 유일한 자리였다 — 그 보장이
// 흔들려도 마크업이 깨지지 않게 규칙을 카드 안으로 들여왔고, 여기가 그 고정선이다.
import { expect, test, vi } from "vitest";
import { sortBeans, walletCardHTML } from "./wallet-card";

// 카드 색(coffee-color)이 테마를 읽으므로 Node 환경에서는 document를 가짜로 심는다
// (session 패키지 테스트가 localStorage를 심는 것과 같은 이유 — 브라우저 모듈의 순수 출력만 본다).
vi.stubGlobal("document", { documentElement: { dataset: {} } });

const card = (over: Record<string, unknown>) =>
  walletCardHTML({ KEY: "TEST26-001", ROASTERY: "R", ORIGIN: "ETHIOPIA", ...over }, { notes: true });

test("KEY에 따옴표가 있어도 data-key 속성을 벗어나지 못한다", () => {
  const html = card({ KEY: '"><img src=x onerror=alert(1)>' });
  expect(html).not.toContain("<img");
  expect(html).toContain("&quot;&gt;&lt;img");
});

test("KEY의 꺾쇠는 마크업이 되지 않는다", () => {
  expect(card({ KEY: "<b>x</b>" })).not.toContain("<b>x</b>");
});

test("보관 카드는 최하단으로, 나머지는 최신 KEY 먼저", () => {
  const rows = [{ KEY: "AAAA26-001" }, { KEY: "AAAA26-003", ARCHIVED: true }, { KEY: "AAAA26-002" }];
  expect(sortBeans(rows).map((b) => b.KEY)).toEqual(["AAAA26-002", "AAAA26-001", "AAAA26-003"]);
});

test("퇴역한 용량(NET_WEIGHT)은 값이 남아 있어도 카드 푸터에 표시하지 않는다", () => {
  const html = card({ ROAST_DATE: "26.06.28", NET_WEIGHT: "200g", AGTRON: "#95 (라이트)" });
  expect(html).toContain("RSTD 26.06.28");
  expect(html).not.toContain("NET");
  expect(html).not.toContain("200g");
});

test("로스팅 레벨은 애그트론 숫자가 아니라 이름으로 보인다(#216)", () => {
  const foot = (v: string) => /<div class="w-foot">(.*?)<\/div>/.exec(card({ AGTRON: v }))?.[1];
  expect(foot("#75 (미디움라이트)")).toBe("Medium Light");
  expect(foot("Light")).toBe("Light");
  expect(foot("#88")).toBe("Light (#88)");
  expect(foot("")).toBeUndefined();
});

// "D+N"만으로는 무엇의 경과일인지 알 수 없었다(#204) — 툴팁과 스크린리더 이름에 뜻을 붙인다.
test("경과일 배지는 로스팅 후 며칠인지 툴팁과 스크린리더용 글로 말한다", () => {
  const html = card({ ROAST_DATE: "26.01.02" });
  const m = html.match(
    /<span class="dday" title="로스팅 후 (\d+)일"><span aria-hidden="true">D\+(\d+)<\/span><span class="sr-only">로스팅 후 (\d+)일<\/span><\/span>/,
  );
  expect(html).not.toContain('aria-label="로스팅');
  expect(m, html).not.toBeNull();
  expect(new Set([m?.[1], m?.[2], m?.[3]]).size).toBe(1);
});
