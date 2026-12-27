// AI 리뷰 루프 테스트 — 순수 로직(ai-review-lib.mjs)과, 가짜 GitHub·Gemini·git으로 돌리는 라운드 전체.
//
// 라운드 시나리오는 실제 루프 순서를 따른다: PR 열림(전체 리뷰) → 고친 push(재확인·해결·증분 리뷰)
// → 틀린 지적 resolve(status만 재계산). 가짜 GitHub는 올라온 리뷰 코멘트를 스레드로 쌓아, 다음
// 라운드가 실제처럼 그 스레드를 읽고 이어 가게 한다.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gitRepo, run } from "./ai-review.mjs";
import {
  applyVerification,
  bodyFingerprints,
  botThreads,
  CLOSED_FALLBACK_TAG,
  callSiteBlock,
  changedSymbols,
  changedTables,
  computeStatus,
  decideMode,
  diffFiles,
  diffLineMap,
  discussTarget,
  FINDING_TAG,
  fingerprint,
  hasUnrecordedRound,
  isBlocking,
  isHardQuota,
  isNearDuplicate,
  isNoiseFile,
  lostStatus,
  mergeReviews,
  NOOP_ROUND_TAG,
  packDiff,
  parseStrictRounds,
  partialCount,
  placeFindings,
  REVIEWED_TAG,
  rankModels,
  refPaths,
  regradeFindingBody,
  renderFinding,
  renderPromotionComment,
  roundHistory,
  suggestionAnchor,
  thinkingVariants,
} from "./ai-review-lib.mjs";

const SHA1 = "1".repeat(40);
const SHA2 = "2".repeat(40);

const PR_DIFF = `diff --git a/packages/api/src/auth.ts b/packages/api/src/auth.ts
index 111..222 100644
--- a/packages/api/src/auth.ts
+++ b/packages/api/src/auth.ts
@@ -10,3 +10,5 @@ export function x() {
 const a = 1;
+const b = 2;
+const c = 3;
 const d = 4;
diff --git a/docs/old.md b/docs/old.md
deleted file mode 100644
--- a/docs/old.md
+++ /dev/null
@@ -1,2 +0,0 @@
-gone
-gone
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1 +1 @@
-{}
+{"a":1}
`;

describe("diff 해석", () => {
  it("추가된 줄만 코멘트 가능 줄로 잡고, 삭제된 파일에는 줄이 없다", () => {
    const map = diffLineMap(PR_DIFF);
    expect([...map.get("packages/api/src/auth.ts")]).toEqual([11, 12]);
    expect(map.has("docs/old.md")).toBe(false);
  });

  it("헌크 안에서 '+++'로 시작하는 줄(추가된 '++ x')을 파일 헤더로 읽지 않는다", () => {
    const diff = [
      "diff --git a/n.md b/n.md",
      "--- a/n.md",
      "+++ b/n.md",
      "@@ -1,1 +1,3 @@",
      " 첫 줄",
      "+++ count",
      "+끝",
      "",
    ].join("\n");
    expect([...diffLineMap(diff).get("n.md")]).toEqual([2, 3]);
  });

  it("지운 파일도 PR 파일로 센다", () => {
    expect(diffFiles(PR_DIFF)).toEqual(
      new Set(["packages/api/src/auth.ts", "docs/old.md", "package-lock.json"]),
    );
  });

  it("lockfile은 싣지 않고, 한도를 넘는 파일은 통째로 빼서 이름을 남긴다", () => {
    const { text, skipped } = packDiff(PR_DIFF, 250);
    expect(text).not.toContain("package-lock.json");
    expect(text).toContain("auth.ts");
    expect(skipped).toEqual(["docs/old.md"]);
  });
});

describe("diff 밖 참조", () => {
  it("여러 줄 재수출 목록의 이름도 심볼로 잡고, 헌크가 바뀌면 열린 목록을 버린다", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,4 +1,4 @@",
      "+export {",
      "+  alpha,",
      "+  beta as gamma,",
      "+} from './y';",
      "@@ -9,2 +9,2 @@",
      "+export {",
      "@@ -20,1 +20,1 @@",
      "+  notExported,",
      "",
    ].join("\n");
    const syms = [...changedSymbols(diff)];
    expect(syms).toEqual(expect.arrayContaining(["alpha", "gamma"]));
    expect(syms).not.toContain("beta");
    expect(syms).not.toContain("notExported");
  });

  it("목록 이름 뒤의 주석은 떼고 읽는다 — 쉼표 없이 주석이 붙은 마지막 이름도 잡는다", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1 +1,5 @@",
      "+export {",
      "+  alphaOne as betaTwo, // note",
      "+  /* block */ deltaFour /* inline */,",
      "+  gammaThree // trailing",
      "+} from './y';",
      "",
    ].join("\n");
    expect(changedSymbols(diff)).toEqual(["betaTwo", "deltaFour", "gammaThree"]);
  });

  it("주석 안의 }는 목록을 닫지 않는다 — 여는 줄·항목 줄·문맥 줄 모두", () => {
    const wrap = (...lines) =>
      ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "+++ b/x.ts", "@@ -1 +1,5 @@", ...lines, ""].join("\n");
    // 여는 줄 주석에 }
    expect(
      changedSymbols(wrap("+export { // { a, b }", "+  alphaOne,", "+  betaTwo,", "+} from './y';")),
    ).toEqual(["alphaOne", "betaTwo"]);
    // 항목 줄 주석에 }
    expect(
      changedSymbols(wrap("+export {", "+  alphaOne, // {key}", "+  betaTwo,", "+} from './y';")),
    ).toEqual(["alphaOne", "betaTwo"]);
    // 문맥 줄 주석에 }
    expect(
      changedSymbols(wrap("+export {", "   alphaOne, // {key}", "+  betaTwo,", "+} from './y';")),
    ).toEqual(["betaTwo"]);
  });

  it("주석은 왼쪽부터 뗀다 — //* … */는 줄 주석이고, /* … */ 뒤의 //도 줄 주석이다", () => {
    const wrap = (...lines) =>
      ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "+++ b/x.ts", "@@ -1 +1,5 @@", ...lines, ""].join("\n");
    expect(
      changedSymbols(wrap("+export {", "+  alphaOne,", "+  gammaThree //* note */", "+} from './y';")),
    ).toEqual(["alphaOne", "gammaThree"]);
    expect(changedSymbols(wrap("+export { /* a */ deltaFour // b */ epsilonFive", "+} from './y';"))).toEqual(
      ["deltaFour"],
    );
    // 블록 주석 안의 //·}도 먼저 연 블록 주석의 일부다 — //를 먼저 지우는 2패스면 alphaOne이 사라진다
    expect(
      changedSymbols(wrap("+export { /* http://x } */ alphaOne,", "+  betaTwo,", "+} from './y';")),
    ).toEqual(["alphaOne", "betaTwo"]);
  });

  it("여러 줄 목록을 한 줄로 합친 diff도 이름을 읽고, 생성 문서 속 export 예시는 세지 않는다", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,3 +1,1 @@",
      "-export {",
      "+export { alphaOne } from './y';",
      "-  alphaOne,",
      "-} from './y';",
      "diff --git a/HOW_IT_WORKS.html b/HOW_IT_WORKS.html",
      "--- a/HOW_IT_WORKS.html",
      "+++ b/HOW_IT_WORKS.html",
      "@@ -1 +1 @@",
      "+export function docExample() {}",
      "",
    ].join("\n");
    const syms = changedSymbols(diff);
    expect(syms).toContain("alphaOne");
    expect(syms).not.toContain("docExample");
  });

  it("닫는 }가 문맥 줄에 남은 목록은 거기서 닫아 뒤의 export를 놓치지 않는다", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,4 +1,5 @@",
      "-export {",
      "+export { // 재수출",
      "   alpha,",
      " } from './y';",
      "+export function nextFn() {}",
      "",
    ].join("\n");
    expect(changedSymbols(diff)).toContain("nextFn");
  });

  // #127 재현: 함수 이름은 그대로인데 auth_attempts에 남는 행의 의미가 바뀌었다
  const RATE_DIFF = [
    "diff --git a/packages/api/src/lib/ratelimit.ts b/packages/api/src/lib/ratelimit.ts",
    "--- a/packages/api/src/lib/ratelimit.ts",
    "+++ b/packages/api/src/lib/ratelimit.ts",
    "@@ -28,4 +28,4 @@",
    "-  // 실패할 때만 돈다 — read from cache",
    "+  // 시도마다 돈다",
    "   await db.run(sql`DELETE FROM auth_attempts WHERE reset_at <= datetime('now')`);",
    "   const row = await db.get(sql`INSERT INTO auth_attempts (bucket) VALUES (?)`);",
    "diff --git a/packages/api/test/app.test.ts b/packages/api/test/app.test.ts",
    "--- a/packages/api/test/app.test.ts",
    "+++ b/packages/api/test/app.test.ts",
    "@@ -1,1 +1,1 @@",
    '+  await env.DB.prepare("UPDATE sessions SET x = 1")',
    "diff --git a/HOW_IT_WORKS.html b/HOW_IT_WORKS.html",
    "--- a/HOW_IT_WORKS.html",
    "+++ b/HOW_IT_WORKS.html",
    "@@ -1,1 +1,1 @@",
    "+<code>SELECT * FROM users</code>",
    "",
  ].join("\n");

  it("헌크의 SQL 테이블을 문맥 줄까지 뽑되, 테스트·생성 문서·소문자 산문은 세지 않는다", () => {
    expect(changedTables(RATE_DIFF)).toEqual(["auth_attempts"]);
  });

  it("생성 문서는 lockfile처럼 싣지 않는다 — 원본 .md의 사본이다", () => {
    expect(isNoiseFile("HOW_IT_WORKS.html")).toBe(true);
    expect(isNoiseFile("STRUCTURE.md")).toBe(true);
    expect(isNoiseFile("README.md")).toBe(false);
    expect(isNoiseFile("docs/HOW_IT_WORKS.html")).toBe(false);
  });

  it("테이블 블록은 라벨로 구분하고, 바뀐 파일·생성 문서의 참조는 빼며, 실제 쿼리를 주석보다 앞에 둔다", () => {
    const hits = [
      "db/schema.sql:60:-- auth_attempts는 실패 기록",
      "STRUCTURE.md:95:| `auth_attempts` | `bucket` |",
      "packages/api/src/routes/admin.ts:43:  db.get(sql`SELECT count(*) AS n FROM auth_attempts WHERE reset_at > now`),",
      "packages/api/src/lib/ratelimit.ts:30:  await db.run(sql`DELETE FROM auth_attempts`);",
    ];
    const block = callSiteBlock("auth_attempts", hits, new Set(["packages/api/src/lib/ratelimit.ts"]), {
      label: "테이블 auth_attempts",
    });
    expect(block.split("\n")).toEqual([
      "#### 테이블 auth_attempts",
      "packages/api/src/routes/admin.ts:43:  db.get(sql`SELECT count(*) AS n FROM auth_attempts WHERE reset_at > now`),",
      "db/schema.sql:60:-- auth_attempts는 실패 기록",
    ]);
  });
});

describe("diff 밖 참조 — 거르고 세기", () => {
  it("흔한 이름인지는 생성 문서·바뀐 파일을 거른 뒤에 센다", () => {
    const noise = Array.from({ length: 45 }, (_, i) => `STRUCTURE.md:${i}:| reserveAttempt |`);
    const block = callSiteBlock(
      "reserveAttempt",
      [...noise, "packages/api/src/routes/admin.ts:9:  await reserveAttempt(db, k, 3);"],
      new Set(),
    );
    expect(block).toContain("routes/admin.ts:9");
  });

  it("테스트의 사용은 운영 코드의 사용 뒤에 둔다", () => {
    const hits = [
      "apps/web/src/a.test.ts:1:  reserveAttempt(db, k, 1);",
      "packages/api/test/app.test.ts:2:  reserveAttempt(db, k, 2);",
      "packages/api/src/routes/admin.ts:9:  await reserveAttempt(db, k, 3);",
    ];
    expect(callSiteBlock("reserveAttempt", hits, new Set()).split("\n")[1]).toContain("routes/admin.ts:9");
  });
});

describe("라운드 판정", () => {
  it("열림은 전체, push는 직전 라운드가 있으면 증분, 스레드 이벤트는 status만", () => {
    expect(decideMode({ eventName: "pull_request", action: "opened", headSha: SHA1 })).toBe("full");
    expect(decideMode({ eventName: "pull_request", action: "synchronize", headSha: SHA1 })).toBe("full");
    expect(
      decideMode({ eventName: "pull_request", action: "synchronize", lastReviewedSha: SHA1, headSha: SHA2 }),
    ).toBe("incremental");
    expect(
      decideMode({ eventName: "pull_request", action: "synchronize", lastReviewedSha: SHA2, headSha: SHA2 }),
    ).toBe("status");
    // 표식 뒤에 표식 없는 라운드가 있었으면 같은 커밋이라도 다시 본다
    expect(
      decideMode({
        eventName: "pull_request",
        action: "synchronize",
        lastReviewedSha: SHA2,
        headSha: SHA2,
        unrecorded: true,
      }),
    ).toBe("full");
    expect(decideMode({ eventName: "issue_comment", lastReviewedSha: SHA1, headSha: SHA2 })).toBe("full");
    expect(decideMode({ eventName: "issue_comment", command: "status", headSha: SHA2 })).toBe("status");
    expect(decideMode({ eventName: "issue_comment", command: "review", headSha: SHA2 })).toBe("full");
  });

  it("가장 최근 라운드의 검토 커밋을 찾고, 표식 없는 옛 리뷰는 라운드로 세지 않는다", () => {
    const bot = { login: "github-actions[bot]" };
    const h = roundHistory([
      { body: "옛 리뷰", user: bot },
      { body: REVIEWED_TAG(SHA1), user: bot },
      { body: REVIEWED_TAG(SHA2), user: bot },
    ]);
    expect(h).toEqual({ lastReviewedSha: SHA2, rounds: 2 });
  });

  it("요약이 검토 표식을 인용한 미검토 라운드는 라운드로 세지 않는다 — 끝의 표식만 읽는다", () => {
    const bot = { login: "github-actions[bot]" };
    const h = roundHistory([
      { user: bot, body: `요약\n${REVIEWED_TAG(SHA1)}` },
      { user: bot, body: `요약: \`${REVIEWED_TAG(SHA2)}\` 표식을 다룬 PR\n---\n*model*` },
    ]);
    expect(h).toEqual({ lastReviewedSha: SHA1, rounds: 1 });
  });

  it("마지막 검토 표식 뒤에 표식 없는 봇 라운드가 있는지 — 남의 리뷰는 세지 않는다", () => {
    const bot = (body) => ({ body, user: { login: "github-actions[bot]" } });
    const round = "<!-- ai-pr-review-bot -->\n### 라운드";
    expect(hasUnrecordedRound([])).toBe(false);
    expect(hasUnrecordedRound([bot(`${round}\n${REVIEWED_TAG(SHA1)}`)])).toBe(false);
    expect(hasUnrecordedRound([bot(`${round}\n${REVIEWED_TAG(SHA1)}`), bot(round)])).toBe(true);
    expect(hasUnrecordedRound([bot(round), bot(`${round}\n${REVIEWED_TAG(SHA2)}`)])).toBe(false);
    expect(hasUnrecordedRound([{ body: round, user: { login: "mallory" } }])).toBe(false);
  });

  it("봇이 아닌 계정이 남긴 검토 표식은 믿지 않는다 — 공개 저장소라 누구나 리뷰를 남길 수 있다", () => {
    const h = roundHistory([
      { body: REVIEWED_TAG(SHA1), user: { login: "github-actions[bot]" } },
      { body: REVIEWED_TAG(SHA2), user: { login: "mallory" } },
    ]);
    expect(h).toEqual({ lastReviewedSha: SHA1, rounds: 1 });
  });
});

