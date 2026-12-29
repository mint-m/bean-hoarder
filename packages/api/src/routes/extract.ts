// AI 인식 대행 — 사용자가 본인 키를 넣지 않아도 하루 몇 번은 AI로 채워 준다.
//
// 키는 Cloudflare secret(GEMINI_API_KEY)으로만 존재하며 브라우저로 절대 내려가지 않는다.
// 본인 키를 넣은 사용자는 이 경로를 쓰지 않는다 — 브라우저에서 Google로 직접 가고 제한도 없다.
// 프롬프트·응답 해석은 두 경로가 @bnhd/autofill/ai 한 곳을 공유한다(결과가 갈리면 안 되므로).
import {
  AI_ENDPOINT,
  AI_IMAGE_MAX_BYTES,
  AI_IMAGE_MIME,
  AI_MODELS,
  type AiInput,
  aiRequestBody,
  parseAiResponse,
  shouldTryNextModel,
} from "@bnhd/autofill/ai";
import type { Context } from "hono";
import { createDb } from "../db";
import type { AppEnv } from "../env";
import { AI_QUOTA_ERROR, exhaustedScope, releaseAiCall, reserveAiCall } from "../lib/ai-quota";
import { json } from "../lib/http";

/** 요청 본문 상한 — /api/fetch가 20,000자로 자르므로 그보다 넉넉히 잡고 그 위는 자른다. */
const MAX_TEXT = 30_000;

/**
 * 요청 본문 전체의 상한 — 사진(base64는 원본의 4/3배)과 텍스트 30k자(UTF-8 최대 90KB)를 모두 담고 남는다.
 * JSON을 파싱하기 전에 거른다 — 수십 MB를 메모리에 올린 뒤에 버리지 않게(readJsonLimited).
 */
const MAX_BODY_BYTES = Math.ceil((AI_IMAGE_MAX_BYTES * 4) / 3) + 64 * 1024;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** base64 문자열이 디코드되면 몇 바이트인지 — 실제로 디코드하지 않고 길이로 센다 */
function base64Bytes(data: string): number {
  const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - pad;
}

/** 본문 상한을 넘었을 때의 문구 — 사진·텍스트 어느 쪽이든 맞게 */
const TOO_LARGE = "요청이 너무 큽니다.";

/**
 * 본문을 상한까지만 읽어 JSON으로 푼다. Content-Length는 빠른 탈출구일 뿐이다 — chunked·HTTP/2 요청은
 * 헤더가 없거나 믿을 수 없으므로, 스트림을 읽으며 바이트를 세다가 상한을 넘는 순간 끊고 413을 던진다.
 */
async function readJsonLimited(req: Request): Promise<unknown> {
  if (Number(req.headers.get("Content-Length") || 0) > MAX_BODY_BYTES) throw new BadImage(TOO_LARGE, 413);
  if (!req.body) throw new BadImage("잘못된 요청입니다.", 400);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new BadImage(TOO_LARGE, 413);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const ch of chunks) {
    bytes.set(ch, at);
    at += ch.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * 선언한 형식과 실제 바이트가 맞는지 — 앞 16글자(12바이트)만 풀어 매직 바이트를 본다.
 * 아무 base64나 상위로 보내 Google의 400을 받는 헛호출을 하루 몫 예약 전에 막는다.
 */
function matchesMagic(mimeType: string, data: string): boolean {
  let head: number[];
  try {
    head = [...atob(data.slice(0, 16))].map((ch) => ch.charCodeAt(0));
  } catch {
    return false;
  }
  const starts = (sig: number[], from = 0) => sig.every((b, i) => head[from + i] === b);
  if (mimeType === "image/jpeg") return starts([0xff, 0xd8, 0xff]);
  if (mimeType === "image/png") return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mimeType === "image/webp")
    return starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8);
  return false;
}

/** 사진 입력의 형식 오류 — 상태 코드를 함께 실어 한 곳에서 응답한다 */
class BadImage extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 | 415,
  ) {
    super(message);
  }
}

/**
 * 사진 입력 검사 — 허용 MIME, 올바른 base64, 바이트 상한, 선언 형식과 맞는 매직 바이트.
 * 상위를 부르기 전에, 하루 몫을 예약하기 전에 거른다. 머리만 맞고 속이 깨진 사진은 Google이 400을 주는데,
 * 그건 보낸 쪽 입력 탓이라 몫을 되돌려 주지 않는다(아래 extractWithAi).
 */
function parseImage(raw: unknown): { mimeType: string; data: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BadImage("잘못된 요청입니다.", 400);
  const { mimeType, data } = raw as { mimeType?: unknown; data?: unknown };
  if (typeof mimeType !== "string" || typeof data !== "string") throw new BadImage("잘못된 요청입니다.", 400);
  if (!AI_IMAGE_MIME.includes(mimeType)) throw new BadImage("지원하지 않는 사진 형식입니다.", 415);
  if (!data || data.length % 4 !== 0 || !BASE64.test(data)) throw new BadImage("잘못된 요청입니다.", 400);
  if (base64Bytes(data) > AI_IMAGE_MAX_BYTES) throw new BadImage("사진이 너무 큽니다.", 413);
  if (!matchesMagic(mimeType, data)) throw new BadImage("사진 내용이 형식과 맞지 않습니다.", 415);
  return { mimeType, data };
}

/** 상위 호출 전체의 마감 시한 — 후보를 몇 개 시도하든 이 안에서 끝낸다. */
const DEADLINE_MS = 20_000;

