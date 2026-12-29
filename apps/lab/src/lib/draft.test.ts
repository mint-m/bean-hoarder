// 쓰던 폼의 임시 보관(#193) — 같은 계정에만 되돌리고, 모르는 칸·깨진 값은 들이지 않는다.
import { beforeEach, expect, test } from "vitest";
import { emptyForm } from "../types";
import { clearDraft, peekDraft, saveDraft } from "./draft";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  globalThis.sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  } as Storage;
});

test("같은 계정에는 보관한 폼과 KEY를 그대로 돌려준다", () => {
  const form = { ...emptyForm(), ROASTERY: "DANCHE", ORIGIN: "ETHIOPIA" };
  const draft = { usercode: "ABCD", key: "ABCD26-003", form, roastEstimated: false };
  saveDraft(draft);
  expect(peekDraft("ABCD")).toEqual(draft);
  // 읽기는 지우지 않는다 — 렌더 중에 두 번 불려도 같은 값
  expect(peekDraft("ABCD")?.form.ROASTERY).toBe("DANCHE");
});

test("보관본의 폼이 객체가 아니면(배열 포함) 초안으로 치지 않는다", () => {
  for (const form of [[], "x", null]) {
    store.set("bh_lab_draft", JSON.stringify({ usercode: "ABCD", key: null, form }));
    expect(peekDraft("ABCD")).toBeNull();
  }
});

test("다른 계정이나 로그아웃 상태(빈 유저코드)에는 돌려주지 않는다", () => {
  saveDraft({ usercode: "ABCD", key: null, form: { ...emptyForm(), ROASTERY: "X" }, roastEstimated: true });
  expect(peekDraft("WXYZ")).toBeNull();
  expect(peekDraft("")).toBeNull();
});

test("모르는 칸과 문자열 아닌 값은 버리고, 빠진 칸은 빈 폼 값으로 채운다", () => {
  store.set(
    "bh_lab_draft",
    JSON.stringify({ usercode: "ABCD", key: "", form: { ROASTERY: "DANCHE", ORIGIN: 3, EVIL: "x" } }),
  );
  const d = peekDraft("ABCD");
  expect(d?.key).toBeNull();
  expect(d?.form.ROASTERY).toBe("DANCHE");
  expect(d?.form.ORIGIN).toBe("");
  expect(d?.form).not.toHaveProperty("EVIL");
  expect(d?.roastEstimated).toBe(true); // 이 칸이 없던 옛 초안은 추정으로 본다
  expect(Object.keys(d?.form ?? {})).toEqual(Object.keys(emptyForm()));
});

test("깨진 보관본은 null, 지우면 사라진다", () => {
  store.set("bh_lab_draft", "{not json");
  expect(peekDraft("ABCD")).toBeNull();
  saveDraft({ usercode: "ABCD", key: null, form: emptyForm(), roastEstimated: true });
  clearDraft();
  expect(peekDraft("ABCD")).toBeNull();
});
