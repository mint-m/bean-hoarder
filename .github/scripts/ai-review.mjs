#!/usr/bin/env node
// GitHub Actions에서 PR 리뷰 루프의 한 라운드를 돌리는 스크립트. 리뷰어는 Gemini 4 Neon(#143),
// 막히면 Flash로 내려간다.
//
// 라운드 하나 (PR 열림·push·`/gemini review`):
//  1. 열린 지적을 읽는다 — 봇이 올린 리뷰 스레드가 곧 루프의 상태다(별도 저장소 없음).
//  2. **재확인**: 바뀐 파일에 걸린 열린 지적을 지금 코드와 대조해, 고쳐진 것은 답글을 달고 닫는다.
//  3. **리뷰**: 처음엔 PR 전체(바뀐 파일 전문 포함), push 뒤엔 직전 라운드 이후의 증분만 본다.
//  4. **검증**: 새 지적과 수정안을 파일 전문과 대조해 성립하지 않는 것을 버린다.
//  5. 새 지적을 줄·파일 스레드로 올리고(검증된 수정안은 GitHub suggestion으로), 커밋 status
//     `AI Review`로 수렴 여부를 알린다.
//
// 대화 (지적 스레드에 답글): 그 스레드 하나를 코드와 대조해 수긍(닫기)·하향·유지로 답한다.
// status 재계산 (`/gemini status`): 모델 없이 다시 센다.
//
// 승격 PR (base가 `deploy`인 main→deploy PR): 전체 diff를 보내지 않는다. 커밋마다 들여온 PR과 그 PR의
// 마지막 head의 `AI Review`를 확인해, success였던 PR의 커밋은 건너뛰고 PR 없이 main에 들어왔거나
// success가 아닌 채 병합된 커밋의 변경만 모아 위 라운드로 보낸다. 합쳐서 한도를 넘으면 커밋을 묶음으로
// 나눠 묶음마다 리뷰하고 지적을 모은다. 그런 커밋이 없으면 모델을 부르지 않는다. 못 본 커밋(diff 조회
// 실패·커밋 하나가 한도 초과)이 하나라도 있으면 error — 결과는 요약 코멘트 한 건에.
//
// status가 루프의 손잡이다. 열린 지적 중 AI_REVIEW_FAIL_ON(기본 medium) 이상이 있으면 failure(검증이
// 가능성으로 남긴 지적, AI_REVIEW_STRICT_ROUNDS(기본 3) 라운드 뒤에 올라온 HIGH 미만 지적은 빼고) —
// 고치고 push하면 다음 라운드가 닫고, 반박하면 대화로, 사람이 resolve하고 `/gemini status`해도 닫힌다.
// 순수 로직은 ai-review-lib.mjs에 있고 ai-review.test.mjs가 라운드 전체를 가짜 GitHub로 돌려 본다.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  addUsage,
  applyVerification,
  batchCommits,
  blockingCount,
  bodyFingerprints,
  botThreads,
  CLOSED_FALLBACK_TAG,
  callSiteBlock,
  changedSymbols,
  changedTables,
  classifyPromotion,
  computeStatus,
  DISCUSS_SCHEMA,
  decideMode,
  diffFiles,
  diffLineMap,
  discussPrompt,
  discussTarget,
  emptyUsage,
  errorLine,
  FALLBACK_MODELS,
  fingerprint,
  fixedFromRecheck,
  hasUnrecordedRound,
  isBotLogin,
  isHardQuota,
  isNearDuplicate,
  isNoiseFile,
  isTestPath,
  lostStatus,
  MAX_BOT_REPLIES,
  mergeReviews,
  numbered,
  PROMOTION_TAG,
  packDiff,
  parseStrictRounds,
  partialCount,
  partialLabel,
  partialStatus,
  placeFindings,
  promotionStatus,
  RECHECK_SCHEMA,
  REVIEW_SCHEMA,
  rankModels,
  recheckPrompt,
  refPaths,
  regradeFindingBody,
  renderBody,
  renderDiscussReply,
  renderFinding,
  renderFixedReply,
  renderPromotionComment,
  retryDelayMs,
  reviewPrompt,
  roundHistory,
  SEV_ORDER,
  STATUS_CONTEXT,
  sevKey,
  sevRank,
  sourcePr,
  thinkingVariants,
  usageLine,
  VERIFY_SCHEMA,
  verifyPrompt,
} from "./ai-review-lib.mjs";

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const UA = "bean-hoarder-ai-reviewer";

// 한도들 — Neon은 1M 컨텍스트에 유료라 깊이 쪽으로 잡는다. 기준 시나리오 PR당 약 $1~2(#143).
const MAX_DIFF_CHARS = 250_000; // 이 저장소의 역대 최대 PR이 통째로 들어간다(≈7만 토큰)
const MAX_FULL_CONTEXT_CHARS = 300_000; // 전체 리뷰에 함께 싣는 바뀐 파일 전문
const MAX_FILE_CONTEXT_CHARS = 120_000; // 검증·재확인·증분 리뷰·대화에 싣는 파일 전문
const MAX_CALLSITE_CHARS = 12_000;

/**
 * 후보 순위별 시도 횟수 — **앞자리일수록 오래 붙잡는다.** 503은 "지금 붐빈다"는 뜻이지 "못 쓴다"가
 * 아니다. 리뷰는 늦어도 되지만 얕으면 안 된다. push가 이어지면 concurrency가 앞 라운드를 취소하므로
 * 기다리는 동안 낡은 커밋을 붙잡고 있지도 않는다. 단 "한도 0"(결제 없는 키로 neon)은 기다려도
 * 열리지 않으므로 곧장 넘어간다(isHardQuota).
 */
const ATTEMPTS_BY_RANK = [6, 4, 2, 1];
const RETRY_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000, 90_000];
/** 구글이 알려 준 대기가 이보다 길면 기다리지 않는다 — 하루 한도는 기다려도 안 풀린다 */
const MAX_HINTED_WAIT_MS = 120_000;
/**
 * Gemini 요청 하나와 실행 전체의 시간 한도 — 응답 없이 멈춘 연결을 fetch가 끝없이 기다리면 잡 타임아웃(30분)이
 * 프로세스를 죽여 catch가 돌지 않고, 커밋 status가 pending에 영구히 묶인다. 실행 한도는 잡 타임아웃보다 짧게 둬
 * 실패를 status error로 남길 시간을 번다(AI_REVIEW_BUDGET_MS로 바꿀 수 있다 — 테스트용).
 */
