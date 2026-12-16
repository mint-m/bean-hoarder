// Niimbot 인쇄 경로의 순수 부분 — 흑백 변환, 지원 dpi, 출력 방향별 헤드 축, 헤드 폭 자르기·거부.
// 실제 전송은 기기가 필요해 여기서 다루지 않는다(이슈 #140 완료 기준 4: 실기기 확인).
import { expect, test } from "vitest";
import {
  acrossHead,
  cropStart,
  headTooNarrow,
  isChooserCancel,
  isSupportedDpi,
  rotatePixels90CW,
  toMonochrome,
} from "./niimbot";

const px = (...rgba: number[]) => ({ data: new Uint8ClampedArray(rgba) });

test("흑백 변환: 문턱 아래는 검정, 위는 흰색, 알파는 불투명으로", () => {
  const img = px(0, 0, 0, 255, 255, 255, 255, 255, 100, 100, 100, 255, 200, 200, 200, 255);
  toMonochrome(img);
  expect([...img.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
});

test("흑백 변환: 레드(#e8341c)도 검게 찍힌다 — 단색 프린터라 색을 버리지 않는다", () => {
  const img = px(0xe8, 0x34, 0x1c, 255);
  toMonochrome(img);
  expect([...img.data]).toEqual([0, 0, 0, 255]);
});

test("흑백 변환: 투명 픽셀은 흰 바탕으로 본다", () => {
  const img = px(0, 0, 0, 0);
  toMonochrome(img);
  expect([...img.data]).toEqual([255, 255, 255, 255]);
});

test("가운데 자르기: 헤드보다 넓을 때만, 양옆 같은 폭으로", () => {
  expect(cropStart(472, 568)).toBe(0);
  expect(cropStart(591, undefined)).toBe(0);
  expect(cropStart(591, 0)).toBe(0);
  expect(cropStart(591, 568)).toBe(11);
});

test("지원 dpi: Niimbot 기종의 203·300만", () => {
  expect(isSupportedDpi(203)).toBe(true);
  expect(isSupportedDpi(300)).toBe(true);
  expect(isSupportedDpi(360)).toBe(false);
  expect(isSupportedDpi(undefined)).toBe(false);
});

test("헤드 축: top 기종은 가로, left 기종(인코더가 90° 회전)은 세로", () => {
  expect(acrossHead(320, 160, "top")).toBe(320);
  expect(acrossHead(320, 160, "left")).toBe(160);
});

test("헤드 폭: 2mm까지는 잘라 찍고, 그보다 모자라면 거부", () => {
  // B1 Pro: 50mm(591px@300) 라벨, 헤드 48mm(568px) — 약 1.9mm 모자람, 허용
  expect(headTooNarrow(591, 568, 300)).toBeNull();
  // B1: 50mm(400px@203), 헤드 384px(48mm) — 2mm, 허용
  expect(headTooNarrow(400, 384, 203)).toBeNull();
  // 헤드 정보가 없거나 충분하면 검사하지 않는다
  expect(headTooNarrow(400, undefined, 203)).toBeNull();
  expect(headTooNarrow(320, 384, 203)).toBeNull();
  // D11류: 헤드 12mm(96px@203)에 세로 20mm(160px) 라벨 — 거부
  expect(headTooNarrow(160, 96, 203)).toMatch(/12mm까지.*20mm 라벨/);
});

test("선택 창 취소만 취소로 본다 — 같은 NotFoundError라도 다른 실패는 알린다", () => {
  expect(isChooserCancel({ name: "NotFoundError", message: "No port selected by the user." })).toBe(true);
  expect(
    isChooserCancel({ name: "NotFoundError", message: "User cancelled the requestDevice() chooser." }),
  ).toBe(true);
  expect(isChooserCancel({ name: "NotFoundError", message: "Bluetooth adapter not available." })).toBe(false);
  expect(isChooserCancel(new Error("Print job cancelled"))).toBe(false);
  expect(isChooserCancel(null)).toBe(false);
});

test("흑백 변환: 가는 글자의 옅은 회색(180)도 검게 — 획이 끊기지 않게 문턱을 높게 둔다", () => {
  const img = px(180, 180, 180, 255, 230, 230, 230, 255);
  toMonochrome(img);
  expect([...img.data]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
});

test("90° 회전: 시계 방향으로 픽셀 값을 그대로 옮긴다", () => {
  // 2×3:  1 2      3×2:  5 3 1
  //       3 4   →        6 4 2
  //       5 6
  const src = new Uint8ClampedArray([1, 2, 3, 4, 5, 6].flatMap((v) => [v, v, v, 255]));
  const out = rotatePixels90CW(src, 2, 3);
  expect([...out].filter((_, i) => i % 4 === 0)).toEqual([5, 3, 1, 6, 4, 2]);
  expect([...out].filter((_, i) => i % 4 === 3)).toEqual([255, 255, 255, 255, 255, 255]);
});
