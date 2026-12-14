// 카드/조회/라벨 헤드라인(메인 식별자) 조합 — 원두 필드로 이름을 만드는 도메인 규칙의 단일 소스.
//
// 규칙: 국가만으로는 변별이 어려워 국가 + 가장 세부 장소 1개를 조합한다.
// 장소 앵커 우선순위(가장 구체적 순): 워싱스테이션 > 생산자 > 지역. 랏(LOT)은 번호만으론 단독
// 식별이 어려워 앵커 뒤에 보조로만 덧붙인다. 시그니쳐/블렌드명(COFFEE_NAME)이 있으면 그대로 대체.
//
// 대문자 처리는 여기서 하지 않는다 — 조회·덱은 CSS text-transform로, 라벨(@bnhd/label)은 SVG라
// 자체적으로 .toUpperCase()를 건다. 규칙(무엇을 조합하는가)만 여기 두고 표현(대소문자)은 호출부에.
//
// zod가 딸려오지 않도록 index.ts와 분리된 서브패스(@bnhd/schema/headline)로 격리한다 — 조회·덱
// 번들이 이 파일만 가져가고 스키마 검증 코드는 가져가지 않는다.
export const HEADLINE_PLACE_ORDER = ["WASHING_STATION", "PRODUCER", "REGION"] as const;

/** 헤드라인 입력: CSV 키(UPPER_SNAKE) 기준의 느슨한 원두 레코드. 부분 행·미지 키를 허용한다. */
export type HeadlineRow = Record<string, string | boolean | undefined>;

/**
 * 블렌드의 **저장값** — 화면에 보이는 "(여러 원산지 혼합)" 설명은 칩 라벨에만 남는다.
 *
 * 등록 폼(칩·연쇄 채움)과 표시(displayValue)가 같은 말을 봐야 하는데, 폼은 상위 패키지라
 * 스키마가 거꾸로 가져올 수 없다. 그래서 값이 여기 살고 폼이 가져다 쓴다 — 리터럴이 두 벌이면
 * 한쪽만 바뀌는 날 표시가 조용히 원래 버그로 돌아간다.
 */
export const BLEND_VALUE = "블렌드";

/** 이미 등록된 행은 괄호까지 저장돼 있어 접두로 본다. */
export function isBlend(v: string): boolean {
  return String(v ?? "")
    .trim()
    .startsWith(BLEND_VALUE);
}

/** 괄호 속 상세 설명 축약 — "블렌드 (여러 원산지 혼합)" → "블렌드" */
export function stripParen(s: string): string {
  return String(s || "")
    .replace(/\s*[(（][^)）]*[)）]?/g, "")
    .trim();
}

/**
 * 값을 화면·라벨에 그대로 쓸 수 있게 다듬는다 — 지금은 블렌드의 괄호 설명만 떼어낸다.
 *
 * 등록 폼은 "블렌드 (여러 원산지 혼합)"을 통째로 저장하던 시절이 있어, 조회 카드 한 장에
 * "블렌드 (여러 원산지 혼합)"·"(여러 가공방식 혼합)"·"(여러 품종 혼합)"이 셋 뜬다. 헤드라인만
 * stripParen을 타고 서브라인·스펙 줄·라벨은 날값을 쓰기 때문이다.
 *
 * stripParen을 아무 값에나 거는 대신 **블렌드로 시작하는 값에만** 거는 이유: 괄호가 정보인
 * 필드가 있다. LOT "Sewda (Micro)", AGTRON "#75 (미디움라이트)"에서 괄호를 떼면 값이 상한다.
 */
export function displayValue(v: string): string {
  const s = String(v ?? "").trim();
  return isBlend(s) ? stripParen(s) : s;
}

const g = (row: HeadlineRow, k: string): string => stripParen(String(row[k] ?? "").trim());

function placeKey(row: HeadlineRow): string | null {
  for (const k of HEADLINE_PLACE_ORDER) {
    if (g(row, k)) return k;
  }
  return null;
}

export function buildHeadline(row: HeadlineRow): string {
  const name = String(row.COFFEE_NAME ?? "").trim();
  if (name) return name;
  const pk = placeKey(row);
  const parts = [g(row, "ORIGIN"), pk ? g(row, pk) : ""].filter(Boolean);
  let head = parts.join(" ");
  const lot = g(row, "LOT");
  if (lot) head = head ? `${head} · ${lot}` : lot;
  return head;
}

/**
 * 헤드라인을 두 층으로 나눈다 — 라벨이 국가(주)를 크게, 장소·랏(부)을 그 아래 작게 싣는다.
 * 무엇을 조합하는지는 buildHeadline과 같고 나누는 자리만 정한다: 주는 국가(없으면 장소, 그것도 없으면 랏),
 * 부는 그 뒤의 나머지. 시그니쳐/블렌드명은 통째로 주이고 부는 없다.
 * 카드·덱은 한 줄짜리 buildHeadline을 그대로 쓴다.
 */
export function buildHeadlineParts(row: HeadlineRow): { primary: string; secondary: string } {
  const name = String(row.COFFEE_NAME ?? "").trim();
  if (name) return { primary: name, secondary: "" };
  const pk = placeKey(row);
  const tail = [pk ? g(row, pk) : "", g(row, "LOT")].filter(Boolean);
  const origin = g(row, "ORIGIN");
  if (origin) return { primary: origin, secondary: tail.join(" · ") };
  return { primary: tail[0] ?? "", secondary: tail.slice(1).join(" · ") };
}

/** 헤드라인이 소비한 부제목 후보 필드 — 중복 표시 방지용. COFFEE_NAME 오버라이드 시 빈 배열. */
export function headlineUsedFields(row: HeadlineRow): string[] {
  if (String(row.COFFEE_NAME ?? "").trim()) return [];
  const used: string[] = [];
  const pk = placeKey(row);
  if (pk) used.push(pk);
  if (g(row, "LOT")) used.push("LOT");
  return used;
}
