#!/usr/bin/env node
// GitHub Actions에서 PR 리뷰 루프의 한 라운드를 돌리는 스크립트 (Gemini 무료 티어, 운영비 0원).
//
// 라운드 하나:
//  1. 열린 지적을 읽는다 — 봇이 올린 리뷰 스레드가 곧 루프의 상태다(별도 저장소 없음).
//  2. push로 불렸으면 **재확인**: 바뀐 파일에 걸린 열린 지적을 지금 코드와 대조해, 고쳐진 것은
//     답글을 달고 스레드를 resolve한다.
//  3. **리뷰**: 처음엔 PR 전체, push 뒤엔 직전 라운드 이후의 증분만 본다. 열린 지적은 다시 적지 않는다.
//  4. **검증**: 새 지적을 파일 전문과 대조해 성립하지 않는 것을 버린다(1차는 재현율, 여기서 정밀도).
//  5. 새 지적을 줄·파일 스레드로 올리고, 커밋 status `AI Review`로 수렴 여부를 알린다.
//
// status가 루프의 손잡이다. 열린 지적 중 AI_REVIEW_FAIL_ON(기본 high) 이상이 있으면 failure —
// 고치고 push하면 다음 라운드가 닫고, 틀린 지적이면 스레드를 resolve하면 status가 다시 계산된다.
// 순수 로직은 ai-review-lib.mjs에 있고 ai-review.test.mjs가 라운드 전체를 가짜 GitHub로 돌려 본다.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  applyVerification,
  bodyFingerprints,
  botThreads,
  callSiteBlock,
  changedSymbols,
  computeStatus,
  decideMode,
  diffFiles,
  diffLineMap,
  errorLine,
  FALLBACK_MODELS,
  fingerprint,
  fixedFromRecheck,
  isNearDuplicate,
  isNoiseFile,
  numbered,
  packDiff,
  placeFindings,
  RECHECK_SCHEMA,
  REVIEW_SCHEMA,
  rankModels,
  recheckPrompt,
  renderBody,
  renderFinding,
  renderFixedReply,
  retryDelayMs,
  reviewPrompt,
  roundHistory,
  STATUS_CONTEXT,
  VERIFY_SCHEMA,
  verifyPrompt,
} from "./ai-review-lib.mjs";

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const UA = "bean-hoarder-ai-reviewer";

// 한도들 — 무료 티어 토큰 한도와 리뷰 깊이 사이의 타협
const MAX_DIFF_CHARS = 250_000; // 이 저장소의 역대 최대 PR이 통째로 들어간다(≈7만 토큰)
const MAX_FILE_CONTEXT_CHARS = 120_000; // 검증·재확인·증분 리뷰에 싣는 파일 전문
const MAX_CALLSITE_CHARS = 12_000;

/**
 * 후보 순위별 시도 횟수 — **앞자리일수록 오래 붙잡는다.** 503은 "지금 붐빈다"는 뜻이지 "못 쓴다"가
 * 아니다. 한 번만 묻고 내려가던 시절엔 늘 한두 세대 아래가 리뷰를 썼다. 리뷰는 늦어도 되지만 얕으면
 * 안 되고, 공개 저장소라 러너 시간은 무료다. push가 이어지면 concurrency가 앞 라운드를 취소하므로
 * 기다리는 동안 낡은 커밋을 붙잡고 있지도 않는다.
 */
const ATTEMPTS_BY_RANK = [6, 4, 2, 1];
const RETRY_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 90_000];
/** 구글이 알려 준 대기가 이보다 길면 기다리지 않는다 — 하루 한도는 기다려도 안 풀린다 */
const MAX_HINTED_WAIT_MS = 120_000;