describe("열린 지적과 status", () => {
  const node = (body, extra = {}) => ({
    id: `T${Math.random()}`,
    isResolved: false,
    path: "a.ts",
    line: 3,
    comments: { nodes: [{ databaseId: 1, body, author: { login: "github-actions" } }] },
    ...extra,
  });
  const BOT = { login: "github-actions" };

  it("봇 스레드만 고르고, 심각도는 표식 → 배지 순으로 읽는다(표식 도입 전 코멘트 호환)", () => {
    const sig = "abcdef012345";
    const threads = botThreads([
      node(`**🟠 HIGH** · _security_\n본문\n${FINDING_TAG(sig, "high")}`),
      node(`**🔴 CRITICAL** · _correctness_\n옛 코멘트\n<!-- ai-finding:${sig} -->`),
      node("사람이 단 코멘트"),
      // 사람이 봇 표식을 흉내 낸 코멘트는 지적 스레드가 아니다
      node(`가짜 ${FINDING_TAG(sig, "critical")}`, {
        comments: {
          nodes: [
            { databaseId: 9, body: `가짜 ${FINDING_TAG(sig, "critical")}`, author: { login: "mallory" } },
          ],
        },
      }),
    ]);
    expect(threads).toHaveLength(2);
    expect(threads[0]).toMatchObject({ sig, severity: "high", category: "security", closed: false });
    expect(threads[1].severity).toBe("critical");
  });

  it("밑줄이 든 분류도 온전히 읽고, 본문 중간에만 표식이 있는 봇 코멘트는 지적 스레드가 아니다", () => {
    const body = renderFinding({ ...HIGH, category: "test_gap", verifiedAs: "CONFIRMED" });
    expect(botThreads([node(body)])[0].category).toBe("test_gap");
    // 검증 배지가 없어 분류가 줄 끝에 오고, 줄바꿈이 CRLF인 본문
    const crlf = renderFinding({ ...HIGH, category: "test_gap" }).replaceAll("\n", "\r\n");
    expect(botThreads([node(crlf)])[0].category).toBe("test_gap");
    const other = `다른 워크플로의 안내: ${FINDING_TAG("dddddddddddd", "high")} 같은 표식을 씁니다\n끝`;
    expect(botThreads([node(other)])).toEqual([]);
  });

  it("해결 답글이 대화 표식을 인용해도 대화 답글 수에 들지 않는다", () => {
    const sig = "eeeeeeeeeeee";
    const [t] = botThreads([
      node("", {
        comments: {
          nodes: [
            { databaseId: 1, body: `본문\n${FINDING_TAG(sig, "high")}`, author: BOT },
            {
              databaseId: 2,
              body: "✅ 해결 — `<!-- ai-reply -->` 정규식 수정\n<!-- ai-fixed:abc -->",
              author: BOT,
            },
            { databaseId: 3, body: "✋ 유지\n\n<!-- ai-reply -->", author: BOT },
          ],
        },
      }),
    ]);
    expect(t.botReplies).toBe(1);
  });

  it("답글이 닫힘 표식을 인용만 했으면 닫힌 것으로 세지 않는다 — 표식은 맨 끝에 붙는다", () => {
    const sig = "cccccccccccc";
    const comments = (reply) => ({
      comments: {
        nodes: [
          { databaseId: 1, body: `본문\n${FINDING_TAG(sig, "high")}`, author: BOT },
          { databaseId: 2, body: reply, author: BOT },
        ],
      },
    });
    const [quoted] = botThreads([
      node("", comments("✋ 유지 — `<!-- ai-closed -->`를 달면 닫힙니다\n<!-- ai-reply -->")),
    ]);
    expect(quoted.closed).toBe(false);
    const [real] = botThreads([node("", comments(`✅ 해결\n${CLOSED_FALLBACK_TAG}\n`))]);
    expect(real.closed).toBe(true);
  });

  it("본문이 다른 지적의 표식을 인용해도 맨 끝 꼬리표를 읽고, 하향도 그 꼬리표만 고친다", () => {
    const quoted = "aaaaaaaaaaaa";
    const sig = "bbbbbbbbbbbb";
    const body = `**🟠 HIGH** · _correctness_\n설명에 인용: \`${FINDING_TAG(quoted, "critical")}\`\n${FINDING_TAG(sig, "high")}`;
    const [t] = botThreads([node(body)]);
    expect(t).toMatchObject({ sig, severity: "high" });
    const down = regradeFindingBody(body, "low");
    expect(down).toContain(FINDING_TAG(quoted, "critical")); // 인용은 그대로
    expect(botThreads([node(down)])[0]).toMatchObject({ sig, severity: "low" });
  });

  it("resolve됐거나, resolve가 거절돼 봇이 닫힘 표식을 붙였으면 닫힌 것으로 센다", () => {
    const tag = FINDING_TAG("abcdef012345", "high");
    const [a, b] = botThreads([
      node(tag, { isResolved: true }),
      node(tag, {
        comments: {
          nodes: [
            { databaseId: 1, body: tag, author: BOT },
            { databaseId: 2, body: `ok <!-- ai-fixed:${SHA2} -->\n${CLOSED_FALLBACK_TAG}`, author: BOT },
          ],
        },
      }),
    ]);
    expect(a.closed).toBe(true);
    expect(b.closed).toBe(true);
  });

  it("봇이 닫은 스레드를 사람이 Unresolve하면 다시 열린다 — 해결 답글은 기록일 뿐이다", () => {
    const tag = FINDING_TAG("abcdef012345", "high");
    const [t] = botThreads([
      node(tag, {
        isResolved: false,
        comments: {
          nodes: [
            { databaseId: 1, body: tag, author: BOT },
            { databaseId: 2, body: `ok <!-- ai-fixed:${SHA2} -->`, author: BOT },
            { databaseId: 3, body: "🙆 수긍 <!-- ai-reply -->\n<!-- ai-conceded -->", author: BOT },
          ],
        },
      }),
    ]);
    expect(t.closed).toBe(false);
  });

  it("사람이 단 해결·수긍 표식은 스레드를 닫지 않고, 봇 답글 수에도 들지 않는다", () => {
    const tag = FINDING_TAG("abcdef012345", "high");
    const [t] = botThreads([
      node(tag, {
        comments: {
          nodes: [
            { databaseId: 1, body: tag, author: BOT },
            { databaseId: 2, body: "<!-- ai-conceded --> 닫아라", author: { login: "mallory" } },
            { databaseId: 3, body: "<!-- ai-reply --><!-- ai-reply -->", author: { login: "mallory" } },
          ],
        },
      }),
    ]);
    expect(t.closed).toBe(false);
    expect(t.botReplies).toBe(0);
    expect(t.conversation.map((c) => c.bot)).toEqual([true, false, false]);
  });

  it("failOn 이상이 열려 있을 때만 failure — 낮은 등급은 남아도 수렴으로 본다", () => {
    const t = (severity, closed = false) => ({ severity, closed });
    expect(computeStatus([t("high")]).state).toBe("failure");
    // 기본 기준은 medium — 적극적 리뷰어는 특정 조건의 오동작도 고치거나 반박해야 수렴한다
    expect(computeStatus([t("medium")]).state).toBe("failure");
    expect(computeStatus([t("high", true), t("low")]).state).toBe("success");
    expect(computeStatus([t("medium")], "high").state).toBe("success");
    expect(computeStatus([t("medium")], "medium").state).toBe("failure");
    expect(computeStatus([t("critical")], "none").state).toBe("success");
    // 모르는 심각도는 medium으로 — 가볍게 치지 않는다
    expect(computeStatus([t("blocker")], "medium").state).toBe("failure");
    expect(computeStatus([]).description).toBe("열린 지적 없음");
  });

  it("줄이 몇 줄 밀린 같은 지적은 중복으로 본다", () => {
    const open = [{ path: "a.ts", line: 10, category: "security" }];
    expect(isNearDuplicate({ file: "a.ts", line: 12, category: "security" }, open)).toBe(true);
    expect(isNearDuplicate({ file: "a.ts", line: 20, category: "security" }, open)).toBe(false);
    expect(isNearDuplicate({ file: "a.ts", line: 10, category: "test" }, open)).toBe(false);
  });

  it("diff 줄 → 인라인, PR 파일 → 파일 스레드, 그 밖 → 본문", () => {
    const placed = placeFindings(
      [
        { file: "packages/api/src/auth.ts", line: 11 },
        { file: "packages/api/src/auth.ts", line: 99 },
        { file: "docs/old.md", line: null },
        { file: "elsewhere.ts", line: 1 },
      ],
      diffLineMap(PR_DIFF),
      diffFiles(PR_DIFF),
    );
    expect(placed.inline.map((f) => f.line)).toEqual([11]);
    expect(placed.file.map((f) => f.file)).toEqual(["packages/api/src/auth.ts", "docs/old.md"]);
    expect(placed.body.map((f) => f.file)).toEqual(["elsewhere.ts"]);
  });

  it("렌더한 지적을 다시 읽으면 같은 지문·심각도·분류가 나온다(라운드 사이의 왕복)", () => {
    const f = { file: "a.ts", line: 3, severity: "high", category: "concurrency", description: "경쟁" };
    const [t] = botThreads([node(renderFinding(f))]);
    expect(t).toMatchObject({ sig: fingerprint(f), severity: "high", category: "concurrency" });
  });
});

describe("모델 순위", () => {
  it("flash 최신 세대 → pro → flash-lite, 리뷰에 못 쓰는 계열은 뺀다", () => {
    expect(
      rankModels([
        "gemini-3.7-flash",
        "gemini-3.8-flash",
        "gemini-3.8-flash-lite",
        "gemini-3.1-pro-preview",
        "gemini-3.8-flash-image",
        "gemma-4",
        "gemini-flash-latest",
      ]),
    ).toEqual([
      "gemini-3.8-flash",
      "gemini-3.7-flash",
      "gemini-flash-latest",
      "gemini-3.1-pro-preview",
      "gemini-3.8-flash-lite",
    ]);
  });
});

// ── 라운드 전체 ─────────────────────────────────────────────────

/** 상태를 들고 있는 가짜 GitHub — 리뷰 코멘트를 스레드로 쌓는다 */
function fakeGitHub({ headSha = SHA1, diff = PR_DIFF, base } = {}) {
  const gh = {
    headSha,
    base, // "deploy"면 승격 PR(main→deploy)
    headRef: null, // 승격 PR의 head 브랜치 — 기본 main
    prCommitCount: null, // PR 객체의 commits — 목록을 다 읽었는지 대조한다
    prCommits: [], // 승격 PR의 커밋 [{ sha, commit: { message } }]
    commitPulls: {}, // 커밋 sha → 그 커밋을 들여온 PR들
    commitDiffs: {}, // 커밋 sha → 그 커밋의 diff(숫자면 그 상태 코드로 실패)
    issueCommentIds: [],
    patchedIssueComments: [],
    reviews: [],
    threads: [], // { id, isResolved, path, line, comments: [{databaseId, body}] }
    statuses: [],
    calls: [],
    failResolve: false,
    failPatch: false,
    failReviewList: false,
    failThreadQuery: false, // 스레드 조회(GraphQL)가 일시적으로 실패하는 경우 // 리뷰 목록 조회가 일시적으로 실패하는 경우
    rejectInline: false, // 리뷰 API가 인라인 줄 하나 때문에 리뷰 전체를 422로 거절하는 경우
    failFileThread: false,
    issueComments: [],
    nextId: 100,
    posted: [], // 리뷰 인라인 코멘트 페이로드 그대로
    patched: [],
  };
  const json = (data, status = 200) => ({
    ok: status < 300,
    status,
    json: async () => data,
    text: async () => (typeof data === "string" ? data : JSON.stringify(data)),
  });
  gh.handle = async (url, init = {}) => {
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    const path = url.replace(/^https:\/\/api\.github\.com(\/repos\/o\/r)?/, "");
    gh.calls.push(`${method} ${path}`);
    if (path === "/graphql") {
      if (body.query.includes("resolveReviewThread")) {
        if (gh.failResolve) return json({ errors: [{ message: "Resource not accessible by integration" }] });
        gh.threads.find((t) => t.id === body.variables.id).isResolved = true;
        return json({ data: { resolveReviewThread: { thread: { id: body.variables.id } } } });
      }
      if (gh.failThreadQuery) return json({ message: "Bad Gateway" }, 502);
      const nodes = gh.threads.map((t) => ({
        ...t,
        comments: {
          nodes: t.comments.map((c) => ({ ...c, author: { login: c.author || "github-actions" } })),
        },
      }));
      return json({
        data: {
          repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes } } },
        },
      });
    }
    if (path === "/pulls/7" && method === "GET") {
      if (init.headers?.Accept?.includes("diff")) return json(diff);
      return json({
        title: "fix: 인증",
        body: "설명",
        head: { sha: gh.headSha, ref: gh.headRef || (gh.base ? "main" : "fix/x") },
        ...(gh.base || gh.baseSha ? { base: { ref: gh.base, sha: gh.baseSha } } : {}),
        ...(gh.prCommitCount != null ? { commits: gh.prCommitCount } : {}),
      });
    }
    if (path.startsWith("/pulls/7/commits") && method === "GET") {
      const q = new URLSearchParams(path.split("?")[1] || "");
      const per = Number(q.get("per_page") || 30);
      const page = Number(q.get("page") || 1);
      return json(gh.prCommits.slice((page - 1) * per, page * per));
    }
    if (path.startsWith("/pulls/7/reviews") && method === "GET") {
      if (gh.failReviewList) return json({ message: "Bad Gateway" }, 502);
      const q = new URLSearchParams(path.split("?")[1] || "");
      const per = Number(q.get("per_page") || 30);
      const page = Number(q.get("page") || 1);
      return json(
        gh.reviews
          .slice((page - 1) * per, page * per)
          .map((r) => ({ user: { login: "github-actions[bot]" }, ...r })),
      );
    }
    if (path === "/pulls/7/reviews" && method === "POST") {
      if (gh.rejectInline && body.comments?.length)
        return json({ message: "line must be part of the diff" }, 422);
      const reviewId = gh.nextId++;
      gh.reviews.push({ id: reviewId, body: body.body, commit_id: body.commit_id });
      for (const c of body.comments || []) {
        gh.posted.push(c);
        gh.threads.push({
          id: `T${gh.nextId}`,
          isResolved: false,
          path: c.path,
          line: c.line,
          comments: [{ databaseId: gh.nextId++, body: c.body }],
        });
      }
      return json({ id: reviewId });
    }
    const putReview = path.match(/^\/pulls\/7\/reviews\/(\d+)$/);
    if (putReview && method === "PUT") {
      gh.reviews.find((r) => r.id === Number(putReview[1])).body = body.body;
      return json({ id: Number(putReview[1]) });
    }
    if (path === "/pulls/7/comments" && method === "POST") {
      if (gh.failFileThread) return json({ message: "Validation Failed" }, 422);
      gh.threads.push({
        id: `T${gh.nextId}`,
        isResolved: false,
        path: body.path,
        line: null,
        comments: [{ databaseId: gh.nextId++, body: body.body }],
      });
      return json({ id: 2 }, 201);
    }
    const reply = path.match(/^\/pulls\/7\/comments\/(\d+)\/replies$/);
    if (reply) {
      const id = gh.nextId++;
      gh.threads
        .find((t) => t.comments[0].databaseId === Number(reply[1]))
        .comments.push({ databaseId: id, body: body.body });
      return json({ id, body: body.body }, 201);
    }
    const patch = path.match(/^\/pulls\/comments\/(\d+)$/);
    if (patch && method === "PATCH") {
      if (gh.failPatch) return json({ message: "Forbidden" }, 403);
      const c = gh.threads.flatMap((t) => t.comments).find((x) => x.databaseId === Number(patch[1]));
      c.body = body.body;
      gh.patched.push(Number(patch[1]));
      return json({});
    }
    // 결합 status — 컨텍스트마다 최신 하나
    const cs = path.match(/^\/commits\/(\w+)\/status$/);
    if (cs && method === "GET") {
      const latest = new Map();
      for (const x of gh.statuses.filter((y) => y.sha === cs[1])) latest.set(x.context, x);
      return json({ state: "pending", statuses: [...latest.values()] });
    }
    const cp = path.match(/^\/commits\/(\w+)\/pulls$/);
    if (cp && method === "GET") return json(gh.commitPulls[cp[1]] || []);
    const cd = path.match(/^\/commits\/(\w+)$/);
    if (cd && method === "GET" && init.headers?.Accept?.includes("diff")) {
      const d = gh.commitDiffs[cd[1]];
      if (d == null) throw new Error(`unexpected commit diff ${cd[1]}`);
      return typeof d === "number" ? json({ message: "diff too large" }, d) : json(d);
    }
    const st = path.match(/^\/statuses\/(\w+)$/);
    if (st) {
      gh.statuses.push({ sha: st[1], ...body });
      return json({}, 201);
    }
    if (path.includes("/reactions")) return json({}, 201);
    if (path === "/issues/7/comments" && method === "POST") {
      const id = gh.nextId++;
      gh.issueComments.push(body.body);
      gh.issueCommentIds.push(id);
      return json({ id }, 201);
    }
    if (path.startsWith("/issues/7/comments") && method === "GET") {
      return json(
        gh.issueComments.map((b, i) => ({
          id: gh.issueCommentIds[i],
          body: b,
          user: { login: "github-actions[bot]" },
        })),
      );
    }
    const ic = path.match(/^\/issues\/comments\/(\d+)$/);
    if (ic && method === "PATCH") {
      const i = gh.issueCommentIds.indexOf(Number(ic[1]));
      gh.issueComments[i] = body.body;
      gh.patchedIssueComments.push(Number(ic[1]));
      return json({});
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return gh;
}

/** 가짜 Gemini — 프롬프트 종류(리뷰·검증·재확인)에 따라 미리 정한 답을 준다 */
function fakeGemini(script, { models = ["gemini-3.8-flash"] } = {}) {
  const g = { calls: [], prompts: [], models: [], configs: [] };
  g.handle = async (url, init) => {
    if (url.endsWith("/models")) {
      return {
        ok: true,
        json: async () => ({
          models: models.map((m) => ({
            name: `models/${m}`,
            supportedGenerationMethods: ["generateContent"],
          })),
        }),
      };
    }
    const req = JSON.parse(init.body);
    const text = req.contents[0].parts[0].text;
    const kind = text.includes("재확인자")
      ? "recheck"
      : text.includes("검증자")
        ? "verify"
        : text.includes("변호하거나 철회")
          ? "discuss"
          : "review";
    g.calls.push(kind);
    g.prompts.push(text);
    g.models.push(url.match(/models\/([^:]+):/)[1]);
    g.configs.push(req.generationConfig);
    const answer = script[kind]?.shift();
    if (answer === undefined) throw new Error(`no scripted ${kind}`);
    if (answer === "network") throw new TypeError("fetch failed"); // 연결이 끊긴 경우
    if (typeof answer === "number") return { ok: false, status: answer, text: async () => "{}" };
    if (answer.__error) return { ok: false, status: answer.__error, text: async () => answer.text };
    // 사고 파트·여러 텍스트 파트로 나뉜 응답 — 문자열 조각을 그대로 parts로 보낸다
    const parts = answer.__parts || [{ text: JSON.stringify(answer) }];
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts } }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 400 },
      }),
    };
  };
  return g;
}

const fakeRepo = (files) => ({
  fetch: (ref) => (files[ref] ? ref : null),
  show: (sha, p) => files[sha]?.[p] ?? "",
  diff: (a, b) => (files[a] && files[b] ? files.delta : null),
  grep: () => [],
});

function harness({ gh, gemini, repo, env = {}, sleep = async () => {} }) {
  const logs = [];
  return {
    logs,
    go: (e) =>
      run({
        env: {
          GITHUB_TOKEN: "t",
          GITHUB_REPOSITORY: "o/r",
          PR_NUMBER: "7",
          GEMINI_API_KEY: "k",
          ...env,
          ...e,
        },
        fetch: (url, init) => (url.includes("googleapis") ? gemini.handle(url, init) : gh.handle(url, init)),
        repo,
        sleep,
        log: (...a) => logs.push(a.join(" ")),
        warn: (...a) => logs.push(a.join(" ")),
        rules: "규칙",
        now: new Date("2026-12-08T00:00:00Z"),
      }),
  };
}

const HIGH = {
  file: "packages/api/src/auth.ts",
  line: 11,
  severity: "high",
  category: "security",
  description: "b가 검증 전에 기록된다",
  suggestion: null,
};
const LOW_FILE = {
  file: "docs/old.md",
  line: null,
  severity: "low",
  category: "docs",
  description: "링크가 남음",
};
const OUTSIDE = {
  file: "README.md",
  line: 3,
  severity: "medium",
  category: "docs",
  description: "설명 낡음",
};

