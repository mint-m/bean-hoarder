// 기준선 판정만 따로 검증한다 — 나머지(스크롤 구독·클래스 토글)는 실제 브라우저가 필요하지만,
// "어느 카드가 기준선에 있나"는 순수 계산이라 여기서 경계를 고정할 수 있다.
import { expect, test } from "vitest";
import { lineInView, nearestToLine, runwayFor, targetLine } from "./deck-focus";

test("기준선에 가장 가까운 카드의 인덱스를 고른다", () => {
  expect(nearestToLine([83, 149, 215], 90)).toBe(0);
  expect(nearestToLine([83, 149, 215], 160)).toBe(1);
  expect(nearestToLine([83, 149, 215], 400)).toBe(2);
});

// 동률에서 갈팡질팡하면 스크롤 도중 두 카드가 번갈아 펼쳐진다 — 앞선 카드로 못 박는다.
test("정확히 두 카드 사이면 앞선 카드를 고른다", () => {
  expect(nearestToLine([0, 100], 50)).toBe(0);
});

test("카드가 없으면 -1", () => {
  expect(nearestToLine([], 10)).toBe(-1);
});

// 기준선은 맨 위에서 첫 카드 중심(start)에 있다가 스크롤만큼 내려가 화면 60% 지점(target)에 머문다(#184).
test("기준선은 첫 카드에서 출발해 target까지 내려간 뒤 멈춘다", () => {
  expect(lineInView(0, 107, 250)).toBe(107);
  expect(lineInView(100, 107, 250)).toBe(207);
  expect(lineInView(143, 107, 250)).toBe(250);
  expect(lineInView(600, 107, 250)).toBe(250);
  // 덱이 낮아 target이 출발점보다 위로 잡히면 출발점에 고정
  expect(lineInView(50, 107, 80)).toBe(107);
});

// 끝까지 스크롤하면 마지막 카드 중심이 기준선에 닿아야 마지막 카드도 펼쳐진다.
test("활주로는 끝까지 스크롤했을 때 마지막 카드를 기준선에 맞춘다", () => {
  const reach = (lastCenter: number, bottom: number, clientH: number, start: number, target: number) => {
    const runway = runwayFor(lastCenter, bottom, clientH, start, target);
    const maxScroll = Math.max(0, bottom + runway - clientH);
    return maxScroll + lineInView(maxScroll, start, target);
  };
  // 카드 15장: 선이 다 내려온 뒤 끝난다
  expect(reach(1031, 1114, 427, 107, 246)).toBeCloseTo(1031, 0);
  // 카드 3장: 선이 내려오는 도중에 끝난다
  expect(reach(239, 322, 427, 107, 246)).toBeCloseTo(239, 0);
  // 카드 1장: 활주로가 덱 높이를 채울 뿐 스크롤 범위는 0이다
  expect(190 + runwayFor(107, 190, 427, 107, 246)).toBeLessThanOrEqual(427);
  expect(reach(107, 190, 427, 107, 246)).toBe(107);
});

// 낮은 화면에서 60% 지점이 덱 바닥 가까이 오면, 펼친 카드 하단이 덱 하단 페이드(28px)에 덮였다(#208).
test("기준선 상한은 펼친 카드 하단이 페이드 띠 위에 오게 한다", () => {
  // 덱 400px, 카드 180px, 페이드 28px → 카드 하단(선 + 90)이 372px(=400−28)을 넘지 않는다
  expect(targetLine(390, 107, 400, 180, 28)).toBe(282);
  expect(targetLine(390, 107, 400, 180, 28) + 90).toBeLessThanOrEqual(400 - 28);
  // 화면이 넉넉하면 60% 지점 그대로
  expect(targetLine(250, 107, 800, 180, 28)).toBe(250);
  // 덱이 너무 낮으면 출발점에 고정
  expect(targetLine(250, 107, 200, 180, 28)).toBe(107);
});
