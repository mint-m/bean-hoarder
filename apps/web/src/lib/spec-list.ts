// 조회 카드의 서브라인·부가 스펙 목록 조립 — 무엇을 어느 층에 싣는지의 순수 함수(#77).
//
// 카드는 층으로 읽힌다: 밴드(정체성: 헤드라인·서브라인) → 티켓 행(RSTD·ROAST) → 부가 스펙 목록 → 블렌드 구성.
// 필드가 늘수록 "어느 층인가"를 화면 코드 안에서 정하면 흩어지므로 여기 모으고 테스트로 못 박는다.
import { displayValue, type HeadlineRow } from "@bnhd/schema/headline";

/**
 * 부가 스펙 목록 — 순서가 곧 표시 순서다. 라벨은 마이크로 캡스(DESIGN.md §4)라 짧은 영문.
 *
 * 들어가지 않는 것: 농장(FARM)은 스펙이 아니라 **정체성**이라 서브라인으로, 블렌드 구성(BLEND_RATIO)은
 * 여러 줄이라 독립 블록으로 — 목록 칸에 여러 줄이 들어오면 행 높이가 들쭉날쭉해져 목록으로 읽히지 않는다.
 */
export const SPEC_FIELDS: readonly (readonly [string, string])[] = [
  ["PROCESS", "PROCESS"],
  ["PROCESS_DETAIL", "DETAIL"],
  ["VARIETY", "VARIETY"],
  ["ALTITUDE", "ALTITUDE"],
  ["HARVEST", "HARVEST"],
  ["DISTRICT", "DISTRICT"],
  ["LOT", "LOT"],
  ["WASHING_STATION", "WASH STN"],
  ["PROJECT", "PROJECT"],
];

export interface SpecItem {
  label: string;
  value: string;
}

/** 부가 스펙 — 값이 있는 것만, 헤드라인이 이미 쓴 필드(워싱스테이션·랏 등)는 빼고(중복 방지) */
export function specList(row: HeadlineRow, usedInHead: readonly string[]): SpecItem[] {
  const out: SpecItem[] = [];
  for (const [col, label] of SPEC_FIELDS) {
    if (usedInHead.includes(col)) continue;
    const value = displayValue(String(row[col] ?? ""));
    if (value) out.push({ label, value });
  }
  return out;
}

/**
 * 서브라인(밴드의 헤드라인 아래 한 줄) — 장소에서 사람 순: 국가(시그니쳐명일 때만) · 지역 · 농장 · 생산자.
 *
 * 농장은 헤드라인 조합(HEADLINE_PLACE_ORDER)에 합류시키지 않았다 — 합류하면 라벨·덱 카드의 헤드라인까지
 * 함께 바뀐다. 그래서 헤드라인이 쓰는 일은 없지만, 같은 규칙으로 usedInHead를 거른다.
 */
export function sublineParts(row: HeadlineRow, usedInHead: readonly string[]): string[] {
  const g = (k: string) => String(row[k] ?? "").trim();
  const parts: string[] = [];
  // 시그니쳐명일 땐 헤드라인에서 국가가 빠지므로 여기서 보존한다
  if (g("COFFEE_NAME") && g("ORIGIN")) parts.push(displayValue(g("ORIGIN")));
  for (const k of ["REGION", "FARM", "PRODUCER"]) {
    if (!usedInHead.includes(k) && g(k)) parts.push(displayValue(g(k)));
  }
  return parts;
}

/** 블렌드 구성의 줄 — 빈 줄·앞뒤 공백만 걷는다. 줄이 곧 구성 하나다. */
export function blendLines(row: HeadlineRow): string[] {
  return String(row.BLEND_RATIO ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}
