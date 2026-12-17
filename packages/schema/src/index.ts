// Bean-Hoarder 도메인 스키마 — 원두 필드의 단일 소스(single source of truth).
// DB 컬럼명·CSV 헤더·API 페이로드 키·필수 규칙·표시 라벨이 전부 BEAN_FIELDS 하나에서 파생된다.
// 필드를 추가할 때는 이 배열에 한 줄 추가 + D1 마이그레이션 SQL 작성이 전부여야 한다.
import { z } from "zod";

export const KEY_RE = /^[A-Z0-9]{4}\d{2}-\d{3}$/;
export const PIN_RE = /^\d{4}$/;
export const USERCODE_RE = /^[A-Z0-9]{4}$/;

/** 필드별 저장 길이 상한 — 라벨·조회 페이지 표시에 충분한 수준으로 자른다 */
export const MAX_FIELD_LEN = 1000;
export const ROASTERY_MAX_LEN = 200;

/** 로고 dataURL 검증: 허용 포맷 + 크기 상한(base64 문자열 약 140KB ≈ 원본 100KB) */
export const LOGO_DATAURL_RE = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
export const LOGO_MAX_LEN = 140_000;

/**
 * required:
 *  - "always" — 등록·수정·CSV 복원 모두 필수
 *  - "write"  — 등록·수정만 필수 (품종·가공방식 필수화 이전 백업도 복원돼야 하므로 import에선 완화)
 */
export interface BeanFieldDef {
  /** D1 컬럼명 (snake_case) */
  readonly column: string;
  /** CSV 헤더 · API 페이로드 키 (UPPER_SNAKE) */
  readonly csv: string;
  /** 필수 항목일 때의 한국어 라벨 (오류 메시지에 사용) */
  readonly label?: string;
  readonly required?: "always" | "write";
}

export const BEAN_FIELDS = [
  { column: "origin", csv: "ORIGIN", label: "국가(산지)", required: "always" },
  { column: "region", csv: "REGION" },
  { column: "producer", csv: "PRODUCER" },
  { column: "lot", csv: "LOT" },
  { column: "washing_station", csv: "WASHING_STATION" },
  { column: "variety", csv: "VARIETY", label: "품종", required: "write" },
  { column: "process", csv: "PROCESS", label: "가공방식", required: "write" },
  { column: "altitude", csv: "ALTITUDE" },
  { column: "harvest", csv: "HARVEST" },
  { column: "roast_date", csv: "ROAST_DATE", label: "로스팅일", required: "always" },
  // 퇴역(#112) — 소분은 다루지 않는다. UI·자동 채우기·라벨에서 걷어 내되, 기존 값 보존과
  // CSV 백업 계약("열은 추가만, 순서 불변")을 위해 컬럼과 키는 그대로 남긴다.
  { column: "package_date", csv: "PACKAGE_DATE" },
  { column: "net_weight", csv: "NET_WEIGHT" },
  { column: "agtron", csv: "AGTRON" },
  { column: "tasting_note", csv: "TASTING_NOTE" },
  { column: "memo", csv: "MEMO" },
  { column: "source_url", csv: "SOURCE_URL" },
  // 시그니쳐·블렌드 네이밍(예: "푸루티 봉봉") — 값이 있으면 라벨/카드 헤드라인의 국가+지역 자동
  // 조합을 대체한다(./headline buildHeadline). 선택 항목이라 required 없음. CSV 하위호환을 위해
  // 배열 맨 끝에 둔다(기존 백업엔 이 열이 없어도 import가 이름 기준 매핑으로 빈 값 처리).
  { column: "coffee_name", csv: "COFFEE_NAME" },
  // 상세 정보 확장(#77) — 원두마다 제공 정보의 결이 달라 메모로 밀려나던 것들. 전부 선택 항목이고,
  // CSV 하위호환을 위해 맨 끝에 붙인다(COFFEE_NAME과 같은 이유). 랩은 값이 있거나 사용자가 꺼낸 칸만 그린다.
  // 농장·에스테이트 — 생산자(PRODUCER, 사람)·가공소(WASHING_STATION, 시설)와 다른 층
  { column: "farm", csv: "FARM" },
  // 세부 지역(District/Village) — REGION(zone)보다 아래 층
  { column: "district", csv: "DISTRICT" },
  // 세부 프로세싱 — "Triple Fermented Washed"의 괄호 안 서술. PROCESS는 핵심 명칭만 짧게 남긴다
  { column: "process_detail", csv: "PROCESS_DETAIL" },
  { column: "project", csv: "PROJECT" },
  // 블렌드 구성 — **여러 줄** 텍스트, 한 줄에 구성 하나("Ethiopia West Arsi … 50%")
  { column: "blend_ratio", csv: "BLEND_RATIO" },
  // 원두 분류 플래그 — 라벨 분류 띠·원두 유형 판별용("1" 해당 / "0" 아님 / "" 미지정 시 텍스트 자동 판별).
  // CSV 하위호환을 위해 맨 끝에 붙인다. 싱글/블렌드는 ORIGIN === "블렌드"가 단일 소스다.
  { column: "decaf", csv: "DECAF" },
  { column: "infused", csv: "INFUSED" },
] as const satisfies readonly BeanFieldDef[];