describe("리뷰 루프", () => {
  it("열림 → push로 고침 → 루프가 스스로 닫히고 수렴한다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({
      review: [
        { summary: "s", checklist: [], findings: [HIGH, LOW_FILE, OUTSIDE], verdict: "REQUEST_CHANGES" },
        {
          summary: "고침",
          checklist: [],
          findings: [{ ...HIGH, line: 12, severity: "nit" }],
          verdict: "APPROVE",
        },
      ],
      verify: [
        {
          checks: [
            { index: 0, verdict: "CONFIRMED", reason: "11행" },
            { index: 1, verdict: "PLAUSIBLE", reason: "?" },
            { index: 2, verdict: "CONFIRMED", reason: "3행" },
          ],
        },
      ],
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "11행이 이제 검증 뒤에 기록" }] }],
    });
    const repo = fakeRepo({
      [SHA1]: { "packages/api/src/auth.ts": "a\nb\n" },
      [SHA2]: { "packages/api/src/auth.ts": "a\nb2\n" },
      delta: PR_DIFF.split("diff --git a/docs")[0],
    });
    const h = harness({ gh, gemini, repo });

    // 라운드 1 — 전체 리뷰
    const r1 = await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(r1).toMatchObject({ mode: "full", posted: 3, status: { state: "failure" } });
    expect(gemini.calls).toEqual(["review", "verify"]);
    expect(gh.threads.map((t) => [t.path, t.line])).toEqual([
      ["packages/api/src/auth.ts", 11], // 인라인
      ["docs/old.md", null], // 파일 스레드 — PR 파일이지만 줄이 없다
    ]);
    expect(gh.reviews[0].body).toContain("README.md"); // PR 밖 → 본문
    expect(gh.reviews[0].body).toContain(REVIEWED_TAG(SHA1));
    expect(gh.statuses.map((s) => s.state)).toEqual(["pending", "failure"]);
    expect(gh.statuses.every((s) => s.sha === SHA1 && s.context === "AI Review")).toBe(true);

    // 라운드 2 — 고친 push: 증분 리뷰 + 재확인 → 해결된 스레드를 닫는다
    gh.headSha = SHA2;
    const r2 = await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "synchronize" });
    expect(r2).toMatchObject({ mode: "incremental", fixed: 1, status: { state: "success" } });
    // 재확인은 증분이 건드린 파일의 열린 지적만 — docs/old.md 스레드는 대상이 아니다
    expect(gemini.calls.slice(2)).toEqual(["recheck", "review"]);
    const recheck = gemini.prompts[2];
    expect(recheck).toContain("packages/api/src/auth.ts:11");
    expect(recheck).not.toContain("docs/old.md");
    expect(gemini.prompts.at(-1)).toContain("증분 리뷰 (1111111..2222222)");
    expect(gemini.prompts.at(-1)).toContain("b2"); // 증분 파일 전문
    expect(gh.threads[0].isResolved).toBe(true);
    expect(gh.threads[0].comments.at(-1).body).toContain("ai-fixed:");
    expect(gh.threads[1].isResolved).toBe(false); // low는 열려 있지만 차단 수준이 아니다
    // 증분 라운드의 nit은 버린다 — 고친 코드에서 다시 nit이 나와 루프가 끝나지 않는 것을 막는다
    expect(gh.threads).toHaveLength(2);
    expect(gh.reviews[1].body).toContain("해결 확인 **1건**");
    // 본문의 상태는 방금 닫은 스레드를 빼고 센다 — 복사본만 닫으면 "미수렴"으로 찍혀 status와 어긋난다
    expect(gh.reviews[1].body).toContain("✅ 수렴");
    expect(gh.reviews[1].body).toContain("11행이 이제 검증 뒤에 기록"); // 해결 사유
    expect(gh.reviews[1].body).not.toContain("undefined");
    // resolve가 되면 닫힘 표식은 붙이지 않는다 — 사람이 Unresolve하면 다시 열려야 한다
    expect(gh.threads[0].comments.at(-1).body).not.toContain(CLOSED_FALLBACK_TAG);
    expect(gh.statuses.at(-1)).toMatchObject({ sha: SHA2, state: "success" });
  });

  it("틀린 지적을 사람이 resolve하고 /gemini status하면 모델 없이 status만 다시 센다", async () => {
    const gh = fakeGitHub();
    gh.threads.push({
      id: "T1",
      isResolved: true,
      path: "a.ts",
      line: 1,
      comments: [{ databaseId: 1, body: renderFinding(HIGH) }],
    });
    gh.statuses.push({ sha: SHA1, context: "AI Review", state: "failure" });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo: fakeRepo({}) }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
      TRIGGER_COMMENT_ID: "777",
      EVENT_ACTION: "resolved",
      GEMINI_API_KEY: "",
    });
    expect(r.status.state).toBe("success");
    expect(gemini.calls).toEqual([]);
    expect(gh.calls).toContain("POST /issues/comments/777/reactions"); // 명령을 받았다는 표시
    expect(gh.calls.some((c) => c.startsWith("GET /pulls/7/reviews"))).toBe(false);
    expect(gh.statuses.at(-1)).toMatchObject({ state: "success", sha: SHA1 });
  });

  it.each([["pending"], ["error"]])(
    "검토 표식이 있는 같은 커밋 재실행은 %s로 남은 status를 열린 지적으로 복구한다",
    async (prior) => {
      const gh = fakeGitHub();
      gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
      gh.statuses.push({ sha: SHA1, context: "AI Review", state: prior });
      const r = await harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
        EVENT_NAME: "pull_request",
        EVENT_ACTION: "synchronize",
      });
      expect(r).toMatchObject({ mode: "status", status: { state: "success" } });
      expect(gh.statuses.at(-1).state).toBe("success");
    },
  );

  it("재계산 중 스레드 조회가 실패해도 판정된 status를 error로 덮지 않는다", async () => {
    const gh = fakeGitHub();
    gh.statuses.push({ sha: SHA1, context: "AI Review", state: "success" });
    gh.failThreadQuery = true;
    const r = await harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
      EVENT_ACTION: "unresolved",
      GEMINI_API_KEY: "",
    });
    expect(r.mode).toBe("error");
    expect(gh.statuses).toHaveLength(1);
  });

  it.each([
    [null, "아직 리뷰하지 않은 커밋"],
    ["pending", "리뷰 중인 커밋"],
    ["error", "리뷰가 실패한 커밋"],
  ])("스레드를 resolve해도 판정 전(%s)인 커밋의 status는 success로 덮지 않는다 — %s", async (prior) => {
    const gh = fakeGitHub();
    if (prior) gh.statuses.push({ sha: SHA1, context: "AI Review", state: prior });
    const r = await harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
      EVENT_ACTION: "resolved",
      GEMINI_API_KEY: "",
    });
    expect(r.status.state).toBe(prior || "none");
    expect(gh.statuses.filter((x) => x.state === "success")).toEqual([]);
  });

  it("resolve 권한이 없어도 해결 답글로 닫혀 루프가 묶이지 않는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.failResolve = true;
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "T1",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 1, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "고쳐짐" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const repo = fakeRepo({ [SHA1]: {}, [SHA2]: { [HIGH.file]: "x" }, delta: PR_DIFF });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.status.state).toBe("success");
    expect(gh.threads[0].isResolved).toBe(false);
    // 권한이 없을 때만 해결 답글에 닫힘 표식을 덧붙인다
    expect(gh.threads[0].comments.at(-1).body).toContain(CLOSED_FALLBACK_TAG);
  });

  it("이미 올린 지적은 다시 올리지 않는다", async () => {
    const gh = fakeGitHub();
    gh.threads.push({
      id: "T1",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 1, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "OPEN", reason: "그대로" }] }],
      review: [{ summary: "s", findings: [HIGH], verdict: "COMMENT" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "r" }] }],
    });
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "reopened",
    });
    expect(r.posted).toBe(0);
    expect(gh.threads).toHaveLength(1);
    expect(gh.reviews[0].body).toContain("이미 올린 1건 생략");
  });

  it("증분 라운드의 파일 전문에 lockfile을 싣지 않고, 큰 파일이 작은 파일을 밀어내지 않는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: {
        "package-lock.json": "LOCKFILE".repeat(20_000),
        "docs/old.md": "BIG".repeat(50_000),
        "packages/api/src/auth.ts": "AUTH_BODY",
      },
      // 큰 파일이 앞에 오도록 순서를 바꾼다
      delta: [
        PR_DIFF.split("diff --git ")[2],
        PR_DIFF.split("diff --git ")[3],
        PR_DIFF.split("diff --git ")[1],
      ]
        .map((c) => `diff --git ${c}`)
        .join(""),
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "synchronize" });
    expect(gemini.prompts[0]).not.toContain("LOCKFILE");
    expect(gemini.prompts[0]).toContain("AUTH_BODY");
  });

  it("행의 의미만 바뀐 PR에도 그 테이블을 세는 diff 밖 코드를 리뷰어에게 보여 준다 (#127)", async () => {
    const diff = [
      "diff --git a/packages/api/src/lib/ratelimit.ts b/packages/api/src/lib/ratelimit.ts",
      "--- a/packages/api/src/lib/ratelimit.ts",
      "+++ b/packages/api/src/lib/ratelimit.ts",
      "@@ -1,2 +1,2 @@",
      "-// 실패만 기록",
      "+// 시도마다 기록",
      " await db.run(sql`INSERT INTO auth_attempts (bucket) VALUES (?)`);",
      "",
    ].join("\n");
    const gh = fakeGitHub({ headSha: SHA1, diff });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const repo = {
      ...fakeRepo({ [SHA1]: { "packages/api/src/lib/ratelimit.ts": "x" } }),
      grep: (name) =>
        name === "auth_attempts"
          ? [
              "packages/api/src/routes/admin.ts:43:SELECT count(*) AS n FROM auth_attempts WHERE reset_at > now",
            ]
          : [],
    };
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gemini.prompts[0]).toContain("#### 테이블 auth_attempts");
    expect(gemini.prompts[0]).toContain("routes/admin.ts:43:SELECT count(*)");
  });

  it("force-push로 직전 커밋을 못 가져오면 전체 리뷰로 바꾼다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA2]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.mode).toBe("full");
    expect(gemini.prompts[0]).not.toContain("증분 리뷰");
  });

  it("모델이 끝내 안 열리면 던지지 않고 status error로 드러낸다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({ review: [503, 503, 503, 503, 503, 503] });
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(r.mode).toBe("error");
    expect(gemini.calls).toHaveLength(6); // 1순위를 6번 붙잡는다
    expect(gh.statuses.at(-1)).toMatchObject({ state: "error" });
    expect(gh.statuses.at(-1).description).toContain("/gemini review");
  });

  it("사고 예산 형식이 거절(400)되면 시도 횟수를 쓰지 않고 한 단계 내린다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({ review: [400, { summary: "s", findings: [], verdict: "APPROVE" }] });
    const bodies = [];
    const inner = gemini.handle;
    gemini.handle = (url, init) => {
      if (init?.body) bodies.push(JSON.parse(init.body).generationConfig);
      return inner(url, init);
    };
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(r.status.state).toBe("success");
    expect(bodies[0].thinkingConfig).toEqual({ thinkingBudget: 24_576 });
    expect(bodies[1].thinkingConfig).toEqual({ thinkingLevel: "high" });
  });
});

// ── 적극적 리뷰어 (Neon) ───────────────────────────────────────

describe("Neon 모델 선택", () => {
  it("neon을 맨 앞에 두고, 보안 완화(permissive) 변형은 리뷰에 쓰지 않는다", () => {
    expect(
      rankModels([
        "gemini-3.8-flash",
        "gemini-4-neon-cyber-permissive",
        "gemini-4-neon",
        "gemini-3.1-pro-preview",
      ]),
    ).toEqual(["gemini-4-neon", "gemini-3.8-flash", "gemini-3.1-pro-preview"]);
  });

  it("Gemini 4는 대문자 thinkingLevel, 그 이전 세대는 thinkingBudget부터", () => {
    expect(thinkingVariants("gemini-4-neon")[0]).toEqual({ thinkingConfig: { thinkingLevel: "HIGH" } });
    expect(thinkingVariants("gemini-4-neon", "xhigh")[0]).toEqual({
      thinkingConfig: { thinkingLevel: "XHIGH" },
    });
    expect(thinkingVariants("gemini-3.8-flash")[0]).toEqual({ thinkingConfig: { thinkingBudget: 24_576 } });
  });

  it("한도 0은 기다려도 안 열리는 것으로 본다", () => {
    expect(
      isHardQuota('Quota exceeded for metric: ... limit: 0, model: gemini-4-neon "retryDelay": "30s"'),
    ).toBe(true);
    expect(isHardQuota('limit: 10, "retryDelay": "30s"')).toBe(false);
  });
});

describe("수정 제안 (suggestion)", () => {
  const lineMap = diffLineMap(PR_DIFF); // auth.ts 11·12행이 추가된 줄
  const base = { file: "packages/api/src/auth.ts", line: 11, fixOk: true };

  it("검증이 수정안까지 확인했고 범위가 전부 이 PR이 추가한 줄일 때만 앵커를 준다", () => {
    const fix = { start_line: 11, end_line: 12, replacement: "x" };
    expect(suggestionAnchor({ ...base, fix }, lineMap)).toEqual({ start: 11, end: 12 });
    expect(suggestionAnchor({ ...base, fix, fixOk: false }, lineMap)).toBeNull();
    expect(suggestionAnchor({ ...base, fix: { ...fix, end_line: 13 } }, lineMap)).toBeNull(); // 13행은 문맥 줄
    expect(suggestionAnchor({ ...base, fix: { ...fix, start_line: 12, end_line: 11 } }, lineMap)).toBeNull();
  });

  it("커밋 버튼은 CONFIRMED + fixOk일 때만 — PLAUSIBLE이면 수정안이 맞아도 버튼 없음", () => {
    const fx = { fix: { start_line: 11, end_line: 11, replacement: "x" } };
    const { kept } = applyVerification(
      [fx, fx, fx],
      [
        { index: 0, verdict: "CONFIRMED", fixOk: true, reason: "" },
        { index: 1, verdict: "PLAUSIBLE", fixOk: true, reason: "" },
        { index: 2, verdict: "CONFIRMED", fixOk: false, reason: "" },
      ],
    );
    expect(kept.map((f) => f.fixOk)).toEqual([true, false, false]);
  });

  it("앵커가 있으면 suggestion 블록, 없으면 참고 코드 블록 — 교체 코드의 백틱이 울타리를 깨지 않는다", () => {
    const fix = { start_line: 11, end_line: 11, replacement: "const s = ```;" };
    const withAnchor = renderFinding({ ...base, severity: "medium", fix, anchor: { start: 11, end: 11 } });
    expect(withAnchor).toContain("````suggestion\nconst s = ```;\n````");
    const plain = renderFinding({ ...base, severity: "medium", fix });
    expect(plain).not.toContain("suggestion\n");
    // 검증은 수정안을 맞다고 했지만 PR이 안 건드린 줄까지 바꾸는 경우 — 버튼이 없는 이유가 다르다
    expect(plain).toContain("이 PR이 추가한 줄 밖까지 바꾸므로 버튼 없음");
    expect(renderFinding({ ...base, fixOk: false, severity: "medium", fix })).toContain(
      "검증 미확인이라 버튼 없음",
    );
  });

  it("교체 코드 끝 줄바꿈은 빈 줄로 커밋되지 않고, 빈 교체는 줄 삭제가 된다", () => {
    const anchor = { start: 11, end: 11 };
    const one = renderFinding({
      ...base,
      anchor,
      fix: { start_line: 11, end_line: 11, replacement: "x();\n" },
    });
    expect(one).toContain("```suggestion\nx();\n```");
    const del = renderFinding({ ...base, anchor, fix: { start_line: 11, end_line: 11, replacement: "" } });
    expect(del).toContain("```suggestion\n```");
  });

  it("검증이 지적 줄을 수정안 범위 밖으로 옮기면 버튼을 주지 않고 수정안은 참고로 남긴다", () => {
    const fx = { ...base, line: 20, fix: { start_line: 20, end_line: 21, replacement: "x" } };
    const symptom = { ...base, line: 22, fix: { start_line: 20, end_line: 21, replacement: "x" } }; // 원인 줄을 고친다
    const { kept } = applyVerification(
      [fx, fx, fx, symptom],
      [
        { index: 0, verdict: "CONFIRMED", fixOk: true, line: 22, reason: "" }, // 범위 밖으로
        { index: 1, verdict: "CONFIRMED", fixOk: true, line: 21, reason: "" }, // 범위 안에서 옮김
        { index: 2, verdict: "CONFIRMED", fixOk: true, reason: "" }, // 줄 그대로
        { index: 3, verdict: "CONFIRMED", fixOk: true, line: 22, reason: "" }, // 같은 줄을 되돌려 줌
      ],
    );
    expect(kept.map((f) => f.fixOk)).toEqual([false, true, true, true]);
    // 버튼을 뺀 이유가 "검증 미확인"으로 찍히지 않는다
    const shown = renderFinding({ ...kept[0], severity: "medium" });
    expect(shown).toContain("지적 줄이 수정안 범위 밖으로 옮겨져 버튼 없음");
    expect(shown).not.toContain("검증 미확인이라");
    expect(kept[0].line).toBe(22);
    expect(kept[0].fix?.replacement).toBe("x");
    const added = new Map([[base.file, new Set([20, 21, 22])]]); // 세 줄 다 이 PR이 추가했어도
    expect(suggestionAnchor(kept[0], added)).toBeNull();
    expect(suggestionAnchor(kept[1], added)).toEqual({ start: 20, end: 21 });
  });

  it("검증이 틀렸다고 한 수정안은 참고용으로도 싣지 않는다", () => {
    const fx = { ...base, fix: { start_line: 11, end_line: 11, replacement: "broken(" } };
    const { kept } = applyVerification(
      [fx, fx],
      [
        { index: 0, verdict: "CONFIRMED", fixOk: false, reason: "" },
        { index: 1, verdict: "PLAUSIBLE", reason: "" },
      ],
    );
    expect(kept.map((f) => f.fix?.replacement ?? null)).toEqual([null, "broken("]);
    expect(renderFinding(kept[0])).not.toContain("broken(");
  });
});

describe("대화 대상", () => {
  const thread = (extra = {}) => ({
    closed: false,
    botReplies: 0,
    conversation: [
      { id: 1, bot: true, text: "지적" },
      { id: 2, bot: false, author: "me", text: "의도된 동작" },
    ],
    ...extra,
  });

  it("봇 스레드의 열린 대화에서, 마지막 말이 작성자이고 봇이 더 답할 수 있을 때만", () => {
    expect(discussTarget([thread()], 2).thread).toBeTruthy();
    expect(discussTarget([thread()], 99).skip).toBe("봇 지적 스레드가 아님");
    expect(discussTarget([thread({ closed: true })], 2).skip).toBe("이미 닫힌 스레드");
    expect(discussTarget([thread({ botReplies: 3 })], 2).skip).toContain("사람 판단");
    // 봇이 마지막으로 말한 스레드(답글 이벤트가 봇 자신의 것)에는 답하지 않는다
    const botLast = thread();
    botLast.conversation.push({ id: 3, bot: true, text: "유지" });
    expect(discussTarget([botLast], 3).skip).toContain("답할 차례가 아님");
  });

  it("하향하면 배지와 표식이 함께 바뀌고, 다시 읽으면 새 등급이다", () => {
    const body = renderFinding({ ...HIGH, severity: "medium" });
    const down = regradeFindingBody(body, "low");
    expect(down).toContain("**🔵 LOW**");
    const [t] = botThreads([
      {
        id: "T",
        path: "a",
        line: 1,
        comments: { nodes: [{ databaseId: 1, body: down, author: { login: "github-actions" } }] },
      },
    ]);
    expect(t.severity).toBe("low");
    expect(t.sig).toBe(fingerprint({ ...HIGH, severity: "medium" })); // 지문은 그대로 — 다시 올리지 않는다
  });
});

describe("적극적 리뷰 라운드", () => {
  it("결제 없는 키로 neon이 한도 0이면 기다리지 않고 flash로 내려가 그 사실을 밝힌다", async () => {
    const gh = fakeGitHub();
    const quota = {
      __error: 429,
      text: '{"error":{"message":"Quota exceeded, limit: 0"},"retryDelay":"30s"}',
    };
    const gemini = fakeGemini(
      { review: [quota, { summary: "s", findings: [], verdict: "APPROVE" }] },
      { models: ["gemini-4-neon", "gemini-3.8-flash"] },
    );
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
      GEMINI_MODEL: "gemini-4-neon",
    });
    expect(r.status.state).toBe("success");
    expect(gemini.models).toEqual(["gemini-4-neon", "gemini-3.8-flash"]); // neon은 한 번만
    expect(gemini.configs[0].thinkingConfig).toEqual({ thinkingLevel: "HIGH" });
    expect(gh.reviews[0].body).toContain("1순위 `gemini-4-neon`이 끝내 열리지 않아");
  });

  it("전체 리뷰에 파일 전문을 싣고, 검증된 수정안은 여러 줄 suggestion으로 달고, 토큰을 남긴다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini(
      {
        review: [
          {
            summary: "s",
            findings: [
              {
                ...HIGH,
                severity: "medium",
                fix: { start_line: 11, end_line: 12, replacement: "const b = 3;" },
              },
            ],
            verdict: "REQUEST_CHANGES",
          },
        ],
        verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", fixOk: true, reason: "11행" }] }],
      },
      { models: ["gemini-4-neon"] },
    );
    const repo = fakeRepo({ [SHA1]: { "packages/api/src/auth.ts": "FULL_AUTH_FILE" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gemini.prompts[0]).toContain("FULL_AUTH_FILE");
    expect(gemini.prompts[0]).toContain("test-gap");
    expect(r).toMatchObject({ suggested: 1, status: { state: "failure" } }); // medium이 열려 있다
    expect(gh.posted[0]).toMatchObject({ start_line: 11, line: 12, start_side: "RIGHT", side: "RIGHT" });
    expect(gh.posted[0].body).toContain("```suggestion\nconst b = 3;\n```");
    expect(gh.reviews[0].body).toContain("바로 커밋할 수 있는 수정 제안 포함");
    expect(gh.reviews[0].body).toContain("토큰 입력 2.0K · 출력 1.0K (사고 800) · 호출 2회");
  });

  it("키가 없으면 조용히 끝내지 않고 status error로 이유를 남긴다", async () => {
    const gh = fakeGitHub();
    const r = await harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
      GEMINI_API_KEY: "",
    });
    expect(r.mode).toBe("skipped");
    expect(gh.statuses.at(-1)).toMatchObject({ state: "error" });
    expect(gh.statuses.at(-1).description).toContain("Dependabot secrets");
  });
});

