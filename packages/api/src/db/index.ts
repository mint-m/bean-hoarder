import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

export function createDb(d1: D1Database) {
  return drizzle(d1, { schema });
}

export type Db = ReturnType<typeof createDb>;
export { schema };

/**
 * D1(SQLite)의 "no such table" — drizzle이 원인을 cause로 감싸므로 사슬을 따라가며 본다.
 * 마이그레이션보다 코드가 먼저 올라간 DB에서 새 테이블을 못 찾아도 500이 되지 않게 할 때 쓴다.
 */
export function isMissingTable(e: unknown): boolean {
  return causeChainIncludes(e, "no such table");
}

/** D1(SQLite)의 PRIMARY KEY·UNIQUE 충돌 — 같은 KEY가 이미 있을 때다. */
export function isUniqueViolation(e: unknown): boolean {
  return causeChainIncludes(e, "UNIQUE constraint failed");
}

function causeChainIncludes(e: unknown, text: string): boolean {
  for (let cur: unknown = e; cur; cur = (cur as { cause?: unknown }).cause) {
    if (String((cur as { message?: unknown }).message ?? cur).includes(text)) return true;
  }
  return false;
}
