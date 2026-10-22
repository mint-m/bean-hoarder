// 조회 카드의 층 배정 검증 — 어느 필드가 서브라인·부가 스펙·블렌드 블록 중 어디로 가는가(#77).
import { headlineUsedFields } from "@bnhd/schema/headline";
import { expect, test } from "vitest";
import { blendLines, specList, sublineParts } from "./spec-list";

const ROW = {
  KEY: "TEST26-001",
  ORIGIN: "COLOMBIA",
  REGION: "Pitalito, Huila",
  DISTRICT: "Bruselas",
  FARM: "La Cabaña",
  PRODUCER: "William Ortiz",
  PROCESS: "Washed",
  PROCESS_DETAIL: "72h anaerobic, thermal shock",
  VARIETY: "Chiroso",
  ALTITUDE: "1700m",
  HARVEST: "26.05",
  PROJECT: "End of Season",
  BLEND_RATIO: "",
};

test("부가 스펙: 값이 있는 것만 정해진 순서로, 헤드라인이 쓴 필드는 빠진다", () => {
  const used = headlineUsedFields(ROW); // 생산자가 헤드라인 앵커가 된다
  expect(specList(ROW, used).map((s) => s.label)).toEqual([
    "PROCESS",
    "DETAIL",
    "VARIETY",
    "ALTITUDE",
    "HARVEST",
    "DISTRICT",
    "PROJECT",
  ]);
  expect(
    specList({ ...ROW, WASHING_STATION: "Gedeb CWS" }, ["WASHING_STATION"]).map((s) => s.label),
  ).not.toContain("WASH STN");
});

test("부가 스펙: 농장(정체성)과 블렌드 구성(여러 줄)은 싣지 않는다", () => {
  const labels = specList({ ...ROW, BLEND_RATIO: "A 50%\nB 50%" }, []).map((s) => s.label);
  expect(labels).not.toContain("FARM");
  expect(labels).not.toContain("BLEND_RATIO");
});

test("부가 스펙: 블렌드 값의 괄호 설명은 떼어 낸다", () => {
  expect(specList({ PROCESS: "블렌드 (여러 가공방식 혼합)" }, [])).toEqual([
    { label: "PROCESS", value: "블렌드" },
  ]);
});

test("서브라인: 지역 · 농장 · 생산자 순, 헤드라인이 쓴 것은 빼고", () => {
  expect(sublineParts(ROW, headlineUsedFields(ROW))).toEqual(["Pitalito, Huila", "La Cabaña"]);
  expect(sublineParts({ ...ROW, COFFEE_NAME: "End of Season" }, [])).toEqual([
    "COLOMBIA",
    "Pitalito, Huila",
    "La Cabaña",
    "William Ortiz",
  ]);
});

test("블렌드 구성: 한 줄에 구성 하나 — 빈 줄·앞뒤 공백만 걷는다", () => {
  expect(blendLines({ BLEND_RATIO: " Ethiopia West Arsi 50% \n\nEthiopia Karamo 50%\n" })).toEqual([
    "Ethiopia West Arsi 50%",
    "Ethiopia Karamo 50%",
  ]);
  expect(blendLines({})).toEqual([]);
});