const REQUEST_TIMEOUT_MS = 8 * 60_000;
const RUN_BUDGET_MS = 25 * 60_000;
const MODELS_TIMEOUT_MS = 30_000;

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
      // --no-renames: 이름을 바꾼 파일을 삭제+추가로 푼다 — rename으로 보이면 diff 헤더에 새 경로만 남아
      // 옛 경로에 걸린 열린 지적이 재확인 대상에서 빠진다
      return execFileSync("git", ["diff", "--no-color", "--no-renames", a, b, "--", ...paths], {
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
 * 실행 하나. 모든 바깥 세계(env·fetch·git·시계)를 인자로 받는다 — 테스트가 가짜를 끼운다.
 * 리뷰 라운드가 실패하면 던지지 않고 커밋 status를 error로 남긴다: 멈췄다는 사실이 묻히면 안 된다.
 */
export async function run({ env, fetch, repo, sleep, log = console.log, warn = console.warn, rules, now }) {
  const token = env.GITHUB_TOKEN;
  const repoName = env.GITHUB_REPOSITORY;
  const prNumber = Number(env.PR_NUMBER);
  if (!token || !repoName || !prNumber)
    throw new Error("GITHUB_TOKEN·GITHUB_REPOSITORY·PR_NUMBER가 필요합니다.");
  const [owner, name] = repoName.split("/");
  const api = `https://api.github.com/repos/${repoName}`;
  const failOn = (env.AI_REVIEW_FAIL_ON || "medium").toLowerCase();
  // 이 라운드 뒤에 올라온 지적은 HIGH 이상만 status를 막는다(isBlocking) — 워크플로가 넘기지 않으면 기본값
  const policy = { strictRounds: parseStrictRounds(env.AI_REVIEW_STRICT_ROUNDS) };
  const runUrl = env.GITHUB_RUN_ID
    ? `${env.GITHUB_SERVER_URL || "https://github.com"}/${repoName}/actions/runs/${env.GITHUB_RUN_ID}`
    : undefined;

  const gh = (path, init = {}) =>
    fetch(path.startsWith("http") ? path : `${api}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": UA,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers || {}),
      },
    });
  const ghJson = async (path, init) => {
    const res = await gh(path, init);
    if (!res.ok)
      throw new Error(`GitHub ${init?.method || "GET"} ${path} 실패: ${res.status} ${await res.text()}`);
    return res.json();
  };
  const post = (path, body, method = "POST") => gh(path, { method, body: JSON.stringify(body) });
  const graphql = async (query, variables) => {
    const res = await post("https://api.github.com/graphql", { query, variables });
    const data = res.ok ? await res.json() : null;
    if (!res.ok || data?.errors) {
      throw new Error(`GraphQL 실패: ${res.status} ${JSON.stringify(data?.errors || (await res.text?.()))}`);
    }
    return data.data;
  };
  const resolveThread = async (t) => {
    try {
      await graphql("mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ id } } }", {
        id: t.threadId,
      });
      return true;
    } catch (e) {
      warn(`⚠️ 스레드 resolve 실패(답글에 닫힘 표식을 붙입니다): ${e.message}`);
      return false;
    }
  };
  /**
   * 스레드를 닫는다 — resolve가 되면 그것으로 끝(사람이 Unresolve하면 다시 열린다). 권한이 없어 거절되면
   * 방금 단 답글에 닫힘 표식을 덧붙여 루프가 묶이지 않게 한다.
   */
  const closeThread = async (t, replyRes) => {
    if (await resolveThread(t)) return true;
    const reply = await replyRes.json().catch(() => null);
    if (!reply?.id) {
      warn("⚠️ 답글 id를 몰라 닫힘 표식을 붙이지 못했습니다 — 스레드는 열려 있습니다");
      return false;
    }
    const r = await gh(`/pulls/comments/${reply.id}`, {
      method: "PATCH",
      body: JSON.stringify({ body: `${reply.body ?? ""}\n${CLOSED_FALLBACK_TAG}` }),
    });
    if (!r.ok) warn(`⚠️ 닫힘 표식 실패(${r.status}) — 스레드는 열려 있습니다`);
    return r.ok;
  };

  let headSha = null;
  const setStatus = async (state, description) => {
    if (!headSha) return;
    const res = await post(`/statuses/${headSha}`, {
      state,
      context: STATUS_CONTEXT,
      description: description.slice(0, 140),
      ...(runUrl ? { target_url: runUrl } : {}),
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
                comments(first:50){ nodes{ databaseId body author{ login } } } }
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
  /** 커밋에 찍힌 AI Review의 최신 status({state, description}) — 없거나 읽지 못하면 null */
  const statusAt = async (sha) => {
    // 결합 status는 컨텍스트마다 최신 하나씩만 준다 — 이력 목록은 100건을 넘으면 첫 쪽에서 밀려난다
    const res = await gh(`/commits/${sha}/status`);
    if (!res.ok) return null;
    const combined = await res.json().catch(() => ({}));
    return (combined.statuses || []).find((s) => s.context === STATUS_CONTEXT) ?? null;
  };
  const currentStatus = () => statusAt(headSha);
  // 스레드 이벤트의 재계산은 라운드가 이미 판정한(success·failure) 커밋만 고쳐 쓴다 — 아직 안 봤거나(없음)
  // 보는 중(pending)·보다 실패한(error) 커밋을 열린 지적이 없다는 이유로 success로 덮으면 안 본 코드가 통과한다
  // force: 이 커밋을 검토한 표식이 있을 때(같은 커밋 재실행) — 등록 뒤 status만 못 찍고 끝난 라운드를 복구한다
  // 일부 파일을 못 본 라운드가 찍은 failure는 차단 지적이 풀려도 success가 아니라 error로 두고, 그 error도
  // 지적이 다시 열리면 failure로 고쳐 쓴다
  const refreshStatus = async ({ force = false } = {}) => {
    let status = computeStatus(await loadThreads(), failOn, policy);
    const prior = force ? null : await currentStatus();
    const cur = prior?.state ?? null;
    const skippedCount = partialCount(prior?.description);
    // 일부 파일을 못 본 라운드의 error는 판정된 것이다 — 지적을 Unresolve하면 failure로 돌아가야 한다
    const partialError = cur === "error" && skippedCount != null;
    if (!force && cur !== "success" && cur !== "failure" && !partialError) {
      log(`📍 status를 고쳐 쓰지 않음 — 이 커밋은 아직 판정 전입니다(${cur || "없음"})`);
      return { state: cur || "none", description: "판정 전 — 그대로 둠" };
    }
    if (skippedCount != null) status = partialStatus(status, skippedCount, partialLabel(prior.description));
    await setStatus(status.state, status.description);
    return status;
  };

  // 스레드 이벤트의 모드는 이벤트만으로 정해진다 — 앞 단계의 API 실패가 대화를 "리뷰 실패"로 바꿔
  // 이미 수렴한 커밋의 status를 error로 덮지 않게, 그리고 쓰지 않는 리뷰 목록을 읽지 않게 먼저 정한다
  // 대화와 `/gemini status`는 이벤트만으로 모드가 정해진다(리뷰 기록이 필요 없다)
  const threadEvent =
    env.EVENT_NAME === "pull_request_review_comment" ||
    (env.EVENT_NAME === "issue_comment" && env.REVIEW_COMMAND === "status");
  let mode = threadEvent ? decideMode({ eventName: env.EVENT_NAME, command: env.REVIEW_COMMAND }) : null;
  try {
    const pr = await ghJson(`/pulls/${prNumber}`);
    headSha = pr.head.sha;
    // 리뷰는 오래된 것부터 온다 — 100건을 넘는 PR에서 첫 쪽만 읽으면 라운드 기록이 옛 커밋에 멈춘다
    const reviews = [];
    for (let page = 1; !threadEvent && page <= 10; page += 1) {
      const batch = await ghJson(`/pulls/${prNumber}/reviews?per_page=100&page=${page}`);
      reviews.push(...batch);
      if (batch.length < 100) break;
    }
    const history = roundHistory(reviews);
    mode ||= decideMode({
      eventName: env.EVENT_NAME,
      action: env.EVENT_ACTION,
      lastReviewedSha: history.lastReviewedSha,
      headSha,
      unrecorded: hasUnrecordedRound(reviews),
    });
    log(
      !threadEvent
        ? `🔁 PR #${prNumber} — 모드: ${mode} (라운드 ${history.rounds}회 진행 · 직전 검토 ${history.lastReviewedSha?.slice(0, 7) || "없음"} → head ${headSha.slice(0, 7)})`
        : `🔁 PR #${prNumber} — 모드: ${mode} (${env.EVENT_NAME}) · head ${headSha.slice(0, 7)}`,
    );

    // ── status: 모델 없이 다시 센다 ──────────────────────────────
    if (mode === "status") {
      if (env.TRIGGER_COMMENT_ID) {
        await post(`/issues/comments/${env.TRIGGER_COMMENT_ID}/reactions`, { content: "eyes" }).catch(
          () => {},
        );
      }
      // 명령이 아닌 status는 같은 커밋 재실행이다 — 그 커밋의 검토 표식이 이미 있다(decideMode)
      const status = await refreshStatus({ force: !threadEvent });
      log(`📍 status ${status.state}: ${status.description}`);
      return { mode, status };
    }

    // 승격 PR은 각 PR에서 이미 리뷰한 커밋을 다시 보내지 않는다 — 증분·전체 구분 없이 커밋 이력부터 본다
    const promotion = mode !== "discuss" && pr.base?.ref === (env.AI_REVIEW_PROMOTION_BASE || "deploy");
    const apiKey = env.GEMINI_API_KEY;
    // 조용히 끝내지 않는다 — 예전엔 키 없는 Dependabot 실행이 "성공"으로 보여 리뷰한 줄 알았다
    const noKey = "GEMINI 키 없음 — Dependabot PR이면 Dependabot secrets에 GEMINI_API_KEY_CI를 넣을 것";
    if (!apiKey && !promotion) {
      log(`ℹ️ ${noKey}`);
      if (mode !== "discuss") await setStatus("error", noKey);
      return { mode: "skipped" };
    }

    /**
     * 모델과 PR 트리를 준비한다. 승격 PR은 다시 볼 커밋이 있을 때만 부른다 — 모두 검토된 승격 PR은 모델
     * 목록 조회도 git fetch도 하지 않고, 키가 없어도 멈추지 않는다.
     */
    const prepare = async () => {
      if (!apiKey) throw new Error(noKey);
      const gemini = makeGemini({ env, fetch, apiKey, sleep, log, warn });
      await gemini.init();

      // 파일은 head 커밋에서 읽는다. merge ref에서 읽으면 base가 그 파일을 바꾼 경우 줄 번호가
      // 인라인 코멘트의 좌표(head)와 어긋난다. sha로 못 받으면 PR ref로 — 그 사이 push로 다른 커밋이
      // 오면 쓰지 않는다.
      const tree =
        repo.fetch(headSha) || repo.fetch(`refs/pull/${prNumber}/head`) === headSha ? headSha : null;
      if (!tree) warn("⚠️ head 커밋을 가져오지 못해 파일 전문·호출부 없이 진행합니다.");
      /**
       * 파일 전문 묶음 — 넘치는 파일만 건너뛴다(앞의 큰 파일 하나가 뒤의 작은 파일까지 막지 않게).
       * loaded는 실제로 실은 파일 수(삭제됐다는 사실도 센다) — 크기 한도 안내만 있는 묶음은 "코드 없음"이다.
       */
      const loadBodies = (paths, limit = MAX_FILE_CONTEXT_CHARS, { notes = true } = {}) => {
        if (!tree) return { text: "", loaded: 0, loadedPaths: new Set(), oversize: new Set() };
        const blocks = [];
        let used = 0;
        const loadedPaths = new Set();
        const oversize = new Set(); // 혼자서도 한도를 넘는 파일
        for (const p of paths) {
          if (isNoiseFile(p)) continue;
          const text = repo.show(tree, p);
          const block = text
            ? `### ${p}\n\`\`\`\n${numbered(text)}\n\`\`\``
            : `### ${p}\n(이 커밋에 없음 — 삭제·이동됨)`;
          // 넘치는 파일은 빼되 뺐다고 적는다 — 말없이 빠지면 모델이 "그 코드는 없다"고 읽는다
          // 안내는 예산에 세지 않는다 — 세면 큰 파일 뒤의 한도에 꼭 맞는 파일이 안내 몇십 자에 밀려난다
          if (used + block.length > limit) {
            if (notes)
              blocks.push(`### ${p}\n(크기 한도로 전문을 싣지 못함 — 이 파일에 대해서는 단정하지 말 것)`);
            if (block.length > limit) oversize.add(p);
            continue;
          }
          blocks.push(block);
          used += block.length;
          loadedPaths.add(p);
        }
        return { text: blocks.join("\n\n"), loaded: loadedPaths.size, loadedPaths, oversize };
      };
      const fileBodies = (paths, limit) => loadBodies(paths, limit).text;
      // 한도에 다 안 들어가는 파일 묶음은 여러 번에 나눠 싣는다 — 한 번에 몰면 뒤 파일이 말없이 빠져, 고친
      // 지적이 재확인에서 영영 빠지거나 검증 없이 올라간다. 혼자서 한도를 넘는 파일만 끝내 못 싣는다.
      const bodyBatches = (paths) => {
        const batches = [];
        const big = new Set();
        let rest = [...new Set(paths.filter(Boolean))];
        while (rest.length) {
          // 묶음에는 다른 묶음 파일의 "못 실음" 안내를 넣지 않는다 — 실은 파일의 지적만 묻는다
          const b = loadBodies(rest, MAX_FILE_CONTEXT_CHARS, { notes: false });
          for (const p of b.oversize) big.add(p);
          if (!b.loaded) break;
          batches.push(b);
          rest = rest.filter((p) => !b.loadedPaths.has(p) && !b.oversize.has(p));
        }
        // 혼자 한도를 넘는 파일은 더 큰 한도로 따로 싣는다 — 못 실으면 그 파일의 지적은 검증·재확인·대화
        // 어디서도 닫히지 않는 스레드가 된다(#170). 그 한도마저 넘는 파일만 끝내 못 싣는다.
        for (const p of big) {
          const b = loadBodies([p], MAX_FULL_CONTEXT_CHARS, { notes: false });
          if (b.loaded) batches.push(b);
        }
        return batches;
      };

      /**
       * 지적 설명이 가리킨 경로(refPaths)가 진짜 파일인가 — 이 커밋에 있거나, PR base나 직전 검토 커밋에 있던
       * 파일. 뒤의 둘에만 있으면 이 PR이 지우거나 옮긴 것이다(직전 라운드가 본 커밋에서 새로 만들었다가 지운
       * 파일 포함): 그걸로 고쳤을 수 있으니 싣는다("이 커밋에 없음"으로 실린다). 어디에도 없던 경로(모델이
       * 지어낸 예시)는 거른다. 커밋은 처음 필요할 때 한 번만 가져온다.
       */
      const lazyCommit = (sha) => {
        let got;
        return (p) => {
          if (got === undefined) got = (sha && repo.fetch(sha)) || null;
          return Boolean(got && repo.show(got, p));
        };
      };
      const atBase = lazyCommit(pr.base?.sha);
      const atPrev = lazyCommit(history.lastReviewedSha);
      const has = (p) => Boolean(tree && !isNoiseFile(p) && (repo.show(tree, p) || atBase(p) || atPrev(p)));

      return { tree, fileBodies, loadBodies, bodyBatches, has, gemini };
    };

    const base = { env, pr, prNumber, headSha, rules, now, log, warn, repo };
    const io = {
      gh,
      ghJson,
      post,
      loadThreads,
      closeThread,
      setStatus,
      refreshStatus,
      statusAt,
      failOn,
      policy,
    };
    if (promotion) return await promotionRound({ ...base, ...io, prepare, reviews, history });
    const ready = await prepare();
    if (mode === "discuss") return await discuss({ ...base, ...io, ...ready });
    return await reviewRound({ ...base, ...io, ...ready, mode, reviews, history });
  } catch (err) {
    const msg = (err?.message || String(err)).replace(/\r?\n/g, " ");
    // 리뷰 실패만 status error로 드러낸다 — PR에 보이고 에이전트도 읽는다. 대화·재계산(status)의 실패는
    // 이미 판정된 커밋의 status를 덮지 않는다: error로 덮이면 재계산이 판정 전으로 보고 다시 고치지 않는다.
    if (mode !== "discuss" && mode !== "status") {
      await setStatus("error", `리뷰 실패 — /gemini review로 다시: ${msg}`).catch(() => {});
    }
    log(`::warning title=AI PR Review 실패::${msg}`);
    return { mode: "error", error: msg };
  }
}

/**
 * Gemini 호출기 — 모델 순위·폴백·재시도·사고 설정·토큰 집계를 한곳에.
 * 실패는 던지지 않고 json: null로 돌려준다(검증 패스 실패가 리뷰 전체를 잃게 하면 안 된다).
 */
function makeGemini({ env, fetch, apiKey, sleep, log, warn }) {
  const level = env.AI_REVIEW_THINKING || "HIGH";
  const usage = emptyUsage();
  const thinkingIdx = new Map(); // 모델별 — 한 모델의 400이 다른 모델의 형식을 바꾸지 않게
  let models = [];
  let intended = null;
  const deadline = Date.now() + (Number(env.AI_REVIEW_BUDGET_MS) || RUN_BUDGET_MS);

  const g = {
    usage,
    get intended() {
      return intended;
    },
    async init() {
      let ranked = [];
      try {
        // 목록 조회가 멈추면 고정 목록으로 넘어간다 — 멈춘 채면 잡 타임아웃에 status가 pending으로 남는다
        const res = await fetch(`${GEMINI}/models`, {
          headers: { "x-goog-api-key": apiKey, "User-Agent": UA },
          signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
        });
        if (res.ok) {
          const available = ((await res.json()).models || [])
            .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
            .map((m) => m.name.replace(/^models\//, ""));
          ranked = rankModels(available);
          log(`📋 리뷰용 모델 ${ranked.length}개: ${ranked.slice(0, 6).join(" > ")}`);
        } else warn(`⚠️ 모델 목록 조회 실패(${res.status}) — 고정 목록으로 진행`);
      } catch (e) {
        warn("⚠️ 모델 목록 조회 실패 — 고정 목록으로 진행:", e);
      }
      if (!ranked.length) ranked = FALLBACK_MODELS;
      models = [...new Set([env.GEMINI_MODEL, ...ranked].filter(Boolean))].slice(0, 6);
      intended = models[0];
      log(`🎯 리뷰어: ${intended}${env.GEMINI_MODEL ? " (GEMINI_MODEL 고정)" : ""}`);
    },
    /** 방금 답한 모델을 앞으로 — 이어지는 호출이 막힌 모델 앞에서 다시 줄 서지 않게 */
    prefer(model) {
      if (model) models = [model, ...models.filter((m) => m !== model)];
    },
    async ask(text, schema, label, { limit } = {}) {
      let lastError = null;
      let overBudget = false; // 기다릴 시간이 모자라 다시 묻지 못한 모델이 있었다
      for (const [rank, model] of models.slice(0, limit ?? models.length).entries()) {
        const budget = ATTEMPTS_BY_RANK[Math.min(rank, ATTEMPTS_BY_RANK.length - 1)];
        const variants = thinkingVariants(model, level);
        let attempt = 0;
        for (;;) {
          attempt += 1;
          const left = deadline - Date.now();
          // 실행 한도를 넘겼다 — 더 묻지 않고 실패로 돌려준다(부르는 쪽이 라운드를 error로 끝낸다)
          if (left <= 0) return { model: null, json: null, error: "실행 시간 한도를 넘김" };
          const vi = thinkingIdx.get(model) || 0;
          log(`🤖 ${label} — ${model}${attempt > 1 ? ` (${attempt}/${budget})` : ""}`);
          // 네트워크가 끊기면 fetch가 던진다 — 5xx처럼 재시도·다음 후보로 가야지, 이미 끝낸 리뷰까지
          // 통째로 잃으면 안 된다(이 함수는 실패를 던지지 않고 json: null로 돌려준다는 약속이다)
          let res;
          let data;
          let errText = "";
          try {
            res = await fetch(`${GEMINI}/models/${model}:generateContent`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
              body: JSON.stringify({
                contents: [{ parts: [{ text }] }],
                generationConfig: {
                  temperature: 0.2,
                  responseMimeType: "application/json",
                  responseSchema: schema,
                  ...variants[vi],
                },
              }),
              signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, left)),
            });
            if (res.ok) data = await res.json();
            else errText = await res.text();
          } catch (e) {
            res = { ok: false, status: 599 }; // 연결 실패 — 서버 오류처럼 다룬다
            errText = String(e?.message || e);
            // 응답 없이 시간 한도에 걸렸다 — 같은 모델에 다시 8분을 걸면 실행 한도 안에 폴백을 못 해 본다
            if (e?.name === "TimeoutError" || e?.name === "AbortError") {
              lastError = `시간 한도 초과 ${errorLine(errText)}`;
              warn(`⚠️ ${model} 응답 없음(시간 한도) — 다음 후보로`);
              break;
            }
          }
          if (res.ok) {
            addUsage(usage, data?.usageMetadata);
            // 응답 텍스트가 여러 파트로 나뉘어 올 수 있다 — 생각 파트만 빼고 이어 붙인다
            const out = (data?.candidates?.[0]?.content?.parts || [])
              .filter((p) => !p.thought && p.text)
              .map((p) => p.text)
              .join("");
            let parsed = null;
            try {
              parsed = JSON.parse(out);
            } catch (_e) {
              parsed = null;
            }
            // 스키마는 늘 객체다 — null·배열·문자열은 폴백 모델이 스키마를 어긴 것이니 다음 후보로
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
              return { model, json: parsed };
            warn(`⚠️ ${model} 응답이 JSON 객체가 아닙니다 — 다음 후보로`);
            lastError = "응답 파싱 실패";
            break;
          }
          lastError = `${res.status} ${errorLine(errText)}`;
          // 400이면 우리가 보낸 사고 설정 형식부터 의심한다 — 시도 횟수를 쓰지 않고 같은 모델로 다시
          if (res.status === 400 && vi < variants.length - 1) {
            thinkingIdx.set(model, vi + 1);
            attempt -= 1;
            warn(`⚠️ ${model} 사고 설정 거절(400) → ${JSON.stringify(variants[vi + 1])}`);
            continue;
          }
          warn(`⚠️ ${model} 실패 ${lastError}`);
          if (isHardQuota(errText)) {
            warn(`⚠️ ${model} 한도 0 — 이 키로는 열리지 않는 모델(결제 필요?). 다음 후보로`);
            break;
          }
          const hinted = retryDelayMs(errText);
          const waitable =
            res.status >= 500 || (res.status === 429 && hinted != null && hinted <= MAX_HINTED_WAIT_MS);
          if (waitable && attempt < budget) {
            const wait = Math.max(
              RETRY_BACKOFF_MS[Math.min(attempt - 1, RETRY_BACKOFF_MS.length - 1)],
              hinted || 0,
            );
            // 기다리는 사이 실행 한도를 넘긴다 — 잠들지 않고 다음 후보로(바로 답할 수 있는 폴백을 버리지 않게)
            if (deadline - Date.now() <= wait) {
              overBudget = true;
              warn(
                `⚠️ ${model} 다시 묻기 전 대기(${Math.round(wait / 1000)}초)가 실행 한도를 넘김 — 다음 후보로`,
              );
              break;
            }
            log(`⏳ ${Math.round(wait / 1000)}초 뒤 ${model}에 다시 묻습니다`);
            await sleep(wait);
            continue;
          }
          break;
        }
      }
      return {
        model: null,
        json: null,
        error: overBudget ? `실행 시간 한도를 넘김 — 마지막 오류: ${lastError}` : lastError,
      };
    },
  };
  return g;
}

