// CSV 복원과 원두 저장의 동시성 — 계정별로 도는 복원 요청 수(화면 잠금용 상태)와, 같은 계정에서 저장과 복원이
// 동시에 돌지 못하게 하는 동기 잠금. 로그아웃 뒤 늦게 끝난 이전 복원이 다시 로그인한 세션의 잠금을 풀거나,
// 남은 잠금이 다른 계정을 막지 않게 계정마다 센다. 시작·끝 알림은 짝으로 온다.

export type Restoring = Readonly<Record<string, number>>;

/** usercode의 진행 중 복원 수를 하나 올리거나 내린다 — 0이 되면 항목을 지운다 */
export function bumpRestoring(prev: Restoring, usercode: string, active: boolean): Restoring {
  const n = Math.max(0, (prev[usercode] ?? 0) + (active ? 1 : -1));
  const { [usercode]: _, ...rest } = prev;
  return n ? { ...rest, [usercode]: n } : rest;
}

/** usercode의 복원이 하나라도 도는가 */
export const isRestoring = (state: Restoring, usercode: string) => (state[usercode] ?? 0) > 0;

export type WriteKind = "save" | "restore";

/**
 * 같은 계정의 저장과 복원을 서로 배제하는 잠금 — 둘이 서버에서 겹치면 어느 쪽이 나중에 썼는지 알 수 없어 화면을
 * 서버 값에 맞출 수 없다. React 상태는 다음 렌더에야 바뀌어 같은 틱의 겹침을 못 막으므로 동기 객체로 둔다.
 */
export function createWriteGate() {
  const counts = new Map<string, Record<WriteKind, number>>();
  const of = (usercode: string) => {
    let c = counts.get(usercode);
    if (!c) {
      c = { save: 0, restore: 0 };
      counts.set(usercode, c);
    }
    return c;
  };
  // 조회만 한다 — 묻기만 한 계정의 빈 칸을 만들지 않는다. this에 기대지 않아 꺼내 써도 된다
  const blocked = (kind: WriteKind, usercode: string): boolean =>
    (counts.get(usercode)?.[kind === "save" ? "restore" : "save"] ?? 0) > 0;
  return {
    /** 반대쪽이 돌고 있어 지금 시작할 수 없는가 — 확인 창을 띄우기 전에 먼저 본다(창이 떠 있는 동안 끝나지 않는다) */
    blocked,
    /** 반대쪽이 돌고 있으면 false — 시작하지 말 것. true면 끝날 때 end를 꼭 부른다 */
    tryBegin(kind: WriteKind, usercode: string): boolean {
      if (blocked(kind, usercode)) return false;
      of(usercode)[kind] += 1;
      return true;
    },
    end(kind: WriteKind, usercode: string): void {
      const c = of(usercode);
      c[kind] = Math.max(0, c[kind] - 1);
    },
  };
}
export type WriteGate = ReturnType<typeof createWriteGate>;
