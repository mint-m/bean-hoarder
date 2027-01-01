// 연속 인쇄(#202) — 덱에서 여러 장 고르면 `/lab/?print=KEY1,KEY2`로 넘어온다. 인쇄 화면 안에서 차례로 넘기므로
// 페이지를 옮기지 않아 프린터 연결이 이어진다.

/** `?print=` 값을 KEY 목록으로 — 고른 순서를 지키고, 빈 값과 중복은 버린다. */
export function parsePrintKeys(value: string): string[] {
  return [
    ...new Set(
      value
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  ];
}

/** 다음 원두 — 순서상 뒤에 있는 것. 마지막이거나 목록에 없으면 null */
export function nextInQueue(queue: readonly string[], current: string): string | null {
  const i = queue.indexOf(current);
  return i < 0 ? null : (queue[i + 1] ?? null);
}

/** 아직 있는 원두만 남긴 목록 — 한 장 이하로 줄면 연속 인쇄가 아니므로 비운다 */
export function keepInQueue(queue: string[], beans: readonly { KEY: string }[]): string[] {
  const kept = queue.filter((k) => beans.some((b) => b.KEY === k));
  return kept.length > 1 ? kept : [];
}
