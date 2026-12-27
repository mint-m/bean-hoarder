// AI 인식 할당량 — 서비스 키로 대신 호출해 주는 몫에만 건다.
//
// 왜 서비스 키를 두는가: 대부분의 사용자는 Google AI 키를 발급받지 않는다. 그러면 규칙 기반
// 파서만 돌아 인식률이 낮고, "AI 자동 채우기"라는 이 서비스의 핵심 편의가 사실상 없는 것이 된다.
// 그래서 키 없이 이 몫 안에서 쓰는 것을 기본으로 한다. 본인 키는 화면에서 권하지 않는다(설정의 개발자 기능에만 있다).
//
// 세 축으로 막는다 (budget.ts의 R2 백스톱과 같은 사고방식):
//   1) 계정별 하루 — 한 사람의 정상 사용 범위
//   2) 계정별 한 달 — 날마다 하루 몫을 다 쓰는 계정이 비용을 끌고 가지 못하게. 원두 등록은 한 달에 몇 번이면
//      충분해서 대부분은 닿지 않는다
//   3) 전역 하루   — 한 계정이 서비스 하루치를 독식하지 못하게. 운영자 키는 무료 등급이라
//      한도를 넘겨도 과금이 아니라 Google이 거절할 뿐이지만, 그러면 그날 모두가 못 쓰게 된다.
//      상한에 먼저 걸리게 해 "누가 다 썼는지 모르게 조용히 죽는" 상황을 피한다. 유료 키로 바꾸면 이 숫자가
//      곧 지출 상한이다 — 계정을 여러 개 만들어도 여기서 멈춘다.
//
// 본인 키를 넣은 사용자는 브라우저에서 Google로 직접 나가므로 이 카운터를 지나가지 않는다 —
// 제한도 없고, 서비스 할당량을 축내지도 않는다.
import { and, gt, inArray, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db";
import { schema } from "../db";

/** 한도 — 계정별 하루·한 달(서비스 키로 대신 호출해 주는 횟수)과 서비스 전역 하루. */
export interface AiQuota {
  readonly perAccount: number;
  /** 계정별 한 달 한도 — 생략하면 달 한도를 두지 않는다 */
  readonly perAccountMonth?: number;
  readonly global: number;
}
export const AI_QUOTA = { perAccount: 10, perAccountMonth: 30, global: 200 } as const satisfies AiQuota;

/** 무엇이 바닥났나 — 화면이 "오늘"·"이번 달"·"서비스 전체"를 구분해 말하게 429 응답에 싣는다 */
export type AiQuotaScope = "day" | "month" | "service";

export const AI_QUOTA_ERROR =
  "오늘 쓸 수 있는 AI 인식을 다 썼습니다. 설정에서 본인 키를 넣으면 제한 없이 쓸 수 있어요.";

/**
 * 1회 사용을 예약한다 — "판정 = 기록"을 원자적 UPSERT로 묶어 동시 요청에서도 한도를 지킨다
 * (체크 후 기록 사이의 TOCTOU 레이스 없음. ratelimit.ts와 같은 방식).
 * 날짜가 바뀌면 `reset_at`이 카운터를 리셋한다 — 버킷 키에 날짜를 넣지 않으므로 행은 계정 수만큼만
 * 생기고 영원히 쌓이지 않는다(#71). 한도는 인자로 받는다 — 테스트가 경계를 낮춰 검증할 수 있게.
 *
 * @returns 허용되면 남은 횟수, 한도를 넘었으면 null
 */
export async function reserveAiCall(
  db: Db,
  usercode: string,
  quota: AiQuota = AI_QUOTA,
): Promise<number | null> {
  // 하루 경계는 **한국 시간 자정**이다(#110) — 사용자가 "오늘"이라 읽는 날이 그날이다. UTC 자정이면 한국에서
  // 오전 9시에 풀려 밤 11시에 다 쓴 사람이 자정이 지나도 "0번 남음"을 본다. 저장하는 값은 여전히 D1 시계(UTC)
  // 문자열이다 — 위 비교(`reset_at <= datetime('now')`)와 같은 기준이어야 하므로, KST로 옮겨 날짜를 자른 뒤 다시 되돌린다.
  // 서비스가 한국 전용이라는 가정이 여기 두 줄에 있다.
  const nextDay = sql.raw("datetime('now', '+9 hours', '+1 day', 'start of day', '-9 hours')");
  const nextMonth = sql.raw("datetime('now', '+9 hours', 'start of month', '+1 month', '-9 hours')");

  async function bump(bucket: string, nextReset: SQL): Promise<number> {
    // reset_at이 지났으면 1로 시작, 아니면 +1. RETURNING으로 확정된 값을 그대로 돌려받는다.
    const row = await db.get<{ count: number }>(sql`
      INSERT INTO ai_usage (bucket, count, reset_at) VALUES (${bucket}, 1, ${nextReset})
      ON CONFLICT(bucket) DO UPDATE SET
        count = CASE WHEN reset_at <= datetime('now') THEN 1 ELSE count + 1 END,
        reset_at = CASE WHEN reset_at <= datetime('now') THEN ${nextReset} ELSE reset_at END
      RETURNING count
    `);
    return row?.count ?? Number.MAX_SAFE_INTEGER; // 값을 못 받으면 보수적으로 "초과"로 본다
  }

  const acctCount = await bump(accountBucket(usercode), nextDay);
  if (acctCount > quota.perAccount) return null;

  const monthLimit = quota.perAccountMonth ?? Number.POSITIVE_INFINITY;
  const monthCount = await bump(monthBucket(usercode), nextMonth);
  if (monthCount > monthLimit) {
    await giveBack(db, [accountBucket(usercode), monthBucket(usercode)]); // 전역은 아직 올리지 않았다
    return null;
  }

  const globalCount = await bump(globalBucket(), nextDay);
  if (globalCount > quota.global) {
    // 전역 한도에 막힌 것은 이 사용자의 잘못이 아니다 — 방금 예약한 계정 몫을 돌려준다.
    // (releaseAiCall은 전역도 함께 내리지만 여기선 그게 맞다 — 이미 한도를 넘겨 올라간 값이라
    // 되돌려도 한도와 같아 다음 요청은 계속 막힌다.)
    await releaseAiCall(db, usercode);
    return null;
  }

  return Math.min(quota.perAccount - acctCount, monthLimit - monthCount);
}

// 버킷 키는 날짜 없이 고정 — 하루 경계는 reset_at이 만든다(ratelimit.ts와 같은 장치). 예전에는 키에
// 날짜를 넣어 매일 새 행이 생겼고, 그러면 reset_at 분기는 절대 실행되지 않으면서 행만 쌓였다.
const accountBucket = (usercode: string) => `acct:${usercode}`;
const monthBucket = (usercode: string) => `month:${usercode}`; // `acct:`로 시작하지 않아야 한다 — 관리자 통계가 그 접두로 오늘 쓴 계정을 센다
const globalBucket = () => "global";

/** 호출이 실패했을 때 예약을 되돌린다 — 우리 잘못으로 사용자 몫을 깎지 않는다. */
export async function releaseAiCall(db: Db, usercode: string): Promise<void> {
  await giveBack(db, [globalBucket(), accountBucket(usercode), monthBucket(usercode)]);
}

async function giveBack(db: Db, buckets: string[]): Promise<void> {
  await db
    .update(schema.aiUsage)
    .set({ count: sql`MAX(${schema.aiUsage.count} - 1, 0)` })
    .where(inArray(schema.aiUsage.bucket, buckets));
}

/** 이 계정이 하루·한 달에 쓴 횟수 — 리셋 시각이 지난 행은 0으로 본다 */
async function usedByAccount(db: Db, usercode: string): Promise<{ day: number; month: number }> {
  const rows = await db
    .select({ bucket: schema.aiUsage.bucket, count: schema.aiUsage.count })
    .from(schema.aiUsage)
    .where(
      and(
        inArray(schema.aiUsage.bucket, [accountBucket(usercode), monthBucket(usercode)]),
        gt(schema.aiUsage.reset_at, sql`datetime('now')`),
      ),
    );
  const of = (bucket: string) => rows.find((r) => r.bucket === bucket)?.count ?? 0;
  return { day: of(accountBucket(usercode)), month: of(monthBucket(usercode)) };
}

/**
 * 예약이 거절된 이유 — 안내 문구를 고르는 데만 쓴다(막는 판정은 reserveAiCall이 이미 했다).
 * 하루와 한 달이 함께 찼으면 한 달이다: "오늘"이라고 하면 내일 풀린다고 읽힌다.
 */
export async function exhaustedScope(
  db: Db,
  usercode: string,
  quota: AiQuota = AI_QUOTA,
): Promise<AiQuotaScope> {
  const used = await usedByAccount(db, usercode);
  if (quota.perAccountMonth !== undefined && used.month >= quota.perAccountMonth) return "month";
  return used.day >= quota.perAccount ? "day" : "service";
}

/**
 * 오늘 남은 횟수 — `/api/me`가 랩에 내려 "오늘 N번 남음"을 보여 준다(#72). 없으면 한도 전체가 남은 것.
 * 이번 달 몫이 더 적게 남았으면 그 숫자다 — 오늘 실제로 쓸 수 있는 횟수를 말해야 한다.
 */
export async function remainingAiCalls(db: Db, usercode: string, quota: AiQuota = AI_QUOTA): Promise<number> {
  const used = await usedByAccount(db, usercode);
  const month = (quota.perAccountMonth ?? Number.POSITIVE_INFINITY) - used.month;
  return Math.max(Math.min(quota.perAccount - used.day, month), 0);
}
