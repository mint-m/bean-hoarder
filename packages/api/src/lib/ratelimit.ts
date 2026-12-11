// D1 기반 고정 윈도우 rate limit — 인증 시도(로그인·초대코드·복구키·관리 잠금)와 열린 가입에 쓴다.
// 판정과 기록은 언제나 **한 문장**(reserveAttempt의 UPSERT … RETURNING)이다. "읽어서 검사 → 검증 →
// 실패면 기록"으로 나누면 동시에 보낸 요청이 전부 검사를 통과해 한도가 없는 것과 같아진다 — 그래서
// 검사만 하는 함수를 두지 않는다. 맞힌 시도는 releaseAttempt로 돌려준다.
// Workers Rate Limiting binding은 Pages Functions에서 지원되지 않아 D1 카운터로 구현.
// 정확한 슬라이딩 윈도우가 아니어도 무차별 대입(4자리 PIN 전수 시도) 차단 목적엔 충분하다.
import { sql } from "drizzle-orm";
import type { Db } from "../db";

export const AUTH_WINDOW_SEC = 600; // 10분
export const PW_BUCKET_LIMIT = 10; // 유저코드당 실패 10회/10분
export const IP_BUCKET_LIMIT = 30; // IP당 실패 30회/10분
/**
 * "누구나" 가입 모드의 IP당 **성공** 가입 한도(10분). 초대코드 모드에선 코드가 문턱이었지만 열린 모드엔
 * 그 문턱이 없다 — 이게 없으면 스크립트 하나로 계정을 무제한 만들어 D1·PBKDF2 CPU·AI 전역 한도를 소진한다.
 */
export const OPEN_SIGNUP_LIMIT = 3;
/** 열린 가입 버킷의 접두 — 다른 버킷과 달리 **성공**을 센다. 관리자 통계가 실패 집계에서 뺄 때 쓴다. */
export const OPEN_SIGNUP_BUCKET_PREFIX = "signup-ok:";

export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") || "unknown";
}

/**
 * 한도 안이면 버킷 +1을 원자적으로 하고 그 윈도우의 reset_at을 돌려받는다 — 한도에 닿았으면 **증가시키지
 * 않고** null. 거절된 시도는 검증까지 가지 않으니 시도가 아니다: 세면 한도에 걸린 순간의 더블클릭 하나가
 * 몫을 차지해 다음 맞는 PIN까지 429가 된다. 증가와 판정이 UPSERT의 WHERE 한 문장이라 되돌릴 것이 없다
 * (뒤늦은 되돌림이 윈도우가 바뀐 뒤에 실행돼 새 윈도우의 실패를 지우는 일도 없다).
 */
async function tryReserve(db: Db, bucket: string, limit: number): Promise<string | null> {
  if (limit <= 0) return null;
  const windowExpr = sql.raw(`datetime('now', '+${AUTH_WINDOW_SEC} seconds')`);
  // 그 전에 만료된 버킷을 기회적으로 지운다(#41). 버킷 키는 IP에서 파생돼 카디널리티가 무제한이라,
  // 지우는 곳이 없으면 한 번 실패하고 다시 오지 않는 IP의 행이 영원히 남는다. 세션이 로그인 때마다
  // 만료분을 지우는 것과 같은 장치. 시도마다 돈다(정상 로그인 포함) — reset_at 인덱스가 있어 만료된
  // 행만 찾아가므로 테이블 크기에 비례하지 않는다.
  await db.run(sql`DELETE FROM auth_attempts WHERE reset_at <= datetime('now')`);
  const row = await db.get<{ reset_at: string }>(sql`
    INSERT INTO auth_attempts (bucket, count, reset_at) VALUES (${bucket}, 1, ${windowExpr})
    ON CONFLICT(bucket) DO UPDATE SET
      count = CASE WHEN reset_at <= datetime('now') THEN 1 ELSE count + 1 END,
      reset_at = CASE WHEN reset_at <= datetime('now') THEN ${windowExpr} ELSE reset_at END
    WHERE reset_at <= datetime('now') OR count < ${limit}
    RETURNING reset_at
  `);
  return row?.reset_at ?? null; // 행이 안 돌아오면 거절(한도) — 값을 못 받은 경우도 보수적으로 거절
}

/**
 * 시도 1회를 **먼저 예약**한다 — 한도 안이면 true. "검사 → 검증 → 기록"으로 나누면 동시 요청이 전부
 * 검사를 통과한 뒤에야 기록돼 한도가 무력해진다(200건 병렬에 429가 0건). 판정과 기록을 UPSERT … RETURNING
 * 하나로 묶어(ai-quota.ts의 reserveAiCall과 같은 방식) 몇 개가 동시에 와도 limit개만 통과한다.
 * 성공을 세지 않을 경로는 성공 뒤 releaseAttempt로 되돌린다.
 */
export async function reserveAttempt(db: Db, bucket: string, limit: number): Promise<boolean> {
  return (await tryReserve(db, bucket, limit)) !== null;
}

/** 여러 버킷에 함께 잡은 예약 — release()는 잡은 윈도우의 행만 1씩 되돌린다. */
export type Reservation = { release(): Promise<void> };

/**
 * 여러 버킷을 차례로 예약한다 — 하나라도 거절되면 앞서 잡은 예약을 돌려주고 null. 한쪽 한도에 걸린
 * 요청이 다른 쪽 몫을 쓰면, 막힌 IP가 남의 계정을 잠그거나(계정 몫) 잠긴 계정이 그 IP의 다른 로그인을
 * 막는다(IP 몫).
 */
export async function reserveAttempts(
  db: Db,
  buckets: readonly [bucket: string, limit: number][],
): Promise<Reservation | null> {
  const held: [string, string][] = [];
  const release = async () => {
    for (const [bucket, resetAt] of held) await releaseAttempt(db, bucket, resetAt);
  };
  for (const [bucket, limit] of buckets) {
    const resetAt = await tryReserve(db, bucket, limit);
    if (resetAt === null) {
      await release();
      return null;
    }
    held.push([bucket, resetAt]);
  }
  return { release };
}

/**
 * 예약을 1회 되돌린다 — 성공한 시도는 실패 한도를 깎지 않게. resetAt을 주면 그 윈도우의 행만 —
 * 검증하는 사이 윈도우가 바뀌었다면 새 윈도우의 실패 기록을 지우지 않는다.
 */
export async function releaseAttempt(db: Db, bucket: string, resetAt?: string): Promise<void> {
  await db.run(
    resetAt === undefined
      ? sql`UPDATE auth_attempts SET count = MAX(count - 1, 0) WHERE bucket = ${bucket}`
      : sql`UPDATE auth_attempts SET count = MAX(count - 1, 0) WHERE bucket = ${bucket} AND reset_at = ${resetAt}`,
  );
}

export const RATE_LIMIT_ERROR = "시도가 너무 많습니다. 잠시 후 다시 시도하세요.";