/**
 * 구조화 로그 — app.ts의 5xx 로깅과 같은 모양이라 `wrangler pages deployment tail`에서 함께 읽힌다.
 *
 * 이 경로의 실패는 응답으로 돌려줄 뿐 던지지 않아 onError를 타지 않고, 클라이언트는 설계상 조용히
 * 규칙 기반으로 내려간다. 그래서 여기서 남기지 않으면 기능이 통째로 죽어도 **아무 흔적이 없다** —
 * 실제로 그 상태로 한 릴리스를 보냈다. 로그가 이 기능의 유일한 계기판이다.
 */
function logAi(msg: string, extra: Record<string, unknown> = {}): void {
  console.error(JSON.stringify({ level: "error", msg, path: "/api/extract", ...extra }));
}

export async function extractWithAi(c: Context<AppEnv>): Promise<Response> {
  const apiKey = (c.env.GEMINI_API_KEY || "").trim();
  // 키를 안 넣은 배포에서도 서비스는 정상 동작해야 한다 — 클라이언트가 규칙 기반으로 폴백한다.
  // 다만 "키를 넣었다고 생각하는데 안 넣힌" 경우와 구분되지 않으므로 로그에는 남긴다.
  if (!apiKey) {
    logAi("GEMINI_API_KEY가 바인딩되지 않았다 — AI 대행이 꺼진 채로 동작 중");
    return json({ ok: false, error: "AI 인식이 설정되지 않았습니다.", fallback: true }, 503);
  }

  // 입력은 텍스트(`text`) 또는 사진(`image: { mimeType, data }`) 중 하나 — 둘 다 오면 무엇을 읽을지 모호하므로 400.
  // 사진도 하루 몫 1회로 센다(#1): 긴 변 1,536px로 줄인 사진은 약 1,200토큰이라 2만 자 페이지 텍스트보다 작거나 비슷하다.
  let input: AiInput;
  try {
    const body = (await readJsonLimited(c.req.raw)) as { text?: unknown; image?: unknown } | null;
    if (body?.image != null) {
      if (body.text != null) throw new BadImage("잘못된 요청입니다.", 400);
      input = { image: parseImage(body.image) };
    } else {
      // 문자열만 받는다 — String({})는 "[object Object]"가 되어 상위 호출과 하루 몫을 헛되이 쓴다
      if (body?.text != null && typeof body.text !== "string") throw new Error("text must be a string");
      const text = String(body?.text || "").slice(0, MAX_TEXT);
      if (!text.trim()) return json({ ok: false, error: "인식할 내용이 없습니다." }, 400);
      input = text;
    }
  } catch (e) {
    if (e instanceof BadImage) return json({ ok: false, error: e.message }, e.status);
    return json({ ok: false, error: "잘못된 요청입니다." }, 400);
  }
  const kind = typeof input === "string" ? "text" : "image";

  const user = c.get("user");
  const db = createDb(c.env.DB);

  // 먼저 자리를 예약한다 — 동시 요청이 몰려도 한도를 넘기지 않게 (판정 = 기록)
  const remaining = await reserveAiCall(db, user.usercode);
  if (remaining === null) {
    // scope는 화면이 문구를 고르는 데 쓴다 — 오늘 몫인지, 이번 달 몫인지, 서비스 전체 몫인지
    const scope = await exhaustedScope(db, user.usercode);
    return json({ ok: false, error: AI_QUOTA_ERROR, fallback: true, scope }, 429);
  }

  // 후보 모델을 순서대로 시도한다 — 같은 키라도 모델마다 404·429·503이 갈리므로(AI_MODELS 주석),
  // 하나만 부르면 그 모델이 막히는 날 기능 전체가 죽는다. 마감 시한은 후보 전체에 하나만 두어
  // 재시도가 Pages Functions 실행 시간을 밀어내지 않게 한다.
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  let lastError = "알 수 없는 오류";
  let lastStatus = 0;
  const requestBody = JSON.stringify(aiRequestBody(input)); // 후보마다 같은 본문 — 한 번만 만든다
  for (const model of AI_MODELS) {
    try {
      const res = await fetch(`${AI_ENDPOINT}/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: requestBody,
        signal: deadline,
      });
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
        candidates?: Array<{ finishReason?: string }>;
        usageMetadata?: unknown;
      } | null;
      if (res.ok) {
        try {
          return json({ ok: true, fields: parseAiResponse(body), remaining });
        } catch (e) {
          // 200인데 못 읽은 응답 — 종료 사유와 토큰 사용량(생각 토큰 포함)을 남겨야 상한·필터 중 무엇인지 가린다
          lastError = (e as Error).message;
          logAi("상위 응답 해석 실패", {
            model,
            kind,
            error: lastError,
            finishReason: body?.candidates?.[0]?.finishReason,
            usage: body?.usageMetadata,
          });
          break;
        }
      }
      lastError = body?.error?.message || `HTTP ${res.status}`;
      lastStatus = res.status;
      logAi("상위 모델 호출 실패", { model, kind, status: res.status, error: lastError });
      if (!shouldTryNextModel(res.status)) break;
    } catch (e) {
      // 네트워크 끊김·마감 시한 초과 — 후보를 바꿔도 같을 가능성이 높아 여기서 멈춘다
      lastError = (e as Error).message;
      logAi("상위 모델 호출 중 예외", { model, kind, error: lastError });
      break;
    }
  }
  // 우리 쪽 사정으로 실패했으면 사용자 몫을 깎지 않는다. 사진을 상위가 400으로 거절한 것은 예외다 —
  // 머리만 맞춘 깨진 사진을 반복해 보내면 몫을 하나도 쓰지 않고 서비스 키를 계속 부를 수 있다.
  if (!(kind === "image" && lastStatus === 400)) await releaseAiCall(db, user.usercode);
  return json({ ok: false, error: `AI 인식 실패 — ${lastError}`, fallback: true }, 502);
}
