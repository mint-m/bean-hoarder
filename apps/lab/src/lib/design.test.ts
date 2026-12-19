// 라벨 디자인 저장값 불러오기 — 옛 기본값(대부분 꺼짐) 승격은 버전 표식 없는 옛 저장값에만 한 번 적용된다.
import { LEGACY_DEFAULT_FIELDS, SIZE_DEFAULT_FIELDS, SIZE_SPECS } from "@bnhd/label";
import { beforeEach, expect, test } from "vitest";
import {
  addSubField,
  effectiveLabelDesign,
  loadDesign,
  loadDevMode,
  loadRotateForRoll,
  parseSizeGroup,
  resolveSizeForGroup,
  saveDesign,
  saveDevMode,
  saveRotateForRoll,
} from "./design";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage;
});

const legacy = LEGACY_DEFAULT_FIELDS["50x30"] ?? { subFields: [], specFields: [] };
const now = SIZE_DEFAULT_FIELDS["50x30"] ?? { subFields: [], specFields: [] };

test("90° 돌려 인쇄: 기본은 켬, 끈 값은 다시 불러와도 유지된다", () => {
  expect(loadRotateForRoll()).toBe(true);
  saveRotateForRoll(false);
  expect(loadRotateForRoll()).toBe(false);
  saveRotateForRoll(true);
  expect(loadRotateForRoll()).toBe(true);
});

test("버전 표식 없는 옛 기본값 저장은 새 기본값(전부 켬)으로 올린다", () => {
  store.set("bh_design", JSON.stringify({ size: "50x30", ...legacy }));
  const d = loadDesign();
  expect(d.subFields).toEqual(now.subFields);
  expect(d.specFields).toEqual(now.specFields);
});

test("새로 저장한 값은 옛 기본값과 같은 조합이어도 그대로 둔다", () => {
  store.set("bh_design", JSON.stringify({ size: "50x30", ...legacy }));
  saveDesign({ ...loadDesign(), ...legacy });
  const d = loadDesign();
  expect(d.subFields).toEqual(legacy.subFields);
  expect(d.specFields).toEqual(legacy.specFields);
});

test("시험 전제: 50x30의 옛 기본값과 새 기본값이 다르다", () => {
  expect(legacy.specFields).not.toEqual(now.specFields);
});

test("리디자인 전에 저장한 글자 크기는 새 기본값으로 — 슬라이더의 뜻(스펙 값 → 하단 날짜·용량)이 바뀌었다", () => {
  const S = SIZE_SPECS["40x20"];
  store.set("bh_design", JSON.stringify({ size: "40x20", headlineSize: 3.1, specValueSize: 1.9, v: 2 }));
  const d = loadDesign();
  expect(d.headlineSize).toBe(S?.headline.def);
  expect(d.specValueSize).toBe(S?.specVal.def);
});

test("리디자인 뒤 저장한 글자 크기와 v2 저장의 표시 항목은 그대로 둔다", () => {
  store.set("bh_design", JSON.stringify({ size: "50x30", ...legacy, v: 2 }));
  expect(loadDesign().specFields).toEqual(legacy.specFields);
  store.set("bh_design", JSON.stringify({ size: "40x20", headlineSize: 3.1, specValueSize: 2.0 }));
  saveDesign({ ...loadDesign(), headlineSize: 3.1, specValueSize: 2.0 });
  const d = loadDesign();
  expect(d.headlineSize).toBe(3.1);
  expect(d.specValueSize).toBe(2.0);
});

test("디자인 스타일·글꼴: 기본값은 분류 띠(band)·산세리프(sans), 사용자가 고른 값은 유지된다", () => {
  expect(loadDesign().style).toBe("band");
  expect(loadDesign().font).toBe("sans");
  store.set("bh_design", JSON.stringify({ size: "50x30", v: 3 }));
  expect(loadDesign().style).toBe("band");
  expect(loadDesign().font).toBe("sans");
  saveDesign({ ...loadDesign(), style: "basic", font: "serif" });
  expect(loadDesign().style).toBe("basic");
  expect(loadDesign().font).toBe("serif");
});

test("용지 크기·방향 묶음: 40×20·50×30은 가로/세로 전환을 유지하고, 50×60은 세로 전용이다", () => {
  expect(parseSizeGroup("40x20")).toMatchObject({ group: { id: "40x20" }, orientation: "landscape" });
  expect(parseSizeGroup("20x40")).toMatchObject({ group: { id: "40x20" }, orientation: "portrait" });
  expect(parseSizeGroup("30x50")).toMatchObject({ group: { id: "50x30" }, orientation: "portrait" });
  expect(parseSizeGroup("50x60")).toMatchObject({ group: { id: "50x60" }, orientation: "portrait" });

  // 양방향 크기끼리 이동 시 현재 방향(세로) 유지
  expect(resolveSizeForGroup("20x40", "50x30")).toBe("30x50");
  expect(resolveSizeForGroup("30x50", "40x20")).toBe("20x40");
  expect(resolveSizeForGroup("40x20", "50x30")).toBe("50x30");
  // 세로 전용(50×60) 진입·복귀
  expect(resolveSizeForGroup("40x20", "50x60")).toBe("50x60");
  expect(resolveSizeForGroup("50x60", "40x20")).toBe("40x20");
});

test("실험·개발자 기능: 기본 꺼짐, 꺼져 있으면 분류 띠·흑백·기본 글자 크기·로고 미표시로 고정한다", () => {
  expect(loadDevMode()).toBe(false);
  const custom = {
    ...loadDesign(),
    style: "basic" as const,
    colorMode: "color" as const,
    headlineSize: 3.1,
    specValueSize: 2.0,
    showLogo: true,
  };
  const S = SIZE_SPECS[custom.size];
  expect(effectiveLabelDesign(custom, false)).toMatchObject({
    style: "band",
    colorMode: "mono",
    headlineSize: S?.headline.def,
    specValueSize: S?.specVal.def,
    showLogo: false,
  });
  saveDevMode(true);
  expect(loadDevMode()).toBe(true);
  expect(effectiveLabelDesign(custom, true)).toEqual(custom);
  saveDevMode(false);
  expect(loadDevMode()).toBe(false);
});

test("부제목 3개 상한은 값이 있는 항목만 센다 — 빈 묵은 키가 체크를 막지 않는다", () => {
  const filled = new Set(["PRODUCER"]);
  const hasVal = (k: string) => filled.has(k);
  // 기본 부제목 3개가 모두 빈 채로 남아 있어도 값이 있는 PRODUCER는 켜진다
  const next = addSubField(["REGION", "LOT", "WASHING_STATION"], "PRODUCER", hasVal);
  expect(next).toContain("PRODUCER");
  expect(next).toHaveLength(3);
  // 넘칠 때 덜어 낸 건 빈 키 하나뿐 — 나머지 빈 항목 설정은 남는다
  expect(next).toEqual(["LOT", "WASHING_STATION", "PRODUCER"]);
});

test("부제목: 상한 아래면 빈 항목 설정을 지우지 않고, 값 있는 항목이 3개면 더하지 않는다", () => {
  expect(addSubField(["REGION"], "LOT", (k) => k === "LOT")).toEqual(["REGION", "LOT"]);
  const full = ["REGION", "LOT", "WASHING_STATION"];
  expect(addSubField(full, "PRODUCER", () => true)).toBe(full);
});
