// 원격 미적용 마이그레이션(db/migrate_*.sql) 검증 — 지금 스키마 위에서 깨지지 않고 적용되는지, 그리고
// 데이터를 바꾸는 마이그레이션은 의도한 대로 바꾸는지. 그런 검사는 마이그레이션 파일과 함께 넣고, 원격 적용이
// 끝나 파일을 지울 때 함께 지운다(마지막 예: migrate_bean_detail — #77·git 이력).
import { env } from "cloudflare:test";
import { test } from "vitest";

const MIGRATIONS = JSON.parse(env.TEST_MIGRATIONS) as Record<string, string>;

/** setup.ts와 같은 방식으로 문장을 갈라 차례로 실행한다 — wrangler d1 execute --file과 같은 순서다 */
async function applySql(sql: string): Promise<void> {
  const stmts = sql
    .replace(/--[^\n]*/g, "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const stmt of stmts) await env.DB.prepare(stmt).run();
}

/**
 * 컬럼 추가 마이그레이션이 더하는 (테이블, 컬럼). 같은 변경이 schema.sql에도 들어 있으므로(CLAUDE.md) 테스트 D1에는
 * 이미 그 컬럼이 있다 — 그대로 적용하면 "duplicate column"으로 깨진다. 원격의 적용 전 상태를 재현하려고 먼저 뗀다.
 */
function addedColumns(sql: string): [string, string][] {
  return [...sql.matchAll(/ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/gi)].map((m) => [
    m[1] ?? "",
    m[2] ?? "",
  ]);
}

test("남아 있는 마이그레이션은 전부 지금 스키마 위에 순서대로 적용된다", async () => {
  for (const sql of Object.values(MIGRATIONS)) {
    for (const [table, col] of addedColumns(sql))
      await env.DB.prepare(`ALTER TABLE ${table} DROP COLUMN ${col}`).run();
    await applySql(sql);
  }
});
