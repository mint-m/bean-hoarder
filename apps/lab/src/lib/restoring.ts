// 계정별로 도는 CSV 복원 요청 수 — 로그아웃 뒤 늦게 끝난 이전 복원이 다시 로그인한 세션의 진행 중 복원 잠금을
// 풀거나, 남은 잠금이 다른 계정의 인쇄·저장을 막지 않게 계정마다 센다. 시작(true)·끝(false) 알림은 짝으로 온다.

export type Restoring = Readonly<Record<string, number>>;

/** usercode의 진행 중 복원 수를 하나 올리거나 내린다 — 0이 되면 항목을 지운다 */
export function bumpRestoring(prev: Restoring, usercode: string, active: boolean): Restoring {
  const n = Math.max(0, (prev[usercode] ?? 0) + (active ? 1 : -1));
  const { [usercode]: _, ...rest } = prev;
  return n ? { ...rest, [usercode]: n } : rest;
}

/** usercode의 복원이 하나라도 도는가 */
export const isRestoring = (state: Restoring, usercode: string) => (state[usercode] ?? 0) > 0;
