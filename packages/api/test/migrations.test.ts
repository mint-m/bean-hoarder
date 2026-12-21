// 원격 미적용 마이그레이션(db/migrate_*.sql) 검증 — 지금 스키마 위에서 깨지지 않고 적용되는지, 그리고
// 데이터를 바꾸는 마이그레이션은 의도한 대로 바꾸는지. 그런 검사는 마이그레이션 파일과 함께 넣고, 원격 적용이
// 끝나 파일을 지울 때 함께 지운다(마지막 예: migrate_roastery_upper — #132·git 이력).
import { env } from "cloudflare:test";
import { expect, test } from "vitest";

const MIGRATIONS = JSON.parse(env.TEST_MIGRATIONS) as Record<string, string>;

/** setup.ts와 같은 방식으로 문장을 갈라 차례로 실행한다 — wrangler d1 execute --file과 같은 순서다 */
async function applySql(sql: string): Promise<void> {
  const stmts = sql
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of stmts) {
    // schema.sql에도 같은 컬럼이 미리 들어가 있으므로(CLAUDE.md), ADD COLUMN 마이그레이션은
    // 기존 컬럼을 잠시 내린 뒤 실행해 SQL 문법·기본값이 실제로 적용되는지 검증한다.
    const addCol = /^ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\b/i.exec(stmt);
    if (addCol) {
      await env.DB.prepare(`ALTER TABLE ${addCol[1]} DROP COLUMN ${addCol[2]}`)
        .run()
        .catch(() => {});
    }
    await env.DB.prepare(stmt).run();
  }
}

test("남아 있는 마이그레이션은 전부 지금 스키마 위에 순서대로 적용된다", async () => {
  for (const sql of Object.values(MIGRATIONS)) await applySql(sql);
});

test("migrate_bean_seq: 기존 원두의 유저코드·연도별 최대 순번으로 백필하고, 다시 돌려도 더 큰 값만 남는다", async () => {
  const sql = MIGRATIONS["migrate_bean_seq.sql"];
  if (!sql) throw new Error("migrate_bean_seq.sql이 없다 — 원격 적용 후 지웠다면 이 테스트도 지운다");
  await env.DB.prepare(
    "INSERT INTO users (usercode, pass_hash, recovery_hash) VALUES ('MIGA', 'x', 'x'), ('MIGB', 'x', 'x')",
  ).run();
  const beans: [string, string][] = [
    ["MIGA26-003", "MIGA"],
    ["MIGA26-017", "MIGA"],
    ["MIGA26-009", "MIGA"],
    ["MIGA25-004", "MIGA"],
    ["MIGB26-002", "MIGB"],
    ["MIGB26-9XX", "MIGB"], // 형식에 안 맞는 KEY는 백필이 건너뛴다(GLOB)
  ];
  for (const [key, usercode] of beans) {
    await env.DB.prepare("INSERT INTO beans (key, usercode, roastery) VALUES (?, ?, 'R')")
      .bind(key, usercode)
      .run();
  }
  const seqOf = async () =>
    (
      await env.DB.prepare(
        "SELECT usercode, yy, last_seq FROM bean_seq WHERE usercode IN ('MIGA', 'MIGB') ORDER BY usercode, yy",
      ).all<{ usercode: string; yy: string; last_seq: number }>()
    ).results;

  // schema.sql이 미리 만든 테이블을 내려, 운영 DB처럼 테이블이 없는 상태에서 CREATE TABLE + 백필을 검증한다
  await env.DB.prepare("DROP TABLE IF EXISTS bean_seq").run();
  await applySql(sql);
  expect(await seqOf()).toEqual([
    { usercode: "MIGA", yy: "25", last_seq: 4 },
    { usercode: "MIGA", yy: "26", last_seq: 17 },
    { usercode: "MIGB", yy: "26", last_seq: 2 },
  ]);

  // 이미 더 큰 번호를 쓴(지운) 기록은 재실행이 낮추지 않는다
  await env.DB.prepare("UPDATE bean_seq SET last_seq = 40 WHERE usercode = 'MIGA' AND yy = '26'").run();
  await applySql(sql);
  expect(await seqOf()).toEqual([
    { usercode: "MIGA", yy: "25", last_seq: 4 },
    { usercode: "MIGA", yy: "26", last_seq: 40 },
    { usercode: "MIGB", yy: "26", last_seq: 2 },
  ]);
});
