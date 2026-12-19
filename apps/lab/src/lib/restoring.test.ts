// 계정별 복원 수 — 이전 세션의 늦은 끝 알림이 같은·다른 계정의 진행 중 복원 잠금을 풀지 않는지 본다.
import { expect, test } from "vitest";
import { bumpRestoring, createWriteGate, isRestoring } from "./restoring";

test("같은 계정의 복원이 둘 돌 때 먼저 끝난 하나가 잠금을 풀지 않는다", () => {
  let s = bumpRestoring({}, "TEST", true); // 로그아웃 전 복원
  s = bumpRestoring(s, "TEST", true); // 다시 로그인해 보낸 복원
  s = bumpRestoring(s, "TEST", false); // 이전 복원이 먼저 끝남
  expect(isRestoring(s, "TEST")).toBe(true);
  s = bumpRestoring(s, "TEST", false);
  expect(isRestoring(s, "TEST")).toBe(false);
  expect(s).toEqual({});
});

test("다른 계정의 복원은 이 계정을 잠그지 않고, 끝 알림은 제 계정 수만 내린다", () => {
  let s = bumpRestoring({}, "AAAA", true);
  expect(isRestoring(s, "BBBB")).toBe(false);
  s = bumpRestoring(s, "BBBB", true);
  s = bumpRestoring(s, "AAAA", false);
  expect(isRestoring(s, "AAAA")).toBe(false);
  expect(isRestoring(s, "BBBB")).toBe(true);
});

test("짝 없는 끝 알림이 와도 음수로 내려가지 않는다", () => {
  const s = bumpRestoring({}, "TEST", false);
  expect(s).toEqual({});
  expect(isRestoring(bumpRestoring(s, "TEST", true), "TEST")).toBe(true);
});

test("같은 계정의 저장과 복원은 서로 배제하고, 다른 계정은 막지 않는다", () => {
  const g = createWriteGate();
  const { tryBegin, blocked } = g; // 꺼내 써도 된다
  expect(blocked("save", "NONE")).toBe(false);
  expect(tryBegin("save", "TEST")).toBe(true);
  expect(g.blocked("restore", "TEST")).toBe(true);
  expect(g.blocked("save", "TEST")).toBe(false);
  expect(g.tryBegin("restore", "TEST")).toBe(false);
  expect(g.tryBegin("restore", "AAAA")).toBe(true);
  g.end("save", "TEST");
  expect(g.tryBegin("restore", "TEST")).toBe(true);
  expect(g.tryBegin("restore", "TEST")).toBe(true); // 복원끼리는 겹칠 수 있다(로그아웃 전 복원 + 새 복원)
  expect(g.tryBegin("save", "TEST")).toBe(false);
  g.end("restore", "TEST");
  expect(g.tryBegin("save", "TEST")).toBe(false); // 하나가 아직 돈다
  g.end("restore", "TEST");
  expect(g.tryBegin("save", "TEST")).toBe(true);
});
