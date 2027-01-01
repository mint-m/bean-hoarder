// 연속 인쇄 목록 — 덱이 넘긴 주소 값 해석과 다음 원두 고르기.
import { expect, test } from "vitest";
import { keepInQueue, nextInQueue, parsePrintKeys } from "./print-queue";

test("고른 순서를 지키고 빈 값·중복은 버린다", () => {
  expect(parsePrintKeys("TEST26-003,TEST26-001,,TEST26-003, TEST26-002 ")).toEqual([
    "TEST26-003",
    "TEST26-001",
    "TEST26-002",
  ]);
  expect(parsePrintKeys("TEST26-001")).toEqual(["TEST26-001"]);
  expect(parsePrintKeys(",")).toEqual([]);
});

test("다음 원두는 뒤의 것이고, 마지막이나 목록에 없는 원두는 없다", () => {
  const queue = ["A", "B"];
  expect(nextInQueue(queue, "A")).toBe("B");
  expect(nextInQueue(queue, "B")).toBeNull();
  expect(nextInQueue(queue, "C")).toBeNull();
});

test("사라진 원두는 목록에서 빠지고, 한 장만 남으면 목록을 닫는다", () => {
  const beans = [{ KEY: "A" }, { KEY: "C" }];
  expect(keepInQueue(["C", "B", "A"], beans)).toEqual(["C", "A"]);
  expect(keepInQueue(["A", "B"], beans)).toEqual([]);
  expect(keepInQueue([], beans)).toEqual([]);
});
