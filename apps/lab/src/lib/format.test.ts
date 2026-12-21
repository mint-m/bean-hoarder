// 날짜 상대 이동(로스팅일 계산기 DateStepper)과 사진 인식용 크기(photoSize) 검증.
// 특히 달 이동은 조용히 틀리기 쉬운 자리라 여기서 못 박는다.
import { expect, test } from "vitest";
import { photoSize, shiftIso } from "./format";

test("일수는 그대로 빼고 더한다", () => {
  expect(shiftIso("2026-08-20", { days: -3 })).toBe("2026-08-17");
  expect(shiftIso("2026-08-20", { days: -7 })).toBe("2026-08-13");
  expect(shiftIso("2026-08-01", { days: -1 })).toBe("2026-07-31");
});

test("빼기를 겹쳐 부르면 누적된다 — 계산기처럼 쓰는 것이 요점이다", () => {
  const a = shiftIso("2026-08-20", { days: -7 });
  const b = shiftIso(a, { days: -3 });
  expect(b).toBe("2026-08-10");
});

// 3/31에서 한 달을 빼면 2/31은 없다. 브라우저 기본 동작은 3/3으로 **앞으로** 넘어가는데,
// "한 달 전"을 눌렀는데 날짜가 미래로 가면 계산기로 쓸 수 없다.
test("달 이동은 옮긴 달의 말일을 넘지 않는다", () => {
  expect(shiftIso("2026-03-31", { months: -1 })).toBe("2026-02-28");
  expect(shiftIso("2026-05-31", { months: -1 })).toBe("2026-04-30");
  expect(shiftIso("2026-08-15", { months: -1 })).toBe("2026-07-15");
});

test("해를 넘겨도 맞는다", () => {
  expect(shiftIso("2026-01-15", { months: -1 })).toBe("2025-12-15");
  expect(shiftIso("2026-01-01", { days: -1 })).toBe("2025-12-31");
});

test("값이 비었거나 형식이 아니면 오늘을 기준으로 센다", () => {
  const today = new Date();
  today.setDate(today.getDate() - 3);
  const p2 = (n: number) => String(n).padStart(2, "0");
  const expected = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;
  expect(shiftIso("", { days: -3 })).toBe(expected);
  expect(shiftIso("26.08.20", { days: -3 })).toBe(expected);
});

// 사진 인식(#1)용 크기 — 세로 통이미지만 막고, 가로 캡처·거의 안 줄이는 이미지는 막지 않는다.
// 경계 양쪽이 모두 읽을 만해야 한다: 같은 결과(1536×427)가 나오는 두 캡처가 서로 다르게 판정되면 안 된다.
test("사진 크기: 긴 변을 1,536px로 줄이고, 작은 이미지는 그대로 둔다", () => {
  expect(photoSize(4032, 3024)).toEqual({ w: 1536, h: 1152 });
  expect(photoSize(1170, 2532)).toEqual({ w: 710, h: 1536 }); // 폰 화면 캡처
  expect(photoSize(800, 600)).toEqual({ w: 800, h: 600 });
});

test("사진 크기: 가로가 긴 캡처는 해상도와 무관하게 받는다", () => {
  expect(photoSize(1800, 500)).toEqual({ w: 1536, h: 427 });
  expect(photoSize(3600, 1000)).toEqual({ w: 1536, h: 427 }); // Retina 2x — 위와 결과가 같다
  expect(photoSize(4000, 1000)).toEqual({ w: 1536, h: 384 }); // 폰 사진에서 자른 가로 라벨 띠
});

test("사진 크기: 줄이면 가로가 뭉개지는 세로 통이미지만 막는다", () => {
  expect(photoSize(860, 6000)).toBeNull();
  expect(photoSize(600, 3000)).toBeNull(); // 307px
  expect(photoSize(750, 3072)).toBeNull(); // 375px
  expect(photoSize(950, 3100)).toEqual({ w: 471, h: 1536 });
  expect(photoSize(860, 2600)).toEqual({ w: 508, h: 1536 });
  // 거의 줄지 않으면 원래 해상도 그대로라 잃는 것이 없다 — 1,536px 경계에서 갑자기 막히지 않는다
  expect(photoSize(399, 1536)).toEqual({ w: 399, h: 1536 });
  expect(photoSize(399, 1537)).toEqual({ w: 399, h: 1536 });
  expect(photoSize(300, 1200)).toEqual({ w: 300, h: 1200 });
});