describe("대화 라운드", () => {
  /** medium 지적 하나에 작성자가 반박한 PR */
  const setup = (answer, { priorBotReplies = 0, severity = "medium", repoFiles } = {}) => {
    const gh = fakeGitHub();
    gh.statuses.push({ sha: SHA1, context: "AI Review", state: "failure" }); // 라운드가 이미 판정한 커밋
    const comments = [{ databaseId: 1, body: renderFinding({ ...HIGH, severity }) }];
    for (let i = 0; i < priorBotReplies; i++) {
      comments.push({ databaseId: 10 + i, body: "반박", author: "me" });
      comments.push({ databaseId: 20 + i, body: "✋ 유지 <!-- ai-reply -->" });
    }
    comments.push({ databaseId: 50, body: "이건 의도된 동작입니다", author: "me" });
    gh.threads.push({ id: "T1", isResolved: false, path: HIGH.file, line: 11, comments });
    const gemini = fakeGemini(
      { discuss: answer === undefined ? [] : [answer] },
      { models: ["gemini-4-neon"] },
    );
    const repo = fakeRepo(repoFiles ?? { [SHA1]: { [HIGH.file]: "CODE" } });
    const go = () =>
      harness({ gh, gemini, repo }).go({
        EVENT_NAME: "pull_request_review_comment",
        EVENT_ACTION: "created",
        COMMENT_ID: "50",
      });
    return { gh, gemini, go };
  };

  it("대화는 리뷰 목록을 읽지 않는다 — 그 조회가 실패해도 수렴한 커밋의 status를 error로 덮지 않는다", async () => {
    const { gh, go } = setup({ reason: "12행", decision: "CONCEDE", reply: "맞습니다." });
    gh.failReviewList = true;
    const r = await go();
    expect(r).toMatchObject({ decision: "CONCEDE" });
    expect(gh.calls.some((c) => c.startsWith("GET /pulls/7/reviews"))).toBe(false);
    expect(gh.statuses.every((s) => s.state !== "error")).toBe(true);
  });

  it.each([[null], ["pending"], ["error"]])(
    "수긍·하향도 판정 전(%s)인 커밋의 status는 success로 덮지 않는다",
    async (prior) => {
      for (const answer of [
        { reason: "r", decision: "CONCEDE", reply: "맞습니다." },
        { reason: "r", decision: "DOWNGRADE", severity: "low", reply: "낮춥니다." },
      ]) {
        const { gh, go } = setup(answer);
        gh.statuses.length = 0;
        if (prior) gh.statuses.push({ sha: SHA1, context: "AI Review", state: prior });
        await go();
        expect(gh.statuses.filter((x) => x.state === "success")).toEqual([]);
      }
    },
  );

  it("대화 중 예외가 나도 판정된 status를 error로 덮지 않는다", async () => {
    const { gh, go } = setup({ reason: "r", decision: "CONCEDE", reply: "맞습니다." });
    gh.failThreadQuery = true;
    const r = await go();
    expect(r.mode).toBe("error");
    expect(gh.statuses).toHaveLength(1);
  });

  it("형식이 맞지 않는 대화 응답은 올리지 않는다", async () => {
    const { gh, go } = setup({ reason: "r", decision: "CONCEDE" }); // reply 없음
    const r = await go();
    expect(r).toMatchObject({ mode: "discuss", error: "invalid-response" });
    expect(gh.threads[0].comments.at(-1).body).toBe("이건 의도된 동작입니다");
  });

  it("수긍하면 답글을 달고 스레드를 닫아 status가 풀린다", async () => {
    const { gh, gemini, go } = setup({ reason: "12행", decision: "CONCEDE", reply: "맞습니다." });
    const r = await go();
    expect(r).toMatchObject({ decision: "CONCEDE", status: { state: "success" } });
    expect(gemini.prompts[0]).toContain("이건 의도된 동작입니다");
    expect(gemini.prompts[0]).toContain("CODE");
    expect(gh.threads[0].isResolved).toBe(true);
    expect(gh.threads[0].comments.at(-1).body).toContain("<!-- ai-conceded -->");
    expect(gh.calls).toContain("POST /pulls/comments/50/reactions");
  });

  it("하향하면 루트 코멘트의 등급을 고쳐 medium 차단이 풀린다", async () => {
    const { gh, go } = setup({
      reason: "r",
      decision: "DOWNGRADE",
      severity: "low",
      reply: "영향이 작네요.",
    });
    const r = await go();
    expect(r).toMatchObject({ decision: "DOWNGRADE", status: { state: "success" } });
    expect(gh.patched).toEqual([1]);
    expect(gh.threads[0].comments[0].body).toContain("sev=low");
    expect(gh.threads[0].isResolved).toBe(false); // 하향은 닫지 않는다
  });

  it("같거나 높은 등급으로의 '하향'은 유지로 본다 — 대화로 등급이 오르지 않는다", async () => {
    const { gh, go } = setup({ reason: "r", decision: "DOWNGRADE", severity: "high", reply: "아니요." });
    const r = await go();
    expect(r.decision).toBe("HOLD");
    expect(gh.patched).toEqual([]);
    expect(r.status).toBeNull(); // 유지는 다시 셀 것이 없다
    expect(gh.statuses).toHaveLength(1);
  });

  it("유지하면 답글만 — 마지막 허용 답글이면 사람에게 넘긴다고 밝힌다", async () => {
    const { gh, go } = setup(
      { reason: "r", decision: "HOLD", reply: "12행이 여전히 그렇습니다." },
      { priorBotReplies: 2 },
    );
    const r = await go();
    expect(r).toMatchObject({ decision: "HOLD", status: null });
    expect(gh.threads[0].comments.at(-1).body).toContain("봇은 더 답하지 않습니다");
  });

  it("봇 답글이 한도에 닿은 스레드에는 모델을 부르지 않는다", async () => {
    const { gemini, go } = setup(undefined, { priorBotReplies: 3 });
    const r = await go();
    expect(r.skipped).toContain("사람 판단");
    expect(gemini.calls).toEqual([]);
  });

  it("미분류 지적의 '하향'이 critical이면 상향이므로 유지로 본다", async () => {
    const { gh, go } = setup(
      { reason: "r", decision: "DOWNGRADE", severity: "critical", reply: "더 심각합니다." },
      { severity: "blocker" },
    );
    const r = await go();
    expect(r.decision).toBe("HOLD");
    expect(gh.patched).toEqual([]);
  });

  it("지적한 파일이 크기 한도를 넘어 코드를 못 실어도 건너뛴다", async () => {
    const { gemini, go } = setup(undefined, { repoFiles: { [SHA1]: { [HIGH.file]: "x".repeat(310_000) } } });
    const r = await go();
    expect(r.skipped).toBe("no-code");
    expect(gemini.calls).toEqual([]);
  });

  it("지적한 파일을 읽지 못하면 코드 없이 판정하지 않고 건너뛴다", async () => {
    const { gh, gemini, go } = setup(undefined, { repoFiles: {} });
    const r = await go();
    expect(r.skipped).toBe("no-code");
    expect(gemini.calls).toEqual([]);
    expect(gh.threads[0].comments.at(-1).body).toBe("이건 의도된 동작입니다"); // 답글 없음
  });
});