/**
 * 사고 예산 — 필드 이름이 세대마다 달라 **떠보고 거절(400)당하면 한 단계 내린다.** 둘 다
 * generationConfig.thinkingConfig 안에 들어가야 한다. 예전엔 thinkingLevel을 generationConfig 바로
 * 밑에 둬서 늘 400이었고, 그래서 "thinkingLevel은 거절된다"고 잘못 기록됐다.
 * 예산은 리뷰가 diff 수만 토큰을 읽는 만큼 넉넉히 준다(8K로는 큰 PR에서 훑고 끝났다).
 */
const THINKING_VARIANTS = [
  { thinkingConfig: { thinkingBudget: 24_576 } },
  { thinkingConfig: { thinkingLevel: "high" } },
  {},
];

/** 실제 git — PR 트리를 체크아웃하지 않고 객체만 가져와 읽는다 */
export const gitRepo = {
  fetch(ref) {
    try {
      execFileSync("git", ["fetch", "--depth=1", "--no-tags", "origin", ref], {
        stdio: ["ignore", "ignore", "pipe"],
      });
      return execFileSync("git", ["rev-parse", "FETCH_HEAD"], { encoding: "utf8" }).trim();
    } catch (_e) {
      return null;
    }
  },
  show(sha, path) {
    try {
      return execFileSync("git", ["show", `${sha}:${path}`], {
        encoding: "utf8",
        maxBuffer: 8 << 20,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch (_e) {
      return ""; // 삭제된 파일을 가리키는 지적도 있다
    }
  },
  diff(a, b, paths) {
    try {
      return execFileSync("git", ["diff", "--no-color", a, b, "--", ...paths], {
        encoding: "utf8",
        maxBuffer: 32 << 20,
      });
    } catch (_e) {
      return null;
    }
  },
  grep(sym, sha) {
    try {
      return execFileSync(
        "git",
        [
          "grep",
          "-n",
          "-w",
          "-F",
          "--no-color",
          sym,
          sha,
          "--",
          "*.ts",
          "*.tsx",
          "*.js",
          "*.mjs",
          "*.jsx",
          "*.css",
          "*.html",
          "*.json",
          "*.sql",
          "*.md",
        ],
        { encoding: "utf8", maxBuffer: 8 << 20 },
      )
        .split("\n")
        .filter(Boolean)
        .map((h) => h.slice(sha.length + 1));
    } catch (_e) {
      return []; // 찾은 게 없으면 종료 코드 1 — 실패가 아니다
    }
  },
};

/**
 * 라운드 하나. 모든 바깥 세계(env·fetch·git·시계)를 인자로 받는다 — 테스트가 가짜를 끼운다.
 * 실패해도 던지지 않고 커밋 status를 error로 남긴다: 리뷰가 멈췄다는 사실이 조용히 묻히면 안 된다.
 */
export async function run({ env, fetch, repo, sleep, log = console.log, warn = console.warn, rules, now }) {
  const token = env.GITHUB_TOKEN;
  const repoName = env.GITHUB_REPOSITORY;
  const prNumber = Number(env.PR_NUMBER);
  if (!token || !repoName || !prNumber)
    throw new Error("GITHUB_TOKEN·GITHUB_REPOSITORY·PR_NUMBER가 필요합니다.");
  const [owner, name] = repoName.split("/");
  const api = `https://api.github.com/repos/${repoName}`;
  const failOn = (env.AI_REVIEW_FAIL_ON || "high").toLowerCase();
  const runUrl = env.GITHUB_RUN_ID
    ? `${env.GITHUB_SERVER_URL || "https://github.com"}/${repoName}/actions/runs/${env.GITHUB_RUN_ID}`
    : undefined;

  const gh = async (path, init = {}) => {
    const res = await fetch(path.startsWith("http") ? path : `${api}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": UA,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
    return res;
  };
  const ghJson = async (path, init) => {
    const res = await gh(path, init);
    if (!res.ok)
      throw new Error(`GitHub ${init?.method || "GET"} ${path} 실패: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const graphql = async (query, variables) => {
    const res = await gh("https://api.github.com/graphql", {
      method: "POST",
      body: JSON.stringify({ query, variables }),
    });
    const data = res.ok ? await res.json() : null;
    if (!res.ok || data?.errors) {
      throw new Error(`GraphQL 실패: ${res.status} ${JSON.stringify(data?.errors || (await res.text?.()))}`);
    }
    return data.data;
  };

  let headSha = null;
  const setStatus = async (state, description) => {
    if (!headSha) return;
    const res = await gh(`/statuses/${headSha}`, {
      method: "POST",
      body: JSON.stringify({
        state,
        context: STATUS_CONTEXT,
        description: description.slice(0, 140),
        ...(runUrl ? { target_url: runUrl } : {}),
      }),
    });
    if (!res.ok) warn(`⚠️ status 등록 실패(${res.status}) — 워크플로에 statuses: write가 있는지 확인`);
  };

  /** 봇 지적 스레드 전부 — 100개씩 끝까지 */
  const loadThreads = async () => {
    const nodes = [];
    let cursor = null;
    for (let page = 0; page < 10; page++) {
      const d = await graphql(
        `query($owner:String!,$name:String!,$number:Int!,$cursor:String){
          repository(owner:$owner,name:$name){ pullRequest(number:$number){
            reviewThreads(first:100, after:$cursor){
              pageInfo{ hasNextPage endCursor }
              nodes{ id isResolved path line originalLine
                comments(first:50){ nodes{ databaseId body } } }
            } } } }`,
        { owner, name, number: prNumber, cursor },
      );
      const rt = d.repository.pullRequest.reviewThreads;
      nodes.push(...rt.nodes);
      if (!rt.pageInfo.hasNextPage) break;
      cursor = rt.pageInfo.endCursor;
    }
    return botThreads(nodes);
  };

  try {
    const pr = await ghJson(`/pulls/${prNumber}`);
    headSha = pr.head.sha;
    const reviews = await ghJson(`/pulls/${prNumber}/reviews?per_page=100`);
    const { lastReviewedSha, rounds } = roundHistory(reviews);
    const mode = decideMode({
      eventName: env.EVENT_NAME,
      action: env.EVENT_ACTION,
      lastReviewedSha,
      headSha,
    });
    log(
      `🔁 PR #${prNumber} 라운드 ${rounds + 1} — 모드: ${mode} (직전 검토 ${lastReviewedSha?.slice(0, 7) || "없음"} → head ${headSha.slice(0, 7)})`,
    );

    // ── status 모드: 모델 없이 다시 센다 ─────────────────────────
    if (mode === "status") {
      const status = computeStatus(await loadThreads(), failOn);
      await setStatus(status.state, status.description);
      log(`📍 status ${status.state}: ${status.description}`);
      return { mode, status };
    }

    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      log("ℹ️ GEMINI_API_KEY가 없어 리뷰를 건너뜁니다.");
      return { mode: "skipped" };
    }
    await setStatus("pending", `라운드 ${rounds + 1} 리뷰 중 (${mode === "incremental" ? "증분" : "전체"})`);

    if (env.TRIGGER_COMMENT_ID) {
      const r = await gh(`/issues/comments/${env.TRIGGER_COMMENT_ID}/reactions`, {
        method: "POST",
        body: JSON.stringify({ content: "eyes" }),
      });
      if (!r.ok) warn(`⚠️ 👀 반응 실패(${r.status}) — 리뷰는 계속합니다.`);
    }

    // ── 입력 수집 ─────────────────────────────────────────────
    // PR diff는 모드와 무관하게 받는다 — 인라인 코멘트가 붙을 수 있는 줄은 PR diff가 정한다.
    const diffRes = await gh(`/pulls/${prNumber}`, { headers: { Accept: "application/vnd.github.v3.diff" } });
    if (!diffRes.ok) throw new Error(`PR diff 조회 실패: ${diffRes.status}`);
    const prDiff = await diffRes.text();
    const prFiles = diffFiles(prDiff);
    const lineMap = diffLineMap(prDiff);

    // 파일은 head 커밋에서 읽는다. merge ref에서 읽으면 base가 그 파일을 바꾼 경우 줄 번호가
    // 인라인 코멘트의 좌표(head)와 어긋난다.
    // sha로 못 받으면 PR ref로 — 그 사이 push가 와서 다른 커밋이 오면 쓰지 않는다(줄 좌표가 어긋난다)
    const tree = repo.fetch(headSha) || repo.fetch(`refs/pull/${prNumber}/head`) === headSha ? headSha : null;
    if (!tree) warn("⚠️ head 커밋을 가져오지 못해 파일 전문·호출부 없이 진행합니다.");

    let effectiveMode = mode;
    let reviewDiff = prDiff;
    let range = "";
    if (mode === "incremental") {
      const prev = tree && repo.fetch(lastReviewedSha);
      const delta = prev ? repo.diff(lastReviewedSha, headSha, [...prFiles]) : null;
      if (delta == null) {
        warn("⚠️ 직전 검토 커밋을 가져오지 못해(force-push?) 전체 리뷰로 바꿉니다.");
        effectiveMode = "full";
      } else {
        reviewDiff = delta;
        range = `${lastReviewedSha.slice(0, 7)}..${headSha.slice(0, 7)}`;
      }
    }
    const deltaFiles = diffFiles(reviewDiff);
    const packed = packDiff(reviewDiff, MAX_DIFF_CHARS);
    log(
      `📏 ${effectiveMode === "incremental" ? `증분 ${range}` : "전체"} diff ${packed.text.length}자 · 파일 ${deltaFiles.size}개${packed.skipped.length ? ` (제외 ${packed.skipped.length})` : ""}`,
    );

    /** 파일 전문 묶음 — 한도 안에서 앞에서부터 */
    const fileBodies = (paths) => {
      if (!tree) return "";
      const blocks = [];
      let used = 0;
      for (const p of paths) {
        if (isNoiseFile(p)) continue;
        const text = repo.show(tree, p);
        const block = text
          ? `### ${p}\n\`\`\`\n${numbered(text)}\n\`\`\``
          : `### ${p}\n(이 커밋에 없음 — 삭제·이동됨)`;
        // 넘치는 파일만 건너뛴다 — break하면 앞의 큰 파일 하나가 뒤의 작은 파일까지 막는다
        if (used + block.length > MAX_FILE_CONTEXT_CHARS) continue;
        blocks.push(block);
        used += block.length;
      }
      return blocks.join("\n\n");
    };

    // ── 모델 ──────────────────────────────────────────────────
    let ranked = [];
    try {
      const listRes = await fetch(`${GEMINI}/models`, {
        headers: { "x-goog-api-key": apiKey, "User-Agent": UA },
      });
      if (listRes.ok) {
        const available = ((await listRes.json()).models || [])
          .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
          .map((m) => m.name.replace(/^models\//, ""));
        ranked = rankModels(available);
        log(`📋 리뷰용 모델 ${ranked.length}개: ${ranked.slice(0, 6).join(" > ")}`);
      } else warn(`⚠️ 모델 목록 조회 실패(${listRes.status}) — 고정 목록으로 진행`);
    } catch (e) {
      warn("⚠️ 모델 목록 조회 실패 — 고정 목록으로 진행:", e);
    }
    if (!ranked.length) ranked = FALLBACK_MODELS;
    let modelsToTry = [...new Set([env.GEMINI_MODEL, ...ranked].filter(Boolean))].slice(0, 6);
    const intendedModel = modelsToTry[0];

    let thinkingIdx = 0;
    /** Gemini 한 번 — 폴백·재시도·사고 예산 하향을 한곳에. 실패는 null(던지지 않는다). */
    const ask = async (text, schema, label, models = modelsToTry) => {
      let lastError = null;
      for (const [rank, model] of models.entries()) {
        const budget = ATTEMPTS_BY_RANK[Math.min(rank, ATTEMPTS_BY_RANK.length - 1)];
        let attempt = 0;
        for (;;) {
          attempt += 1;
          log(`🤖 ${label} — ${model}${attempt > 1 ? ` (${attempt}/${budget})` : ""}`);
          const res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              contents: [{ parts: [{ text }] }],
              generationConfig: {
                temperature: 0.2,
                responseMimeType: "application/json",
                responseSchema: schema,
                ...THINKING_VARIANTS[thinkingIdx],
              },
            }),
          });
          if (res.ok) {
            const data = await res.json();
            const out = data?.candidates?.[0]?.content?.parts?.find((p) => !p.thought && p.text)?.text || "";
            try {
              return { model, json: JSON.parse(out) };
            } catch (_e) {
              warn(`⚠️ ${model} 응답이 JSON이 아닙니다 — 다음 후보로`);
              lastError = "응답 파싱 실패";
              break;
            }
          }
          const errText = await res.text();
          lastError = `${res.status} ${errorLine(errText)}`;
          // 400이면 우리가 보낸 사고 예산 형식부터 의심한다 — 시도 횟수를 쓰지 않고 같은 모델로 다시
          if (res.status === 400 && thinkingIdx < THINKING_VARIANTS.length - 1) {
            thinkingIdx += 1;
            attempt -= 1;
            warn(`⚠️ 사고 예산 형식 거절(400) → ${JSON.stringify(THINKING_VARIANTS[thinkingIdx])}`);
            continue;
          }
          warn(`⚠️ ${model} 실패 ${lastError}`);
          const hinted = retryDelayMs(errText);
          const waitable =
            res.status >= 500 || (res.status === 429 && hinted != null && hinted <= MAX_HINTED_WAIT_MS);
          if (waitable && attempt < budget) {
            const wait = Math.max(
              RETRY_BACKOFF_MS[Math.min(attempt - 1, RETRY_BACKOFF_MS.length - 1)],
              hinted || 0,
            );
            log(`⏳ ${Math.round(wait / 1000)}초 뒤 ${model}에 다시 묻습니다`);
            await sleep(wait);
            continue;
          }
          break;
        }
      }
      return { model: null, json: null, error: lastError };
    };
    /** 방금 답한 모델을 앞으로 — 이어지는 호출이 같은 503 줄을 다시 서지 않게 */
    const preferAnswered = (model) => {
      if (model) modelsToTry = [model, ...modelsToTry.filter((m) => m !== model)];
    };

    // ── 재확인: 열린 지적이 고쳐졌는가 ──────────────────────────
    let threads = await loadThreads();
    const fixed = [];
    const targets = threads.filter((t) => !t.closed && (effectiveMode === "full" || deltaFiles.has(t.path)));
    // 첫 라운드에는 열린 지적이 없다. 그 뒤로는 push든 명령이든 고쳐진 것부터 닫고 시작한다.
    if (targets.length && tree && rounds > 0) {
      const res = await ask(
        recheckPrompt({
          targets,
          fileBodies: fileBodies([...new Set(targets.map((t) => t.path))]),
          range: range || headSha.slice(0, 7),
        }),
        RECHECK_SCHEMA,
        `재확인 ${targets.length}건`,
      );
      preferAnswered(res.model);
      for (const t of fixedFromRecheck(targets, res.json?.checks)) {
        const reply = await gh(`/pulls/${prNumber}/comments/${t.commentId}/replies`, {
          method: "POST",
          body: JSON.stringify({ body: renderFixedReply(headSha, t.reason) }),
        });
        if (!reply.ok) {
          warn(`⚠️ 해결 답글 실패(${reply.status}) — 스레드를 열어 둡니다: ${t.path}`);
          continue;
        }
        try {
          await graphql("mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ id } } }", {
            id: t.threadId,
          });
        } catch (e) {
          // 답글의 ai-fixed 표식으로 이미 닫힌 것으로 센다 — 루프는 멈추지 않는다
          warn(`⚠️ 스레드 resolve 실패(답글로 닫힘 처리): ${e.message}`);
        }
        t.closed = true;
        fixed.push(t);
      }
      log(`🔄 재확인 ${targets.length}건 — 해결 ${fixed.length}`);
    }

    // ── 리뷰 ──────────────────────────────────────────────────
    const open = threads.filter((t) => !t.closed);
    const symbols = changedSymbols(reviewDiff);
    let callSites = "";
    if (tree && symbols.length) {
      const blocks = [];
      for (const sym of symbols) {
        const block = callSiteBlock(sym, repo.grep(sym, tree), prFiles);
        if (!block) continue;
        if (blocks.join("\n\n").length + block.length > MAX_CALLSITE_CHARS) break;
        blocks.push(block);
      }
      callSites = blocks.join("\n\n");
    }

    let review = { summary: "", findings: [], verdict: "COMMENT" };
    let reviewModel = null;
    if (packed.text.trim()) {
      const res = await ask(
        reviewPrompt({
          rules,
          pr: { number: prNumber, title: pr.title, body: pr.body },
          mode: effectiveMode,
          diff: packed.text,
          skipped: packed.skipped,
          callSites,
          fileBodies: effectiveMode === "incremental" ? fileBodies([...deltaFiles]) : "",
          openFindings: open,
          range,
        }),
        REVIEW_SCHEMA,
        effectiveMode === "incremental" ? "증분 리뷰" : "전체 리뷰",
      );
      if (!res.json) throw new Error(`모든 Gemini 모델 호출 실패. 마지막 오류: ${res.error}`);
      review = res.json;
      reviewModel = res.model;
      preferAnswered(res.model);
    } else {
      log("ℹ️ 이 PR의 파일에 바뀐 내용이 없어(merge·rebase만?) 리뷰를 건너뜁니다.");
      review.summary = "직전 라운드 이후 이 PR의 파일에 바뀐 내용이 없습니다.";
    }

    let findings = Array.isArray(review.findings) ? review.findings : [];
    if (effectiveMode === "incremental") findings = findings.filter((f) => f.severity !== "nit");

    // ── 검증 ──────────────────────────────────────────────────
    let refutedCount = 0;
    if (findings.length && tree) {
      const cited = [...new Set(findings.map((f) => f.file).filter(Boolean))];
      const res = await ask(
        verifyPrompt({ rules, findings, fileBodies: fileBodies(cited) }),
        VERIFY_SCHEMA,
        "검증",
        modelsToTry.slice(0, 2), // 쿼터가 말랐으면 아래로 더 내려가 봐야 같은 답이다
      );
      if (res.json?.checks?.length) {
        const v = applyVerification(findings, res.json.checks);
        findings = v.kept;
        refutedCount = v.refuted;
        log(`🔬 검증 — 유지 ${findings.length} · 폐기 ${refutedCount}`);
      } else {
        log("🔬 검증 결과가 없어 1차 지적을 그대로 씁니다.");
      }
    }

    // ── 중복 제거·배치 ─────────────────────────────────────────
    const seen = new Set([...threads.map((t) => t.sig), ...bodyFingerprints(reviews.map((r) => r.body))]);
    const fresh = findings.filter((f) => !seen.has(fingerprint(f)) && !isNearDuplicate(f, open));
    const dupCount = findings.length - fresh.length;
    const placed = placeFindings(fresh, lineMap, prFiles);
    log(
      `🧾 새 지적 ${fresh.length} (줄 ${placed.inline.length} · 파일 ${placed.file.length} · 본문 ${placed.body.length}) · 중복 ${dupCount}`,
    );

    // status는 올리기 전에 미리 계산한다 — 본문에 적어야 하므로. 올린 뒤 스레드로 다시 센 값과 같다.
    const projected = computeStatus(
      [
        ...threads,
        ...[...placed.inline, ...placed.file].map((f) => ({ severity: f.severity, closed: false })),
      ],
      failOn,
    );
    const renderArgs = {
      review,
      mode: effectiveMode,
      round: rounds + 1,
      range,
      dupCount,
      refutedCount,
      fixed,
      status: projected,
      skippedFiles: packed.skipped,
      model: reviewModel || "—",
      degraded: reviewModel && reviewModel !== intendedModel,
      intendedModel,
      headSha,
      now,
    };

    // ── 등록 ──────────────────────────────────────────────────
    // event는 언제나 COMMENT — 봇의 APPROVE는 사람 리뷰를 대신하고, REQUEST_CHANGES는 병합을 막는다.
    // 수렴 여부는 리뷰 판정이 아니라 커밋 status로 말한다.
    const inlineComments = placed.inline.map((f) => ({
      path: f.file,
      line: Number(f.line),
      side: "RIGHT",
      body: renderFinding(f),
    }));
    let postRes = await gh(`/pulls/${prNumber}/reviews`, {
      method: "POST",
      body: JSON.stringify({
        commit_id: headSha,
        event: "COMMENT",
        body: renderBody({ ...renderArgs, placed }),
        comments: inlineComments,
      }),
    });
    if (!postRes.ok && inlineComments.length) {
      // 줄 하나가 틀리면 리뷰 전체가 422 — 줄 지적을 파일 스레드로 내려 다시 올린다
      warn(`⚠️ 인라인 거절(${postRes.status}) — 파일 스레드로 내립니다: ${await postRes.text()}`);
      placed.file.push(...placed.inline);
      placed.inline = [];
      postRes = await gh(`/pulls/${prNumber}/reviews`, {
        method: "POST",
        body: JSON.stringify({
          commit_id: headSha,
          event: "COMMENT",
          body: renderBody({ ...renderArgs, placed }),
        }),
      });
    }
    if (!postRes.ok) throw new Error(`리뷰 등록 실패: ${postRes.status} ${await postRes.text()}`);

    for (const f of placed.file) {
      const r = await gh(`/pulls/${prNumber}/comments`, {
        method: "POST",
        body: JSON.stringify({
          body: renderFinding(f),
          commit_id: headSha,
          path: f.file,
          subject_type: "file",
        }),
      });
      if (!r.ok) warn(`⚠️ 파일 스레드 실패(${r.status}) ${f.file}: ${await r.text()}`);
    }

    // 실제로 올라간 것으로 다시 센다 — 파일 스레드가 거절됐다면 그만큼 빠진다
    threads = await loadThreads();
    const status = computeStatus(threads, failOn);
    await setStatus(status.state, status.description);
    log(`✅ 라운드 ${rounds + 1} 완료 — status ${status.state}: ${status.description}`);
    return { mode: effectiveMode, status, fixed: fixed.length, posted: fresh.length };
  } catch (err) {
    const msg = (err?.message || String(err)).replace(/\r?\n/g, " ");
    // CI를 깨뜨리진 않되 침묵하지 않는다 — status error는 PR에 보이고, 에이전트에게도 신호가 된다
    await setStatus("error", `리뷰 실패 — /gemini review로 다시: ${msg}`).catch(() => {});
    log(`::warning title=AI PR Review 실패::${msg}`);
    return { mode: "error", error: msg };
  }
}

/** 프로젝트 규칙 — CLAUDE.md 원문. 체크아웃된 기본 브랜치 것이다: 심사받는 PR이 규칙을 바꿔 오면 안 된다. */
function projectRules() {
  try {
    return readFileSync("CLAUDE.md", "utf8");
  } catch (_e) {
    console.warn("⚠️ CLAUDE.md를 읽지 못해 최소 규칙으로 진행합니다.");
    return "- 404.html 생성 금지(인쇄된 QR이 죽음). 도메인 규칙은 packages/의 단일 소스. innerHTML은 escapeHtml.";
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  await run({
    env: process.env,
    fetch: globalThis.fetch,
    repo: gitRepo,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    rules: projectRules(),
    now: new Date(),
  });
}