/** 대화 — 작성자가 지적 스레드에 답했다. 코드를 다시 보고 수긍·하향·유지 중 하나로 답한다. */
async function discuss(c) {
  const { env, prNumber, headSha, rules, log, warn, gh, post, gemini, loadBodies, has } = c;
  const commentId = Number(env.COMMENT_ID);
  const target = discussTarget(await c.loadThreads(), commentId);
  if (target.skip) {
    log(`💬 대화 건너뜀 — ${target.skip}`);
    return { mode: "discuss", skipped: target.skip };
  }
  const t = target.thread;
  // 코드 없이 판정하면 작성자 주장의 어조만 보고 수긍·하향하게 된다 — 그럴 바엔 사람에게 둔다
  // 설명이 가리킨 바깥 파일도 싣는다 — 작성자는 흔히 그 파일을 고쳤다고 답한다
  const refs = refPaths(t.text, t.path, has);
  const { text: bodies, loadedPaths } = loadBodies([t.path, ...refs], MAX_FULL_CONTEXT_CHARS);
  if (!loadedPaths.has(t.path)) {
    warn("⚠️ 지적한 파일을 읽지 못해 대화를 건너뜁니다 — 코드 없이 판정하지 않습니다.");
    return { mode: "discuss", skipped: "no-code" };
  }
  // 접수 신호 — 판단에는 몇십 초가 걸린다
  await post(`/pulls/comments/${commentId}/reactions`, { content: "eyes" }).catch(() => {});

  const res = await gemini.ask(
    discussPrompt({ rules, thread: t, fileBodies: bodies, headSha }),
    DISCUSS_SCHEMA,
    `대화 ${t.path}:${t.line ?? "파일"}`,
  );
  if (!res.json) {
    warn(`⚠️ 대화 응답을 받지 못했습니다: ${res.error}`);
    return { mode: "discuss", error: res.error };
  }
  let { decision, severity } = res.json;
  // 스키마를 어긴 답은 올리지 않는다 — "undefined"가 PR 답글로 올라간다
  if (
    !["CONCEDE", "DOWNGRADE", "HOLD"].includes(decision) ||
    typeof res.json.reply !== "string" ||
    !res.json.reply.trim()
  ) {
    warn(`⚠️ 대화 응답 형식이 맞지 않습니다: ${JSON.stringify(res.json).slice(0, 200)}`);
    return { mode: "discuss", error: "invalid-response" };
  }
  // 하향은 실제로 낮아질 때만 — 같거나 높은 등급은 유지로 본다(대화로 등급이 오르지는 않는다)
  if (decision === "DOWNGRADE") {
    // 미분류는 medium으로 센다(sevRank) — -1로 두면 비교를 건너뛰어 "하향"이 상향이 된다
    const next = SEV_ORDER.indexOf(sevKey(severity));
    if (next < 0 || next <= sevRank(t.severity)) decision = "HOLD";
  }
  const last = t.botReplies + 1 >= MAX_BOT_REPLIES;
  const reply = await post(`/pulls/${prNumber}/comments/${t.commentId}/replies`, {
    body: renderDiscussReply({ decision, severity, reply: res.json.reply, last }),
  });
  if (!reply.ok) throw new Error(`대화 답글 실패: ${reply.status} ${await reply.text()}`);
  if (decision === "CONCEDE") await c.closeThread(t, reply);
  if (decision === "DOWNGRADE") {
    const r = await gh(`/pulls/comments/${t.commentId}`, {
      method: "PATCH",
      body: JSON.stringify({ body: regradeFindingBody(t.body, severity) }),
    });
    if (!r.ok) warn(`⚠️ 지적 등급 수정 실패(${r.status}) — 답글만 남깁니다`);
  }
  // 유지는 스레드도 등급도 바꾸지 않는다 — 다시 셀 것이 없다
  const status = decision === "HOLD" ? null : await c.refreshStatus();
  log(
    `💬 대화 ${decision}${status ? ` — status ${status.state}: ${status.description}` : ""} · ${usageLine(gemini.usage)}`,
  );
  return { mode: "discuss", decision, status, usage: gemini.usage };
}