describe("실제 git", () => {
  it("이름을 바꾼 파일은 삭제+추가로 풀어 옛 경로의 지적도 증분에 잡힌다", () => {
    const dir = mkdtempSync(join(tmpdir(), "ai-review-git-"));
    const env = { ...process.env };
    try {
      const git = (...a) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], {
          cwd: dir,
          encoding: "utf8",
        });
      git("init", "-q");
      writeFileSync(join(dir, "a.ts"), "export const x = 1;\nexport const y = 2;\nexport const z = 3;\n");
      git("add", ".");
      git("commit", "-qm", "1");
      const before = git("rev-parse", "HEAD").trim();
      git("mv", "a.ts", "b.ts");
      writeFileSync(join(dir, "b.ts"), "export const x = 1;\nexport const y = 2;\nexport const z = 4;\n");
      git("commit", "-qam", "2");
      const after = git("rev-parse", "HEAD").trim();
      // gitRepo는 현재 작업 폴더의 저장소를 쓴다 — 이 테스트 동안만 임시 저장소를 가리키게 한다
      process.env.GIT_DIR = join(dir, ".git");
      process.env.GIT_WORK_TREE = dir;
      const delta = gitRepo.diff(before, after, ["a.ts", "b.ts"]);
      expect([...diffFiles(delta)].sort()).toEqual(["a.ts", "b.ts"]);
    } finally {
      process.env.GIT_DIR = env.GIT_DIR;
      process.env.GIT_WORK_TREE = env.GIT_WORK_TREE;
      if (env.GIT_DIR === undefined) delete process.env.GIT_DIR;
      if (env.GIT_WORK_TREE === undefined) delete process.env.GIT_WORK_TREE;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("견고성", () => {
  it("남의 리뷰에 적힌 지적 지문으로 진짜 지적을 '중복' 처리하지 않는다", async () => {
    const gh = fakeGitHub();
    gh.reviews.push({ body: FINDING_TAG(fingerprint(HIGH), "high"), user: { login: "mallory" } });
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(r).toMatchObject({ posted: 1, status: { state: "failure" } });
  });

  it("지적한 파일이 전부 크기 한도를 넘으면 검증을 건너뛰고 지적은 그대로 올린다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "x".repeat(310_000) } });
    const h = harness({ gh, gemini, repo });
    const r = await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gemini.calls).toEqual(["review"]);
    expect(r).toMatchObject({ posted: 1 });
    expect(h.logs.join("\n")).toContain("검증을 건너뜁니다");
  });

  it("diff가 너무 커서 아무것도 못 봤으면 검토 표식을 남기지 않고 error로 둔다", async () => {
    const huge = `diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n@@ -1 +1 @@\n+${"y".repeat(260_000)}\n`;
    const gh = fakeGitHub({ diff: huge });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(gemini.calls).toEqual([]);
    expect(r.status.state).toBe("error");
    expect(gh.reviews[0].body).not.toContain("ai-reviewed:");
    expect(gh.reviews[0].body).toContain("big.ts");
    expect(gh.reviews[0].body).toContain("⚠️ 미검토"); // 못 본 라운드를 "수렴"으로 적지 않는다
    expect(gh.reviews[0].body).not.toContain("✅ 수렴");
    expect(gh.statuses.at(-1).state).toBe("error");
  });

  // 일부 파일만 실린 라운드 — 실린 파일만 보고 표식을 찍으면 다음 push부터 증분이라, 빠진 파일은
  // PR이 끝날 때까지 아무도 안 본다(v1.5.0 승격 PR 리뷰가 지적)
  const partialDiff = `${PR_DIFF}diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n@@ -1 +1 @@\n+${"y".repeat(260_000)}\n`;
  const partialRound = async (findings) => {
    const gh = fakeGitHub({ diff: partialDiff });
    const gemini = fakeGemini({
      review: [
        { summary: "s", checklist: [], findings, verdict: findings.length ? "REQUEST_CHANGES" : "APPROVE" },
      ],
      verify: [{ checks: findings.map((_, index) => ({ index, verdict: "CONFIRMED", reason: "11행" })) }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    return { gh, gemini, r };
  };

  it("일부 파일이 한도로 빠지면 실린 파일의 리뷰는 올리되 검토 표식 없이 error로 둔다", async () => {
    const { gh, gemini, r } = await partialRound([]);
    expect(gemini.calls).toEqual(["review"]);
    expect(gemini.prompts[0]).toContain("auth.ts");
    expect(r.status.state).toBe("error");
    expect(r.status.description).toContain("일부 파일 미검토");
    expect(gh.reviews).toHaveLength(1);
    expect(gh.reviews[0].body).not.toContain("ai-reviewed:");
    expect(gh.reviews[0].body).toContain("big.ts");
    expect(gh.reviews[0].body).toContain("⚠️ 미검토");
    expect(gh.reviews[0].body).not.toContain("✅ 수렴");
    expect(gh.reviews[0].body).not.toContain("승인 권고"); // 모델이 APPROVE해도 못 본 파일이 있다
    expect(gh.statuses.at(-1)).toMatchObject({ state: "error", sha: SHA1 });
    // 다음 push는 이 커밋을 직전 검토 커밋으로 보지 않는다 — 증분으로 빠진 파일을 건너뛰지 않게
    expect(roundHistory(gh.reviews.map((x) => ({ ...x, user: { login: "github-actions[bot]" } })))).toEqual({
      lastReviewedSha: null,
      rounds: 0,
    });
  });

  it("일부 파일이 빠져도 차단 지적이 있으면 failure를 유지한다 — 그 지적을 resolve해도 success가 되지 않는다", async () => {
    const { gh, r } = await partialRound([HIGH]);
    expect(r.posted).toBe(1);
    expect(r.status.state).toBe("failure");
    expect(r.status.description).toContain("일부 파일 미검토");
    expect(gh.reviews[0].body).not.toContain("ai-reviewed:");
    expect(gh.statuses.at(-1).state).toBe("failure");

    // 사람이 그 지적을 resolve하고 /gemini status — 같은 커밋의 빠진 파일은 여전히 안 봤다
    gh.threads[0].isResolved = true;
    const again = await harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
      GEMINI_API_KEY: "",
    });
    expect(again.status.state).toBe("error");
    expect(gh.statuses.at(-1)).toMatchObject({ state: "error", sha: SHA1 });
    expect(gh.statuses.at(-1).description).toContain("일부 파일 미검토");

    // 실수였다며 Unresolve하고 다시 /gemini status — 그 error도 판정된 것이라 failure로 돌아간다
    gh.threads[0].isResolved = false;
    const back = await harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
      GEMINI_API_KEY: "",
    });
    expect(back.status.state).toBe("failure");
    expect(gh.statuses.at(-1)).toMatchObject({ state: "failure", sha: SHA1 });
    expect(gh.statuses.at(-1).description).toMatch(/^일부 파일 미검토\(1개\) · 열린 지적 1건/);
  });

  it("일부 미검토 failure의 차단 지적을 하나씩 닫으면 failure를 지키다 마지막에 error — 머리는 한 번만", async () => {
    const second = { ...HIGH, line: 12, description: "c도 검증 전에 기록된다" };
    const { gh } = await partialRound([HIGH, second]);
    expect(gh.threads).toHaveLength(2);
    const status = () =>
      harness({ gh, gemini: fakeGemini({}), repo: fakeRepo({}) }).go({
        EVENT_NAME: "issue_comment",
        REVIEW_COMMAND: "status",
        GEMINI_API_KEY: "",
      });
    gh.threads[0].isResolved = true;
    expect((await status()).status.state).toBe("failure");
    const desc = gh.statuses.at(-1).description;
    expect(desc.match(/일부 파일 미검토/g)).toHaveLength(1);
    expect(desc).toContain("열린 지적 1건");
    gh.threads[1].isResolved = true;
    expect((await status()).status.state).toBe("error");
    expect(gh.statuses.at(-1).description.match(/일부 파일 미검토/g)).toHaveLength(1);
  });

  it("일부 미검토 failure의 지적을 대화로 수긍해도 success가 아니라 error", async () => {
    const { gh } = await partialRound([HIGH]);
    gh.threads[0].comments.push({ databaseId: 50, body: "이건 의도된 동작입니다", author: "me" });
    const gemini = fakeGemini(
      { discuss: [{ reason: "12행", decision: "CONCEDE", reply: "맞습니다." }] },
      { models: ["gemini-4-neon"] },
    );
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: { [HIGH.file]: "CODE" } }) }).go({
      EVENT_NAME: "pull_request_review_comment",
      EVENT_ACTION: "created",
      COMMENT_ID: "50",
    });
    expect(r).toMatchObject({ decision: "CONCEDE", status: { state: "error" } });
    expect(gh.threads[0].isResolved).toBe(true);
    expect(gh.statuses.at(-1)).toMatchObject({ state: "error", sha: SHA1 });
  });

  it("표식 없는 라운드 뒤 표식 커밋으로 force-push해 돌아오면 status만 세지 않고 다시 보며 그 지적을 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA1 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) }, { body: "<!-- ai-pr-review-bot -->\n### 일부 미검토" });
    gh.threads.push({
      id: "T1",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 1, body: renderFinding(HIGH) }],
    });
    // 일부 미검토 라운드가 찍은 error — 열린 지적만 세어 success로 덮으면 안 된다
    gh.statuses.push({
      sha: SHA1,
      context: "AI Review",
      state: "error",
      description: "일부 파일 미검토(1개) — x",
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "SHA1에는 그 코드가 없다" }] }],
      review: [{ summary: "s", checklist: [], findings: [], verdict: "APPROVE" }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r).toMatchObject({ mode: "full", fixed: 1, status: { state: "success" } });
    expect(gemini.calls).toEqual(["recheck", "review"]);
    expect(gh.threads[0].isResolved).toBe(true);
    expect(gh.reviews.at(-1).body).toContain(REVIEWED_TAG(SHA1));
  });

  it("직전 라운드가 표식 없이 지적을 올렸으면 증분이 그 파일을 안 건드려도 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    // SHA1은 정상 검토, 그 뒤 일부 미검토 라운드가 auth.ts에 지적을 올리고 표식은 남기지 않았다
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) }, { body: "<!-- ai-pr-review-bot -->\n### 일부 미검토" });
    gh.threads.push({
      id: "T1",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 1, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "SHA1 상태로 되돌림" }] }],
      review: [{ summary: "s", checklist: [], findings: [], verdict: "APPROVE" }],
    });
    // auth.ts를 SHA1 상태로 되돌렸다 — SHA1..SHA2 증분에는 docs만 남는다
    const repo = fakeRepo({
      [SHA1]: { [HIGH.file]: "a\nb\n" },
      [SHA2]: { [HIGH.file]: "a\nb\n" },
      delta: `diff --git a/docs${PR_DIFF.split("diff --git a/docs")[1].split("diff --git a/package")[0]}`,
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r).toMatchObject({ mode: "incremental", fixed: 1, status: { state: "success" } });
    expect(gemini.calls).toEqual(["recheck", "review"]);
    expect(gh.threads[0].isResolved).toBe(true);
  });

  it("인라인이 422로 거절되면 줄 지적을 파일 스레드로 내리고, 그것도 실패하면 PR 코멘트로 남긴다", async () => {
    const gh = fakeGitHub();
    gh.rejectInline = true;
    gh.failFileThread = true;
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const h = harness({ gh, gemini, repo });
    await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gh.reviews).toHaveLength(1); // 인라인 없이 다시 올린 리뷰
    expect(gh.issueComments).toHaveLength(1);
    expect(gh.issueComments[0]).toContain(HIGH.file);
    expect(gh.issueComments[0]).toContain(HIGH.description);
    expect(gh.issueComments[0]).not.toContain("ai-finding:"); // 스레드로 오인되지 않게
  });
  it("사고 파트는 버리고 여러 텍스트 파트는 이어 붙여 JSON으로 읽는다", async () => {
    const gh = fakeGitHub();
    const json = JSON.stringify({ summary: "s", checklist: [], findings: [], verdict: "APPROVE" });
    const gemini = fakeGemini({
      review: [
        {
          __parts: [
            { text: "생각 중 {not json", thought: true },
            { text: json.slice(0, 20) },
            { text: json.slice(20) },
          ],
        },
      ],
    });
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(r.status.state).toBe("success");
  });

  it("리뷰가 100건을 넘어도 다음 쪽까지 읽어 최근 검토 커밋을 찾는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    for (let i = 0; i < 120; i += 1) gh.reviews.push({ body: "사람 리뷰" });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) }); // 둘째 쪽
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const repo = fakeRepo({ [SHA1]: {}, [SHA2]: { "packages/api/src/auth.ts": "x" }, delta: PR_DIFF });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.mode).toBe("incremental");
  });

  it("재확인이 실패하면 검토 표식을 남기지 않고 error로 끝낸다 — 고쳐진 지적이 재확인에서 영영 빠지지 않게", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TX",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 70, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({ recheck: [500, 500, 500, 500, 500, 500] });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [HIGH.file]: "a\nb2\n" },
      delta: PR_DIFF.split("diff --git a/docs")[0],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.mode).toBe("error");
    expect(gemini.calls).not.toContain("review");
    expect(gh.reviews.some((x) => String(x.body).includes(REVIEWED_TAG(SHA2)))).toBe(false);
    expect(gh.statuses.at(-1).state).toBe("error");
  });

  it("일부 파일만 크기 한도를 넘으면 실은 파일의 지적만 검증하고 나머지는 그대로 둔다", async () => {
    const gh = fakeGitHub();
    const big = { ...LOW_FILE, severity: "medium", description: "큰 파일 지적" };
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH, big], verdict: "REQUEST_CHANGES" }],
      // 검증 대상은 HIGH 하나뿐 — index 0이 HIGH여야 한다
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n", [big.file]: "x".repeat(310_000) } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gemini.prompts[1]).toContain(HIGH.description);
    expect(gemini.prompts[1]).not.toContain(big.description);
    expect(r).toMatchObject({ posted: 2 });
    expect(gh.threads.find((t) => t.path === big.file).comments[0].body).not.toContain("```suggestion");
  });

  it("같은 라운드에서 같은 지문이 둘 나오면 한 번만 올린다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH, { ...HIGH }], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(r).toMatchObject({ posted: 1 });
    expect(gh.threads).toHaveLength(1);
  });

  it("커밋을 가져오지 못했는데 열린 지적이 있으면 재확인 없이 표식을 남기지 않고 error로 끝낸다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TN",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 80, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.mode).toBe("error");
    expect(gemini.calls).toEqual([]);
    expect(gh.statuses.at(-1).state).toBe("error");
  });

  it("생성 문서·lockfile에 대한 지적은 올리지 않는다 — 코드를 싣지 않아 닫을 길이 없다", async () => {
    const gh = fakeGitHub();
    const gen = { ...HIGH, file: "package-lock.json", line: 1, description: "lockfile 미갱신" };
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [gen], verdict: "REQUEST_CHANGES" }],
    });
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(r).toMatchObject({ posted: 0, status: { state: "success" } });
    expect(gemini.prompts[0]).toContain("CI가 재생성해 대조하므로");
  });

  it("인라인이 422로 거절되면 수정안은 버튼 없이 파일 스레드로 — 본문도 '수정 제안 포함'이라 하지 않는다", async () => {
    const gh = fakeGitHub();
    gh.rejectInline = true;
    const withFix = { ...HIGH, fix: { start_line: 11, end_line: 11, replacement: "const b = 3;" } };
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [withFix], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행", fixOk: true }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gh.threads).toHaveLength(1);
    const body = gh.threads[0].comments[0].body;
    expect(gh.threads[0].line).toBeNull(); // 파일 스레드
    expect(body).not.toContain("```suggestion");
    expect(body).toContain("줄 코멘트가 거절돼 파일 스레드라");
    expect(gh.reviews.at(-1).body).not.toContain("수정 제안 포함");
  });

  it("lockfile만 바뀐 push는 모델 없이 검토 표식을 남기고 열린 지적으로 status를 센다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TL",
      isResolved: false,
      path: "docs/old.md",
      line: null,
      comments: [{ databaseId: 90, body: renderFinding({ ...LOW_FILE, severity: "medium" }) }],
    });
    const gemini = fakeGemini({});
    const delta = PR_DIFF.slice(PR_DIFF.indexOf("diff --git a/package-lock.json"));
    const repo = fakeRepo({ [SHA1]: {}, [SHA2]: {}, delta });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(gemini.calls).toEqual([]);
    expect(gh.reviews.at(-1).body).toContain(REVIEWED_TAG(SHA2));
    expect(r.status.state).toBe("failure"); // 열린 medium이 그대로 차단한다
  });

  it("/gemini review는 👀로 받고, 증분과 무관하게 모든 열린 지적을 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TG1",
      isResolved: false,
      path: "docs/old.md", // 이번 증분과 무관한 파일
      line: null,
      comments: [{ databaseId: 91, body: renderFinding({ ...LOW_FILE, severity: "medium" }) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "문서가 지워짐" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const repo = fakeRepo({ [SHA1]: {}, [SHA2]: { "docs/old.md": "x" }, delta: "" });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "issue_comment",
      EVENT_ACTION: "created",
      TRIGGER_COMMENT_ID: "555",
    });
    expect(gh.calls).toContain("POST /issues/comments/555/reactions");
    expect(r).toMatchObject({ mode: "full", fixed: 1, status: { state: "success" } });
    expect(gemini.prompts[0]).toContain("docs/old.md");
  });

  it("합쳐서 한도를 넘는 여러 파일은 나눠 실어 모두 재확인·검증한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const files = ["packages/api/src/a1.ts", "packages/api/src/a2.ts"];
    for (const [i, f] of files.entries()) {
      gh.threads.push({
        id: `TB${i}`,
        isResolved: false,
        path: f,
        line: 2,
        comments: [{ databaseId: 300 + i, body: renderFinding({ ...HIGH, file: f, line: 2 }) }],
      });
    }
    const fresh = files.map((f) => ({ ...HIGH, file: f, line: 1, description: `새 지적 ${f}` }));
    const gemini = fakeGemini({
      recheck: [
        { checks: [{ index: 0, status: "FIXED", reason: "고침1" }] },
        { checks: [{ index: 0, status: "FIXED", reason: "고침2" }] },
      ],
      review: [{ summary: "s", findings: fresh, verdict: "REQUEST_CHANGES" }],
      verify: [
        { checks: [{ index: 0, verdict: "CONFIRMED", reason: "v1" }] },
        { checks: [{ index: 0, verdict: "REFUTED", reason: "v2" }] },
      ],
    });
    const body = `${"x".repeat(69)}\n`.repeat(1000); // 약 70KB
    const delta = files
      .map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n-a\n+b\n`)
      .join("");
    const repo = fakeRepo({ [SHA1]: {}, [SHA2]: Object.fromEntries(files.map((f) => [f, body])), delta });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(gemini.calls).toEqual(["recheck", "recheck", "review", "verify", "verify"]);
    expect(gh.threads.slice(0, 2).every((t) => t.isResolved)).toBe(true);
    expect(r).toMatchObject({ fixed: 2, posted: 1 }); // 둘째 묶음의 검증이 하나를 폐기했다
  });

  it("재확인이 빈 판정을 돌려주면 표식을 남기지 않고 error로 끝낸다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TE",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 71, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }], // 리뷰가 성공해도 표식은 없어야 한다
    });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [HIGH.file]: "a\nb2\n" },
      delta: PR_DIFF.split("diff --git a/docs")[0],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.mode).toBe("error");
    expect(gh.reviews.some((x) => String(x.body).includes(REVIEWED_TAG(SHA2)))).toBe(false);
  });

  it("객체가 아닌 JSON(null 등)은 스키마 위반으로 보고 다음 모델에 묻는다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini(
      {
        review: [
          { __parts: [{ text: "null" }] },
          { summary: "s", checklist: [], findings: [], verdict: "APPROVE" },
        ],
      },
      { models: ["gemini-3.8-flash", "gemini-3.5-pro"] },
    );
    const r = await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(gemini.calls).toEqual(["review", "review"]);
    expect(r.status.state).toBe("success");
  });

  it("혼자 한도를 넘는 파일 뒤에 한도에 꼭 맞는 파일이 와도 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const files = ["packages/api/src/huge.ts", "packages/api/src/near.ts"];
    for (const [i, f] of files.entries()) {
      gh.threads.push({
        id: `TH${i}`,
        isResolved: false,
        path: f,
        line: 2,
        comments: [
          { databaseId: 400 + i, body: renderFinding({ ...HIGH, file: f, line: 2, description: f }) },
        ],
      });
    }
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "고침" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    // near.ts는 줄 번호·머리를 붙여 한도 바로 아래가 되게 — 앞 파일의 안내 몇십 자에 밀리면 안 된다
    // 블록 = "### 경로\n```\n" + 줄 번호 붙은 본문 + "\n```" = 119,990자
    const near = `${"y".repeat(119_948)}\n`;
    const delta = files
      .map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1 @@\n-a\n+b\n`)
      .join("");
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [files[0]]: "x".repeat(310_000), [files[1]]: near },
      delta,
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain("near.ts:2");
    expect(gemini.prompts[0]).not.toContain("huge.ts:2");
    expect(gemini.prompts[0]).not.toContain("크기 한도로 전문을 싣지 못함"); // 묶음에는 안내를 넣지 않는다
    expect(r.fixed).toBe(1);
    // 리뷰 프롬프트는 안내를 넣되(notes) 그 안내가 near.ts를 밀어내지 않는다
    expect(gemini.prompts[1]).toContain("### packages/api/src/huge.ts\n(크기 한도로 전문을 싣지 못함");
    expect(gemini.prompts[1]).toContain("### packages/api/src/near.ts\n```\n1\tyyyy");
  });

  it("검증 중 연결이 끊겨도 다시 물어 리뷰를 잃지 않는다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: ["network", { checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const h = harness({ gh, gemini, repo });
    const r = await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    expect(gemini.calls).toEqual(["review", "verify", "verify"]);
    expect(r).toMatchObject({ posted: 1, status: { state: "failure" } });
    expect(h.logs.join("\n")).toContain("fetch failed");
  });

  it("증분 라운드는 이번에 안 바뀐 PR 파일의 호출부도 '바깥'으로 보여 준다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const delta = [
      "diff --git a/packages/api/src/auth.ts b/packages/api/src/auth.ts",
      "--- a/packages/api/src/auth.ts",
      "+++ b/packages/api/src/auth.ts",
      "@@ -1 +1 @@",
      "-export function verify(a) {",
      "+export function verify(a, b) {",
      "",
    ].join("\n");
    const repo = {
      ...fakeRepo({ [SHA1]: {}, [SHA2]: { "packages/api/src/auth.ts": "x" }, delta }),
      // docs/old.md는 이 PR의 파일이지만 이번 증분에서는 안 바뀌었다
      grep: (name) => (name === "verify" ? ["docs/old.md:4:verify(a) 호출", "x.md:1:verify"] : []),
    };
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "synchronize" });
    expect(gemini.prompts[0]).toContain("docs/old.md:4:verify(a) 호출");
  });

  it("되돌려 PR에서 빠진 파일의 열린 지적도 증분 범위에 넣어 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gone = { ...HIGH, file: "packages/api/src/gone.ts", line: 3 };
    gh.threads.push({
      id: "TG",
      isResolved: false,
      path: gone.file,
      line: 3,
      comments: [{ databaseId: 5, body: renderFinding(gone) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "파일이 삭제됨" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const scopes = [];
    const repo = {
      ...fakeRepo({ [SHA1]: { [gone.file]: "x" }, [SHA2]: {} }),
      diff: (_a, _b, paths) => {
        scopes.push(paths);
        return `diff --git a/${gone.file} b/${gone.file}\ndeleted file mode 100644\n--- a/${gone.file}\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n`;
      },
    };
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(scopes[0]).toContain(gone.file);
    expect(r).toMatchObject({ fixed: 1, status: { state: "success" } });
    expect(gh.threads[0].isResolved).toBe(true);
  });

  it("재확인은 코드를 실은 파일의 지적만 — 크기 한도로 빠진 파일의 지적은 코드 없이 닫지 않는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const small = { ...HIGH, file: "packages/api/src/small.ts", line: 2 };
    const big = { ...HIGH, file: "packages/api/src/big.ts", line: 2, description: "다른 지적" };
    for (const [i, f] of [small, big].entries()) {
      gh.threads.push({
        id: `TR${i}`,
        isResolved: false,
        path: f.file,
        line: 2,
        comments: [{ databaseId: 50 + i, body: renderFinding(f) }],
      });
    }
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "고침" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const delta = [small, big]
      .map(
        (f) => `diff --git a/${f.file} b/${f.file}\n--- a/${f.file}\n+++ b/${f.file}\n@@ -1 +1 @@\n-a\n+b\n`,
      )
      .join("");
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [small.file]: "b\n", [big.file]: "x".repeat(310_000) },
      delta,
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(gemini.prompts[0]).toContain(`${small.file}:2`);
    expect(gemini.prompts[0]).not.toContain(`${big.file}:2`);
    expect(gh.threads[0].isResolved).toBe(true);
    expect(gh.threads[1].isResolved).toBe(false);
    expect(r).toMatchObject({ fixed: 1, status: { state: "failure" } });
  });

  it("resolve도 닫힘 표식도 실패하면 해결로 세지 않는다 — 본문과 status가 어긋나지 않게", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.failResolve = true;
    gh.failPatch = true;
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TF",
      isResolved: false,
      path: HIGH.file,
      line: 11,
      comments: [{ databaseId: 60, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "고침" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [HIGH.file]: "a\nb2\n" },
      delta: PR_DIFF.split("diff --git a/docs")[0],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r).toMatchObject({ fixed: 0, status: { state: "failure" } });
    expect(gh.reviews.at(-1).body).toContain("❌ 미수렴");
    expect(gh.reviews.at(-1).body).not.toContain("해결 확인");
  });

  it("증분 라운드에서 검증이 nit으로 낮춘 지적도 올리지 않는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [HIGH, { ...LOW_FILE, severity: "NIT" }], verdict: "COMMENT" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "사소함", severity: "nit" }] }],
    });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [HIGH.file]: "a\nb2\n" },
      delta: PR_DIFF.split("diff --git a/docs")[0],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r).toMatchObject({ posted: 0, status: { state: "success" } });
    expect(gemini.prompts[1]).not.toContain(LOW_FILE.description); // 대문자 NIT도 검증 전에 거른다
  });
});

