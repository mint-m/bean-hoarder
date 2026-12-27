// 로스팅 레벨 — 애그트론 6단계의 단일 소스(등록 폼·조회 카드·인쇄 라벨·AI 프롬프트가 함께 쓴다).
//
// **이름이 먼저고 애그트론은 부가 정보다**(#216). 봉투에 애그트론 숫자가 적힌 원두는 드물고 대부분
// "라이트 로스팅"처럼 이름으로 적혀 있다. 그래서 값은 이름("Light")으로 저장하고, 화면은 그 단계의
// 숫자 범위를 괄호로 붙인다 — "Light (#85~107)". 숫자를 직접 적은 원두("#88")는 범위 대신 그 숫자를 보인다.
//
// 예전에는 "#95 (Light)"·"#95 (라이트)"로 저장했다. D1 행과 CSV 백업에 그대로 남아 있으므로 계속 읽는다.
//
// 같은 6단계가 폼 추천 칩·AI 프롬프트·라벨 세 곳에 흩어져 있던 것을 여기로 모은다.
// zod가 딸려오지 않도록 index.ts와 분리된 서브패스(@bnhd/schema/roast)다 — headline과 같은 이유로,
// 조회·덱 번들이 이 파일만 가져가게 한다.

export interface RoastLevel {
  /** 애그트론 값 — 클수록 밝다 */
  readonly agtron: number;
  /** 저장·표시되는 표기. 향미 노트와 같은 규칙이다 — 값은 영문으로 하나만 둔다. */
  readonly en: string;
  /** 검색·옛 데이터 해석용 한국어 표기. 저장되지 않는다. */
  readonly ko: string;
  /**
   * 화면 표시용 스와치 (인쇄와 무관 — DESIGN.md §3 커피 컬러와 같은 결로 oklch).
   * 실제 분쇄 원두 색에 가깝게, 밝기는 애그트론 순서를 그대로 따른다.
   */
  readonly swatch: string;
}

/** 밝은 쪽 → 어두운 쪽. 이 순서가 곧 칩이 서는 순서다. */
export const ROAST_LEVELS: readonly RoastLevel[] = [
  { agtron: 120, en: "Ultra Light", ko: "울트라라이트", swatch: "oklch(0.74 0.055 68)" },
  { agtron: 95, en: "Light", ko: "라이트", swatch: "oklch(0.63 0.072 58)" },
  { agtron: 75, en: "Medium Light", ko: "미디움라이트", swatch: "oklch(0.53 0.078 48)" },
  { agtron: 65, en: "Medium", ko: "미디움", swatch: "oklch(0.44 0.070 42)" },
  { agtron: 55, en: "Medium Dark", ko: "미디움다크", swatch: "oklch(0.35 0.052 38)" },
  { agtron: 45, en: "Dark", ko: "다크", swatch: "oklch(0.26 0.033 35)" },
];

/** 저장 형식 — 폼 칩·AI가 만드는 값. 재지 않은 숫자를 잰 값처럼 남기지 않도록 이름만 둔다. */
export function roastLevelValue(l: RoastLevel): string {
  return l.en;
}

/**
 * 그 단계로 읽히는 애그트론 범위 — "85~107". 양 끝 단계는 "108~"·"~49"다.
 *
 * parseRoastLevel이 숫자를 붙이는 기준(가장 가까운 단계, 딱 중간이면 밝은 쪽)에서 계산한다. 표로 따로
 * 적으면 "#84는 Medium Light인데 범위는 Light"처럼 둘이 어긋날 수 있다.
 */
export function roastRange(l: RoastLevel): string {
  const i = ROAST_LEVELS.findIndex((x) => x.agtron === l.agtron);
  if (i < 0) return "";
  const lowest = (at: number): number | null => {
    const cur = ROAST_LEVELS[at];
    const darker = ROAST_LEVELS[at + 1];
    return cur && darker ? Math.ceil((cur.agtron + darker.agtron) / 2) : null;
  };
  const min = lowest(i);
  const brighterMin = lowest(i - 1);
  return `${min ?? ""}~${brighterMin === null ? "" : brighterMin - 1}`;
}

// ── 직접 적은 숫자와 앱이 만든 숫자를 가른다 ──
// 숫자가 든 값은 사용자가 적은 것으로 보고 그대로 두는 것이 기본이다. 예외는 앱이 만든 두 표기뿐이고, 둘 다
// 숫자와 이름이 같은 단계를 가리킬 때만 인정한다 — "#95 (실측)"·"#60-69 (실측)"까지 예외로 보면 저장할 때
// 숫자와 메모가 소리 없이 사라진다.

/** 단계 이름과 정확히 같을 때만 — parseRoastLevel처럼 비슷한 표현을 붙여 주지 않는다. */
function levelByName(name: string): RoastLevel | undefined {
  const n = name.trim().toLowerCase();
  return ROAST_LEVELS.find((l) => n === l.en.toLowerCase() || n === l.ko);
}

/** 예외 1 — 예전 저장 형식 "#95 (Light)"·"#95 (라이트)" */
function isOldFormat(s: string): boolean {
  const m = /^#?(\d{2,3})\s*\(([^()]+)\)$/.exec(s);
  return !!m && levelByName(m[2] ?? "")?.agtron === Number(m[1]);
}

/**
 * 예외 2 — 화면·프롬프트의 표기를 옮겨 적은 "Light (#85~107)". 앞에 붙은 그 부분을 뗀 나머지를 돌려준다.
 * 구분자·공백·#은 달라도 된다("Dark (~ 49)"). 이름 없이 범위만 있으면 직접 적은 값이라 떼지 않는다.
 */