/** 올리기 전 지적을 status 계산용 스레드로 — 심각도·검증 판정·올린 라운드만 본다(isBlocking) */
const asThread = (f) => ({ severity: f.severity, verifiedAs: f.verifiedAs, round: f.round, closed: false });

/** 리뷰 라운드 — 재확인 → 리뷰 → 검증 → 등록 → status */
async function reviewRound(c) {
  const {
    env,
    pr,
    prNumber,
    headSha,
    rules,
    now,
    log,
    warn,
    repo,
    tree,
    fileBodies,
    loadBodies,
    gh,
    post,
    gemini,
  } = c;
  const { mode, reviews, history, failOn, policy } = c;
  const { promo } = c;
  await c.setStatus(
    "pending",
    `라운드 ${history.rounds + 1} 리뷰 중 (${promo ? "승격 — 검토 이력 없는 커밋" : mode === "incremental" ? "증분" : "전체"})`,
  );

  if (env.TRIGGER_COMMENT_ID) {
    const r = await post(`/issues/comments/${env.TRIGGER_COMMENT_ID}/reactions`, { content: "eyes" });
    if (!r.ok) warn(`⚠️ 👀 반응 실패(${r.status}) — 리뷰는 계속합니다.`);
  }

  // PR diff는 모드와 무관하게 받는다 — 인라인 코멘트가 붙을 수 있는 줄은 PR diff가 정한다.
  // 승격 PR은 받지 않는다(너무 커서 406, #170). 모은 커밋 diff의 줄은 PR diff의 줄과 다를 수 있어
  // 줄 좌표를 비워 두고 지적은 파일 스레드로 단다 — 어긋난 suggestion 버튼이 코드를 망가뜨리지 않게.
  let prDiff = promo?.diff;
  if (!promo) {
    const diffRes = await gh(`/pulls/${prNumber}`, { headers: { Accept: "application/vnd.github.v3.diff" } });
    if (!diffRes.ok) throw new Error(`PR diff 조회 실패: ${diffRes.status}`);
    prDiff = await diffRes.text();
  }
  const prFiles = diffFiles(prDiff);
  const lineMap = promo ? new Map() : diffLineMap(prDiff);

  let threads = await c.loadThreads();
  /** 지적 설명이 가리킨 바깥 파일(호출부·같은 테이블 소비자 등) — 실제 파일만 */
  const refsCache = new Map();
  const refsOf = (t) => {
    if (!refsCache.has(t)) refsCache.set(t, refPaths(t.text, t.path, c.has));
    return refsCache.get(t);
  };
  let effectiveMode = mode;
  let reviewDiff = prDiff;
  let range = "";
  if (mode === "incremental") {
    // 범위에 열린 지적의 파일도 넣는다 — 지적받은 파일을 되돌리거나 지우면 PR 파일에서 빠져, 범위를
    // PR 파일로만 잡으면 그 지적은 재확인되지 못하고 영원히 열려 있다
    // 설명이 가리킨 바깥 파일도 넣는다 — 그 파일만 고친 push가 증분에 잡혀야 재확인된다
    const openPaths = threads.filter((t) => !t.closed).flatMap((t) => [t.path, ...refsOf(t)]);
    const scope = [...new Set([...prFiles, ...openPaths])];
    const prev = tree && repo.fetch(history.lastReviewedSha);
    // 범위가 비면 경로 없이 diff하지 않는다 — 그러면 merge로 들어온 무관한 파일이 전부 딸려 온다
    const delta = !prev ? null : scope.length ? repo.diff(history.lastReviewedSha, headSha, scope) : "";
    if (delta == null) {
      warn("⚠️ 직전 검토 커밋을 가져오지 못해(force-push?) 전체 리뷰로 바꿉니다.");
      effectiveMode = "full";
    } else {
      reviewDiff = delta;
      range = `${history.lastReviewedSha.slice(0, 7)}..${headSha.slice(0, 7)}`;
    }
  }
  const deltaFiles = diffFiles(reviewDiff);
  // 승격 PR은 커밋을 한도 안의 묶음으로 나눠 묶음마다 리뷰한다 — 그 밖에는 diff 하나가 묶음 하나다
  const units = (promo?.batches ?? [{ diff: reviewDiff, note: null }]).map((u) => ({
    ...u,
    packed: packDiff(u.diff, MAX_DIFF_CHARS),
  }));
  const packed = {
    text: units.map((u) => u.packed.text).join(""),
    skipped: units.flatMap((u) => u.packed.skipped),
  };
  log(
    `📏 ${effectiveMode === "incremental" ? `증분 ${range}` : "전체"} diff ${packed.text.length}자 · 파일 ${deltaFiles.size}개${packed.skipped.length ? ` (제외 ${packed.skipped.length})` : ""}`,
  );

  // ── 재확인: 열린 지적이 고쳐졌는가 ──────────────────────────
  const fixed = [];
  // 직전 라운드가 표식 없이 지적을 올렸으면 열린 지적을 전부 재확인한다 — 그 파일을 표식 시점으로 되돌리면
  // 증분에 안 잡혀 영영 재확인되지 않는다
  const recheckAll = effectiveMode === "full" || hasUnrecordedRound(reviews);
  // test-gap 지적은 테스트 파일을 고쳐서 닫힌다 — 지적이 걸린 파일을 안 건드린 push라도, 이번에 바뀐
  // 테스트가 있으면 재확인하고 그 테스트를 함께 싣는다(#170 · #175가 이 때문에 멈췄다)
  const testPaths = [...(recheckAll ? prFiles : deltaFiles)].filter(isTestPath);
  const isGap = (t) => /^test[-_]gap$/.test(t.category);
  const candidates = threads.filter(
    (t) =>
      !t.closed &&
      (recheckAll ||
        deltaFiles.has(t.path) ||
        refsOf(t).some((p) => deltaFiles.has(p)) ||
        (isGap(t) && testPaths.length > 0)),
  );
  // 코드를 못 가져왔으면 재확인할 수 없다 — 그대로 검토 표식을 남기면 다음 증분이 그 파일을 안 건드리는 한
  // 고쳐진 지적이 다시는 재확인되지 않는다
  if (candidates.length && !tree) throw new Error("커밋을 가져오지 못해 열린 지적을 재확인할 수 없음");
  const jobs = [];
  const gapTargets = testPaths.length ? candidates.filter(isGap) : [];
  /**
   * test-gap 재확인 묶음 — 지적 파일은 묶음마다 고정으로 싣고, 바뀐 테스트는 남은 예산 안에서 여러 묶음으로
   * 나눠 싣는다. 여러 지적 파일을 한꺼번에 볼 때는 테스트를 **전부** 실어야 하고(못 실으면 파일별로 다시),
   * 파일별로 볼 때는 실을 수 있는 테스트만이라도 싣는다 — OPEN 판정은 아무것도 바꾸지 않으니 버릴 이유가
   * 없다. 실린 테스트가 하나도 없으면 묻지 않는다(지적 파일 자체가 테스트면 그것이 곧 테스트다).
   * 앞 묶음에서 닫히면 뒤 묶음은 묻지 않는다(아래 루프).
   */
  const gapJobs = (targets, { allowPartial = false } = {}) => {
    const paths = [...new Set(targets.map((t) => t.path))];
    const head = loadBodies(paths, MAX_FULL_CONTEXT_CHARS, { notes: false });
    if (!paths.every((p) => head.loadedPaths.has(p))) return null;
    const budget = MAX_FULL_CONTEXT_CHARS - head.text.length;
    const out = [];
    let rest = testPaths.filter((p) => !head.loadedPaths.has(p)); // 지적 파일이 곧 테스트면 이미 실렸다
    if (!rest.length) return [{ batch: head, targets }];
    while (rest.length) {
      const b = loadBodies(rest, budget, { notes: false });
      if (!b.loaded) {
        if (!allowPartial) return null; // 남은 예산을 넘는 테스트가 있다 — 파일별로 다시
        break;
      }
      out.push({
        batch: {
          text: `${head.text}\n\n${b.text}`,
          loadedPaths: new Set([...head.loadedPaths, ...b.loadedPaths]),
        },
        targets,
      });
      rest = rest.filter((p) => !b.loadedPaths.has(p));
    }
    if (out.length) return out;
    return paths.every(isTestPath) ? [{ batch: head, targets }] : null;
  };
  if (gapTargets.length) {
    const gapPaths = [...new Set(gapTargets.map((t) => t.path))];
    const all = gapPaths.length > 1 ? gapJobs(gapTargets) : null;
    if (all) jobs.push(...all);
    else
      for (const path of gapPaths) {
        jobs.push(
          ...(gapJobs(
            gapTargets.filter((t) => t.path === path),
            { allowPartial: true },
          ) || []),
        );
      }
  }
  const gapDone = new Set(jobs.flatMap((j) => j.targets));
  const gapSet = new Set(gapTargets);
  // 설명이 바깥 파일을 가리키는 지적은 그 파일과 함께 묻는다 — 바깥에서 깨지는 결함은 바깥 파일을 고쳐서
  // 닫히는데, 지적 파일만 실으면 고쳐졌는지 볼 수 없어 영영 열려 있다(#170). 한꺼번에 못 실으면 지적별로,
  // 그때는 못 실은 파일에 "단정하지 말 것" 안내를 붙인다.
  const refTargets = candidates.filter((t) => !gapDone.has(t) && !gapSet.has(t) && refsOf(t).length);
  if (refTargets.length) {
    const paths = [...new Set(refTargets.flatMap((t) => [t.path, ...refsOf(t)]))];
    const all = loadBodies(paths, MAX_FULL_CONTEXT_CHARS, { notes: false });
    if (paths.every((p) => all.loadedPaths.has(p))) jobs.push({ batch: all, targets: refTargets });
    else
      for (const t of refTargets) {
        // 이번에 바뀐 바깥 파일을 앞에 — 안 바뀐 큰 파일이 예산을 채워 고친 파일이 빠지면 영영 OPEN이다
        const refs = [...refsOf(t)].sort((a, b) => Number(deltaFiles.has(b)) - Number(deltaFiles.has(a)));
        const b = loadBodies([t.path, ...refs], MAX_FULL_CONTEXT_CHARS);
        if (b.loadedPaths.has(t.path) && b.loaded > 1) jobs.push({ batch: b, targets: [t] });
      }
  }
  const refDone = new Set(jobs.flatMap((j) => j.targets));
  // 테스트와 함께 싣지 못한 test-gap 지적은 테스트 없이 묻지 않는다 — 전체 리뷰·미기록 라운드라도. 증분에서
  // 지적 파일 자체가 바뀌었을 때만 그 파일로 본다(코드가 사라져 지적이 무의미해졌을 수 있다)
  const plain = candidates.filter(
    (t) =>
      !refDone.has(t) &&
      (gapSet.has(t)
        ? effectiveMode === "incremental" && deltaFiles.has(t.path)
        : recheckAll || deltaFiles.has(t.path)),
  );
  const recheckBatches = plain.length ? c.bodyBatches(plain.map((t) => t.path)) : [];
  // 코드를 실은 파일의 지적만 재확인한다 — 크기 한도로 빠진 파일은 코드 없이 "고쳐짐"으로 닫힐 수 있다
  for (const batch of recheckBatches) {
    const targets = plain.filter((t) => batch.loadedPaths.has(t.path));
    if (targets.length) jobs.push({ batch, targets });
  }
  const recheckable = [...new Set(jobs.flatMap((j) => j.targets))];
  if (candidates.length > recheckable.length) {
    log(`🔄 코드를 싣지 못해 재확인에서 뺀 지적 ${candidates.length - recheckable.length}건 — 열어 둡니다`);
  }
  // push든 명령이든 고쳐진 것부터 닫고 시작한다(첫 라운드에는 대상이 없다)
  for (const { batch, targets: all } of jobs) {
    // 앞 묶음에서 이미 닫힌 지적은 다시 묻지 않는다
    const targets = all.filter((t) => !t.closed);
    if (!targets.length) continue;
    const res = await gemini.ask(
      recheckPrompt({
        targets,
        fileBodies: batch.text,
        range: range || headSha.slice(0, 7),
      }),
      RECHECK_SCHEMA,
      `재확인 ${targets.length}건`,
    );
    // 재확인이 실패한 채 검토 표식을 남기면, 다음 증분이 그 파일을 안 건드리는 한 고쳐진 지적이
    // 다시는 재확인되지 않아 status가 failure에 묶인다 — 라운드를 error로 끝내 표식을 남기지 않는다
    // 빈 checks도 실패다 — 대상이 있는데 판정이 없으면 고친 지적을 하나도 못 닫은 채 표식만 남는다
    if (!Array.isArray(res.json?.checks) || !res.json.checks.length) {
      throw new Error(`재확인 실패 — 판정을 받지 못함. 마지막 오류: ${res.error || "빈 checks"}`);
    }
    gemini.prefer(res.model);
    for (const { thread: t, reason } of fixedFromRecheck(targets, res.json.checks)) {
      const reply = await post(`/pulls/${prNumber}/comments/${t.commentId}/replies`, {
        body: renderFixedReply(headSha, reason),
      });
      if (!reply.ok) {
        warn(`⚠️ 해결 답글 실패(${reply.status}) — 스레드를 열어 둡니다: ${t.path}`);
        continue;
      }
      // 닫지 못했으면 해결로 세지 않는다 — 본문은 "수렴", status는 failure로 어긋난다
      if (!(await c.closeThread(t, reply))) continue;
      t.closed = true;
      fixed.push({ ...t, reason }); // 본문의 "해결 확인" 목록이 사유를 적는다
    }
  }
  if (recheckable.length) log(`🔄 재확인 ${recheckable.length}건 — 해결 ${fixed.length}`);

  // ── 리뷰 ──────────────────────────────────────────────────
  const open = threads.filter((t) => !t.closed);
  /**
   * diff 밖 호출부 — 리뷰어가 보는 diff 기준으로 센다. 승격 묶음은 묶음마다: 다른 묶음의 파일을 "이미 diff에
   * 있다"고 빼면 이 묶음의 리뷰어는 그 호출부를 어디서도 못 본다(#127 회귀), 예산도 묶음마다 따로.
   */
  const callSitesFor = (diff, inDiff) => {
    // 심볼이 먼저, 테이블은 남는 예산으로 — 테이블은 "행의 의미가 바뀐" 변경을 잡는 보조 신호다
    const lookups = [
      ...changedSymbols(diff).map((name) => ({ name, label: name })),
      ...changedTables(diff).map((name) => ({ name, label: `테이블 ${name}` })),
    ];
    if (!tree || !lookups.length) return "";
    const blocks = [];
    for (const { name, label } of lookups) {
      // 증분 라운드의 리뷰어는 이번에 바뀐 파일만 본다 — 그 밖의 PR 파일도 "바깥"으로 보여 줘야 한다
      const block = callSiteBlock(name, repo.grep(name, tree), inDiff, { label });
      if (!block) continue;
      if (blocks.join("\n\n").length + block.length > MAX_CALLSITE_CHARS) continue; // 큰 블록 하나가 뒤의 작은 것까지 막지 않게
      blocks.push(block);
    }
    return blocks.join("\n\n");
  };

  let review = { summary: "", findings: [], verdict: "COMMENT" };
  let unreviewed = false; // 실을 diff가 없어서가 아니라 너무 커서 못 봤다
  // 일부 파일만 한도로 빠졌다 — 실린 파일의 리뷰는 올리되 검토 표식은 남기지 않는다. 남기면 다음 push부터
  // 증분이라 빠진 파일은 PR이 끝날 때까지 아무도 안 본다
  const partial = Boolean(packed.text.trim()) && packed.skipped.length > 0;
  if (partial)
    warn(
      `⚠️ diff가 한도(${MAX_DIFF_CHARS}자)를 넘어 일부 파일을 빼고 리뷰합니다: ${packed.skipped.join(", ")}`,
    );
  let reviewModel = null;
  if (packed.text.trim()) {
    const got = [];
    const todo = units.filter((u) => u.packed.text.trim());
    for (const [i, u] of todo.entries()) {
      // 묶음이 여럿이면 그 묶음의 파일 전문만 싣는다 — 모든 묶음에 전체를 실으면 한도를 넘는다
      const unitFiles = todo.length > 1 ? diffFiles(u.diff) : prFiles;
      const res = await gemini.ask(
        reviewPrompt({
          rules,
          pr: { number: prNumber, title: pr.title, body: promo ? u.note : pr.body },
          mode: effectiveMode,
          diff: u.packed.text,
          skipped: u.packed.skipped,
          callSites: todo.length > 1 ? callSitesFor(u.diff, unitFiles) : callSitesFor(reviewDiff, deltaFiles),
          // 전체 리뷰에도 바뀐 파일 전문을 싣는다 — 훅만 보고는 "다른 경로가 이미 처리하나"를 알 수 없다
          fileBodies:
            effectiveMode === "incremental"
              ? fileBodies([...deltaFiles])
              : fileBodies([...unitFiles], MAX_FULL_CONTEXT_CHARS),
          openFindings: open,
          range,
        }),
        REVIEW_SCHEMA,
        `${effectiveMode === "incremental" ? "증분 리뷰" : "전체 리뷰"}${todo.length > 1 ? ` ${i + 1}/${todo.length}` : ""}`,
      );
      if (!res.json) throw new Error(`모든 Gemini 모델 호출 실패. 마지막 오류: ${res.error}`);
      got.push(res.json);
      reviewModel = res.model;
      gemini.prefer(res.model);
    }
    review = mergeReviews(got);
  } else {
    if (packed.skipped.length) {
      unreviewed = true;
      warn(`⚠️ diff가 한도(${MAX_DIFF_CHARS}자)를 넘어 실을 파일이 없습니다: ${packed.skipped.join(", ")}`);
      review.summary = `diff가 커서 리뷰하지 못했습니다(제외: ${packed.skipped.join(", ")}). PR을 나누거나 \`/gemini review\`로 다시 요청하세요.`;
    } else {
      log("ℹ️ 이 PR의 파일에 바뀐 내용이 없어(merge·rebase·lockfile만?) 리뷰를 건너뜁니다.");
      review.summary = "리뷰할 소스 변경이 없습니다(lockfile·merge·rebase만 바뀜).";
    }
  }

  // 증분 라운드의 nit은 버린다 — 고친 코드에서 다시 nit이 나와 루프가 끝나지 않는다(검증이 nit으로
  // 낮춘 것도 아래에서 한 번 더 거른다)
  // 생성 문서·lockfile의 지적도 버린다 — 전문을 싣지 않으니 검증·재확인·대화 어디서도 닫을 수 없어
  // 차단 스레드가 영영 남는다(그 파일들은 CI가 재생성해 대조한다)
  const dropNits = (list) =>
    list.filter(
      (f) => !isNoiseFile(f.file || "") && (effectiveMode !== "incremental" || sevKey(f.severity) !== "nit"),
    );
  let findings = dropNits(Array.isArray(review.findings) ? review.findings : []);

  // ── 검증 ──────────────────────────────────────────────────
  let refutedCount = 0;
  // 바깥 파일을 가리킨 지적은 그 파일과 한 묶음으로 검증한다 — 묶음이 갈리면 지적은 바깥 파일 없이 검증되고,
  // 바깥 파일만 실린 묶음은 검증할 지적 없이 모델을 부른다. 못 실은 파일에는 "단정하지 말 것" 안내를 붙인다.
  // test-gap 지적은 PR이 바꾼 테스트 파일도 바깥 파일처럼 함께 싣는다 — 지적은 구현 파일에 걸리는데 근거는 테스트에
  // 있어, 지적 파일만 실으면 검증이 "테스트를 못 봐 단정할 수 없음(가능성)"으로 남긴다(#173)
  // 이번에 바뀐 테스트를 앞에 — 앞 라운드에 바뀐 큰 테스트가 예산을 채워 이번 push의 테스트가 밀리지 않게
  const prTests = [...prFiles]
    .filter((p) => isTestPath(p) && c.has(p))
    .sort((a, b) => Number(deltaFiles.has(b)) - Number(deltaFiles.has(a)));
  const refsOfFinding = new Map(
    findings.map((f) => [
      f,
      [
        ...new Set([
          ...refPaths(f.description, f.file, c.has),
          ...(isGap(f) ? prTests.filter((p) => p !== f.file) : []),
        ]),
      ],
    ]),
  );
  const plainFindings = findings.filter((f) => !refsOfFinding.get(f).length);
  const verifyJobs = (plainFindings.length ? c.bodyBatches(plainFindings.map((f) => f.file)) : []).map(
    (batch) => ({ batch, subset: plainFindings.filter((f) => batch.loadedPaths.has(f.file)) }),
  );
  // 바깥 파일 지적은 다 실리면 한 번에 묻고(재확인의 refTargets와 같다), 넘칠 때만 지적별로 나눈다.
  // test-gap과 그 밖의 바깥 파일 지적은 따로 묶는다 — 섞으면 바깥 파일 지적에도 테스트가 실리고, 큰 테스트 하나가
  // 두 무리를 함께 지적별 호출로 쪼갠다(재확인의 gapTargets·refTargets와 같다)
  const refFindings = findings.filter((x) => refsOfFinding.get(x).length);
  for (const pool of [refFindings.filter(isGap), refFindings.filter((f) => !isGap(f))]) {
    if (!pool.length) continue;
    const paths = [...new Set(pool.flatMap((f) => [f.file, ...refsOfFinding.get(f)]))];
    const all = loadBodies(paths, MAX_FULL_CONTEXT_CHARS, { notes: false });
    if (paths.every((p) => all.loadedPaths.has(p))) verifyJobs.push({ batch: all, subset: pool });
    else
      for (const f of pool) {
        const batch = loadBodies([f.file, ...refsOfFinding.get(f)], MAX_FULL_CONTEXT_CHARS);
        if (batch.loadedPaths.has(f.file)) verifyJobs.push({ batch, subset: [f] });
      }
  }
  if (findings.length && !verifyJobs.length) {
    log("🔬 지적한 파일을 하나도 싣지 못해 검증을 건너뜁니다 — 코드 없이 폐기하지 않습니다.");
  }
  // 코드를 실은 파일의 지적만 검증한다 — 나머지는 그대로 둔다(코드 없이 폐기·버튼 부여를 하지 않게)
  const checked = [];
  const kept = [];
  for (const { batch, subset } of verifyJobs) {
    if (!subset.length) continue;
    checked.push(...subset);
    const res = await gemini.ask(
      verifyPrompt({ rules, findings: subset, fileBodies: batch.text }),
      VERIFY_SCHEMA,
      `검증 ${subset.length}건`,
      {
        limit: 2, // 쿼터가 말랐으면 아래로 더 내려가 봐야 같은 답이다
      },
    );
    if (Array.isArray(res.json?.checks) && res.json.checks.length) {
      const v = applyVerification(subset, res.json.checks);
      kept.push(...v.kept);
      refutedCount += v.refuted;
    } else {
      kept.push(...subset);
      log("🔬 검증 결과가 없어 1차 지적을 그대로 씁니다(수정 제안 버튼은 달지 않습니다).");
    }
  }
  if (checked.length) {
    findings = dropNits([...kept, ...findings.filter((f) => !checked.includes(f))]);
    log(`🔬 검증 — 유지 ${findings.length} · 폐기 ${refutedCount}`);
  }

  // ── 중복 제거·배치 ─────────────────────────────────────────
  // 본문 지문은 봇의 리뷰에서만 — 남의 리뷰에 지문을 미리 적어 두면 진짜 지적이 "중복"으로 버려진다
  const botBodies = reviews.filter((r) => isBotLogin(r.user?.login)).map((r) => r.body);
  const seen = new Set([...threads.map((t) => t.sig), ...bodyFingerprints(botBodies)]);
  // 이번 라운드 안의 같은 지문도 거른다 — 검증이 줄을 보정해 두 지적이 한 지문이 될 수 있다
  // 올린 라운드를 지적에 적는다 — 라운드 상한(policy.strictRounds) 판정이 이것을 읽는다
  const fresh = findings
    .filter((f) => {
      const sig = fingerprint(f);
      if (seen.has(sig) || isNearDuplicate(f, open)) return false;
      seen.add(sig);
      return true;
    })
    .map((f) => ({ ...f, round: history.rounds + 1 }));
  const dupCount = findings.length - fresh.length;
  const placed = placeFindings(fresh, lineMap, prFiles);
  log(
    `🧾 새 지적 ${fresh.length} (줄 ${placed.inline.length} · 수정 제안 ${placed.inline.filter((f) => f.anchor).length} · 파일 ${placed.file.length} · 본문 ${placed.body.length}) · 중복 ${dupCount}`,
  );

  // 승격 PR에서 못 본 커밋 — diff를 못 받았거나, 한도로 빠진 파일을 건드렸다
  const blocked = promo ? promo.blockedFor(packed.skipped) : [];
  // 일부를 못 본 라운드는 success가 되지 않는다 — 승격 PR은 파일이 아니라 막은 커밋 수로 센다
  const finish = (s) =>
    promo ? promo.decorate(s, packed.skipped) : partial ? partialStatus(s, packed.skipped.length) : s;
  // status는 올리기 전에 미리 계산한다 — 본문에 적어야 하므로. 올린 뒤 스레드로 다시 센 값과 같다.
  const projectedBase = computeStatus(
    [...threads, ...[...placed.inline, ...placed.file].map((f) => asThread(f))],
    failOn,
    policy,
  );
  // 승격 PR은 못 본 커밋을 finish(promo.decorate)가 센다 — 여기서 덮으면 열린 차단 지적의 failure가 error로 내려간다
  if (unreviewed && !promo) {
    projectedBase.state = "error";
    projectedBase.description = "diff가 커서 리뷰하지 못함 — PR을 나누거나 /gemini review";
  }
  const projected = finish(projectedBase);
  const incomplete = partial || blocked.length > 0;
  const renderArgs = {
    reviewed: !unreviewed && !incomplete,
    // 소스 변경이 없어 리뷰를 건너뛴 라운드 — 증분 커서(검토 표식)는 옮기되 라운드 수에는 세지 않는다(roundHistory)
    noop: !packed.text.trim() && !packed.skipped.length,
    // 일부 파일을 못 본 라운드는 승인 권고를 찍지 않는다 — 아래의 "미검토" 상태와 어긋난다
    review: incomplete && review.verdict === "APPROVE" ? { ...review, verdict: "COMMENT" } : review,
    mode: promo ? "promotion" : effectiveMode,
    round: history.rounds + 1,
    range,
    dupCount,
    refutedCount,
    fixed,
    status: projected,
    skippedFiles: packed.skipped,
    model: reviewModel || "—",
    degraded: Boolean(reviewModel) && reviewModel !== gemini.intended,
    intendedModel: gemini.intended,
    headSha,
    now,
    usage: gemini.usage,
  };

  // ── 등록 ──────────────────────────────────────────────────
  // event는 언제나 COMMENT — 봇의 APPROVE는 사람 리뷰를 대신하고, REQUEST_CHANGES는 병합을 막는다.
  // 수렴 여부는 리뷰 판정이 아니라 커밋 status로 말한다.
  const inlineComment = (f) => {
    const a = f.anchor;
    return {
      path: f.file,
      side: "RIGHT",
      body: renderFinding(f),
      ...(a
        ? { line: a.end, ...(a.start < a.end ? { start_line: a.start, start_side: "RIGHT" } : {}) }
        : { line: Number(f.line) }),
    };
  };
  let postRes = await post(`/pulls/${prNumber}/reviews`, {
    commit_id: headSha,
    event: "COMMENT",
    body: renderBody({ ...renderArgs, placed }),
    comments: placed.inline.map(inlineComment),
  });
  if (!postRes.ok && placed.inline.length) {
    // 줄 하나가 틀리면 리뷰 전체가 422 — 줄 지적을 파일 스레드로 내려 다시 올린다.
    // 파일 스레드에는 suggestion을 달 수 없으므로 앵커를 떼어 참고 코드 블록으로 바꾼다.
    warn(`⚠️ 인라인 거절(${postRes.status}) — 파일 스레드로 내립니다: ${await postRes.text()}`);
    placed.file.push(
      ...placed.inline.map(({ anchor: _a, ...f }) => ({
        ...f,
        noAnchorWhy: "줄 코멘트가 거절돼 파일 스레드라",
      })),
    );
    placed.inline = [];
    postRes = await post(`/pulls/${prNumber}/reviews`, {
      commit_id: headSha,
      event: "COMMENT",
      body: renderBody({ ...renderArgs, placed }),
    });
  }
  if (!postRes.ok) throw new Error(`리뷰 등록 실패: ${postRes.status} ${await postRes.text()}`);

  const lost = [];
  for (const f of placed.file) {
    const r = await post(`/pulls/${prNumber}/comments`, {
      body: renderFinding(f),
      commit_id: headSha,
      path: f.file,
      subject_type: "file",
    });
    if (!r.ok) {
      warn(`⚠️ 파일 스레드 실패(${r.status}) ${f.file}: ${await r.text()}`);
      lost.push(f);
    }
  }
  // 스레드로 못 올린 지적은 PR 코멘트로라도 남긴다 — 로그에만 남으면 아무도 못 본다(status에는 안 잡힌다)
  if (lost.length) {
    const body = [
      `⚠️ 아래 ${lost.length}건은 파일 스레드로 올리지 못해 여기 남깁니다 — status 집계에는 들어가지 않습니다.`,
      ...lost.map((f) => `---\n\`${f.file}\`\n\n${renderFinding(f).replace(/<!--[\s\S]*?-->/g, "")}`),
    ].join("\n\n");
    const r = await post(`/issues/${prNumber}/comments`, { body });
    if (!r.ok) warn(`⚠️ 대체 코멘트도 실패(${r.status}) — 위 지적은 로그에만 남습니다.`);
  }

  // 못 올린 차단 지적이 있으면 이 라운드를 "검토됨"으로 남기지 않는다 — 표식이 남으면 다음 push는 증분이라
  // 그 지적을 다시 찾지 않고, 같은 커밋의 재실행은 status만 세어 success로 덮는다. 표식을 뺀 본문으로 고쳐
  // 쓰면 다음 실행이 미기록 라운드로 보고 전체를 다시 본다.
  if (lost.length) {
    // 고쳐 쓰는 본문은 실제로 올라간 지적과, 곧 찍힐 status에 맞춘다 — 못 올린 지적을 "스레드로 달았다"고 하지 않게.
    // 일부를 못 본 라운드·승격 PR(지적이 전부 파일 스레드)·비차단 지적의 실패도 마찬가지다.
    const dropReviewed = blockingCount(lost, failOn, policy) > 0;
    const lostSet = new Set(lost);
    const postedOnly = { ...placed, file: placed.file.filter((f) => !lostSet.has(f)) };
    const fixedStatus = lostStatus(
      finish(
        computeStatus(
          [...threads, ...[...postedOnly.inline, ...postedOnly.file].map(asThread)],
          failOn,
          policy,
        ),
      ),
      lost,
      failOn,
      policy,
    );
    const id = (await postRes.json().catch(() => null))?.id;
    const r = id
      ? await post(
          `/pulls/${prNumber}/reviews/${id}`,
          {
            body: renderBody({
              ...renderArgs,
              reviewed: renderArgs.reviewed && !dropReviewed,
              status: fixedStatus,
              placed: postedOnly,
            }),
          },
          "PUT",
        )
      : null;
    if (!r?.ok)
      warn(
        dropReviewed && renderArgs.reviewed
          ? `⚠️ 리뷰 본문의 검토 표식을 빼지 못함(${r?.status ?? "id 없음"}) — 다음 실행은 /gemini review로`
          : `⚠️ 리뷰 본문을 등록 결과에 맞춰 고쳐 쓰지 못함(${r?.status ?? "id 없음"})`,
      );
  }

  // 실제로 올라간 것으로 다시 센다 — 파일 스레드가 거절됐다면 그만큼 빠진다
  threads = await c.loadThreads();
  // 스레드로 못 올린 차단 지적은 위 집계에서 빠진다 — 그것만으로 success가 되지 않게
  const status =
    unreviewed && !promo
      ? projected
      : lostStatus(finish(computeStatus(threads, failOn, policy)), lost, failOn, policy);
  await c.setStatus(status.state, status.description);
  log(
    `✅ 라운드 ${history.rounds + 1} 완료 — status ${status.state}: ${status.description} · ${usageLine(gemini.usage)}`,
  );
  return {
    mode: effectiveMode,
    status,
    fixed: fixed.length,
    posted: fresh.length,
    suggested: placed.inline.filter((f) => f.anchor).length,
    skipped: packed.skipped,
    usage: gemini.usage,
  };
}

