// AI 리뷰 루프 테스트 — 순수 로직(ai-review-lib.mjs)과, 가짜 GitHub·Gemini·git으로 돌리는 라운드 전체.
//
// 라운드 시나리오는 실제 루프 순서를 따른다: PR 열림(전체 리뷰) → 고친 push(재확인·해결·증분 리뷰)
// → 틀린 지적 resolve(status만 재계산). 가짜 GitHub는 올라온 리뷰 코멘트를 스레드로 쌓아, 다음
// 라운드가 실제처럼 그 스레드를 읽고 이어 가게 한다.

import { describe, expect, it } from "vitest";
import { run } from "./ai-review.mjs";
import {
  botThreads,
  computeStatus,
  decideMode,
  diffFiles,
  diffLineMap,
  FINDING_TAG,
  fingerprint,
  isNearDuplicate,
  packDiff,
  placeFindings,
  REVIEWED_TAG,
  rankModels,
  renderFinding,
  roundHistory,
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
    expect(decideMode({ eventName: "issue_comment", lastReviewedSha: SHA1, headSha: SHA2 })).toBe("full");
    expect(decideMode({ eventName: "pull_request_review_thread", headSha: SHA2 })).toBe("status");
  });

  it("가장 최근 라운드의 검토 커밋을 찾고, 표식 없는 옛 리뷰는 라운드로 세지 않는다", () => {
    const h = roundHistory([{ body: "옛 리뷰" }, { body: REVIEWED_TAG(SHA1) }, { body: REVIEWED_TAG(SHA2) }]);
    expect(h).toEqual({ lastReviewedSha: SHA2, rounds: 2 });
  });
});

describe("열린 지적과 status", () => {
  const node = (body, extra = {}) => ({
    id: `T${Math.random()}`,
    isResolved: false,
    path: "a.ts",
    line: 3,
    comments: { nodes: [{ databaseId: 1, body }] },
    ...extra,
  });

  it("봇 스레드만 고르고, 심각도는 표식 → 배지 순으로 읽는다(표식 도입 전 코멘트 호환)", () => {
    const sig = "abcdef012345";
    const threads = botThreads([
      node(`**🟠 HIGH** · _security_\n본문\n${FINDING_TAG(sig, "high")}`),
      node(`**🔴 CRITICAL** · _correctness_\n옛 코멘트\n<!-- ai-finding:${sig} -->`),
      node("사람이 단 코멘트"),
    ]);
    expect(threads).toHaveLength(2);
    expect(threads[0]).toMatchObject({ sig, severity: "high", category: "security", closed: false });
    expect(threads[1].severity).toBe("critical");
  });

  it("resolve됐거나 봇의 해결 답글이 있으면 닫힌 것으로 센다", () => {
    const tag = FINDING_TAG("abcdef012345", "high");
    const [a, b] = botThreads([
      node(tag, { isResolved: true }),
      node(tag, {
        comments: {
          nodes: [
            { databaseId: 1, body: tag },
            { databaseId: 2, body: `ok <!-- ai-fixed:${SHA2} -->` },
          ],
        },
      }),
    ]);
    expect(a.closed).toBe(true);
    expect(b.closed).toBe(true);
  });

  it("failOn 이상이 열려 있을 때만 failure — 낮은 등급은 남아도 수렴으로 본다", () => {
    const t = (severity, closed = false) => ({ severity, closed });
    expect(computeStatus([t("high")]).state).toBe("failure");
    expect(computeStatus([t("high", true), t("medium")]).state).toBe("success");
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
function fakeGitHub({ headSha = SHA1 } = {}) {
  const gh = {
    headSha,
    reviews: [],
    threads: [], // { id, isResolved, path, line, comments: [{databaseId, body}] }
    statuses: [],
    calls: [],
    failResolve: false,
    nextId: 100,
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
      const nodes = gh.threads.map((t) => ({ ...t, comments: { nodes: t.comments } }));
      return json({
        data: {
          repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes } } },
        },
      });
    }
    if (path === "/pulls/7" && method === "GET") {
      if (init.headers?.Accept?.includes("diff")) return json(PR_DIFF);
      return json({ title: "fix: 인증", body: "설명", head: { sha: gh.headSha } });
    }
    if (path.startsWith("/pulls/7/reviews") && method === "GET") return json(gh.reviews);
    if (path === "/pulls/7/reviews" && method === "POST") {
      gh.reviews.push({ body: body.body, commit_id: body.commit_id });
      for (const c of body.comments || []) {
        gh.threads.push({
          id: `T${gh.nextId}`,
          isResolved: false,
          path: c.path,
          line: c.line,
          comments: [{ databaseId: gh.nextId++, body: c.body }],
        });
      }
      return json({ id: 1 });
    }
    if (path === "/pulls/7/comments" && method === "POST") {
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
      gh.threads
        .find((t) => t.comments[0].databaseId === Number(reply[1]))
        .comments.push({ databaseId: gh.nextId++, body: body.body });
      return json({ id: 3 }, 201);
    }
    const st = path.match(/^\/statuses\/(\w+)$/);
    if (st) {
      gh.statuses.push({ sha: st[1], ...body });
      return json({}, 201);
    }
    if (path.includes("/reactions")) return json({}, 201);
    throw new Error(`unexpected ${method} ${url}`);
  };
  return gh;
}

/** 가짜 Gemini — 프롬프트 종류(리뷰·검증·재확인)에 따라 미리 정한 답을 준다 */
function fakeGemini(script) {
  const g = { calls: [], prompts: [] };
  g.handle = async (url, init) => {
    if (url.endsWith("/models")) {
      return {
        ok: true,
        json: async () => ({
          models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }],
        }),
      };
    }
    const text = JSON.parse(init.body).contents[0].parts[0].text;
    const kind = text.includes("재확인자") ? "recheck" : text.includes("검증자") ? "verify" : "review";
    g.calls.push(kind);
    g.prompts.push(text);
    const answer = script[kind]?.shift();
    if (answer === undefined) throw new Error(`no scripted ${kind}`);
    if (typeof answer === "number") return { ok: false, status: answer, text: async () => "{}" };
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }),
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

function harness({ gh, gemini, repo, env = {} }) {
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
        sleep: async () => {},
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
    expect(gh.statuses.at(-1)).toMatchObject({ sha: SHA2, state: "success" });
  });

  it("틀린 지적을 사람이 resolve하면 모델 없이 status만 다시 센다", async () => {
    const gh = fakeGitHub();
    gh.threads.push({
      id: "T1",
      isResolved: true,
      path: "a.ts",
      line: 1,
      comments: [{ databaseId: 1, body: renderFinding(HIGH) }],
    });
    const gemini = fakeGemini({});
    const r = await harness({ gh, gemini, repo: fakeRepo({}) }).go({
      EVENT_NAME: "pull_request_review_thread",
      EVENT_ACTION: "resolved",
      GEMINI_API_KEY: "",
    });
    expect(r.status.state).toBe("success");
    expect(gemini.calls).toEqual([]);
    expect(gh.statuses).toEqual([expect.objectContaining({ state: "success", sha: SHA1 })]);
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
