// 로스팅 레벨 파싱 — 폼 칩·조회 카드 스와치·라벨이 모두 이 함수 하나로 값을 읽는다.
// 저장 형식("Ultra Light")과 예전 형식("#120 (울트라라이트)")의 해석, 화면 표기를 함께 못 박는다.
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  canonicalRoast,
  parseRoastLevel,
  ROAST_LEVELS,
  roastAgtron,
  roastFullText,
  roastLevelsForPrompt,
  roastLevelValue,
  roastRange,
  roastShortText,
} from "./roast";

test("저장 형식은 영문 이름이다 — 재지 않은 숫자를 넣지 않는다", () => {
  assert.equal(ROAST_LEVELS.map(roastLevelValue).at(0), "Ultra Light");
  assert.equal(ROAST_LEVELS.map(roastLevelValue).at(-1), "Dark");
});

test("스와치는 밝은 쪽에서 어두운 쪽으로 선다", () => {
  const l = ROAST_LEVELS.map((r) => Number(/oklch\(([\d.]+)/.exec(r.swatch)?.[1]));
  assert.deepEqual(
    [...l].sort((a, b) => b - a),
    l,
  );
  assert.deepEqual(
    ROAST_LEVELS.map((r) => r.agtron),
    [...ROAST_LEVELS.map((r) => r.agtron)].sort((a, b) => b - a),
  );
});

test("저장값을 그대로 되읽는다", () => {
  for (const l of ROAST_LEVELS) {
    assert.equal(parseRoastLevel(roastLevelValue(l))?.agtron, l.agtron);
  }
});

// 6단계 밖의 값도 직접 칠 수 있다. 그때 스와치가 사라지면 "색이 안 나오는 값"이 생겨 버린다.
test("6단계 밖의 숫자는 가장 가까운 단계로 붙인다", () => {
  assert.equal(parseRoastLevel("#88")?.agtron, 95);
  assert.equal(parseRoastLevel("70")?.agtron, 75);
  assert.equal(parseRoastLevel("#40")?.agtron, 45);
});

// "라이트"는 "울트라라이트"·"미디움라이트"의 부분 문자열이다 — 짧은 것부터 훑으면 셋이 다 붙는다.
test("한글 이름은 긴 것부터 본다", () => {
  assert.equal(parseRoastLevel("울트라라이트")?.agtron, 120);
  assert.equal(parseRoastLevel("미디움라이트")?.agtron, 75);
  assert.equal(parseRoastLevel("라이트")?.agtron, 95);
  assert.equal(parseRoastLevel("미디움다크")?.agtron, 55);
});

test("영문 로스팅 표현도 받는다", () => {
  assert.equal(parseRoastLevel("Extra Light")?.agtron, 120);
  assert.equal(parseRoastLevel("Medium Dark")?.agtron, 55);
  assert.equal(parseRoastLevel("Full City")?.agtron, 45);
  assert.equal(parseRoastLevel("City")?.agtron, 65);
});

test("단서가 없으면 null", () => {
  assert.equal(parseRoastLevel(""), null);
  assert.equal(parseRoastLevel("   "), null);
  assert.equal(parseRoastLevel("맛있음"), null);
});

test("AI 프롬프트 나열은 저장 형식과 같은 이름을 말한다", () => {
  assert.equal(
    roastLevelsForPrompt(),
    "Ultra Light(108~), Light(85~107), Medium Light(70~84), Medium(60~69), Medium Dark(50~59), Dark(~49)",
  );
});

// 범위를 표로 따로 적지 않고 계산하는 이유 — 숫자를 단계에 붙이는 기준과 한 치도 어긋나지 않아야 한다.
test("범위 안의 숫자는 전부 그 단계로 읽힌다", () => {
  for (let n = 10; n <= 150; n++) {
    const inside = ROAST_LEVELS.filter((l) => {
      const [min, max] = roastRange(l).split("~");
      return n >= Number(min || 0) && n <= Number(max || 999);
    });
    assert.deepEqual(inside, [parseRoastLevel(`#${n}`)], `#${n}`);
  }
});

test("범위는 단계 객체의 복사본으로도 찾는다", () => {
  for (const l of ROAST_LEVELS) assert.equal(roastRange({ ...l }), roastRange(l));
});

// ── 표기 정규화 ────────────────────────────────────────────────
// 예전 형식("#숫자 (이름)")으로 저장된 행은 편집으로 열 때 여기서 맞춰진다.

test("예전 형식과 이름의 여러 표기를 영문 이름으로 되돌린다", () => {
  assert.equal(canonicalRoast("#120 (울트라라이트)"), "Ultra Light");
  assert.equal(canonicalRoast("#55 (Medium Dark)"), "Medium Dark");
  assert.equal(canonicalRoast("울트라라이트"), "Ultra Light");
  assert.equal(canonicalRoast("Full City"), "Dark");
});

// 양 끝 단계의 열린 범위("108~"·"~49")까지 여섯 단계를 모두 본다.
test("이름과 함께 옮겨 적은 단계 범위는 표기가 달라도 잰 값이 아니다", () => {
  for (const l of ROAST_LEVELS) {
    const [min = "", max = ""] = roastRange(l).split("~");
    const [a, b] = [min && `#${min}`, max && `#${max}`];
    for (const range of [
      `${min}~${max}`,
      `#${min}~${max}`,
      `${min}-${max}`,
      `${min} ~ ${max}`,
      `${a}~${b}`,
    ]) {
      for (const v of [`${l.en} (${range})`, `${l.en}(${range})`, `${l.ko} (${range})`]) {
        assert.equal(canonicalRoast(v), l.en, v);
        assert.equal(roastShortText(v), l.en, v);
      }
    }
  }
});

test("이름 없이 적은 범위는 단계 범위와 같아도 직접 적은 값이다", () => {
  for (const l of ROAST_LEVELS) {
    const range = roastRange(l);
    for (const v of [range, `#${range}`, `#${range} (실측)`, `#${range} (${l.en})`]) {
      assert.equal(canonicalRoast(v), v);
      assert.equal(roastShortText(v), `${l.en} (#${range})`, v);
    }
  }
  for (const v of ["#60-69", "#60-69 (실측)", "#60-69 (Dark)", "#70~#84 (whole~ground)", "~#45"]) {
    assert.equal(canonicalRoast(v), v);
  }
  assert.equal(roastShortText("#60-69 (실측)"), "Medium (#60-69)");
  assert.equal(roastFullText("~#45"), "Dark (#~45)");
});

test("이미 이름이면 그대로다", () => {
  for (const l of ROAST_LEVELS) {
    assert.equal(canonicalRoast(roastLevelValue(l)), roastLevelValue(l));
  }
});

// parseRoastLevel은 #88을 Light로 붙여 주지만 그건 색과 이름을 고르기 위한 근사다.
// 저장값까지 옮기면 사용자가 적어 넣은 수치가 소리 없이 사라진다.
test("직접 적은 숫자는 손대지 않는다", () => {
  for (const v of ["#88", "#95", "70", "#88 (Light)", "Light (#88)", "", "맛있음"]) {
    assert.equal(canonicalRoast(v), v);
  }
  // 대푯값과 같은 숫자여도 괄호 안이 단계 이름이 아니면 예전 형식이 아니다
  for (const v of ["#95 (실측)", "#65 (ground)", "#75 (whole) / #85 (ground)", "#95 (Dark)"]) {
    assert.equal(canonicalRoast(v), v);
  }
  // 범위로 적은 값 — "#108~#120"이 단계의 열린 범위 "108~"로 읽히면 안 된다
  for (const v of ["#85~#95", "#108~#120", "#88-#92", "Light (85~107) 실측 #92", "Light (85~107) 메모"]) {
    assert.equal(canonicalRoast(v), v);
  }
});

test("이름과 범위의 단계가 다르거나 이름이 정확하지 않으면 옮겨 적은 표기로 보지 않는다", () => {
  for (const v of ["Dark (85~107)", "Full City (~49)", "라이트 실측 (85~107)"]) {
    assert.equal(canonicalRoast(v), v);
  }
});

// ── 화면 표기 (#216) — 이름이 먼저, 애그트론은 괄호 ──────────────

test("이름만 있으면 그 단계의 애그트론 범위를 괄호로 붙인다", () => {
  assert.equal(roastFullText("Light"), "Light (#85~107)");
  assert.equal(roastFullText("Ultra Light"), "Ultra Light (#108~)");
  assert.equal(roastFullText("Dark"), "Dark (#~49)");
  assert.equal(roastShortText("Medium Light"), "Medium Light");
});

test("예전 형식도 이름을 앞세운다 — 칩이 넣은 대푯값은 잰 숫자로 보이지 않는다", () => {
  for (const v of ["#95 (Light)", "#95 (라이트)"]) {
    assert.equal(roastFullText(v), "Light (#85~107)");
    assert.equal(roastShortText(v), "Light");
  }
});

test("직접 적은 숫자는 범위 대신 그대로 보인다", () => {
  for (const v of ["#88", "88", "#88 (Light)", "Light (#88)"]) {
    assert.equal(roastFullText(v), "Light (#88)");
    assert.equal(roastShortText(v), "Light (#88)");
  }
  assert.equal(roastFullText("#95"), "Light (#95)");
  assert.equal(roastFullText("#95 (실측)"), "Light (#95)");
  assert.equal(roastFullText("#88-92"), "Light (#88-92)");
  assert.equal(roastFullText("#85~#95"), "Light (#85~95)");
  assert.equal(roastFullText("#108~#120"), "Ultra Light (#108~120)");
  assert.equal(roastFullText("Light (85~107) 실측 #92"), "Light (#92)");
});

test("못 알아본 값은 원문을 그대로, 빈 값은 빈 채로 둔다", () => {
  assert.equal(roastFullText("맛있음 (메모)"), "맛있음 (메모)");
  assert.equal(roastShortText("맛있음 (메모)"), "맛있음"); // 좁은 자리만 끝 괄호를 뗀다
  assert.equal(roastShortText("약배전 (홀빈) / 중배전 (분쇄)"), "약배전 (홀빈) / 중배전");
  for (const text of [roastShortText, roastFullText]) assert.equal(text("(약배전)"), "(약배전)");
  assert.equal(roastAgtron("맛있음"), "");
  assert.equal(roastFullText(""), "");
  assert.equal(roastShortText(""), "");
});