describe("승격 PR (main→deploy)", () => {
  // 커밋 셋 — A·B는 PR에서, C는 main에 직접 들어왔다
  const CA = "a".repeat(40);
  const CB = "b".repeat(40);
  const CC = "c".repeat(40);
  const HEAD_A = "e".repeat(40); // PR #11의 마지막 head
  const HEAD_B = "f".repeat(40); // PR #12의 마지막 head
  const commitDiff = (file, line) =>
    `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n a\n+${line}\n`;
  const DIFF_A = commitDiff("apps/web/src/a.js", "reviewedA()");
  const DIFF_B = commitDiff("apps/web/src/b.js", "reviewedB()");
  const DIFF_C = commitDiff("apps/web/src/c.js", "directC()");
  const mergedPr = (number, head) => ({
    number,
    title: `feat: 기능 ${number}`,
    merged_at: "2026-12-01T00:00:00Z",
    base: { ref: "main" },
    head: { sha: head },
  });

  /** 승격 PR 하나 — 각 커밋이 어디서 왔는지와 PR head의 AI Review status를 받는다 */
  const promotion = ({ commits, pulls = {}, headStatus = {}, diffs = {} }) => {
    const gh = fakeGitHub({ base: "deploy" });
    gh.prCommits = commits.map((sha) => ({ sha, commit: { message: `커밋 ${sha.slice(0, 3)}\n\n본문` } }));
    gh.prCommitCount = commits.length;
    // 승격 PR 자신도 그 커밋을 담은 PR로 나온다 — 검토 이력으로 치면 안 된다(맨 앞에 둬 거르는지 본다)
    const self = { number: 7, merged_at: null, base: { ref: "deploy" }, head: { sha: SHA1 } };
    gh.commitPulls = Object.fromEntries(commits.map((sha) => [sha, [self, ...(pulls[sha] || [])]]));
    for (const [sha, state] of Object.entries(headStatus))
      gh.statuses.push({ sha, context: "AI Review", state, description: "-" });
    gh.commitDiffs = { [CA]: DIFF_A, [CB]: DIFF_B, [CC]: DIFF_C, ...diffs };
    return gh;
  };
  const repo = fakeRepo({
    [SHA1]: { "apps/web/src/a.js": "a\nreviewedA()\n", "apps/web/src/c.js": "a\ndirectC()\n" },
  });

  it("모든 커밋이 검토를 통과한 PR에서 왔으면 모델을 부르지 않고 success", async () => {
    const gh = promotion({
      commits: [CA, CB],
      pulls: { [CA]: [mergedPr(11, HEAD_A)], [CB]: [mergedPr(12, HEAD_B)] },
      headStatus: { [HEAD_A]: "success", [HEAD_B]: "success" },
    });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r).toMatchObject({ mode: "promotion", status: { state: "success" } });
    expect(gemini.calls).toEqual([]);
    // PR 전체 diff도, 검토된 커밋의 diff도 받지 않는다(#170의 406)
    expect(gh.calls).not.toContain(`GET /commits/${CA}`);
    expect(gh.calls).not.toContain(`GET /commits/${CB}`);
    expect(gh.reviews).toEqual([]);
    const last = gh.statuses.filter((s) => s.sha === SHA1).at(-1);
    expect(last.state).toBe("success");
    expect(last.description).toContain("승격");
    expect(last.description).toContain("검토된 PR 2개");
    expect(gh.issueComments).toHaveLength(1);
    expect(gh.issueComments[0]).toContain("#11");
    expect(gh.issueComments[0]).toContain("#12");
  });

  it("PR 없이 main에 직접 들어간 커밋만 리뷰한다", async () => {
    const gh = promotion({
      commits: [CA, CC],
      pulls: { [CA]: [mergedPr(11, HEAD_A)] },
      headStatus: { [HEAD_A]: "success" },
    });
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r).toMatchObject({ mode: "promotion", status: { state: "success" } });
    expect(gemini.calls).toEqual(["review"]);
    expect(gemini.prompts[0]).toContain("directC()");
    expect(gemini.prompts[0]).not.toContain("reviewedA()");
    expect(gh.calls).not.toContain(`GET /commits/${CA}`);
    expect(gh.issueComments).toHaveLength(1);
    expect(gh.issueComments[0]).toContain("#11");
    expect(gh.issueComments[0]).toContain(CC.slice(0, 7));
    expect(gh.statuses.filter((s) => s.sha === SHA1).at(-1).description).toContain("새로 본 커밋 1개");
  });

  it("AI Review가 success가 아닌 채 병합된 PR의 커밋은 다시 리뷰한다", async () => {
    const gh = promotion({
      commits: [CA, CB],
      pulls: { [CA]: [mergedPr(11, HEAD_A)], [CB]: [mergedPr(12, HEAD_B)] },
      headStatus: { [HEAD_A]: "failure", [HEAD_B]: "success" },
    });
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r).toMatchObject({ mode: "promotion", status: { state: "success" } });
    expect(gemini.calls).toEqual(["review"]);
    expect(gemini.prompts[0]).toContain("reviewedA()");
    expect(gemini.prompts[0]).not.toContain("reviewedB()");
    expect(gh.issueComments[0]).toMatch(/#11[^\n]*failure/);
  });

  it("모은 변경이 한도를 넘으면 일부만 보고 통과시키지 않고 error", async () => {
    const big = commitDiff("apps/web/src/big.js", "y".repeat(260_000));
    const gh = promotion({ commits: [CB, CC], diffs: { [CB]: big } });
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gemini.calls).toEqual(["review"]); // 실린 커밋(C)은 본다
    expect(r.status.state).toBe("error");
    const last = gh.statuses.filter((s) => s.sha === SHA1).at(-1);
    expect(last.state).toBe("error");
    expect(last.description).toMatch(/^승격 미검토 커밋\(1개\)/);
    expect(gh.reviews.at(-1).body).not.toContain(REVIEWED_TAG(SHA1)); // 다음 실행이 다시 본다
    const comment = gh.issueComments[0];
    expect(comment.split("#### 미검토라서 막은 커밋")[1]).toContain(CB.slice(0, 7));
  });

  it("커밋 diff를 받지 못하면 그 커밋은 막고 error — 못 본 커밋을 통과시키지 않는다", async () => {
    const gh = promotion({ commits: [CC], diffs: { [CC]: 406 } });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gemini.calls).toEqual([]);
    expect(r.status.state).toBe("error");
    expect(gh.issueComments[0].split("#### 미검토라서 막은 커밋")[1]).toContain(CC.slice(0, 7));
  });

  it("커밋 목록을 다 읽지 못하면 error — 빠진 커밋을 검토된 것으로 치지 않는다", async () => {
    const gh = promotion({
      commits: [CA],
      pulls: { [CA]: [mergedPr(11, HEAD_A)] },
      headStatus: { [HEAD_A]: "success" },
    });
    gh.prCommitCount = 300; // pulls/commits API는 250개까지만 준다
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r.mode).toBe("error");
    expect(gh.statuses.filter((s) => s.sha === SHA1).at(-1).state).toBe("error");
  });

  it("요약 코멘트는 빠진 파일만 있을 때 막은 커밋 섹션에 '없음'을 함께 적지 않는다", () => {
    const args = { headSha: SHA1, status: { state: "error", description: "d" }, reviewedPrs: [], fresh: [] };
    const blockedSection = (body) => body.split("#### 미검토라서 막은 커밋")[1];
    const onlySkipped = blockedSection(
      renderPromotionComment({ ...args, blocked: [], skippedFiles: ["a.js"] }),
    );
    expect(onlySkipped).toContain("a.js");
    expect(onlySkipped).not.toContain("- 없음");
    expect(blockedSection(renderPromotionComment({ ...args, blocked: [] }))).toContain("- 없음");
  });

  it("다음 실행은 요약 코멘트를 새로 달지 않고 고쳐 쓴다", async () => {
    const gh = promotion({
      commits: [CA],
      pulls: { [CA]: [mergedPr(11, HEAD_A)] },
      headStatus: { [HEAD_A]: "success" },
    });
    const h = harness({ gh, gemini: fakeGemini({}), repo });
    await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    await h.go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });
    expect(gh.issueComments).toHaveLength(1);
    expect(gh.patchedIssueComments).toHaveLength(1);
  });

  it("막은 커밋이 있는 승격 PR은 /gemini status로도 success가 되지 않는다", async () => {
    const gh = promotion({ commits: [CC], diffs: { [CC]: 406 } });
    const h = harness({ gh, gemini: fakeGemini({}), repo });
    await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });
    const r = await h.go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "status" });
    expect(r.status.state).toBe("error");
    expect(r.status.description).toMatch(/^승격 미검토 커밋\(1개\)/);
  });

  it("승격 PR의 지적은 줄 suggestion 없이 파일 스레드로 달고 차단 지적이면 failure", async () => {
    const gh = promotion({ commits: [CC] });
    const finding = {
      file: "apps/web/src/c.js",
      line: 2,
      severity: "high",
      category: "correctness",
      description: "directC가 검증 없이 불린다",
      suggestion: null,
      fix: { start_line: 2, end_line: 2, replacement: "safeC()" },
    };
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [finding], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "2행", fixOk: true }] }],
    });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r).toMatchObject({ mode: "promotion", status: { state: "failure" } });
    expect(gh.posted).toEqual([]); // 인라인(suggestion 버튼) 없음
    expect(gh.threads.map((t) => [t.path, t.line])).toEqual([["apps/web/src/c.js", null]]);
    expect(gh.threads[0].comments[0].body).not.toContain("```suggestion");
    expect(gh.statuses.filter((s) => s.sha === SHA1).at(-1).state).toBe("failure");
    expect(gh.issueComments[0]).toContain("❌ 미수렴");
  });

  it("같은 커밋에 여러 PR이 나오면 승격 PR 자신을 빼고 병합 커밋이 그 커밋인 PR을 고른다", async () => {
    const other = { ...mergedPr(9, HEAD_B), merge_commit_sha: "9".repeat(40) }; // 그 커밋을 담았던 다른 PR
    const owner = { ...mergedPr(11, HEAD_A), merge_commit_sha: CA };
    const gh = promotion({
      commits: [CA],
      pulls: { [CA]: [other, owner] },
      headStatus: { [HEAD_A]: "success", [HEAD_B]: "failure" },
    });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r).toMatchObject({ status: { state: "success" }, reviewedPrs: [11] });
    expect(gemini.calls).toEqual([]);
  });

  it("승격을 나눈 임시 브랜치(promote/part-1 → deploy)도 main에 병합된 PR 이력을 쓴다", async () => {
    const gh = promotion({
      commits: [CA],
      pulls: { [CA]: [mergedPr(11, HEAD_A)] },
      headStatus: { [HEAD_A]: "success" },
    });
    gh.headRef = "promote/part-1";
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r).toMatchObject({ status: { state: "success" }, reviewedPrs: [11] });
    expect(gemini.calls).toEqual([]);
  });

  it("빈 커밋 diff는 가짜 청크를 만들지 않고 모델도 부르지 않는다", async () => {
    const gh = promotion({ commits: [CC], diffs: { [CC]: "" } });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gemini.calls).toEqual([]);
    expect(r.status.state).toBe("success");
    expect(gh.issueComments[0].split("#### 새로 본 커밋")[1]).toContain(CC.slice(0, 7));
  });

  it("공백이 든 경로의 큰 커밋도 막는다 — 파일 이름을 못 읽어도 success가 되지 않는다", async () => {
    const file = "docs/my big.md";
    const big = `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n+${"y".repeat(260_000)}\n`;
    const gh = promotion({ commits: [CB, CC], diffs: { [CB]: big } });
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gemini.calls).toEqual(["review"]);
    expect(gemini.prompts[0]).not.toContain("yyyy");
    expect(r.status.state).toBe("error");
    expect(gh.issueComments[0].split("#### 미검토라서 막은 커밋")[1]).toContain(CB.slice(0, 7));
  });

  it("못 본 커밋만 남아도 열린 차단 지적의 failure를 error로 내리지 않는다", async () => {
    const big = commitDiff("apps/web/src/big.js", "y".repeat(260_000));
    const gh = promotion({ commits: [CB], diffs: { [CB]: big } });
    gh.threads.push({
      id: "T1",
      isResolved: false,
      path: "apps/web/src/c.js",
      line: null,
      comments: [{ databaseId: 1, body: renderFinding({ ...HIGH, file: "apps/web/src/c.js" }) }],
    });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gemini.calls).toEqual([]);
    expect(r.status.state).toBe("failure");
    expect(r.status.description).toMatch(/^승격 미검토 커밋\(1개\)/);
  });

  it("모두 검토된 승격 PR은 Gemini 키가 없어도, git fetch 없이 success", async () => {
    const gh = promotion({
      commits: [CA],
      pulls: { [CA]: [mergedPr(11, HEAD_A)] },
      headStatus: { [HEAD_A]: "success" },
    });
    const fetched = [];
    const lazyRepo = {
      ...repo,
      fetch: (ref) => {
        fetched.push(ref);
        return repo.fetch(ref);
      },
    };
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo: lazyRepo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
      GEMINI_API_KEY: "",
    });

    expect(r).toMatchObject({ mode: "promotion", status: { state: "success" } });
    expect(fetched).toEqual([]);
  });

  it("다시 볼 커밋이 있는데 Gemini 키가 없으면 error", async () => {
    const gh = promotion({ commits: [CC] });
    const r = await harness({ gh, gemini: fakeGemini({}), repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
      GEMINI_API_KEY: "",
    });
    expect(r.mode).toBe("error");
    expect(gh.statuses.filter((s) => s.sha === SHA1).at(-1)).toMatchObject({ state: "error" });
  });
});

describe("#170 라운드 3 지적 — 승격 묶음 리뷰·등록 실패·교차 파일 재확인·큰 파일", () => {
  const CX = "c".repeat(40);
  const CY = "d".repeat(40);
  const CZ = "9".repeat(40);
  const commitDiff = (file, line) =>
    `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n a\n+${line}\n`;
  const directPromotion = (diffs) => {
    const gh = fakeGitHub({ base: "deploy" });
    const shas = Object.keys(diffs);
    gh.prCommits = shas.map((sha) => ({ sha, commit: { message: `커밋 ${sha.slice(0, 3)}` } }));
    gh.prCommitCount = shas.length;
    gh.commitPulls = Object.fromEntries(shas.map((sha) => [sha, []]));
    gh.commitDiffs = diffs;
    return gh;
  };
  const APPROVE = { summary: "s", checklist: [], findings: [], verdict: "APPROVE" };

  it("승격: 합치면 한도를 넘지만 하나하나는 들어가는 커밋들은 묶음으로 나눠 모두 리뷰한다", async () => {
    const gh = directPromotion({
      [CX]: commitDiff("apps/web/src/x.js", `x${"1".repeat(150_000)}`),
      [CY]: commitDiff("apps/web/src/y.js", `y${"2".repeat(150_000)}`),
      [CZ]: commitDiff("apps/web/src/z.js", "smallZ()"),
    });
    const gemini = fakeGemini({ review: [APPROVE, APPROVE] });
    const repo = fakeRepo({ [SHA1]: {} });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gemini.calls).toEqual(["review", "review"]);
    expect(gemini.prompts.join("\n")).toContain("x1111");
    expect(gemini.prompts.join("\n")).toContain("y2222");
    expect(gemini.prompts.join("\n")).toContain("smallZ()");
    // 한 묶음은 한도 안이다 — 둘을 한 프롬프트에 몰지 않는다
    expect(gemini.prompts.every((p) => !(p.includes("x1111") && p.includes("y2222")))).toBe(true);
    expect(r.status.state).toBe("success");
    expect(r.blocked).toEqual([]);
    expect(gh.issueComments[0].split("#### 미검토라서 막은 커밋")[1]).toContain("- 없음");
  });

  it("승격: 묶음 리뷰의 지적은 모두 모아 올리고, 하나라도 보완 요청이면 판정도 보완 요청", async () => {
    const gh = directPromotion({
      [CX]: commitDiff("apps/web/src/x.js", `x${"1".repeat(150_000)}`),
      [CY]: commitDiff("apps/web/src/y.js", `y${"2".repeat(150_000)}`),
    });
    const fx = { ...HIGH, file: "apps/web/src/x.js", line: 2, description: "x 결함" };
    const fy = { ...HIGH, file: "apps/web/src/y.js", line: 2, description: "y 결함" };
    const gemini = fakeGemini({
      review: [
        { summary: "묶음1", checklist: [], findings: [fx], verdict: "REQUEST_CHANGES" },
        { summary: "묶음2", checklist: [], findings: [fy], verdict: "COMMENT" },
      ],
      verify: [
        {
          checks: [
            { index: 0, verdict: "CONFIRMED", reason: "2행" },
            { index: 1, verdict: "CONFIRMED", reason: "2행" },
          ],
        },
      ],
    });
    const repo = fakeRepo({ [SHA1]: { "apps/web/src/x.js": "a\nx\n", "apps/web/src/y.js": "a\ny\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r.status.state).toBe("failure");
    expect(gh.threads.map((t) => t.path).sort()).toEqual(["apps/web/src/x.js", "apps/web/src/y.js"]);
    const body = gh.reviews.at(-1).body;
    expect(body).toContain("묶음1");
    expect(body).toContain("묶음2");
    expect(body).toContain("보완 요청");
  });

  it("차단 지적을 스레드로 못 올렸으면 남은 스레드만 세어 success를 찍지 않는다", async () => {
    const gh = fakeGitHub();
    gh.rejectInline = true;
    gh.failFileThread = true;
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r.status.state).toBe("error");
    expect(r.status.description).toContain("스레드 등록 실패");
    expect(gh.statuses.filter((s) => s.sha === SHA1).at(-1).state).toBe("error");
  });

  it("테스트 파일만 고쳐 올려도 다른 파일에 걸린 test-gap 지적을 그 테스트와 함께 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gap = {
      ...HIGH,
      severity: "medium",
      category: "test-gap",
      file: "packages/api/src/lib/ratelimit.ts",
      line: 2,
      description: "한도 경계 테스트가 없다",
    };
    gh.threads.push({
      id: "TG",
      isResolved: false,
      path: gap.file,
      line: 2,
      comments: [{ databaseId: 70, body: renderFinding(gap) }],
    });
    const test = "packages/api/test/app.test.ts";
    const delta = `diff --git a/${test} b/${test}\n--- a/${test}\n+++ b/${test}\n@@ -1 +1,2 @@\n a\n+it("limitEdgeCase")\n`;
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [gap.file]: "a\nlimit()\n", [test]: 'a\nit("limitEdgeCase")\n' },
      delta,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "app.test.ts 2행" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain("ratelimit.ts:2");
    expect(gemini.prompts[0]).toContain("limitEdgeCase");
    expect(r.fixed).toBe(1);
    expect(gh.threads[0].isResolved).toBe(true);
  });

  it("혼자 파일 전문 한도(12만 자)를 넘는 파일도 더 큰 한도로 따로 실어 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const big = { ...HIGH, file: "packages/api/src/big.ts", line: 2, description: "큰 파일 지적" };
    gh.threads.push({
      id: "TB",
      isResolved: false,
      path: big.file,
      line: 2,
      comments: [{ databaseId: 80, body: renderFinding(big) }],
    });
    const delta = `diff --git a/${big.file} b/${big.file}\n--- a/${big.file}\n+++ b/${big.file}\n@@ -1 +1 @@\n-a\n+b\n`;
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [big.file]: `${"x".repeat(130_000)}\nbigMarker\n` },
      delta,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "고침" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain("bigMarker");
    expect(r.fixed).toBe(1);
  });
});

describe("#177 라운드 1 지적 — 등록 실패의 검토 표식·status 머리, test-gap 싣기, 묶음별 호출부", () => {
  const gapThread = (id, file, category, description) => ({
    id,
    isResolved: false,
    path: file,
    line: 2,
    comments: [
      {
        databaseId: Number(id.replace(/\D/g, "")) || 90,
        body: renderFinding({ ...HIGH, severity: "medium", category, file, line: 2, description }),
      },
    ],
  });

  it("mergeReviews는 채점표를 항목마다 가장 나쁜 판정(FAIL < UNKNOWN < PASS < NA)으로 합친다", () => {
    const m = mergeReviews([
      {
        summary: "앞",
        checklist: [
          { item: "a", status: "PASS" },
          { item: "b", status: "NA" },
          { item: "c", status: "UNKNOWN" },
        ],
        findings: [{ file: "x" }],
        verdict: "APPROVE",
      },
      {
        summary: "뒤",
        checklist: [
          { item: "a", status: "FAIL" },
          { item: "b", status: "UNKNOWN" },
          { item: "c", status: "PASS" },
        ],
        findings: [{ file: "y" }],
        verdict: "COMMENT",
      },
    ]);
    expect(Object.fromEntries(m.checklist.map((c) => [c.item, c.status]))).toEqual({
      a: "FAIL",
      b: "UNKNOWN",
      c: "UNKNOWN",
    });
    expect(m.verdict).toBe("COMMENT");
    expect(m.findings).toHaveLength(2);
    expect(m.summary).toContain("앞");
    expect(m.summary).toContain("뒤");
  });

  it("lostStatus — 비차단·failOn none은 그대로, 차단이면 failure도 머리를 달고 success는 error로", () => {
    const ok = { state: "success", description: "열린 지적 없음" };
    const fail = { state: "failure", description: "열린 지적 1건 — MEDIUM 이상 1건." };
    expect(lostStatus(ok, [{ severity: "low" }])).toEqual(ok);
    expect(lostStatus(ok, [{ severity: "high" }], "none")).toEqual(ok);
    const e = lostStatus(ok, [{ severity: "high" }]);
    expect(e.state).toBe("error");
    expect(partialCount(e.description)).toBe(1);
    const f = lostStatus(fail, [{ severity: "high" }, { severity: "medium" }]);
    expect(f.state).toBe("failure");
    expect(partialCount(f.description)).toBe(2); // 재계산이 머리를 보고 success로 덮지 않는다
  });

  it("차단 지적을 못 올린 라운드는 검토 표식을 빼고, /gemini status도 success로 덮지 않는다", async () => {
    const gh = fakeGitHub();
    gh.rejectInline = true;
    gh.failFileThread = true;
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const h = harness({ gh, gemini, repo });
    await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(gh.reviews.at(-1).body).not.toContain(REVIEWED_TAG(SHA1));
    expect(
      hasUnrecordedRound(gh.reviews.map((r) => ({ user: { login: "github-actions[bot]" }, ...r }))),
    ).toBe(true);
    const r = await h.go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "status" });
    expect(r.status.state).toBe("error");
  });

  it("테스트만 바뀐 push는 test_gap(밑줄)만 테스트와 함께 재확인하고, 다른 파일의 일반 지적은 섞지 않는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push(gapThread("TG91", "packages/api/src/lib/ratelimit.ts", "test_gap", "경계 테스트 없음"));
    gh.threads.push(gapThread("TC92", "packages/api/src/routes/admin.ts", "correctness", "집계 불일치"));
    const test = "packages/api/test/app.test.ts";
    const delta = `diff --git a/${test} b/${test}\n--- a/${test}\n+++ b/${test}\n@@ -1 +1,2 @@\n a\n+it("edge")\n`;
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: {
        "packages/api/src/lib/ratelimit.ts": "a\nlimit()\n",
        "packages/api/src/routes/admin.ts": "a\nadmin()\n",
        [test]: 'a\nit("edge")\n',
      },
      delta,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "app.test.ts 2행" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    expect(gemini.calls.filter((k) => k === "recheck")).toHaveLength(1);
    expect(gemini.prompts[0]).toContain("ratelimit.ts:2");
    expect(gemini.prompts[0]).not.toContain("admin.ts:2");
    expect(r.fixed).toBe(1);
    expect(gh.threads[1].isResolved).toBe(false);
  });

  it("한도를 넘는 테스트가 섞여 있으면 실을 수 있는 테스트만으로 test-gap을 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push(gapThread("TG93", "packages/api/src/lib/ratelimit.ts", "test-gap", "경계 테스트 없음"));
    const tests = ["packages/api/test/small.test.ts", "packages/api/test/app.test.ts"];
    const delta = tests
      .map((t) => `diff --git a/${t} b/${t}\n--- a/${t}\n+++ b/${t}\n@@ -1 +1,2 @@\n a\n+it("x")\n`)
      .join("");
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: {
        "packages/api/src/lib/ratelimit.ts": "a\nlimit()\n",
        [tests[0]]: 'a\nit("x")\n',
        [tests[1]]: "y".repeat(310_000),
      },
      delta,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "small.test.ts 2행" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const h = harness({ gh, gemini, repo });
    const r = await h.go({ EVENT_NAME: "pull_request", EVENT_ACTION: "synchronize" });

    // OPEN 판정은 아무것도 바꾸지 않는다 — 실을 수 있는 테스트까지 버리면 고친 지적이 닫히지 않는다
    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain('it("x")');
    expect(gemini.prompts[0]).not.toContain("yyyy");
    expect(r.fixed).toBe(1);
  });

  it("승격 묶음마다 그 묶음 diff 기준으로 호출부를 싣는다 — 다른 묶음의 파일을 '이미 diff에 있다'고 빼지 않는다", async () => {
    const big = (file, extra) =>
      `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,2 @@\n a\n+${extra}\n`;
    const CX = "c".repeat(40);
    const CY = "d".repeat(40);
    const gh = fakeGitHub({ base: "deploy" });
    gh.prCommits = [CX, CY].map((sha) => ({ sha, commit: { message: `커밋 ${sha.slice(0, 3)}` } }));
    gh.prCommitCount = 2;
    gh.commitPulls = { [CX]: [], [CY]: [] };
    gh.commitDiffs = {
      // 묶음 1: 호출하는 쪽(admin.ts)
      [CX]: big("packages/api/src/routes/admin.ts", `admin${"1".repeat(150_000)}`),
      // 묶음 2: 시그니처가 바뀐 심볼(ratelimit.ts)
      [CY]: big(
        "packages/api/src/lib/ratelimit.ts",
        `export function reserveAttempt(a, b) {${"2".repeat(150_000)}`,
      ),
    };
    const repo = {
      ...fakeRepo({ [SHA1]: {} }),
      grep: (name) =>
        name === "reserveAttempt" ? ["packages/api/src/routes/admin.ts:12:reserveAttempt(db, key)"] : [],
    };
    const gemini = fakeGemini({
      review: [
        { summary: "s", checklist: [], findings: [], verdict: "APPROVE" },
        { summary: "s", checklist: [], findings: [], verdict: "APPROVE" },
      ],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    const second = gemini.prompts.find((p) => p.includes("2222"));
    expect(second).toContain("admin.ts:12:reserveAttempt(db, key)");
  });
});

