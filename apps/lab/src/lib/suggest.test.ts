// 블렌드 연쇄 검증 — 산지가 블렌드가 되면 가공·품종이 따라가고, 되돌리면 함께 풀린다.
// 이 함수의 요점은 "채운다"가 아니라 **사용자가 적은 값은 절대 건드리지 않는다**는 쪽이라,
// 덮어쓰지 않는 경우들을 더 촘촘히 못 박는다.
import { expect, test } from "vitest";
import {
  appendNote,
  BLEND_VALUE,
  blendCascade,
  type ChipOption,
  collectMyNotes,
  fitChipCount,
  isBlend,
  optionValue,
  unpickedNotes,
  visibleChips,
} from "./suggest";

const form = (PROCESS = "", VARIETY = "") => ({ PROCESS, VARIETY });

test("산지를 블렌드로 바꾸면 빈 가공·품종이 함께 채워진다", () => {
  expect(blendCascade("ETHIOPIA", BLEND_VALUE, form())).toEqual({
    PROCESS: BLEND_VALUE,
    VARIETY: BLEND_VALUE,
  });
});

test("이미 적힌 값은 덮지 않는다 — 빈 칸만 채운다", () => {
  expect(blendCascade("ETHIOPIA", BLEND_VALUE, form("Washed", ""))).toEqual({
    VARIETY: BLEND_VALUE,
  });
  expect(blendCascade("ETHIOPIA", BLEND_VALUE, form("Washed", "Gesha"))).toEqual({});
});

test("블렌드에서 벗어나면 아직 블렌드 그대로인 칸만 비운다", () => {
  expect(blendCascade(BLEND_VALUE, "KENYA", form(BLEND_VALUE, BLEND_VALUE))).toEqual({
    PROCESS: "",
    VARIETY: "",
  });
  // 블렌드를 고른 뒤 품종을 직접 고쳤다면 그건 사용자의 값이다 — 지우지 않는다.
  expect(blendCascade(BLEND_VALUE, "KENYA", form(BLEND_VALUE, "SL28"))).toEqual({
    PROCESS: "",
  });
});

test("블렌드 여부가 그대로면 아무것도 건드리지 않는다", () => {
  expect(blendCascade("ETHIOPIA", "KENYA", form("Washed", "SL28"))).toEqual({});
  expect(blendCascade(BLEND_VALUE, BLEND_VALUE, form())).toEqual({});
});

// 저장값이 짧아지기 전에 등록된 행은 괄호까지 들고 있다. 그 행을 편집할 때도 연쇄가 돌아야 한다.
test("괄호까지 저장된 옛 값도 블렌드로 인식한다", () => {
  expect(isBlend("블렌드 (여러 원산지 혼합)")).toBe(true);
  expect(isBlend("블렌드")).toBe(true);
  expect(isBlend("ETHIOPIA")).toBe(false);
  expect(isBlend("")).toBe(false);
  expect(blendCascade("블렌드 (여러 원산지 혼합)", "KENYA", form("블렌드 (여러 가공방식 혼합)", ""))).toEqual(
    {
      PROCESS: "",
    },
  );
});

test("노트 덧붙이기는 대소문자를 무시하고 중복을 막는다", () => {
  expect(appendNote("", "Peach")).toBe("Peach");
  expect(appendNote("Peach", "Bergamot")).toBe("Peach, Bergamot");
  expect(appendNote("Peach, Bergamot", "peach")).toBe("Peach, Bergamot");
});

// ── 칩 줄 접기·정렬 ───────────────────────────────────────────
// 375px에서 칩이 두세 줄로 흘러넘쳐 스텝이 칩 벽으로 보이던 자리. 예산 배분과 일치도 정렬을 함께 본다.

const OPTS = ["ETHIOPIA", "COLOMBIA", "KENYA", "BRAZIL", "GUATEMALA", "COSTA RICA", BLEND_VALUE];
const shownOf = (r: ReturnType<typeof visibleChips>) => r.shown.map(optionValue);

test("접으면 limit개까지만 보이고 나머지 수를 센다", () => {
  const r = visibleChips(OPTS, { limit: 4 });
  expect(shownOf(r)).toEqual(["ETHIOPIA", "COLOMBIA", "KENYA", "BRAZIL"]);
  expect(r.hiddenCount).toBe(3);
});

// pin을 예산 밖의 덤으로 두면 줄 수가 늘어 limit를 내린 의미가 없어진다.
test("고정 노출(pin)은 limit 안에서 자리를 먼저 가져간다", () => {
  const r = visibleChips(OPTS, { limit: 4, pin: BLEND_VALUE });
  expect(shownOf(r)).toEqual(["ETHIOPIA", "COLOMBIA", "KENYA", BLEND_VALUE]);
  expect(r.shown.length).toBe(4);
  expect(r.hiddenCount).toBe(3);
});

