// B1 Pro 인쇄 경로의 순수 부분 — 흑백 변환과 프린트헤드 폭 가운데 자르기.
// 실제 전송은 기기가 필요해 여기서 다루지 않는다(이슈 #140 완료 기준 4: 실기기 확인).
import { expect, test } from "vitest";
import { cropStart, toMonochrome } from "./niimbot";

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
