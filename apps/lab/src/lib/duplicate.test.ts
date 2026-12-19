// 중복 원두 판정 — 판정 필드가 하나라도 다르면 다른 원두다. 상세 5열(#77)이 빠지면 그 칸만 다른 원두가
// 중복으로 걸리므로 열마다 못 박는다.
import { expect, test } from "vitest";
import { DUP_KEYS, findDuplicate } from "./duplicate";

const BASE = {
  KEY: "TEST26-001",
  ROASTERY: "FRITZ",
  ORIGIN: "COLOMBIA",
  COFFEE_NAME: "",
  REGION: "Huila",
  DISTRICT: "Bruselas",
  FARM: "La Cabaña",
  PRODUCER: "William Ortiz",
  WASHING_STATION: "",
  LOT: "",
  PROJECT: "",
  VARIETY: "Pink Bourbon",
  PROCESS: "Washed",
  PROCESS_DETAIL: "72h anaerobic",
  BLEND_RATIO: "",
  ROAST_DATE: "26.12.01",
};

test("판정 필드가 전부 같으면 중복 — 대소문자·앞뒤 공백은 가리지 않는다", () => {
  const row = { ...BASE, KEY: "", FARM: " la cabaña ", PROCESS: "WASHED" };
  expect(findDuplicate([BASE], row)?.KEY).toBe("TEST26-001");
});

test.each(["DISTRICT", "FARM", "PROJECT", "PROCESS_DETAIL", "BLEND_RATIO"])(
  "상세 열 %s만 달라도 다른 원두다 (#77)",
  (k) => {
    expect(DUP_KEYS).toContain(k);
    expect(findDuplicate([BASE], { ...BASE, KEY: "", [k]: "다른 값" })).toBeUndefined();
  },
);

test("판정 필드가 아닌 칸(메모·원본 주소)만 다르면 여전히 중복", () => {
  const row = { ...BASE, KEY: "", MEMO: "다른 메모", SOURCE_URL: "https://example.com/x" };
  expect(findDuplicate([BASE], row)?.KEY).toBe("TEST26-001");
});
