// 원두 KEY 순번 발급 — 한 번 쓴 번호는 지워도 다시 내주지 않는다.
//
// 왜: 인쇄된 QR 라벨은 `/{KEY}`를 가리킨다. 지운 원두의 KEY가 새 원두에 붙으면 이미 붙여 둔 실물 라벨이
// 엉뚱한 원두를 보여 준다. 그래서 유저코드·연도별 "마지막으로 쓴 순번"을 bean_seq에 남겨 두고,
// 다음 번호는 max(마지막 순번, 지금 beans의 최대 순번) + 1로 정한다. beans 쪽을 함께 보는 이유는
// CSV 복원이 KEY를 그대로 넣고(더 큰 번호가 들어올 수 있다), bean_seq가 생기기 전 원두도 덮어야 해서다.
//
// 판정과 기록은 UPSERT … RETURNING 한 문장이다(ratelimit.ts·ai-quota.ts와 같은 방식) — 동시 등록도
// 서로 다른 번호를 받는다. 번호는 INSERT 전에 소비되므로 등록이 실패하면 그 번호는 비어 남는다(괜찮다).
// 삭제는 지운 번호를 bean_seq에 올려 둔다 — 복원으로 들어온 번호가 마지막 순번보다 클 수 있어서다.
//
// bean_seq가 아직 없는 DB(원격 마이그레이션보다 코드가 먼저 올라간 경우)에서는 종전 MAX+1로 내준다 —
// 등록 전체가 500이 되는 것보다 낫고, 그 사이 동작은 마이그레이션 전 코드와 같다.
import { KEY_RE } from "@bnhd/schema";
import { sql } from "drizzle-orm";
import { type Db, isMissingTable } from "../db";

/** 999를 넘는 번호는 없다 — 닿으면 bean_seq를 더 올리지 않고 이 값을 돌려준다(거절은 호출부가 한다). */
export const SEQ_EXHAUSTED = 1000;

/** 다음 순번을 발급(기록)한다. 이미 999에 닿았으면 SEQ_EXHAUSTED — 거절된 요청이 카운터를 올리지 않는다. */
export async function allocateSeq(db: Db, usercode: string, yy: string): Promise<number> {
  const maxInBeans = sql`(SELECT COALESCE(MAX(CAST(substr(key, 8, 3) AS INTEGER)), 0) FROM beans
    WHERE usercode = ${usercode} AND substr(key, 5, 2) = ${yy})`;
  try {
    // 행이 안 돌아오면 999에 닿은 것이다 — 새 행이면 SELECT의 WHERE가, 있는 행이면 DO UPDATE의 WHERE가 막는다
    const row = await db.get<{ last_seq: number }>(sql`
      WITH m(v) AS (SELECT ${maxInBeans})
      INSERT INTO bean_seq (usercode, yy, last_seq)
        SELECT ${usercode}, ${yy}, v + 1 FROM m WHERE v < 999
      ON CONFLICT(usercode, yy) DO UPDATE SET last_seq = MAX(bean_seq.last_seq + 1, excluded.last_seq)
        WHERE bean_seq.last_seq < 999
      RETURNING last_seq`);
    return row?.last_seq ?? SEQ_EXHAUSTED;
  } catch (e) {
    if (!isMissingTable(e)) throw e;
    const row = await db.get<{ next: number }>(sql`SELECT ${maxInBeans} + 1 AS next`);
    return row?.next ?? 1;
  }
}

/** 지운 KEY의 번호를 마지막 순번에 반영한다 — 이후 그 번호와 그 아래는 다시 나가지 않는다. */
export async function retireSeq(db: Db, rawKey: string): Promise<void> {
  const key = rawKey.trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new Error(`retireSeq: KEY 형식 오류 (${rawKey})`);
  const usercode = key.slice(0, 4);
  const yy = key.slice(4, 6);
  const n = Number(key.slice(7, 10));
  try {
    await db.run(sql`
      INSERT INTO bean_seq (usercode, yy, last_seq) VALUES (${usercode}, ${yy}, ${n})
      ON CONFLICT(usercode, yy) DO UPDATE SET last_seq = MAX(bean_seq.last_seq, excluded.last_seq)`);
  } catch (e) {
    if (!isMissingTable(e)) throw e;
  }
}
