// 중복 원두 판정 — 새 원두를 등록하기 전에 "이미 같은 원두가 있다"를 묻는 근거. Workspace에서 떼어 낸 것은
// 판정 필드(DUP_KEYS)가 바뀔 때 동작을 테스트로 못 박기 위해서다(duplicate.test.ts).

/**
 * "같은 원두"를 가르는 필드 — 이 전부가 같을 때만 중복으로 본다.
 *
 * 헤드라인(@bnhd/schema/headline)이 쓰는 식별 필드에 품종·가공방식을 더한 것이다. 둘은 등록
 * 필수라 늘 채워져 있고, 같은 로스터리·같은 산지·같은 날짜라도 이 둘이 다르면 다른 원두다.
 * 상세 5열(#77)도 넣는다 — 농장·세부 지역·세부 프로세싱은 예전엔 생산자·지역·가공방식 칸에 섞여 들어가던
 * 정보라, 빼면 "같은 생산자의 다른 발효 랏"처럼 그 칸만 다른 원두를 중복으로 오인한다.
 */
export const DUP_KEYS = [
  "ROASTERY",
  "ORIGIN",
  "COFFEE_NAME",
  "REGION",
  "DISTRICT",
  "FARM",
  "PRODUCER",
  "WASHING_STATION",
  "LOT",
  "PROJECT",
  "VARIETY",
  "PROCESS",
  "PROCESS_DETAIL",
  "BLEND_RATIO",
  "DECAF",
  "INFUSED",
  "ROAST_DATE",
] as const;

const norm = (v: unknown): string =>
  String(v ?? "")
    .trim()
    .toUpperCase();

/** 판정 필드가 전부 같은 기존 원두 — 대소문자·앞뒤 공백은 가리지 않는다. 없으면 undefined. */
export function findDuplicate<T extends Record<string, unknown>>(
  beans: readonly T[],
  row: Record<string, unknown>,
): T | undefined {
  return beans.find((b) => DUP_KEYS.every((k) => norm(b[k]) === norm(row[k])));
}
