// 라벨 디자인 저장값 불러오기 — 옛 기본값(대부분 꺼짐) 승격은 버전 표식 없는 옛 저장값에만 한 번 적용된다.
import { LEGACY_DEFAULT_FIELDS, SIZE_DEFAULT_FIELDS } from "@bnhd/label";
import { beforeEach, expect, test } from "vitest";
import { loadDesign, saveDesign } from "./design";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  } as Storage;
});

const legacy = LEGACY_DEFAULT_FIELDS["50x30"] ?? { subFields: [], specFields: [] };
const now = SIZE_DEFAULT_FIELDS["50x30"] ?? { subFields: [], specFields: [] };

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