function withoutCopiedRange(s: string): string {
  const m = /^([^()\d]+)\(([^()]+)\)/.exec(s);
  const lv = levelByName(m?.[1] ?? "");
  const range = (m?.[2] ?? "").replace(/[\s#]/g, "").replace(/[-–]/, "~");
  return m && lv && range === roastRange(lv) ? s.slice(m[0].length).trim() : s;
}

/** 직접 적은 숫자나 범위("88" · "88~92" · "~45") — 없으면 빈 문자열. */
function measuredAgtron(s: string): string {
  if (isOldFormat(s)) return "";
  const m = /(?:~\s*#?)?\d{2,3}(?:\s*[-–~]\s*#?\d{2,3}|\s*~)?/.exec(withoutCopiedRange(s));
  return (m?.[0] ?? "").replace(/[\s#]/g, "");
}

/**
 * 저장된 값을 지금의 표기로 되돌린다 — 앱이 만든 두 표기와 이름의 여러 표현을 "Light" 하나로.
 *
 * 그 밖에 숫자가 든 값("#88"·"#95")은 손대지 않는다. parseRoastLevel이 단계로 붙여 주지만 그건 색과
 * 이름을 고르기 위한 근사이고, 저장값까지 옮기면 적어 넣은 수치가 소리 없이 사라진다.
 */
export function canonicalRoast(v: string): string {
  const s = String(v ?? "").trim();
  const ours = isOldFormat(s) || !withoutCopiedRange(s);
  const lv = ours || !/\d/.test(s) ? parseRoastLevel(s) : null;
  return lv ? roastLevelValue(lv) : s;
}

/**
 * 화면·라벨에 보일 이름과 애그트론. 못 알아본 값은 원문을 이름 자리에 그대로 둔다.
 */
function roastParts(v: string): { name: string; measured: string; range: string } {
  const s = String(v ?? "").trim();
  const lv = parseRoastLevel(s);
  if (!lv) return { name: s, measured: "", range: "" };
  return { name: lv.en, measured: measuredAgtron(s), range: roastRange(lv) };
}

/** 괄호에 들어갈 애그트론 — 직접 적은 숫자가 있으면 그것, 없으면 단계의 범위. "#88" · "#85~107" */
export function roastAgtron(v: string): string {
  const { measured, range } = roastParts(v);
  return measured || range ? `#${measured || range}` : "";
}

/** 좁은 자리(덱 카드·인쇄 라벨)의 표기 — "Light". 직접 적은 숫자가 있을 때만 "Light (#88)". 못 알아본 값은 끝 괄호를 뗀다. */
export function roastShortText(v: string): string {
  const { name, measured } = roastParts(v);
  if (measured) return `${name} (#${measured})`;
  return name.replace(/\s*\([^()]*\)$/, "") || name;
}

/** 넉넉한 자리의 표기 — "Light (#85~107)", 직접 적은 숫자가 있으면 "Light (#88)" */
export function roastFullText(v: string): string {
  const agtron = roastAgtron(v);
  const { name } = roastParts(v);
  return agtron ? `${name} (${agtron})` : name;
}

// 이름 매칭은 **긴 것부터** 본다 — "라이트"는 "울트라라이트"·"미디움라이트"의 부분 문자열이라
// 짧은 것부터 훑으면 셋이 전부 "라이트"로 붙는다.
const BY_NAME_LEN: readonly RoastLevel[] = [...ROAST_LEVELS].sort((a, b) => b.ko.length - a.ko.length);
// 좁은 표현이 먼저다 — "Medium Dark"가 dark보다 앞서지 않으면 다크로 붙고,
// "Full City"가 city보다 앞서지 않으면 미디움이 된다.
const EN_HINTS: readonly (readonly [RegExp, number])[] = [
  [/ultra\s*light|extra\s*light|초\s*라이트/i, 120],
  [/medium\s*dark|city\s*\+/i, 55],
  [/medium\s*light/i, 75],
  [/full\s*city|vienna|french|italian|dark/i, 45],
  [/medium|city/i, 65],
  [/light|cinnamon/i, 95],
];

/**
 * 저장값 → 레벨. "Light"·"#88"·"라이트"와 예전 형식 "#120 (울트라라이트)"를 모두 받는다.
 *
 * 숫자는 **가장 가까운 단계로 붙인다**(#88 → #95). 사용자는 6단계 밖의 값도 직접 칠 수 있는데,
 * 그때 스와치가 사라지면 "색이 안 나오는 값"이라는 새 규칙이 생겨 버린다. 알아볼 단서가 하나도
 * 없을 때만 null이다.
 */
export function parseRoastLevel(v: string): RoastLevel | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const num = /(\d{2,3})/.exec(s);
  if (num) {
    const n = Number(num[1]);
    return ROAST_LEVELS.reduce((best, l) => (Math.abs(l.agtron - n) < Math.abs(best.agtron - n) ? l : best));
  }
  for (const l of BY_NAME_LEN) {
    if (s.includes(l.ko)) return l;
  }
  for (const [re, agtron] of EN_HINTS) {
    if (re.test(s)) return ROAST_LEVELS.find((l) => l.agtron === agtron) ?? null;
  }
  return null;
}

/** AI 프롬프트가 쓰는 6단계 나열 — "Ultra Light(108~), Light(85~107), …" */
export function roastLevelsForPrompt(): string {
  return ROAST_LEVELS.map((l) => `${l.en}(${roastRange(l)})`).join(", ");
}