test("현재 값도 뒤쪽 칩이면 함께 끌어올린다", () => {
  const r = visibleChips(OPTS, { limit: 4, value: "GUATEMALA" });
  expect(shownOf(r).includes("GUATEMALA")).toBe(true);
  expect(r.shown.length).toBe(4);
});

test("칸에 친 글자와 맞는 칩이 앞으로 올라온다", () => {
  expect(shownOf(visibleChips(OPTS, { limit: 4, value: "co" })).slice(0, 2)).toEqual([
    "COLOMBIA",
    "COSTA RICA",
  ]);
  // 완전 일치가 접두보다 앞선다
  expect(shownOf(visibleChips(OPTS, { limit: 4, value: "KENYA" }))[0]).toBe("KENYA");
  // 같은 점수끼리는 원래 순서를 지킨다
  expect(shownOf(visibleChips(OPTS, { limit: 3, value: "zzz" }))).toEqual(["ETHIOPIA", "COLOMBIA", "KENYA"]);
});

// 펼친 뒤 감춘 개수를 다시 세면 0이 되어 버튼이 사라지고, 되돌아갈 길이 없어진다.
test("감춘 개수는 펼친 뒤에도 접힌 상태 기준으로 남는다", () => {
  const r = visibleChips(OPTS, { limit: 4, expanded: true });
  expect(r.shown.length).toBe(OPTS.length);
  expect(r.hiddenCount).toBe(3);
});

test("limit이 없으면 전부 보인다", () => {
  const r = visibleChips(OPTS, {});
  expect(r.shown.length).toBe(OPTS.length);
  expect(r.hiddenCount).toBe(0);
});

// ── 한 줄에 몇 개가 들어가는가 ─────────────────────────────────
// 개수만으로는 한 줄을 보장할 수 없다 — 로스터리 줄의 SEY와 LEAVES COFFEE가 같은 한 칸을 쓴다.
const W: Record<string, number> = {
  ETHIOPIA: 100,
  COLOMBIA: 100,
  KENYA: 70,
  BRAZIL: 80,
  GUATEMALA: 110,
  "COSTA RICA": 110,
  [BLEND_VALUE]: 70,
};
const fit = (layout: { rowWidth: number; gap?: number; moreWidth?: number }, opts = {}) =>
  fitChipCount(
    OPTS,
    (o) => W[optionValue(o)] ?? 0,
    {
      rowWidth: layout.rowWidth,
      gap: layout.gap ?? 6,
      moreWidth: layout.moreWidth ?? 34,
    },
    opts,
  );

test("잰 폭으로 한 줄에 들어가는 개수를 고른다", () => {
  // 100 + 6+100 + 6+70 = 282, 더보기(6+34) 붙여 322 ≤ 330 → 3개
  expect(fit({ rowWidth: 330 })).toBe(3);
  // 폭이 좁아지면 개수도 준다
  expect(fit({ rowWidth: 200 })).toBe(1);
});

test("더보기 버튼 자리를 미리 뗀다", () => {
  // 감출 것이 없으면 그 폭을 뗄 이유가 없다 — 같은 줄 폭에서 하나 더 들어간다
  const wide = fitChipCount(OPTS.slice(0, 2), (o) => W[optionValue(o)] ?? 0, {
    rowWidth: 210,
    gap: 6,
    moreWidth: 34,
  });
  expect(wide).toBe(2);
});

// 전진 패스로 바꾸면서 잃은 것이 없는지 못박는다. 예전 구현은 k마다 visibleChips를 다시 불러
// 조합을 통째로 다시 골랐다 — 그 정의를 여기 그대로 적어 두고 새 구현과 답이 같은지 본다.
test("전진 패스가 k마다 조합을 다시 고르던 예전 계산과 같은 답을 낸다", () => {
  const widthOf = (o: ChipOption) => W[optionValue(o)] ?? 0;
  const naive = (
    layout: { rowWidth: number; gap: number; moreWidth: number },
    opts: { limit?: number; pin?: string; value?: string },
  ) => {
    const max = Math.min(opts.limit ?? OPTS.length, OPTS.length);
    let best = 1;
    for (let k = 1; k <= max; k++) {
      const { shown, hiddenCount } = visibleChips(OPTS, { ...opts, limit: k });
      let total = shown.reduce((a, o, i) => a + (i ? layout.gap : 0) + widthOf(o), 0);
      if (hiddenCount > 0) total += layout.gap + layout.moreWidth;
      if (total > layout.rowWidth) break;
      best = k;
    }
    return best;
  };

  const cases: { limit?: number; pin?: string; value?: string }[] = [
    {},
    { limit: 4 },
    { limit: 2 },
    { pin: BLEND_VALUE },
    { limit: 3, pin: BLEND_VALUE },
    { value: "KENYA" }, // 뒤쪽 값이 정렬로 앞에 올라온다
    { value: "KENYA", pin: BLEND_VALUE }, // 고정 노출이 둘이라 예산을 먼저 다 쓴다
    { value: "co" }, // 부분 일치 — 조합이 아니라 순서만 바뀐다
    { limit: 1, value: "GUATEMALA", pin: BLEND_VALUE }, // k < 고정 노출 수
  ];
  for (const opts of cases) {
    for (const rowWidth of [0, 120, 200, 282, 322, 330, 480, 900]) {
      for (const moreWidth of [0, 34, 60]) {
        const layout = { rowWidth, gap: 6, moreWidth };
        expect({ opts, rowWidth, moreWidth, n: fitChipCount(OPTS, widthOf, layout, opts) }).toEqual({
          opts,
          rowWidth,
          moreWidth,
          n: naive(layout, opts),
        });
      }
    }
  }
});