/**
 * 승격 PR 라운드 — 커밋마다 검토 이력을 확인하고, 이력이 없는 커밋의 변경만 리뷰 라운드로 보낸다.
 * 결과(검토가 끝난 PR·새로 본 커밋·막은 커밋)는 status 설명과 요약 코멘트 한 건에 남긴다.
 */
async function promotionRound(c) {
  const { env, pr, prNumber, headSha, log, warn, gh, post } = c;
  await c.setStatus("pending", "승격 PR — 커밋마다 리뷰 이력 확인 중");

  // pulls/commits는 250개까지만 준다 — 다 못 읽었으면 빠진 커밋을 검토된 것으로 칠 수 없다
  const raw = [];
  for (let page = 1; page <= 3; page += 1) {
    const batch = await c.ghJson(`/pulls/${prNumber}/commits?per_page=100&page=${page}`);
    raw.push(...batch);
    if (batch.length < 100) break;
  }
  if (typeof pr.commits === "number" && raw.length < pr.commits) {
    throw new Error(`승격 PR의 커밋을 다 읽지 못함(${raw.length}/${pr.commits}) — 승격을 나눌 것`);
  }
  const commits = raw.map((x) => ({ sha: x.sha, message: x.commit?.message || "" }));

  // 검토 이력은 기본 브랜치에 병합된 PR에서 찾는다 — head 브랜치로 잡으면 승격을 나눈 임시 브랜치
  // (promote/part-1 → deploy)에서 main에 병합된 PR 이력이 전부 무시된다
  const mainRef = env.AI_REVIEW_PROMOTION_SOURCE || pr.base?.repo?.default_branch || "main";
  const prOf = new Map();
  const statusOf = new Map();
  for (const { sha } of commits) {
    const src = sourcePr(await c.ghJson(`/commits/${sha}/pulls`), { sha, mainRef, selfNumber: prNumber });
    prOf.set(sha, src);
    // status를 읽지 못하면 검토 안 된 것으로 둔다 — 다시 보는 쪽이 안전하다
    if (src && !statusOf.has(src.head.sha))
      statusOf.set(src.head.sha, (await c.statusAt(src.head.sha))?.state ?? null);
  }
  const { reviewedPrs, unreviewed } = classifyPromotion(commits, { prOf, statusOf });
  log(
    `🚀 승격 PR — 커밋 ${commits.length}개 · 검토된 PR ${reviewedPrs.length}개 · 다시 볼 커밋 ${unreviewed.length}개`,
  );

  // 다시 볼 커밋의 diff를 하나씩 받는다 — 커밋 하나의 diff는 PR 전체보다 훨씬 작다.
  // 한도는 커밋 단위로 잰다: 커밋 diff를 통째로 싣거나 통째로 막는다. 파일 이름으로 되짚지 않으니
  // 공백·비ASCII 경로처럼 diff 헤더를 못 읽는 파일도 "못 본 커밋"에서 빠지지 않는다.
  // 합쳐서 한도를 넘으면 묶음으로 나눠 묶음마다 리뷰한다 — 혼자 한도를 넘는 커밋만 막는다.
  const blockedList = [];
  const fetched = [];
  for (const u of unreviewed) {
    const res = await gh(`/commits/${u.sha}`, { headers: { Accept: "application/vnd.github.v3.diff" } });
    if (!res.ok) {
      warn(`⚠️ 커밋 ${u.sha.slice(0, 7)} diff 조회 실패(${res.status}) — 그 커밋은 막습니다`);
      blockedList.push({ ...u, reason: `diff 조회 실패(${res.status})` });
      continue;
    }
    const raw = await res.text();
    // 빈 커밋(--allow-empty·순변경 없는 merge)은 실을 것이 없다 — 줄바꿈만 붙여 가짜 청크를 만들지 않는다
    const diff = raw && !raw.endsWith("\n") ? `${raw}\n` : raw;
    const size = packDiff(diff, Number.POSITIVE_INFINITY).text.length; // lockfile·생성 문서는 세지 않는다
    fetched.push({ ...u, diff, size });
  }
  const { batches, blocked: tooBig } = batchCommits(fetched, MAX_DIFF_CHARS);
  for (const { diff: _d, size: _s, ...u } of tooBig) {
    warn(`⚠️ 커밋 ${u.sha.slice(0, 7)} diff 하나가 한도(${MAX_DIFF_CHARS}자)를 넘어 그 커밋은 막습니다`);
    blockedList.push({ ...u, reason: "커밋 하나의 diff가 한도를 넘어 싣지 못함" });
  }
  const parts = batches.flat();
  if (batches.length > 1)
    log(`📦 다시 볼 커밋 ${parts.length}개를 묶음 ${batches.length}개로 나눠 리뷰합니다`);
  const blockedFor = () => blockedList;
  // 방어선: 그래도 리뷰 라운드에서 빠진 파일이 나오면 그만큼 못 본 것으로 센다 — success가 되지 않게
  const decorate = (s, skipped = []) =>
    promotionStatus(s, {
      prs: reviewedPrs.length,
      fresh: parts.length,
      blocked: blockedList.length + new Set(skipped).size,
    });

  let result;
  const reviewDiff = parts.map((p) => p.diff).join("");
  if (packDiff(reviewDiff, Number.POSITIVE_INFINITY).text.trim()) {
    const noteFor = (batch, i) =>
      [
        `승격 PR(${pr.head?.ref || mainRef}→${pr.base.ref})입니다. 각 PR에서 AI 리뷰를 통과한 커밋은 뺐고, 아래 diff는 검토 이력이 없는 커밋 ${batch.length}개의 변경을 커밋 순서대로 이어 붙인 것입니다(같은 파일이 여러 번 나올 수 있습니다):`,
        ...(batches.length > 1
          ? [
              `(묶음 ${i + 1}/${batches.length} — 다시 볼 커밋 ${parts.length}개가 한도를 넘어 나눠 보냅니다. 다른 묶음의 커밋은 따로 리뷰하니, 여기 없는 커밋을 "못 봤다"고 적지 마세요.)`,
            ]
          : []),
        ...batch.map((p) => `- ${p.sha.slice(0, 7)} ${p.message.split("\n")[0]} — ${p.why}`),
      ].join("\n");
    result = await reviewRound({
      ...c,
      ...(await c.prepare()),
      mode: "full",
      promo: {
        diff: reviewDiff,
        batches: batches.map((b, i) => ({ diff: b.map((p) => p.diff).join(""), note: noteFor(b, i) })),
        blockedFor,
        decorate,
      },
    });
  } else {
    // 모델을 부르지 않는다(실을 변경이 없다) — 남은 지적(이전 승격 라운드의 것)만 센다
    if (env.TRIGGER_COMMENT_ID) {
      await post(`/issues/comments/${env.TRIGGER_COMMENT_ID}/reactions`, { content: "eyes" }).catch(() => {});
    }
    const status = decorate(computeStatus(await c.loadThreads(), c.failOn, c.policy));
    await c.setStatus(status.state, status.description);
    result = { status, skipped: [] };
  }

  const blocked = blockedList;
  const fresh = parts;
  await upsertPromotionComment(
    c,
    renderPromotionComment({
      headSha,
      status: result.status,
      reviewedPrs,
      fresh,
      blocked,
      skippedFiles: result.skipped || [],
    }),
  );
  log(`✅ 승격 PR — status ${result.status.state}: ${result.status.description}`);
  return {
    ...result,
    mode: "promotion",
    reviewedPrs: reviewedPrs.map((p) => p.number),
    fresh: fresh.map((p) => p.sha),
    blocked: blocked.map((p) => p.sha),
  };
}

/** 승격 PR 요약 코멘트 — 있으면 고쳐 쓰고 없으면 단다. 실패해도 status는 이미 남았으니 경고만 */
async function upsertPromotionComment(c, body) {
  const { prNumber, gh, post, warn } = c;
  let existing = null;
  for (let page = 1; page <= 10 && !existing; page += 1) {
    const res = await gh(`/issues/${prNumber}/comments?per_page=100&page=${page}`);
    if (!res.ok) break;
    const batch = await res.json();
    existing = batch.find((x) => isBotLogin(x.user?.login) && String(x.body || "").startsWith(PROMOTION_TAG));
    if (batch.length < 100) break;
  }
  const r = existing
    ? await post(`/issues/comments/${existing.id}`, { body }, "PATCH")
    : await post(`/issues/${prNumber}/comments`, { body });
  if (!r.ok) warn(`⚠️ 승격 요약 코멘트 실패(${r.status}) — status 설명만 남습니다`);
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