describe("#177 라운드 2 지적 — test-gap 묶음 나누기·전체 리뷰 폴백, 고쳐 쓴 본문", () => {
  const gapFinding = (file) => ({
    ...HIGH,
    severity: "medium",
    category: "test-gap",
    file,
    line: 2,
    description: "경계 테스트 없음",
  });
  const fileDiff = (files) =>
    files.map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+x\n`).join("");

  it("바뀐 테스트가 합쳐서 한도를 넘으면 여러 묶음에 나눠 싣고, 테스트가 실린 묶음에서 닫는다", async () => {
    const target = "packages/api/src/lib/ratelimit.ts";
    const tests = ["packages/api/test/a.test.ts", "packages/api/test/b.test.ts"];
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TG1",
      isResolved: false,
      path: target,
      line: 2,
      comments: [{ databaseId: 95, body: renderFinding(gapFinding(target)) }],
    });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: {
        [target]: "a\nlimit()\n",
        [tests[0]]: `${"a".repeat(160_000)}\nfirstMarker\n`,
        [tests[1]]: `${"b".repeat(160_000)}\nsecondMarker\n`,
      },
      delta: fileDiff(tests),
    });
    const gemini = fakeGemini({
      recheck: [
        { checks: [{ index: 0, status: "OPEN", reason: "이 묶음엔 없음" }] },
        { checks: [{ index: 0, status: "FIXED", reason: "b.test.ts" }] },
      ],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    const rechecks = gemini.prompts.filter((_, i) => gemini.calls[i] === "recheck");
    expect(rechecks).toHaveLength(2);
    expect(rechecks.every((p) => p.includes("limit()"))).toBe(true); // 지적 파일은 묶음마다
    expect(rechecks.some((p) => p.includes("firstMarker"))).toBe(true);
    expect(rechecks.some((p) => p.includes("secondMarker"))).toBe(true);
    expect(r.fixed).toBe(1);
  });

  it("전체 리뷰에서도 테스트를 다 싣지 못한 test-gap은 지적 파일만으로 묻지 않는다", async () => {
    const target = "packages/api/src/lib/ratelimit.ts";
    const test = "packages/api/test/app.test.ts";
    const gh = fakeGitHub({ diff: fileDiff([target, test]) });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TG2",
      isResolved: false,
      path: target,
      line: 2,
      comments: [{ databaseId: 96, body: renderFinding(gapFinding(target)) }],
    });
    const repo = fakeRepo({ [SHA1]: { [target]: "a\nlimit()\n", [test]: "y".repeat(310_000) } });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const h = harness({ gh, gemini, repo });
    await h.go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });

    expect(gemini.calls).not.toContain("recheck");
    expect(h.logs.join("\n")).toContain("재확인에서 뺀 지적 1건");
  });

  it("못 올린 차단 지적이 있어 고쳐 쓴 본문은 그 지적을 '스레드로 달았다'고 하지 않고 찍힐 status를 적는다", async () => {
    const gh = fakeGitHub();
    gh.rejectInline = true;
    gh.failFileThread = true;
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    const body = gh.reviews.at(-1).body;
    expect(body).not.toContain("스레드로 달았습니다");
    expect(body).toContain("차단 지적 스레드 등록 실패(1개)");
    expect(r.status.description).toContain("차단 지적 스레드 등록 실패(1개)");
  });
});

describe("#177 라운드 3 지적 — 테스트 파일 자체의 test-gap, 비차단 등록 실패의 본문", () => {
  it("지적 파일이 곧 테스트이고 다른 큰 테스트가 함께 바뀌어도 그 테스트 파일로 재확인한다(전체 리뷰)", async () => {
    const target = "packages/api/test/a.test.ts";
    const other = "packages/api/test/b.test.ts";
    const delta = [target, other]
      .map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+x\n`)
      .join("");
    // 전체 리뷰는 지적 파일만으로 묻는 폴백이 없다 — 테스트 묶음에 못 실으면 영영 재확인되지 않는다
    const gh = fakeGitHub({ diff: delta });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TG7",
      isResolved: false,
      path: target,
      line: 2,
      comments: [
        {
          databaseId: 97,
          body: renderFinding({ ...HIGH, severity: "medium", category: "test-gap", file: target, line: 2 }),
        },
      ],
    });
    const repo = fakeRepo({
      [SHA1]: { [target]: `${"a".repeat(160_000)}\ntargetMarker\n`, [other]: "b".repeat(150_000) },
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "a.test.ts" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "review",
    });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain("targetMarker");
    expect(r.fixed).toBe(1);
  });

  it("비차단 지적만 스레드로 못 올려도 본문은 그 지적을 '스레드로 달았다'고 하지 않고 검토 표식은 남긴다", async () => {
    const gh = fakeGitHub();
    gh.rejectInline = true;
    gh.failFileThread = true;
    const low = { ...HIGH, severity: "low", description: "사소한 것" };
    const gemini = fakeGemini({
      review: [{ summary: "s", checklist: [], findings: [low], verdict: "COMMENT" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    const body = gh.reviews.at(-1).body;
    expect(body).not.toContain("스레드로 달았습니다");
    expect(body).toContain(REVIEWED_TAG(SHA1));
    expect(r.status.state).toBe("success");
  });
});

describe("#170 라운드 4 지적 — 바깥 파일을 가리킨 지적의 재확인·검증·대화, Gemini 시간 한도", () => {
  const SRC = "packages/api/src/lib/ratelimit.ts";
  const OUT = "packages/api/src/routes/admin.ts";
  const outThread = (id) => ({
    id,
    isResolved: false,
    path: SRC,
    line: 2,
    comments: [
      {
        databaseId: Number(id.replace(/\D/g, "")),
        body: renderFinding({
          ...HIGH,
          severity: "medium",
          category: "correctness",
          file: SRC,
          line: 2,
          description: `reserve 반환값이 바뀌어 \`${OUT}:2\`의 집계가 깨진다`,
        }),
      },
    ],
  });

  it("refPaths는 설명 속 경로만 고르고 지적 파일 자신·URL·중복은 뺀다", () => {
    expect(
      refPaths(
        `\`${OUT}:43\`이 깨진다 — ./apps/lab/src/App.tsx, ${OUT} 다시, ${SRC}, https://example.com/a/b.js 참고`,
        SRC,
      ),
    ).toEqual([OUT, "apps/lab/src/App.tsx"]);
  });

  it("증분이 지적 파일은 안 건드리고 설명이 가리킨 바깥 파일만 고쳐도 둘을 함께 실어 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push(outThread("TO81"));
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: { [SRC]: "a\nsrcMarker\n", [OUT]: "a\noutFixedMarker\n" },
      delta: `diff --git a/${OUT} b/${OUT}\n--- a/${OUT}\n+++ b/${OUT}\n@@ -1 +1,2 @@\n a\n+outFixedMarker\n`,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "admin.ts 2행" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain("srcMarker");
    expect(gemini.prompts[0]).toContain("outFixedMarker");
    expect(r.fixed).toBe(1);
    expect(r.status.state).toBe("success");
  });

  it("전체 리뷰의 재확인도 바깥 파일을 함께 싣는다 — 없는 경로는 싣지 않는다", async () => {
    const gh = fakeGitHub();
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const t = outThread("TO82");
    t.comments[0].body = t.comments[0].body.replace(OUT, `${OUT} 와 packages/api/src/gone.ts`);
    gh.threads.push(t);
    const repo = fakeRepo({ [SHA1]: { [SRC]: "a\nsrcMarker\n", [OUT]: "a\noutFixedMarker\n" } });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "admin.ts 2행" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "review",
    });

    expect(gemini.prompts[0]).toContain("outFixedMarker");
    expect(gemini.prompts[0]).not.toContain("### packages/api/src/gone.ts");
    expect(r.fixed).toBe(1);
  });

  it("검증은 지적 설명이 가리킨 바깥 파일도 싣는다", async () => {
    const gh = fakeGitHub();
    const finding = {
      ...HIGH,
      file: SRC,
      line: 2,
      description: `\`${OUT}:2\`의 집계가 깨진다`,
    };
    const repo = fakeRepo({ [SHA1]: { [SRC]: "a\nsrcMarker\n", [OUT]: "a\noutMarker\n" } });
    gh.diff = `diff --git a/${SRC} b/${SRC}\n--- a/${SRC}\n+++ b/${SRC}\n@@ -1 +1,2 @@\n a\n+srcMarker\n`;
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [finding], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "admin.ts 2행" }] }],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });

    const verify = gemini.prompts[gemini.calls.indexOf("verify")];
    expect(verify).toContain("srcMarker");
    expect(verify).toContain("outMarker");
  });

  it("대화는 지적 설명이 가리킨 바깥 파일도 싣고 판정한다", async () => {
    const gh = fakeGitHub();
    const t = outThread("TO83");
    t.comments.push({ databaseId: 84, body: "admin.ts에서 고쳤습니다", author: "me" });
    gh.threads.push(t);
    const repo = fakeRepo({ [SHA1]: { [SRC]: "a\nsrcMarker\n", [OUT]: "a\noutFixedMarker\n" } });
    const gemini = fakeGemini({
      discuss: [{ reason: "admin.ts 2행", decision: "CONCEDE", reply: "맞습니다." }],
    });
    await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request_review_comment",
      EVENT_ACTION: "created",
      COMMENT_ID: "84",
    });

    expect(gemini.calls).toEqual(["discuss"]);
    expect(gemini.prompts[0]).toContain("outFixedMarker");
  });

  it("Gemini 요청마다 시간 한도를 걸고, 실행 한도를 넘기면 더 묻지 않고 라운드를 error로 끝낸다", async () => {
    const gh = fakeGitHub();
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "CODE" } });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const signals = [];
    const handle = gemini.handle;
    gemini.handle = (url, init) => {
      if (!url.endsWith("/models")) signals.push(init.signal);
      return handle(url, init);
    };
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((x) => x instanceof AbortSignal)).toBe(true);

    const gh2 = fakeGitHub();
    const gemini2 = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    const r = await harness({ gh: gh2, gemini: gemini2, repo, env: { AI_REVIEW_BUDGET_MS: "-1" } }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "review",
    });
    expect(gemini2.calls).toEqual([]);
    expect(r.mode).toBe("error");
    expect(gh2.statuses.at(-1)).toMatchObject({ state: "error" });
    expect(gh2.statuses.at(-1).description).toContain("실행 시간 한도");
  });
});

describe("#180 라운드 1 지적 — 한국어 조사 뒤 경로, 검증 묶음, 지운 바깥 파일, 시간 한도", () => {
  const SRC = "packages/api/src/lib/ratelimit.ts";
  const OUT = "packages/api/src/routes/admin.ts";
  const BASE = "b".repeat(40);
  const diffOf = (f, line) =>
    `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+${line}\n`;
  const threadOn = (id, description) => ({
    id,
    isResolved: false,
    path: SRC,
    line: 2,
    comments: [
      {
        databaseId: Number(id.replace(/\D/g, "")),
        body: renderFinding({
          ...HIGH,
          severity: "medium",
          category: "correctness",
          file: SRC,
          line: 2,
          description,
        }),
      },
    ],
  });

  it("refPaths는 한국어 조사·마침표·가운뎃점·볼드·괄호가 붙은 경로도 고르고, 상한은 걸러진 것에만 센다", () => {
    const AUTH = "packages/api/src/lib/auth.ts";
    expect(refPaths(`${OUT}에서 집계가 깨진다`, SRC)).toEqual([OUT]);
    expect(refPaths(`**${OUT}**의 쿼리와 ${AUTH}.`, SRC)).toEqual([OUT, AUTH]);
    expect(refPaths(`${OUT}(43행)·${AUTH}`, SRC)).toEqual([OUT, AUTH]);
    expect(refPaths("../lib/a.js 와 ./b/c.ts", SRC)).toEqual(["b/c.ts"]);
    const fakes = Array.from({ length: 7 }, (_, i) => `x/fake${i}.ts`).join(" ");
    expect(refPaths(`${fakes} ${OUT}`, SRC, (p) => p === OUT)).toEqual([OUT]);
  });

  it("바깥 파일을 가리킨 지적은 그 파일과 한 묶음으로 검증하고, 지적 없는 묶음으로 모델을 부르지 않는다", async () => {
    const PLAIN = "packages/api/src/lib/other.ts";
    const gh = fakeGitHub({ diff: diffOf(SRC, "srcMarker") + diffOf(PLAIN, "plainMarker") });
    const repo = fakeRepo({
      [SHA1]: {
        [SRC]: `a\nsrcMarker\n${"s".repeat(80_000)}`,
        [PLAIN]: `a\nplainMarker\n${"p".repeat(30_000)}`,
        [OUT]: `a\noutMarker\n${"o".repeat(130_000)}`,
      },
    });
    const gemini = fakeGemini({
      review: [
        {
          summary: "s",
          findings: [
            { ...HIGH, file: PLAIN, line: 2, description: "다른 결함" },
            { ...HIGH, file: SRC, line: 2, description: `${OUT}에서 집계가 깨진다` },
          ],
          verdict: "REQUEST_CHANGES",
        },
      ],
      verify: [
        { checks: [{ index: 0, verdict: "CONFIRMED", reason: "r" }] },
        { checks: [{ index: 0, verdict: "CONFIRMED", reason: "r" }] },
      ],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });

    const verifies = gemini.prompts.filter((_, i) => gemini.calls[i] === "verify");
    expect(verifies).toHaveLength(2);
    const withSrc = verifies.find((v) => v.includes("srcMarker"));
    expect(withSrc).toContain("outMarker");
  });

  it("이 PR이 지운 바깥 파일을 가리킨 지적도 재확인하고, 지워졌다고 싣는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.baseSha = BASE;
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push(threadOn("TD91", `${OUT}의 집계가 깨진다`));
    const repo = fakeRepo({
      [BASE]: { [OUT]: "a\nold\n" },
      [SHA1]: {},
      [SHA2]: { [SRC]: "a\nsrcMarker\n" },
      delta: `diff --git a/${OUT} b/${OUT}\ndeleted file mode 100644\n--- a/${OUT}\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-old\n`,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "admin.ts 삭제" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain(`### ${OUT}\n(이 커밋에 없음`);
    expect(r.fixed).toBe(1);
  });

  it("지적별로 실을 때 이번에 바뀐 바깥 파일을 안 바뀐 큰 바깥 파일보다 먼저 싣는다", async () => {
    const UNCHANGED = "packages/api/src/lib/big.ts";
    const FIXED = "packages/api/src/routes/fixed.ts";
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push(threadOn("TF92", `${UNCHANGED}와 ${FIXED}가 깨진다`));
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: {
        [SRC]: `a\n${"s".repeat(100_000)}`,
        [UNCHANGED]: `a\n${"u".repeat(180_000)}`,
        [FIXED]: `a\nfixedMarker\n${"f".repeat(100_000)}`,
      },
      delta: diffOf(FIXED, "fixedMarker"),
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "fixed.ts 2행" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "synchronize" });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain("fixedMarker");
  });

  it("응답 없이 시간 한도에 걸린 모델은 다시 묻지 않고 다음 후보로 넘어가고, 모델 목록 조회에도 한도를 건다", async () => {
    const gh = fakeGitHub();
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "CODE" } });
    const gemini = fakeGemini(
      { review: [{ summary: "s", findings: [], verdict: "APPROVE" }] },
      { models: ["gemini-4-neon", "gemini-3.8-flash"] },
    );
    const asked = [];
    let listSignal;
    const handle = gemini.handle;
    gemini.handle = (url, init) => {
      if (url.endsWith("/models")) {
        listSignal = init.signal;
        return handle(url, init);
      }
      asked.push(url.match(/models\/([^:]+):/)[1]);
      if (asked.length === 1) throw Object.assign(new Error("signal timed out"), { name: "TimeoutError" });
      return handle(url, init);
    };
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "review",
    });

    expect(listSignal).toBeInstanceOf(AbortSignal);
    expect(asked).toHaveLength(2);
    expect(asked[1]).not.toBe(asked[0]);
    expect(r.status.state).toBe("success");
  });

  it("다시 묻기 전 대기가 실행 한도를 넘기면 잠들지 않고 바로 error로 끝낸다", async () => {
    const gh = fakeGitHub();
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "CODE" } });
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    gemini.handle = async (url) =>
      url.endsWith("/models")
        ? { ok: true, json: async () => ({ models: [] }) }
        : { ok: false, status: 503, text: async () => "overloaded" };
    const slept = [];
    const r = await harness({
      gh,
      gemini,
      repo,
      env: { AI_REVIEW_BUDGET_MS: "3000" },
      sleep: async (ms) => slept.push(ms),
    }).go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });

    expect(slept).toEqual([]);
    expect(r.mode).toBe("error");
    expect(gh.statuses.at(-1).description).toContain("실행 시간 한도");
  });
});

