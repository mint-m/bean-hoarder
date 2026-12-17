// 원격 미적용 마이그레이션(db/migrate_*.sql) 검증 — 지금 스키마 위에서 깨지지 않고 적용되는지, 그리고
// 데이터를 바꾸는 마이그레이션은 의도한 대로 바꾸는지. 그런 검사는 마이그레이션 파일과 함께 넣고, 원격 적용이
// 끝나 파일을 지울 때 함께 지운다(마지막 예: migrate_roastery_upper — #132·git 이력).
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