export type BeanColumn = (typeof BEAN_FIELDS)[number]["column"];
export type BeanCsvKey = (typeof BEAN_FIELDS)[number]["csv"];

// as const 리터럴 유니온에는 옵션 속성이 없는 멤버가 섞여 있어, 파생 계산은 넓힌 타입으로 순회한다.
const FIELD_DEFS: readonly BeanFieldDef[] = BEAN_FIELDS;

/** D1 컬럼명 목록 (beans 테이블의 자유 필드, key/usercode/roastery/archived 제외) */
export const FIELDS: readonly BeanColumn[] = BEAN_FIELDS.map((f) => f.column);

/**
 * CSV 백업 헤더 — KEY·ROASTERY 고정 선두 + 필드 순서. ARCHIVED는 COFFEE_NAME 바로 뒤에 고정한다.
 *
 * ARCHIVED는 자유 텍스트가 아니라 상태 플래그라 BEAN_FIELDS에 넣지 않고 여기서만 고정 열로
 * 다룬다 (pickFields·필수 검사·라벨 파생이 전부 문자열 필드를 전제한다).
 *
 * ⚠️ 이 배열은 API 응답이 아니지만 **사용자가 보관 중인 백업 파일과의 계약**이다 —
 * 열은 추가만, 위치는 맨 끝, 순서 변경 금지. 복원은 위치가 아니라 이름으로 매핑하므로
 * 열이 없는 옛 백업도 그대로 복원된다 (COFFEE_NAME을 끝에 둔 것과 같은 이유).
 * ARCHIVED 자리가 중간인 것도 이 때문이다 — v1.4.0 백업이 `…,COFFEE_NAME,ARCHIVED`로 끝났으므로
 * 그 뒤에 생긴 필드(FARM~)는 ARCHIVED 뒤에 붙는다. BEAN_FIELDS 끝에 더하면 CSV에서도 맨 끝이 된다.
 */
export const CSV_HEADERS: readonly string[] = [
  "KEY",
  "ROASTERY",
  ...BEAN_FIELDS.flatMap((f) => (f.csv === "COFFEE_NAME" ? [f.csv, "ARCHIVED"] : [f.csv])),
];

/**
 * CSV의 ARCHIVED 셀 → boolean. 내보낼 때는 0/1로 쓰지만 사용자가 엑셀에서 열었다 저장하면
 * TRUE/FALSE로 바뀌어 돌아오므로 둘 다 받는다. 빈 칸·해석 불가는 "보관 아님".
 */
export function parseArchivedCell(v: string): boolean {
  return /^(1|true|y|yes)$/i.test(v.trim());
}

/** 등록·수정 필수 항목: column → 한국어 라벨 */
export const REQUIRED_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  FIELD_DEFS.filter((f) => f.required).map((f) => [f.column, f.label as string]),
);

/** CSV 복원(import) 전용 완화 집합 — 필수화 이전 백업 호환 */
export const IMPORT_REQUIRED_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  FIELD_DEFS.filter((f) => f.required === "always").map((f) => [f.column, f.label as string]),
);

/** beans 테이블 행 (DB 컬럼명 기준) */
export type BeanRow = {
  key: string;
  usercode: string;
  roastery: string;
  archived: number | boolean;
} & Record<BeanColumn, string>;

/** 공개 API 표현 (CSV 헤더 키 기준) */
export type BeanPublic = { KEY: string; ROASTERY: string; ARCHIVED: boolean } & Record<BeanCsvKey, string>;

/** DB 행 → 공개 JSON. 키 순서는 BEAN_FIELDS와 동일, ARCHIVED는 마지막(CSV 열 순서와는 다르다). */
export function beanToPublic(row: BeanRow): BeanPublic {
  const out: Record<string, unknown> = { KEY: row.key, ROASTERY: row.roastery };
  for (const f of BEAN_FIELDS) out[f.csv] = row[f.column];
  out.ARCHIVED = !!row.archived;
  return out as BeanPublic;
}