// 앞에서 k개를 자르는 것과 다르다 — pin이 뒤에서 끌려 올라오면 조합이 통째로 바뀐다.
test("그 k에서 실제로 보일 조합의 폭으로 잰다", () => {
  // pin(블렌드 70)이 한 자리를 가져가므로 ETHIOPIA+COLOMBIA+블렌드 = 282, +더보기 = 322
  expect(fit({ rowWidth: 330 }, { pin: BLEND_VALUE })).toBe(3);
  expect(visibleChips(OPTS, { limit: 3, pin: BLEND_VALUE }).shown.map(optionValue)).toEqual([
    "ETHIOPIA",
    "COLOMBIA",
    BLEND_VALUE,
  ]);
});

test("한 개도 안 들어가도 최소 하나는 보인다", () => {
  expect(fit({ rowWidth: 10 })).toBe(1);
});

test("limit이 상한으로 남는다", () => {
  expect(fit({ rowWidth: 9999, moreWidth: 0 }, { limit: 2 })).toBe(2);
});

// 순서 자체가 정보인 줄 — 로스팅 레벨은 밝음에서 어두움으로 가는 척도라, 친 글자에 따라 칩이
// 앞뒤로 옮겨 다니면 색을 눈으로 훑어 고르는 일이 성립하지 않는다.
test("ordered면 목록 순서를 그대로 지킨다", () => {
  const r = visibleChips(OPTS, { value: "co", ordered: true });
  expect(r.shown.map(optionValue)).toEqual(OPTS);
  // 같은 입력을 정렬 켠 채로 주면 순서가 바뀐다 — 끄는 것이 의미가 있다는 확인
  expect(visibleChips(OPTS, { value: "co" }).shown.map(optionValue)[0]).toBe("COLOMBIA");
});

// ── 내가 쓴 노트 ──────────────────────────────────────────────
// 공용 어휘를 런타임에 늘리는 대신, 본인이 등록한 원두에서 파생한다(오염이 남에게 안 번진다).

const bean = (TASTING_NOTE: string) => ({ TASTING_NOTE });

test("어휘에 없는 노트만, 자주 쓴 순으로 모은다", () => {
  const beans = [
    bean("Pineapple, Kombucha"),
    bean("Kombucha, Sugarcane"),
    bean("Kombucha"),
    bean("Sugarcane"),
  ];
  // Pineapple은 내장 어휘라 빠진다
  expect(collectMyNotes(beans)).toEqual(["Kombucha", "Sugarcane"]);
});

test("옛 한글 표기는 접어서 센다 — 어휘에 있으면 결국 빠진다", () => {
  expect(collectMyNotes([bean("파인애플, Pineapple, 자스민")])).toEqual([]);
});

test("같은 수면 이름순, 빈 목록은 빈 배열", () => {
  expect(collectMyNotes([bean("Zeta, Alpha")])).toEqual(["Alpha", "Zeta"]);
  expect(collectMyNotes(null)).toEqual([]);
  expect(collectMyNotes([bean("")])).toEqual([]);
});

// 이미 담은 노트(Jasmine, Peach)가 추천 칩에 다시 나와, 눌러도 아무 일이 없는 칩이 됐다(#204).
test("추천 플레이버 칩은 이미 고른 노트를 대소문자 무시하고 뺀다", () => {
  expect(unpickedNotes(["Jasmine", "Bergamot", "Peach", "Black Tea"], "jasmine, Peach")).toEqual([
    "Bergamot",
    "Black Tea",
  ]);
  expect(unpickedNotes(["Jasmine"], "")).toEqual(["Jasmine"]);
  // 옛 원두의 한글 표기도 이미 고른 것으로 본다(저장 형식의 구분자는 콤마뿐이다 — parseNotes)
  expect(unpickedNotes(["Jasmine", "Peach", "Caramel"], "자스민, 복숭아")).toEqual(["Caramel"]);
});

test("노트 덧붙이기도 같은 기준이다 — 한글 표기로 이미 있으면 그대로 둔다", () => {
  expect(appendNote("자스민, 복숭아", "Jasmine")).toBe("자스민, 복숭아");
  expect(appendNote("자스민", "Caramel")).toBe("자스민, Caramel");
});