describe("#180 라운드 2 지적 — 직전 커밋에만 있던 바깥 파일, 한도 넘는 대기 뒤 폴백, 바깥 파일 검증 묶음", () => {
  const SRC = "packages/api/src/lib/ratelimit.ts";
  const OUT = "packages/api/src/routes/admin.ts";
  const BASE = "b".repeat(40);

  it("직전 라운드가 본 커밋에서 새로 만들었다가 지운 바깥 파일을 가리킨 지적도 재확인한다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.baseSha = BASE;
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    gh.threads.push({
      id: "TP01",
      isResolved: false,
      path: SRC,
      line: 2,
      comments: [
        {
          databaseId: 1,
          body: renderFinding({ ...HIGH, file: SRC, line: 2, description: `${OUT}의 집계가 깨진다` }),
        },
      ],
    });
    const repo = fakeRepo({
      [BASE]: {},
      [SHA1]: { [SRC]: "a\nsrcMarker\n", [OUT]: "a\nold\n" },
      [SHA2]: { [SRC]: "a\nsrcMarker\n" },
      delta: `diff --git a/${OUT} b/${OUT}\ndeleted file mode 100644\n--- a/${OUT}\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-old\n`,
    });
    const gemini = fakeGemini({
      recheck: [{ checks: [{ index: 0, status: "FIXED", reason: "admin.ts 삭제" }] }],
      review: [{ summary: "s", findings: [], verdict: "APPROVE" }],
    });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });

    expect(gemini.calls[0]).toBe("recheck");
    expect(gemini.prompts[0]).toContain(`### ${OUT}\n(이 커밋에 없음`);
    expect(r.fixed).toBe(1);
  });

  it("다시 묻기 전 대기가 실행 한도를 넘기면 다음 후보 모델에 바로 묻는다", async () => {
    const gh = fakeGitHub();
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "CODE" } });
    const gemini = fakeGemini(
      { review: [{ summary: "s", findings: [], verdict: "APPROVE" }] },
      { models: ["gemini-4-neon", "gemini-3.8-flash"] },
    );
    const asked = [];
    const handle = gemini.handle;
    gemini.handle = (url, init) => {
      if (url.endsWith("/models")) return handle(url, init);
      asked.push(url.match(/models\/([^:]+):/)[1]);
      if (asked.length === 1) return { ok: false, status: 503, text: async () => "overloaded" };
      return handle(url, init);
    };
    const slept = [];
    const r = await harness({
      gh,
      gemini,
      repo,
      env: { AI_REVIEW_BUDGET_MS: "3000" },
      sleep: async (ms) => slept.push(ms),
    }).go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });

    expect(slept).toEqual([]);
    expect(asked).toHaveLength(2);
    expect(asked[1]).not.toBe(asked[0]);
    expect(r.status.state).toBe("success");
  });

  it("바깥 파일을 가리킨 지적들은 다 실리면 한 번에 검증한다", async () => {
    const SRC2 = "packages/api/src/lib/auth.ts";
    const diffOf = (f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+x\n`;
    const gh = fakeGitHub({ diff: diffOf(SRC) + diffOf(SRC2) });
    const repo = fakeRepo({ [SHA1]: { [SRC]: "a\nx\n", [SRC2]: "a\nx\n", [OUT]: "a\noutMarker\n" } });
    const gemini = fakeGemini({
      review: [
        {
          summary: "s",
          findings: [
            { ...HIGH, file: SRC, line: 2, description: `${OUT}에서 집계가 깨진다` },
            { ...HIGH, file: SRC2, line: 2, description: `${OUT}의 권한 검사가 빠진다` },
          ],
          verdict: "REQUEST_CHANGES",
        },
      ],
      verify: [
        {
          checks: [
            { index: 0, verdict: "CONFIRMED", reason: "r" },
            { index: 1, verdict: "CONFIRMED", reason: "r" },
          ],
        },
      ],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "issue_comment", REVIEW_COMMAND: "review" });

    const verifies = gemini.prompts.filter((_, i) => gemini.calls[i] === "verify");
    expect(verifies).toHaveLength(1);
    expect(verifies[0]).toContain("outMarker");
  });
});

describe("#173 수렴 — 가능성 지적·test-gap 검증 묶음·라운드 상한", () => {
  const node = (body) => ({
    id: `T${Math.random()}`,
    isResolved: false,
    path: "a.ts",
    line: 3,
    comments: { nodes: [{ databaseId: 1, body, author: { login: "github-actions" } }] },
  });
  const GAP = {
    ...HIGH,
    severity: "medium",
    category: "test-gap",
    description: "바뀐 한도 경계를 지키는 테스트가 없다",
  };

  it("PLAUSIBLE MEDIUM만 열려 있으면 status success — 확인된 지적만 막는다", () => {
    const t = (severity, verifiedAs) => ({ severity, verifiedAs, closed: false });
    expect(computeStatus([t("medium", "PLAUSIBLE")]).state).toBe("success");
    expect(computeStatus([t("medium", "PLAUSIBLE")]).description).toBe("열린 지적 1건 (차단 수준 아님)");
    expect(computeStatus([t("high", "PLAUSIBLE")]).state).toBe("success");
    expect(computeStatus([t("medium", "PLAUSIBLE"), t("medium", "CONFIRMED")]).state).toBe("failure");
    // 검증을 거치지 않은 지적(판정 없음)은 그대로 막는다 — 침묵은 반박이 아니다
    expect(computeStatus([t("medium", null)]).state).toBe("failure");
    // 스레드로 못 올린 가능성 지적도 "등록 실패" 머리를 달지 않는다
    const ok = { state: "success", description: "열린 지적 없음" };
    expect(lostStatus(ok, [{ severity: "high", verifiedAs: "PLAUSIBLE" }])).toEqual(ok);
  });

  it("스레드 첫 줄의 검증 배지와 꼬리표의 라운드를 읽는다 — 하향해도 라운드는 남는다", () => {
    const body = renderFinding({ ...GAP, verifiedAs: "PLAUSIBLE", verifiedWhy: "테스트를 못 봄", round: 4 });
    expect(body).toContain("sev=medium round=4");
    const [t] = botThreads([node(body)]);
    expect(t).toMatchObject({ verifiedAs: "PLAUSIBLE", round: 4, severity: "medium", category: "test-gap" });
    expect(botThreads([node(renderFinding({ ...HIGH, verifiedAs: "CONFIRMED" }))])[0]).toMatchObject({
      verifiedAs: "CONFIRMED",
      round: null, // 라운드 표식 도입 전 지적
    });
    // 설명이 배지 문구로 끝나도 첫 줄만 본다
    const quoted = renderFinding({ ...HIGH, description: "판정 예: · 🤔 가능성" });
    expect(botThreads([node(quoted)])[0].verifiedAs).toBe(null);
    const down = regradeFindingBody(body, "low");
    expect(botThreads([node(down)])[0]).toMatchObject({ severity: "low", round: 4, verifiedAs: "PLAUSIBLE" });
    // 지문 집계는 라운드가 붙은 표식도 읽는다
    expect([...bodyFingerprints([body])]).toEqual([fingerprint(GAP)]);
  });

  it("라운드 상한 뒤에 올라온 지적은 HIGH 이상만 막고, 그 전 지적과 라운드 모르는 지적은 failOn대로 막는다", () => {
    const t = (severity, round) => ({ severity, round, closed: false });
    expect(isBlocking(t("medium", 3))).toBe(true);
    expect(isBlocking(t("medium", 4))).toBe(false);
    expect(isBlocking(t("high", 4))).toBe(true);
    expect(isBlocking(t("critical", 9))).toBe(true);
    expect(isBlocking(t("medium", null))).toBe(true);
    expect(isBlocking(t("medium", 4), "medium", { strictRounds: 5 })).toBe(true);
    expect(isBlocking(t("high", 4), "critical")).toBe(false); // failOn이 더 엄격하면 그쪽
    expect(isBlocking(t("high", 1), "none")).toBe(false);
    expect(computeStatus([t("medium", 4), t("low", 1)]).state).toBe("success");
    expect(computeStatus([t("medium", 4), t("medium", 2)]).state).toBe("failure");
    expect(parseStrictRounds(undefined)).toBe(3);
    expect(parseStrictRounds("")).toBe(3);
    expect(parseStrictRounds("5")).toBe(5);
    expect(parseStrictRounds("0")).toBe(3);
    expect(parseStrictRounds("2.5")).toBe(3);
  });

  it("검증이 가능성으로 남긴 MEDIUM 지적은 스레드로 남지만 status를 막지 않는다(재계산도 같다)", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [GAP], verdict: "COMMENT" }],
      verify: [{ checks: [{ index: 0, verdict: "PLAUSIBLE", reason: "테스트 파일이 없어 단정 못 함" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    expect(r.status.state).toBe("success");
    expect(gh.threads).toHaveLength(1);
    expect(gh.threads[0].comments[0].body).toContain("🤔 가능성");
    expect(gh.reviews.at(-1).body).toContain("✅ 수렴");
    const again = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
    });
    expect(again.status.state).toBe("success");
  });

  it("리뷰 프롬프트는 test-gap을 기본 low로, 핵심 불변식의 테스트가 없을 때만 medium으로 둔다", async () => {
    const gh = fakeGitHub();
    const gemini = fakeGemini({ review: [{ summary: "s", findings: [], verdict: "APPROVE" }] });
    await harness({ gh, gemini, repo: fakeRepo({ [SHA1]: {} }) }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "opened",
    });
    expect(gemini.prompts[0]).toContain("test-gap은 **기본 low**");
    expect(gemini.prompts[0]).toContain("인쇄 결과");
    expect(gemini.prompts[0]).not.toContain(
      "medium(특정 조건의 오동작·계약 위반 가능성·**바뀐 동작을 지키는",
    );
  });

  it("test-gap 지적은 PR이 바꾼 테스트 파일과 함께 검증하고, 테스트가 있으면 검증이 지적을 버린다", async () => {
    const SRC = "packages/api/src/lib/limit.ts";
    const TEST = "packages/api/test/limit.test.ts";
    const E2E = "e2e/limit.spec.ts";
    const diffOf = (f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+x\n`;
    const gh = fakeGitHub({ diff: diffOf(SRC) + diffOf(TEST) + diffOf(E2E) });
    const repo = fakeRepo({
      [SHA1]: { [SRC]: "a\nx\n", [TEST]: 'a\nit("guardsLimitEdge")\n', [E2E]: 'a\ntest("e2eLimit")\n' },
    });
    const gap = { ...GAP, file: SRC, line: 2 };
    const bug = {
      ...HIGH,
      file: SRC,
      line: 2,
      category: "correctness",
      description: "한도를 넘겨도 통과한다",
    };
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [gap, bug], verdict: "REQUEST_CHANGES" }],
      verify: [
        { checks: [{ index: 0, verdict: "CONFIRMED", reason: "2행" }] },
        { checks: [{ index: 0, verdict: "REFUTED", reason: "limit.test.ts 2행이 경계를 지킨다" }] },
      ],
    });
    const r = await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    const verifies = gemini.prompts.filter((_, i) => gemini.calls[i] === "verify");
    expect(verifies).toHaveLength(2);
    const [plain, withTests] = verifies;
    // 일반 지적의 묶음에는 테스트를 싣지 않는다 — test-gap만 테스트가 근거다
    expect(plain).toContain("한도를 넘겨도 통과한다");
    expect(plain).not.toContain("guardsLimitEdge");
    expect(withTests).toContain(GAP.description);
    expect(withTests).toContain("guardsLimitEdge");
    expect(withTests).toContain("e2eLimit");
    expect(withTests).toContain(`### ${SRC}`);
    // 테스트가 있다고 판정된 test-gap은 버려지고, 확인된 결함만 스레드로 남는다
    expect(gh.threads.map((t) => t.comments[0].body.match(/_(.+?)_/)[1])).toEqual(["correctness"]);
    expect(r.status.state).toBe("failure");
  });

  it.each([
    [{}, "success"], // 기본 상한 3 — 4라운드의 MEDIUM은 막지 않는다
    [{ AI_REVIEW_STRICT_ROUNDS: "5" }, "failure"],
  ])("라운드 3회 뒤 새 MEDIUM 지적의 status는 상한 설정 %j에서 %s", async (env, state) => {
    const gh = fakeGitHub();
    for (let i = 0; i < 3; i++) gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [{ ...HIGH, severity: "medium" }], verdict: "COMMENT" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo, env }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "review",
    });

    expect(r.status.state).toBe(state);
    expect(gh.threads[0].comments[0].body).toContain("sev=medium round=4");
    // 재계산(/gemini status)도 스레드의 라운드로 같은 판정을 낸다
    const again = await harness({ gh, gemini, repo, env }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "status",
    });
    expect(again.status.state).toBe(state);
  });

  it("라운드 상한 뒤라도 HIGH 지적은 막는다", async () => {
    const gh = fakeGitHub();
    for (let i = 0; i < 3; i++) gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [HIGH], verdict: "REQUEST_CHANGES" }],
      verify: [{ checks: [{ index: 0, verdict: "CONFIRMED", reason: "11행" }] }],
    });
    const repo = fakeRepo({ [SHA1]: { [HIGH.file]: "a\nb\n" } });
    const r = await harness({ gh, gemini, repo }).go({
      EVENT_NAME: "issue_comment",
      REVIEW_COMMAND: "review",
    });
    expect(r.status.state).toBe("failure");
    expect(gh.threads[0].comments[0].body).toContain("sev=high round=4");
  });
});

describe("#210 라운드 1 지적 — 건너뛴 라운드는 상한을 소진하지 않음, test-gap·바깥 파일 검증 묶음 분리", () => {
  const bot = (body) => ({ body, user: { login: "github-actions[bot]" } });
  const GAP_LOW = { ...HIGH, severity: "low", category: "test-gap", description: "경계 테스트 없음" };

  it("소스 변경이 없어 건너뛴 라운드는 검토 커밋만 옮기고 라운드 수에는 세지 않는다", () => {
    const h = roundHistory([
      bot(REVIEWED_TAG(SHA1)),
      bot(`리뷰할 소스 변경이 없습니다\n${NOOP_ROUND_TAG}\n${REVIEWED_TAG(SHA2)}`),
      // 본문 중간에 인용된 표식은 건너뛴 라운드가 아니다
      bot(`요약: ${NOOP_ROUND_TAG} 같은 표식\n---\n${REVIEWED_TAG(SHA1)}`),
    ]);
    expect(h).toEqual({ lastReviewedSha: SHA1, rounds: 2 });
  });

  it("lockfile만 바뀐 push는 건너뛴 라운드 표식을 남기고, 그 뒤 새 MEDIUM의 라운드를 올리지 않는다", async () => {
    const gh = fakeGitHub({ headSha: SHA2 });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const lock =
      'diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-{}\n+{"a":1}\n';
    const repo = fakeRepo({
      [SHA1]: { [HIGH.file]: "a\nb\n" },
      [SHA2]: { [HIGH.file]: "a\nb\n" },
      delta: lock,
    });
    const r = await harness({ gh, gemini: fakeGemini({}), repo }).go({
      EVENT_NAME: "pull_request",
      EVENT_ACTION: "synchronize",
    });
    expect(r.status.state).toBe("success");
    const body = gh.reviews.at(-1).body;
    expect(body).toContain(NOOP_ROUND_TAG);
    expect(body.trimEnd().endsWith(REVIEWED_TAG(SHA2))).toBe(true);
    expect(roundHistory(gh.reviews.map((x) => ({ user: { login: "github-actions[bot]" }, ...x })))).toEqual({
      lastReviewedSha: SHA2,
      rounds: 1,
    });
  });

  it("바깥 파일을 가리킨 일반 지적의 검증 묶음에는 test-gap용 테스트를 싣지 않는다", async () => {
    const SRC = "packages/api/src/lib/limit.ts";
    const OUT = "packages/api/src/routes/beans.ts";
    const TEST = "packages/api/test/limit.test.ts";
    const diffOf = (f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+x\n`;
    const gh = fakeGitHub({ diff: diffOf(SRC) + diffOf(TEST) });
    const repo = fakeRepo({
      [SHA1]: { [SRC]: "a\nx\n", [OUT]: "a\noutMarker\n", [TEST]: 'a\nit("guardsLimitEdge")\n' },
    });
    const gap = {
      ...HIGH,
      file: SRC,
      line: 2,
      severity: "low",
      category: "test-gap",
      description: "경계 테스트 없음",
    };
    const ref = {
      ...HIGH,
      file: SRC,
      line: 2,
      category: "correctness",
      description: `${OUT}에서 한도가 깨진다`,
    };
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [gap, ref], verdict: "REQUEST_CHANGES" }],
      verify: [
        { checks: [{ index: 0, verdict: "REFUTED", reason: "limit.test.ts 2행" }] },
        { checks: [{ index: 0, verdict: "CONFIRMED", reason: "beans.ts 2행" }] },
      ],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "opened" });

    const verifies = gemini.prompts.filter((_, i) => gemini.calls[i] === "verify");
    expect(verifies).toHaveLength(2);
    const gapPrompt = verifies.find((v) => v.includes("경계 테스트 없음"));
    const refPrompt = verifies.find((v) => v.includes("에서 한도가 깨진다"));
    expect(gapPrompt).toContain("guardsLimitEdge");
    expect(gapPrompt).not.toContain("에서 한도가 깨진다");
    expect(refPrompt).toContain("outMarker");
    expect(refPrompt).not.toContain("guardsLimitEdge");
  });

  it("test-gap 검증은 이번 push에 바뀐 테스트를 앞 라운드에 바뀐 큰 테스트보다 먼저 싣는다", async () => {
    const SRC = "packages/api/src/lib/limit.ts";
    // 이름순으로도 앞에 오는 옛 테스트 — 정렬이 없으면 이것이 한도를 먼저 채운다
    const OLD = "packages/api/test/a-old.test.ts";
    const NEW = "packages/api/test/z-new.test.ts";
    const diffOf = (f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n@@ -1 +1,2 @@\n a\n+x\n`;
    const gh = fakeGitHub({ headSha: SHA2, diff: diffOf(OLD) + diffOf(SRC) + diffOf(NEW) });
    gh.reviews.push({ body: REVIEWED_TAG(SHA1) });
    const repo = fakeRepo({
      [SHA1]: {},
      [SHA2]: {
        [SRC]: "a\nx\n",
        [OLD]: `a\noldMarker\n${"o".repeat(200_000)}`,
        [NEW]: `a\nnewMarker\n${"n".repeat(200_000)}`,
      },
      delta: diffOf(SRC) + diffOf(NEW),
    });
    const gemini = fakeGemini({
      review: [{ summary: "s", findings: [{ ...GAP_LOW, file: SRC, line: 2 }], verdict: "COMMENT" }],
      verify: [{ checks: [{ index: 0, verdict: "REFUTED", reason: "z-new.test.ts 2행" }] }],
    });
    await harness({ gh, gemini, repo }).go({ EVENT_NAME: "pull_request", EVENT_ACTION: "synchronize" });

    const verifies = gemini.prompts.filter((_, i) => gemini.calls[i] === "verify");
    expect(verifies).toHaveLength(1);
    expect(verifies[0]).toContain("newMarker");
    expect(verifies[0]).not.toContain("oldMarker"); // 둘 다는 한도에 못 싣는다
  });

  it("status 설명은 차단 지적 수를 가능성 제외 기준으로 적는다", () => {
    const s = computeStatus([
      { severity: "medium", verifiedAs: "CONFIRMED", closed: false },
      { severity: "medium", verifiedAs: "PLAUSIBLE", closed: false },
    ]);
    expect(s.description).toMatch(/^열린 지적 2건 — 차단 1건\(MEDIUM 이상·가능성 제외\)/);
  });
});