/**
 * 로스터리명 정규화 — **저장값을 대문자로 올린다.**
 *
 * 화면이 CSS로 대문자로 보여 주고 저장은 원문이던 시절, 보이는 글자를 복사하면 다른 표기가 나왔다
 * ("BIGSUR COFFEE"로 보고 복사하면 "BigSur Coffee"). 표시를 원문으로 내리는 대신 저장을 올린 것은
 * 로스터리명이 이 서비스에서 **KEY와 함께 대문자 체계**이기 때문이다 — 라벨의 마이크로 캡스,
 * 로고 R2 키(roasteryName)가 이미 대문자로 산다. (헤드라인 등 나머지 값은 반대로 원문이 기준이라
 * 표시 쪽 text-transform을 걷어냈다 — label.js의 "헤드라인은 대문자로 강제하지 않는다" 참고.)
 *
 * 등록·수정(routes/beans.ts)과 CSV 복원(routes/backup.ts)이 함께 쓴다 — 한쪽만 정규화하면
 * 복원한 원두만 표기가 갈린다.
 */
export function normalizeRoastery(v: unknown): string {
  return String(v || "")
    .trim()
    .toUpperCase()
    .slice(0, ROASTERY_MAX_LEN);
}

/** 임의 페이로드에서 필드 값을 추출 — 문자열화·trim·길이 상한. (기존 _lib.js pickFields와 동일 동작) */
export function pickFields(body: Record<string, unknown>): Record<BeanColumn, string> {
  const vals = {} as Record<BeanColumn, string>;
  for (const f of BEAN_FIELDS) {
    const raw = body[f.csv];
    vals[f.column] = String(raw || "")
      .trim()
      .slice(0, MAX_FIELD_LEN);
  }
  return vals;
}

/** 필수 항목 검사 — 누락된 항목의 한국어 라벨 목록 반환 (로스터리 우선) */
export function missingRequired(
  roastery: string,
  vals: Record<BeanColumn, string>,
  labels: Readonly<Record<string, string>> = REQUIRED_LABELS,
): string[] {
  const missing: string[] = [];
  if (!roastery) missing.push("로스터리");
  for (const [field, label] of Object.entries(labels)) {
    if (!vals[field as BeanColumn]) missing.push(label);
  }
  return missing;
}

// ── 요청 바디 스키마 (Zod) ────────────────────────────────────
// 기존 API는 잘못된 JSON을 {}로 받아 필드별 수동 코어싱을 했다 — 계약을 보존하기 위해
// 느슨한 unknown → 문자열 변환을 스키마로 명시한다. (falsy는 빈 문자열: String(v || ""))

const looseString = z
  .unknown()
  .transform((v) => String(v || "").trim())
  .pipe(z.string());

export const signupBodySchema = z
  .object({ invite: z.unknown().optional(), password: looseString.catch("") })
  .catch({ invite: undefined, password: "" });

export const loginBodySchema = z
  .object({ usercode: looseString.catch(""), password: looseString.catch("") })
  .catch({ usercode: "", password: "" });

export const recoverBodySchema = z
  .object({ recovery_key: looseString.catch(""), password: looseString.catch("") })
  .catch({ recovery_key: "", password: "" });

export const archiveBodySchema = z
  .object({ archived: z.unknown().transform((v) => !!v) })
  .catch({ archived: false });

// 로고의 로스터리명은 R2 오브젝트 키({usercode}/{roastery})에 그대로 들어간다.
// R2 키는 평면 문자열이라 경로 탐색은 성립하지 않지만, 구분자(/·역슬래시)가 섞이면
// 키 구조가 흐려지므로 심층 방어로 제거한다.
const roasteryName = (s: string) => s.toUpperCase().replace(/[/\\]/g, "");

export const logoPutBodySchema = z
  .object({
    roastery: looseString.transform((s) => roasteryName(s).slice(0, 80)).catch(""),
    data_url: z
      .unknown()
      .transform((v) => String(v || ""))
      .catch(""),
  })
  .catch({ roastery: "", data_url: "" });

export const logoDeleteBodySchema = z
  .object({ roastery: looseString.transform(roasteryName).catch("") })
  .catch({ roastery: "" });

export const fetchBodySchema = z
  .object({
    url: z
      .unknown()
      .transform((v) => String(v || ""))
      .catch(""),
  })
  .catch({ url: "" });
