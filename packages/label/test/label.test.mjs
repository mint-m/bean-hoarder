// 라벨 렌더러(label.js) 단위 테스트 — vitest
// buildLabelSVG는 DOM 없이 동작하는 순수 SVG 문자열 생성부만 검증한다
// (renderCanvas/verifyQr는 브라우저 전용 — 라이브에서 렌더링 때마다 자동 실행됨).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  BASE_URL,
  bandCodeOf,
  buildLabelSVG,
  buildQrSVG,
  canvasGeometry,
  classifyBean,
  DEFAULT_DESIGN,
  dotPitch,
  LABEL_FONT_MONO,
  LABEL_FONT_SANS,
  LABEL_FONT_SERIF,
  LABEL_FONTS,
  LABEL_STYLES,
  QR_DOT_OPTIONS,
  qrDotsFor,
  qrSizeMM,
  refitTextToFonts,
  SIZE_DEFAULT_FIELDS,
  SIZE_SPECS,
  SPEC_POOL,
  SUB_POOL,
  withEmbeddedFonts,
} from "@bnhd/label";
import { test } from "vitest";

const ROW = {
  KEY: "TEST26-001",
  ROASTERY: "DANCHE",
  ORIGIN: "ETHIOPIA",
  REGION: "Yirgacheffe, Gedeb",
  PROCESS: "Washed",
  VARIETY: "74158",
  ALTITUDE: "2100m",
  ROAST_DATE: "26.06.28",
  PACKAGE_DATE: "26.07.03",
  NET_WEIGHT: "60g",
  AGTRON: "#95 (라이트)",
  TASTING_NOTE: "Jasmine, bergamot, white peach",
};

function designFor(size, style = "basic") {
  const d = structuredClone(DEFAULT_DESIGN);
  d.style = style;
  d.size = size;
  d.headlineSize = SIZE_SPECS[size].headline.def;
  d.specValueSize = SIZE_SPECS[size].specVal.def;
  return d;
}

for (const size of Object.keys(SIZE_SPECS)) {
  const S = SIZE_SPECS[size];

  test(`${size}: SVG 치수·QR 콘텐츠·모듈 수`, () => {
    const { svg, content, moduleCount, W, H } = buildLabelSVG(ROW, designFor(size));
    assert.equal(W, S.W);
    assert.equal(H, S.H);
    assert.ok(svg.includes(`width="${S.W}mm" height="${S.H}mm"`));
    assert.ok(svg.includes(`viewBox="0 0 ${S.W} ${S.H}"`));
    assert.equal(content, `${BASE_URL}/TEST26-001`);
    assert.equal(moduleCount, 25); // 대문자 경로형 URL → 알파뉴메릭 버전2 유지
    assert.ok(svg.includes("TEST26-001"));
    assert.ok(svg.includes("ETHIOPIA"));
  });

  test(`${size}: QR 모듈이 도트 격자 크기(${S.qrDots}도트)로 렌더`, () => {
    const { svg } = buildLabelSVG(ROW, designFor(size));
    const module = (S.qrDots * 0.125).toFixed(4);
    const qrRects = svg.match(new RegExp(`width="${module}" height="${module}"`, "g")) || [];
    assert.ok(qrRects.length > 100, `QR 다크 모듈 수 ${qrRects.length}`);
  });

  test(`${size}: 요소가 라벨 영역을 벗어나지 않음`, () => {
    const { svg } = buildLabelSVG(ROW, designFor(size));
    for (const m of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)) {
      assert.ok(+m[1] >= 0 && +m[1] <= S.W, `text x=${m[1]}`);
      assert.ok(+m[2] >= 0 && +m[2] <= S.H, `text y=${m[2]}`);
    }
    for (const m of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
      assert.ok(+m[1] + +m[3] <= S.W + 0.01, `rect 우측 초과 ${m[0]}`);
      assert.ok(+m[2] + +m[4] <= S.H + 0.01, `rect 하단 초과 ${m[0]}`);
    }
  });
}

test("50x60(세로형): QR이 우측·하단에 배치, 로스팅일은 좌측에 배치", () => {
  const { svg } = buildLabelSVG(ROW, designFor("50x60"));
  const S = SIZE_SPECS["50x60"];
  const module = S.qrDots * 0.125;
  const qrSize = module * 25;
  const moduleAttr = module.toFixed(4).replace(".", "\\.");
  const xs = [
    ...svg.matchAll(new RegExp(`<rect x="([\\d.]+)" y="([\\d.]+)" width="${moduleAttr}"`, "g")),
  ].map((m) => [+m[1], +m[2]]);
  assert.ok(xs.length > 0, "QR 렉트 존재");
  const minX = Math.min(...xs.map((p) => p[0]));
  const minY = Math.min(...xs.map((p) => p[1]));
  assert.ok(Math.abs(minX - (S.W - S.margin - qrSize)) < 0.2, `QR 좌측 시작 ${minX} ≈ 우측 정렬`);
  assert.ok(minY > S.H / 2, `QR은 하단 절반에 (${minY})`);
  const rstdX = +/<text x="([\d.]+)"[^>]*>ROASTED</.exec(svg)[1];
  assert.ok(rstdX < minX, "ROASTED 라벨은 QR보다 왼쪽에 위치");
});

test("라벨은 값의 대소문자를 바꾸지 않는다 — 로스터리도 저장된 표기 그대로", () => {
  // 예전에는 여기서 로스터리에 .toUpperCase()를 걸었다. 지금은 저장될 때 이미 대문자로 올라오므로
  // (@bnhd/schema normalizeRoastery) 라벨이 또 올릴 이유가 없고, 올리면 소급되지 않은 옛 원두만
  // "화면은 원문 · 라벨은 대문자"로 갈린다. 헤드라인이 원문인 것과 같은 결이다.
  const { svg } = buildLabelSVG(Object.assign({}, ROW, { ROASTERY: "BigSur Coffee" }), designFor("40x20"));
  assert.ok(svg.includes("BigSur Coffee"), "로스터리는 넘어온 표기 그대로 찍힌다");
  assert.ok(!svg.includes("BIGSUR COFFEE"), "라벨이 스스로 대문자로 바꾸지 않는다");
});

test("빈 옵션 필드는 라벨에서 생략, 긴 텍스트는 말줄임", () => {
  const { svg } = buildLabelSVG({ KEY: "TEST26-002", ROASTERY: "R", ORIGIN: "BRAZIL" }, designFor("40x20"));
  assert.ok(!svg.includes("NET")); // 스펙 값 없음 → 셀 생략 (옵션 스펙만 해당)
  assert.ok(svg.includes("ROASTED"), "로스팅일은 필수 정보라 값이 비어도 하단 칸은 남는다(손으로 적을 자리)");
  assert.ok(!svg.includes("PACKED"), "소분일이 비어 있으면 PACKED 칸은 생략된다");
  const long = buildLabelSVG(
    Object.assign({}, ROW, {
      ORIGIN: "A VERY LONG ORIGIN NAME THAT WILL NEVER FIT ON A TINY LABEL AT ALL",
    }),
    designFor("40x20"),
  );
  assert.ok(long.svg.includes("…"), "말줄임 처리");
});

test("스펙 값이 칸 절반 폭을 넘으면 말줄임 대신 전체 폭 단독 줄로 랩", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS"];
  const { svg } = buildLabelSVG(
    // REGION 비움: 이 테스트는 스펙 랩 동작만 검증 — 긴 헤드라인이 말줄임되는 건 별개 관심사
    Object.assign({}, ROW, { REGION: "", PROCESS: "Extended Anaerobic Natural Fermentation Process" }),
    d,
  );
  assert.ok(
    svg.includes("Extended") && svg.includes("Process"),
    "가공방식이 잘리지 않고 줄바꿈되어 전부 인쇄됨",
  );
  assert.ok(!svg.includes("…"), "말줄임 없음");
});

// specVal이 stripParen에서 displayValue로 바뀌면서 가공·품종의 괄호가 살아남게 됐다. 값이
// 길어진 만큼 폭 계산(layoutSpecRows·specValueMax)을 실제로 통과하는지가 이 변화의 진짜 관심사다 —
// displayValue 자체의 단위 테스트(headline.test.ts)는 그 경로를 밟지 않는다.
test("스펙: 가공·품종의 괄호는 정보라 인쇄에 남고, 길어져도 말줄임 대신 줄바꿈으로 실린다", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS", "VARIETY"];
  const { svg } = buildLabelSVG(
    Object.assign({}, ROW, {
      REGION: "",
      PROCESS: "Anaerobic (72h)",
      VARIETY: "Sewda (Micro)",
    }),
    d,
  );
  assert.ok(svg.includes("Anaerobic (72h)"), "가공방식의 괄호가 인쇄에 남는다");
  assert.ok(svg.includes("Sewda (Micro)"), "품종의 괄호가 인쇄에 남는다");
  assert.ok(!svg.includes("…"), "괄호가 붙어도 말줄임되지 않는다");
});

test("스펙: 블렌드만 괄호 설명을 떼고 인쇄한다 (같은 카드에 '혼합' 문구가 겹쳐 뜨지 않게)", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS", "VARIETY"];
  const { svg } = buildLabelSVG(
    Object.assign({}, ROW, {
      REGION: "",
      PROCESS: "블렌드 (여러 가공방식 혼합)",
      VARIETY: "블렌드 (여러 품종 혼합)",
    }),
    d,
  );
  assert.ok(!svg.includes("혼합"), "괄호 속 설명은 라벨에 인쇄되지 않는다");
  assert.ok(svg.includes("블렌드"), "값 자체는 남는다");
});

test("로스팅 레벨은 애그트론 숫자가 아니라 이름으로 찍는다(#216)", () => {
  for (const style of ["basic", "band"]) {
    const d = designFor("50x60", style);
    d.specFields = ["AGTRON"];
    const print = (AGTRON) => buildLabelSVG({ ...ROW, AGTRON }, d).svg;
    // 라벨은 자리가 좁아 범위를 붙이지 않는다. 예전 형식("#75 (…)")도 이름으로 나온다.
    for (const v of ["Medium Light", "#75 (미디움라이트)"]) {
      const svg = print(v);
      assert.ok(svg.includes("Medium Light"), `${style}: ${v}`);
      assert.ok(!svg.includes("#75") && !svg.includes("70~84"), `${style}: ${v}`);
    }
    assert.ok(print("#88").includes("Light (#88)"), `${style}: 직접 적은 숫자는 함께 찍는다`);
  }
  const { svg } = buildLabelSVG(ROW, { ...designFor("50x60"), specFields: ["AGTRON"] });
  assert.ok(svg.includes(">ROAST<") && !svg.includes(">AGTRON<"), "항목 이름도 ROAST");
});

test("스펙 항목이 너무 많아 세로 공간을 넘치면 우선순위 낮은(나중 선택) 항목부터 자동으로 줄인다", () => {
  const d = designFor("50x30");
  d.specFields = ["NET_WEIGHT", "AGTRON", "PROCESS", "VARIETY", "ALTITUDE", "HARVEST"];
  const row = Object.assign({}, ROW, {
    REGION: "", // 헤드라인 말줄임과 분리 — 이 테스트는 스펙 드롭 우선순위만 검증
    PROCESS: "Extended Anaerobic Natural Fermentation",
    VARIETY: "Long Variety Name Blend Mix",
    ALTITUDE: "1900-2250m",
    HARVEST: "25/26",
  });
  const { svg } = buildLabelSVG(row, d);
  assert.ok(!svg.includes("…"), "표시되는 항목은 말줄임 없이 전문 인쇄");
  assert.ok(svg.includes(">NET<"), "우선순위 1위(용량)는 유지됨");
  for (const m of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)) {
    assert.ok(+m[2] <= SIZE_SPECS["50x30"].H, `text y=${m[2]}는 라벨 높이를 넘지 않음`);
  }
});

// 헤드라인 조합 규칙 단위 테스트는 @bnhd/schema/headline로 이동(단일 소스).
// 여기서는 라벨이 그 결과를 **저장된 대소문자 그대로** 찍는지를 지킨다.
//
// 예전에는 라벨이 .toUpperCase()로 대문자를 강제했다. 그런데 대문자는 같은 이름을 7% 넓게 만들어
// 잘림을 앞당기고(383px vs 355px), Yirgacheffe·La Cabaña 같은 고유명사의 결을 뭉갠다. 화면(덱·조회)의
// 대문자 강제를 걷어내면서 라벨도 함께 풀어 인쇄물과 화면의 표기를 하나로 뒀다.
// 대가: 사용자가 "colombia"라고 적으면 라벨에도 그대로 나간다 — 정규화 그물이 하나 사라진 셈이다.
// 로스터리·KEY는 마이크로 캡스라 여전히 대문자로 찍는다(그 자리는 아래 다른 테스트가 지킨다).
test("헤드라인은 저장된 대소문자 그대로 라벨에 렌더된다 (대문자 강제 없음)", () => {
  const d = designFor("40x20");
  const { svg } = buildLabelSVG(Object.assign({}, ROW, { COFFEE_NAME: "푸루티 봉봉" }), d);
  assert.ok(svg.includes("푸루티 봉봉"), "COFFEE_NAME 오버라이드가 헤드라인으로 렌더");
  const { svg: svg2 } = buildLabelSVG(
    { ...ROW, COFFEE_NAME: "", ORIGIN: "COLOMBIA", REGION: "Pitalito, Huila" },
    d,
  );
  // 국가(주)와 장소(부)는 다른 줄에 찍힌다 — 대소문자만 본다.
  assert.ok(svg2.includes(">COLOMBIA<"), "국가는 저장된 표기 그대로");
  assert.ok(svg2.includes("Pitalito, Huila"), "지역의 원래 대소문자가 유지된다");
  assert.ok(!svg2.includes("PITALIT"), "대문자로 바꾸지 않는다");
});

test("노트 렌더링 보장: 스펙이 많아도 테이스팅 노트는 드롭되지 않는다", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS", "VARIETY", "AGTRON", "ALTITUDE", "HARVEST"];
  const row = Object.assign({}, ROW, {
    ALTITUDE: "1900-2250m",
    HARVEST: "25/26",
    TASTING_NOTE: "Jasmine, Bergamot, White Peach",
  });
  const { svg } = buildLabelSVG(row, d);
  assert.ok(svg.includes("Jasmine"), "노트 첫 항목이 라벨에 존재(생략되지 않음)");
});

test("40x20(가로형): 장소 줄은 헤드라인 부(장소·랏) 뒤에 잔여 부제목만, 하단 칸은 ROASTED·PACKED·NET 한 줄", () => {
  const d = designFor("40x20");
  d.subFields = ["REGION", "LOT", "WASHING_STATION"];
  d.specFields = ["NET_WEIGHT", "AGTRON"];
  const row = Object.assign({}, ROW, {
    REGION: "Nariño, Buesaco",
    LOT: "Sewda",
    WASHING_STATION: "Gedeb",
  });
  const { svg } = buildLabelSVG(row, d);
  // 헤드라인은 국가로 시작(길면 말줄임될 수 있으나 국가 접두는 유지). 정확한 조합은 buildHeadline 단위 테스트가 검증.
  assert.ok(svg.includes("ETHIOPIA"), "헤드라인에 국가 포함");
  // 헤드라인이 쓴 WASHING_STATION·LOT은 부제목에서 제외, 잔여 REGION은 부제목에 남음
  assert.ok(svg.includes("Nariño"), "잔여 부제목(REGION) 표시");
  const S = SIZE_SPECS["40x20"];
  const at = (label) => new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)"[^>]*>${label}<`).exec(svg);
  const [rstd, pkgd, net] = ["ROASTED", "PACKED", "NET"].map(at);
  assert.ok(rstd && pkgd && net, "ROASTED·PACKED·NET 인쇄");
  assert.ok(
    Math.abs(+rstd[2] - +pkgd[2]) < 0.01 && Math.abs(+pkgd[2] - +net[2]) < 0.01,
    "같은 줄(y 동일)에 나란히 배치",
  );
  assert.ok(+rstd[1] < +pkgd[1] && +pkgd[1] < +net[1], "ROASTED → PACKED → NET 순서");
  const val = /<text x="[\d.]+" y="([\d.]+)"[^>]*>26\.07\.03</.exec(svg);
  assert.ok(val && +val[1] > S.H * 0.85, "값은 라벨 최하단에 배치");
});

test("colorMode: mono이면 레드 대신 블랙으로 인쇄, color면 레드 채널 사용", () => {
  const mono = designFor("40x20");
  mono.colorMode = "mono";
  const { svg: monoSvg } = buildLabelSVG(ROW, mono);
  assert.ok(!monoSvg.includes('"#e8341c"'), "레드 채널 미사용");
  const color = designFor("40x20");
  color.colorMode = "color";
  const { svg: colorSvg } = buildLabelSVG(ROW, color);
  assert.ok(colorSvg.includes('"#e8341c"'), "color 모드는 레드 채널 사용");
});

test("DEFAULT_DESIGN 기본값은 흑백(mono) — 2도 인쇄를 지원하지 않는 프린터가 많음", () => {
  assert.equal(DEFAULT_DESIGN.colorMode, "mono");
});

test("50x60(세로형): 로스팅일·소분일이 QR 옆(좌측)에 한 줄로 배치되고 QR·라벨 영역을 벗어나지 않음", () => {
  const { svg } = buildLabelSVG(ROW, designFor("50x60"));
  const S = SIZE_SPECS["50x60"];
  const rstd = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>ROASTED</.exec(svg);
  const pkgd = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>PACKED</.exec(svg);
  assert.ok(rstd && pkgd, "ROASTED·PACKED 라벨 인쇄");
  assert.ok(Math.abs(+rstd[2] - +pkgd[2]) < 0.01, "ROASTED·PACKED가 같은 줄(y 동일)에 배치");
  assert.ok(+pkgd[1] > +rstd[1], "PACKED가 ROASTED 오른쪽에 이어서 배치");
  const qrMinX = Math.min(
    ...[...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="0\.3750"/g)].map((m) => +m[1]),
  );
  const pkgdVal = /<text x="([\d.]+)" y="[\d.]+"[^>]*>26\.07\.03</.exec(svg);
  assert.ok(pkgdVal && +pkgdVal[1] < qrMinX, "날짜 한 줄이 QR과 겹치지 않고 왼쪽에 위치");
  for (const m of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)) {
    assert.ok(+m[1] >= 0 && +m[1] <= S.W, `text x=${m[1]}`);
    assert.ok(+m[2] >= 0 && +m[2] <= S.H, `text y=${m[2]}`);
  }
});

test("풀 구성: 용량·가공·품종은 스펙 칸, 지역·랏·워싱스테이션·생산자는 부제목 줄", () => {
  const specKeys = SPEC_POOL.map(([k]) => k);
  const subKeys = SUB_POOL.map(([k]) => k);
  assert.equal(specKeys[0], "NET_WEIGHT", "용량(NET)이 스펙 풀 1순위");
  assert.ok(specKeys.includes("PROCESS") && specKeys.includes("VARIETY"), "가공·품종이 스펙 풀에 있음");
  assert.ok(!subKeys.includes("PROCESS") && !subKeys.includes("VARIETY"), "가공·품종이 부제목 풀엔 없음");
  for (const k of ["REGION", "LOT", "WASHING_STATION", "PRODUCER"]) {
    assert.ok(subKeys.includes(k), `${k}가 부제목 풀에 있음`);
  }
  for (const k of ["LOT", "WASHING_STATION", "PRODUCER"]) {
    assert.ok(!specKeys.includes(k), `${k}가 스펙 풀엔 없음`);
  }
});

test("노트: 콤마 항목이 한 줄에 다 안 들어가면 말줄임(…) 대신 다 들어가는 항목까지만 표시", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS", "ALTITUDE"];
  const row = Object.assign({}, ROW, {
    REGION: "", // 헤드라인 말줄임과 분리 — 이 테스트는 노트 항목 단위 축약만 검증
    ALTITUDE: "1850-1910m",
    TASTING_NOTE: "Grape, Cherry Cordial, Tropical Citrus, Long Extra Flavor Note That Never Fits",
  });
  const { svg } = buildLabelSVG(row, d);
  assert.ok(svg.includes("Grape, Cherry Cordial"), "다 들어가는 앞쪽 항목은 온전히 표시");
  assert.ok(!svg.includes("Tropical Cit"), "안 들어가는 항목은 단어 중간이 아니라 항목 단위로 생략");
  assert.ok(!svg.includes("…"), "말줄임 문자 사용 안 함");
});

test("노트: 스펙 그리드가 짧게 끝나도 노트는 본문 최하단(고정 푸터 바로 위)에 위치", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS"]; // 스펙 한 줄만 → 그 아래 여백이 넉넉히 남음
  const { svg } = buildLabelSVG(ROW, d);
  const S = SIZE_SPECS["50x30"];
  // 노트는 이탤릭을 쓰지 않으므로(감열 시인성) 내용으로 찾는다
  const note = /<text x="[\d.]+" y="([\d.]+)"[^>]*>Jasmine/.exec(svg);
  assert.ok(note, "노트가 인쇄됨");
  assert.ok(
    +note[1] > S.ruleY - 2 && +note[1] < S.ruleY,
    `노트가 하단 칸 실선 바로 위에 위치 (y=${note[1]})`,
  );
  // 카드형도 스펙이 짧으면 노트가 QR 바로 위(하단 칸 쪽)로 내려간다
  const card = designFor("50x60");
  card.specFields = ["PROCESS"];
  const n2 = /<text x="[\d.]+" y="([\d.]+)"[^>]*>Jasmine/.exec(buildLabelSVG(ROW, card).svg);
  assert.ok(n2 && +n2[1] > SIZE_SPECS["50x60"].H * 0.7, `카드형 노트도 하단에 위치 (y=${n2?.[1]})`);
});

test("노트 우선: 스펙이 공간을 다 채워도 노트(2순위)는 보장되고 스펙(3순위)이 먼저 드롭된다", () => {
  const d = designFor("50x30");
  d.subFields = [];
  d.specFields = ["PROCESS", "VARIETY", "AGTRON", "ALTITUDE", "HARVEST"];
  const row = Object.assign({}, ROW, {
    REGION: "",
    PROCESS: "Extended Anaerobic Natural Fermentation Process Description",
    ALTITUDE: "1900-2250m",
    HARVEST: "25/26",
    TASTING_NOTE: "Jasmine, Bergamot",
  });
  const { svg } = buildLabelSVG(row, d);
  assert.ok(/<text [^>]*>Jasmine, Bergamot</.test(svg), "공간이 빡빡해도 노트는 항상 표시된다");
});

// ── QR 단독(buildQrSVG) ──────────────────────────────────────
// 인쇄 정합이 이 함수의 존재 이유다: 모듈 경계가 203dpi 도트 격자(0.125mm)에 정확히 떨어져야
// 감열 출력에서 모듈이 뭉개지지 않는다. 실제 디코드(verifyQr)는 캔버스가 필요해 브라우저에서 돈다.
const DOT = 0.125;

test("QR 단독: 내용은 라벨과 같은 규칙(BASE_URL/KEY, 대문자)", () => {
  const { content } = buildQrSVG("test26-001");
  assert.equal(content, `${BASE_URL}/TEST26-001`, "소문자로 넣어도 대문자 경로형 URL");
  const fromLabel = buildLabelSVG(ROW, designFor("40x20")).content;
  assert.equal(buildQrSVG(ROW.KEY).content, fromLabel, "라벨이 굽는 QR과 같은 내용");
});

test("QR 단독: 모든 모듈이 도트 격자(0.125mm)에 정렬된다", () => {
  for (const dots of QR_DOT_OPTIONS) {
    const { svg } = buildQrSVG("TEST26-001", dots);
    const coords = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)"/g)];
    assert.ok(coords.length > 0, `dots=${dots}: 모듈이 그려짐`);
    for (const [, x, y, w] of coords) {
      for (const v of [x, y, w]) {
        const ratio = Number(v) / DOT;
        assert.ok(
          Math.abs(ratio - Math.round(ratio)) < 1e-6,
          `dots=${dots}: ${v}mm 가 도트 격자의 정수배가 아님`,
        );
      }
    }
  }
});

test("QR 단독: 콰이엇존 2모듈이 이미지에 포함된다 (나머지는 라벨의 흰 바탕이 맡는다)", () => {
  for (const dots of QR_DOT_OPTIONS) {
    const { svg, codeSize, size, moduleCount } = buildQrSVG("TEST26-001", dots);
    const module = dots * DOT;
    assert.equal(codeSize, module * moduleCount, `dots=${dots}: QR 한 변 = 모듈 × 개수`);
    assert.equal(size, codeSize + 2 * (2 * module), `dots=${dots}: 전체 = QR + 콰이엇존 양쪽 2모듈`);
    assert.ok(svg.includes(`viewBox="0 0 ${size} ${size}"`), `dots=${dots}: viewBox가 전체 크기`);
    // 첫 모듈(항상 좌상단 파인더 패턴)이 콰이엇존만큼 안쪽에서 시작해야 한다
    const first = /<rect x="([\d.]+)" y="([\d.]+)"/.exec(svg);
    assert.equal(Number(first[1]), 2 * module, `dots=${dots}: 좌측 콰이엇존 확보`);
    assert.equal(Number(first[2]), 2 * module, `dots=${dots}: 상단 콰이엇존 확보`);
  }
});

// 랩의 QR 발급 화면은 "여기 적힌 mm가 곧 인쇄되는 mm"를 약속한다. 그 숫자를 직접 계산하던
// 시절에는 콰이엇존이 빠져 화면 10.9mm / 파일 12.4mm로 갈렸다 — 라벨 소프트웨어에 원본 크기로
// 얹는 사용자에게는 1.5mm가 그대로 어긋남이다. 두 값이 다시 갈라지면 여기서 걸린다.
test("QR 단독: qrSizeMM이 실제 SVG 치수와 같다 (화면 표시와 파일이 갈라지지 않게)", () => {
  for (const dots of QR_DOT_OPTIONS) {
    const { size, moduleCount, svg } = buildQrSVG("TEST26-001", dots);
    assert.equal(qrSizeMM(dots, moduleCount), size, `dots=${dots}: 표시 크기 = 파일 크기`);
    assert.ok(svg.includes(`width="${size}mm"`), `dots=${dots}: SVG width 속성과도 일치`);
  }
});

test("QR 단독: 도트 옵션이 커질수록 인쇄 크기가 커진다 (선택지가 실제로 다른 크기)", () => {
  const sizes = QR_DOT_OPTIONS.map((d) => buildQrSVG("TEST26-001", d).codeSize);
  for (let i = 1; i < sizes.length; i++) {
    assert.ok(sizes[i] > sizes[i - 1], `${sizes[i]} > ${sizes[i - 1]}`);
  }
  assert.ok(sizes[0] > 8 && sizes[0] < 11, `기본 3도트는 스캔 안정 크기대(약 9.4mm) — 실제 ${sizes[0]}`);
});

// ── 인쇄 대상 dpi 스냅 (#140) ───────────────────────────────
// B1 Pro(300dpi)로 직접 인쇄할 때는 QR을 300dpi 도트 격자에 스냅한다. 기본(203)은 기존 출력 그대로.
const sha = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** QR 모듈 rect(정사각형, 같은 변)만 골라 낸다 — 배경 rect는 제외. */
function qrRects(svg) {
  return [
    ...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="\3" fill="#000"\/>/g),
  ].map((m) => ({ x: +m[1], y: +m[2], s: +m[3] }));
}

test("203dpi 기본 경로: 기본값과 dpi:203 명시가 바이트 단위로 같다 (스냅샷)", () => {
  // QR 모듈 rect 해시 — 라벨 리디자인에서 QR을 우하단(S.qrBottom)으로 옮기며 다시 뽑았다. 모듈 패턴은 그대로다.
  const qrExpected = {
    "40x20": "503089b3db56cd1d",
    "50x30": "15e8d6f2432e15c2",
    "50x60": "9129aa2f0cba7309",
  };
  // 전체 SVG 해시 — 라벨 리디자인(주/부 헤드라인·하단 칸 ROASTED·PACKED·NET·실선)으로 다시 뽑았고,
  // 로스팅 레벨을 이름으로 찍으며(#216) 한 번 더 뽑았다. 글자 배치를 일부러 바꿀 때만 갱신한다.
  const expected = {
    "40x20 mono": "8466261747733216",
    "40x20 color": "31bb2a9eb0f964af",
    "50x30 mono": "32fb9bdd9d7b96fe",
    "50x30 color": "0578620854c595da",
    "50x60 mono": "9d2a20fba5bf46ea",
    "50x60 color": "de96861d7d6ad308",
  };
  const qrOf = (svg) =>
    [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="\3" fill="#000"\/>/g)]
      .map((m) => m[0])
      .join("");
  for (const [k, hash] of Object.entries(expected)) {
    const [size, colorMode] = k.split(" ");
    const d = { ...designFor(size), colorMode };
    const svg = buildLabelSVG(ROW, d).svg;
    assert.equal(sha(qrOf(svg)), qrExpected[size], `${k} QR`);
    assert.equal(sha(svg), hash, `${k} 기본값`);
    assert.equal(sha(buildLabelSVG(ROW, d, null, { dpi: 203 }).svg), hash, `${k} dpi:203 명시`);
  }
});

test("dotPitch·qrDotsFor: 203은 0.125mm·3도트 그대로, 300은 정확한 피치에 4도트", () => {
  assert.equal(dotPitch(), 0.125);
  assert.equal(dotPitch(203), 0.125);
  assert.equal(dotPitch(300), 25.4 / 300);
  for (const size of Object.keys(SIZE_SPECS)) {
    assert.equal(qrDotsFor(size), SIZE_SPECS[size].qrDots);
    assert.equal(qrDotsFor(size, 300), 4);
  }
});

for (const size of Object.keys(SIZE_SPECS)) {
  test(`${size} @300dpi: QR 모듈 경계가 렌더 캔버스의 픽셀 경계에 떨어진다`, () => {
    const { svg, moduleCount } = buildLabelSVG(ROW, designFor(size), null, { dpi: 300 });
    const { pxW, pxH, drawW, drawH } = canvasGeometry(svg, 300);
    const S = SIZE_SPECS[size];
    // 캔버스 배율이 정확히 300dpi여야 픽셀 = 인쇄 도트다 (반올림 폭에 맞춰 늘리지 않는다).
    assert.ok(Math.abs(drawW / S.W - 300 / 25.4) < 1e-9, `가로 배율 ${drawW / S.W}`);
    assert.ok(Math.abs(drawH / S.H - 300 / 25.4) < 1e-9, `세로 배율 ${drawH / S.H}`);
    assert.ok(Math.abs(pxW - drawW) < 1 && Math.abs(pxH - drawH) < 1);

    const pxPerMM = drawW / S.W;
    const rects = qrRects(svg);
    assert.ok(rects.length > 100, `QR 다크 모듈 수 ${rects.length}`);
    for (const r of rects) {
      for (const [name, mm] of [
        ["x", r.x],
        ["y", r.y],
        ["x+w", r.x + r.s],
        ["y+h", r.y + r.s],
      ]) {
        const px = mm * pxPerMM;
        // SVG 좌표는 소수 4자리(0.00005mm ≈ 0.0006px) — 0.01px 안이면 경계에 정확히 떨어진 것
        assert.ok(Math.abs(px - Math.round(px)) < 0.01, `${name}=${mm}mm → ${px}px`);
      }
      assert.equal(Math.round(r.s * pxPerMM), 4, "모듈 = 4픽셀(도트)");
    }
    // QR 전체가 라벨 안에 있다
    const maxX = Math.max(...rects.map((r) => r.x + r.s));
    const maxY = Math.max(...rects.map((r) => r.y + r.s));
    assert.ok(maxX <= S.W && maxY <= S.H, `QR 끝 ${maxX},${maxY}`);
    assert.equal(moduleCount, 25);
  });

  test(`${size} @300dpi: 요소가 라벨 영역을 벗어나지 않음`, () => {
    const { svg } = buildLabelSVG(ROW, designFor(size), null, { dpi: 300 });
    const S = SIZE_SPECS[size];
    for (const m of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)) {
      assert.ok(+m[1] >= 0 && +m[1] <= S.W, `text x=${m[1]}`);
      assert.ok(+m[2] >= 0 && +m[2] <= S.H, `text y=${m[2]}`);
    }
  });
}

test("canvasGeometry: 203dpi는 기존 반올림 크기 그대로 (미리보기·PNG·verifyQr 불변)", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    const S = SIZE_SPECS[size];
    const { svg } = buildLabelSVG(ROW, designFor(size));
    const g = canvasGeometry(svg, 203);
    assert.equal(g.pxW, Math.round((S.W / 25.4) * 203));
    assert.equal(g.pxH, Math.round((S.H / 25.4) * 203));
    assert.equal(g.drawW, g.pxW);
    assert.equal(g.drawH, g.pxH);
  }
});

// ── 실제 글꼴 폭으로 다시 맞추기 (refitTextToFonts) ──────────
// 추정 폭(textLength) 강제는 대체 글꼴이 넓은 기기에서 글자를 가로로 찌그러뜨린다(B1 Pro 실기기, 안드로이드).

test("refitTextToFonts: 넓은 글꼴이면 찌그러뜨리지 않고 글자 크기를 비율대로 줄여 같은 폭에 맞춘다", () => {
  const { svg } = buildLabelSVG(ROW, designFor("40x20"));
  const before = [...svg.matchAll(/<text [^>]*textLength="([\d.]+)"[^>]*>([^<]*)</g)];
  // 모든 글자를 1em 폭으로 재는 아주 넓은 가짜 글꼴
  const wide = (text) => [...text].length * 100;
  const out = refitTextToFonts(svg, wide);
  assert.ok(!out.includes("textLength"), "강제 폭 제거");
  assert.ok(!out.includes("lengthAdjust"));
  const after = [...out.matchAll(/<text ([^>]*)>([^<]*)</g)];
  assert.equal(after.length, before.length);
  after.forEach((m, i) => {
    const size = +/font-size="([\d.]+)"/.exec(m[1])[1];
    const spacing = +(/letter-spacing="([\d.]+)"/.exec(m[1])?.[1] ?? 0);
    const n = [...m[2].replace(/&amp;/g, "&")].length;
    const width = n * size + spacing * n;
    assert.ok(width <= +before[i][1] + 0.01, `"${m[2]}" 폭 ${width} ≤ 예산 ${before[i][1]}`);
  });
});

test("refitTextToFonts: 좁은 글꼴이면 늘이지 않고 크기도 그대로 둔다", () => {
  const { svg } = buildLabelSVG(ROW, designFor("50x30"));
  const narrow = (text) => [...text].length * 10;
  const out = refitTextToFonts(svg, narrow);
  const sizes = (s) => [...s.matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map((m) => m[1]);
  assert.deepEqual(sizes(out), sizes(svg));
  assert.ok(!out.includes("textLength"));
});

test("refitTextToFonts: 자간이 예산을 다 먹어도 글자 크기가 0이 되지 않고 자간과 같은 비율로 준다", () => {
  const svg = '<svg><text x="0" font-size="2" letter-spacing="1" textLength="4">ABCD</text></svg>';
  const out = refitTextToFonts(svg, (t) => [...t].length * 50); // 글리프 4mm + 자간 4mm = 8mm > 예산 4mm
  assert.match(out, /font-size="1\.000"/);
  assert.match(out, /letter-spacing="0\.500"/);
});

test("refitTextToFonts: 폭을 잴 수 없으면(0) 원본 그대로", () => {
  const { svg } = buildLabelSVG(ROW, designFor("50x60"));
  assert.equal(
    refitTextToFonts(svg, () => 0),
    svg,
  );
});

// ── 실기기 피드백(#140) ─────────────────────────────────────
test("헤드라인: 국가(주)와 장소·랏(부)을 나눠 싣고, 어느 쪽도 말줄임하지 않는다", () => {
  const row = { ...ROW, REGION: "", WASHING_STATION: "Gedeb CWS", LOT: "Worka Sakaro" };
  for (const dpi of [203, 300]) {
    const { svg } = buildLabelSVG(row, designFor("40x20"), null, { dpi });
    assert.match(svg, />ETHIOPIA</, `${dpi}dpi 주`);
    assert.match(svg, />Gedeb CWS · Worka Sakaro</, `${dpi}dpi 부`);
    assert.ok(!svg.includes("…"), `${dpi}dpi 말줄임 없음`);
  }
  // 한 줄에 다 안 들어가면 자르지 않고 줄을 바꾼다 — 그 자리는 스펙이 내준다(부제목 > 스펙)
  const long = { ...row, WASHING_STATION: "Finca La Cabaña de los Andes", LOT: "Sewda" };
  const { svg, droppedSpecs } = buildLabelSVG(long, designFor("40x20"));
  assert.match(svg, />Finca La Cabaña de los Andes</);
  assert.match(svg, />Sewda</);
  assert.ok(!svg.includes("…"));
  assert.ok(droppedSpecs.includes("PROCESS"), "스펙이 먼저 빠진다");
  const font = (t) =>
    +new RegExp(`font-size="([\\d.]+)"[^>]*>${t}<`).exec(buildLabelSVG(row, designFor("40x20")).svg)[1];
  assert.ok(font("ETHIOPIA") > font("26\\.06\\.28"), "국가 > 날짜");
  assert.ok(font("26\\.06\\.28") > font("Gedeb CWS · Worka Sakaro"), "날짜 > 장소");
});

test("헤드라인(카드형): 단어 중간에서 줄을 바꾸지 않는다", () => {
  const { svg } = buildLabelSVG({ ...ROW, REGION: "Yirgacheffe" }, designFor("50x60"), null, { dpi: 300 });
  assert.ok(!/>[^<]*Yirgac<|>heffe</.test(svg), "Yirgac / heffe로 쪼개지 않음");
  assert.match(svg, />Yirgacheffe</);
});

test("KEY: 300dpi의 좁은 QR 아래에서도 잘리지 않는다", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(ROW, designFor(size), null, { dpi: 300 });
    assert.match(svg, />TEST26-001</, size);
  }
});

test("기본 표시 항목은 전부 켜져 있고, 자리가 모자라 빠진 스펙은 droppedSpecs로 알린다", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    assert.deepEqual(
      SIZE_DEFAULT_FIELDS[size].specFields,
      SPEC_POOL.map(([k]) => k),
    );
  }
  const full = { ...ROW, HARVEST: "2025" };
  const { droppedSpecs } = buildLabelSVG(full, designFor("40x20"));
  assert.ok(droppedSpecs.length > 0, "40×20에는 스펙이 다 들어가지 않는다");
  // 용량(NET)은 하단 칸이 맡으므로 스펙 줄의 자리 다툼에 끼지 않는다
  const present = designFor("40x20").specFields.filter((k) => full[k] && k !== "NET_WEIGHT");
  assert.deepEqual(droppedSpecs, present.slice(-droppedSpecs.length), "값 있는 항목 중 낮은 순위부터");
  assert.deepEqual(buildLabelSVG(full, designFor("50x60")).droppedSpecs, []);
});

test("withEmbeddedFonts: <svg> 바로 뒤에 @font-face를 심고, CSS가 없으면 원본 그대로", () => {
  const { svg } = buildLabelSVG(ROW, designFor("40x20"));
  assert.equal(withEmbeddedFonts(svg, ""), svg);
  const css = "@font-face{font-family:'X';src:url(data:font/woff2;base64,AA==)}";
  const out = withEmbeddedFonts(svg, css);
  assert.match(out, /^<svg [^>]*>\n<style>@font-face/);
  assert.equal(out.replace(`\n<style>${css}</style>`, ""), svg);
});

test("라벨 글꼴: 텍스트는 내장 글꼴을 먼저 찾고 시스템 글꼴로 내려간다, 노트는 이탤릭이 아니다", () => {
  const { svg } = buildLabelSVG(ROW, designFor("50x30"));
  assert.ok(!svg.includes("Courier"), "가는 세리프 대체 글꼴을 쓰지 않는다");
  for (const m of svg.matchAll(/font-family="([^"]*)"/g)) {
    assert.match(m[1], new RegExp(`^'(${LABEL_FONT_SANS}|${LABEL_FONT_MONO})'`));
  }
  assert.ok(!svg.includes('font-style="italic"'));
});

test("항목 라벨은 가벼운 굵기, 하단 값은 굵게 — 한 산세리프 두 굵기, 고정폭은 KEY에만", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(ROW, designFor(size));
    const net = /<text [^>]*>NET<\/text>/.exec(svg)?.[0] ?? "";
    assert.ok(net.includes(`font-family="'${LABEL_FONT_SANS}'`), `${size} 라벨은 산세리프`);
    assert.match(net, /font-weight="300"/);
    const value = /<text [^>]*>60g<\/text>/.exec(svg)?.[0] ?? "";
    assert.ok(value.includes(`font-family="'${LABEL_FONT_SANS}'`), `${size} 값도 같은 산세리프`);
    assert.match(value, /font-weight="bold"/);
    const mono = [...svg.matchAll(/<text [^>]*font-family="'[^']*Mono[^>]*>([^<]*)</g)].map((m) => m[1]);
    assert.deepEqual(mono, ["TEST26-001"], `${size} 고정폭은 KEY뿐`);
  }
});

test("소분일(PACKED)은 값이 있으면 세 사이즈 모두 하단 칸에 찍힌다", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(ROW, designFor(size));
    assert.match(svg, />PACKED</, size);
    assert.match(svg, />26\.07\.03</, size);
    const none = buildLabelSVG({ ...ROW, PACKAGE_DATE: "" }, designFor(size)).svg;
    assert.ok(!none.includes("PACKED"), `${size} 비우면 칸째 생략`);
  }
});

test("용량(NET)은 스펙 토글을 따르되 하단 칸에 찍힌다", () => {
  const d = designFor("50x30");
  assert.match(buildLabelSVG(ROW, d).svg, />NET</);
  d.specFields = d.specFields.filter((k) => k !== "NET_WEIGHT");
  const { svg, droppedSpecs } = buildLabelSVG(ROW, d);
  assert.ok(!svg.includes(">NET<") && !svg.includes(">60g<"), "토글을 끄면 빠진다");
  assert.ok(!droppedSpecs.includes("NET_WEIGHT"));
});

test("40x20은 테이스팅 노트를 싣지 않는다 — 가장 작은 라벨은 날짜·용량을 크게", () => {
  const { svg } = buildLabelSVG(ROW, designFor("40x20"));
  assert.ok(!svg.includes("Jasmine"));
  assert.match(buildLabelSVG(ROW, designFor("50x30")).svg, /Jasmine/);
});

test("장식 없음: 상단 색 띠·로스터리 도트·점선 없이 가는 실선만 쓴다 (DESIGN.md)", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(ROW, { ...designFor(size), colorMode: "color" });
    assert.ok(!svg.includes("<circle"), `${size} 도트 없음`);
    assert.ok(!svg.includes("stroke-dasharray"), `${size} 점선 없음`);
    const rects = [...svg.matchAll(/<rect [^>]*>/g)].map((m) => m[0]);
    assert.ok(
      rects.every((r) => r.includes('fill="#fff"') || r.includes('fill="#000"')),
      `${size} 색 띠 없음`,
    );
    assert.match(svg, /<line [^>]*stroke-width="0\.12"/, `${size} 실선`);
  }
});

test("헤드라인 줄바꿈은 구분점(·)을 줄 첫머리로 끌고 가지 않는다", () => {
  const row = { ...ROW, ORIGIN: "COLOMBIA", REGION: "", PRODUCER: "Elias Roa", LOT: "La Cabaña" };
  const { svg } = buildLabelSVG(row, designFor("50x60"), null, { dpi: 300 });
  assert.ok(!/>[^<]*COLOMBIA[^<]*La Cabaña[^<]*</.test(svg), "헤드라인이 실제로 두 줄로 나뉨");
  assert.ok(!/>·/.test(svg), "줄 첫머리 구분점 없음");
  assert.ok(!/·<\/text>/.test(svg), "줄 끝 구분점 없음");
});

// ── 분류 띠(band) 컨셉 (기본값) ──────────────────────────────────
test("DEFAULT_DESIGN 기본 스타일은 분류 띠(band), 베이직(basic) 옵션도 유지", () => {
  assert.equal(DEFAULT_DESIGN.style, "band");
  assert.ok(LABEL_STYLES.band && LABEL_STYLES.basic);
});

test("classifyBean · bandCodeOf: 8조합 자동 판별과 수동 덮어쓰기", () => {
  const cases = [
    [{ ORIGIN: "ETHIOPIA", PROCESS: "Washed" }, "01", { blend: false, decaf: false, infused: false }],
    [
      { ORIGIN: "COLOMBIA", COFFEE_NAME: "Huila Decaf", PROCESS: "Sugarcane EA" },
      "02",
      { blend: false, decaf: true, infused: false },
    ],
    [
      { ORIGIN: "COLOMBIA", COFFEE_NAME: "Peach Co-ferment", PROCESS: "Co-ferment" },
      "03",
      { blend: false, decaf: false, infused: true },
    ],
    [
      { ORIGIN: "COLOMBIA", COFFEE_NAME: "Vanilla Berry Decaf", PROCESS: "EA · Infused" },
      "04",
      { blend: false, decaf: true, infused: true },
    ],
    [
      { ORIGIN: "블렌드", COFFEE_NAME: "Signature No.01", BLEND_RATIO: "Brazil 60%\nEthiopia 40%" },
      "05",
      { blend: true, decaf: false, infused: false },
    ],
    [
      { ORIGIN: "블렌드", COFFEE_NAME: "Night Routine", PROCESS: "Swiss Water Decaf" },
      "06",
      { blend: true, decaf: true, infused: false },
    ],
    [
      { ORIGIN: "블렌드", COFFEE_NAME: "Velvet Citrus", PROCESS: "Infused" },
      "07",
      { blend: true, decaf: false, infused: true },
    ],
    [
      { ORIGIN: "블렌드", COFFEE_NAME: "Midnight Peach", PROCESS: "EA Decaf · Infused" },
      "08",
      { blend: true, decaf: true, infused: true },
    ],
  ];
  for (const [r, code, expected] of cases) {
    const cls = classifyBean(r);
    assert.deepEqual(cls, expected, code);
    assert.equal(bandCodeOf(cls).code, code);
  }
  // 수동 덮어쓰기가 자동 판별보다 우선
  const overridden = classifyBean({
    ORIGIN: "ETHIOPIA",
    PROCESS: "Washed",
    BAND_BLEND: "1",
    BAND_DECAF: "1",
    BAND_INFUSED: "1",
  });
  assert.deepEqual(overridden, { blend: true, decaf: true, infused: true });
  assert.equal(bandCodeOf(overridden).code, "08");
});

test("분류 띠: 8조합이 모두 서로 다른 SVG를 만들고, 디카페인·인퓨즈드·블렌드 별도 텍스트를 붙이지 않는다", () => {
  const combos = [
    [false, false, false],
    [false, true, false],
    [false, false, true],
    [false, true, true],
    [true, false, false],
    [true, true, false],
    [true, false, true],
    [true, true, true],
  ];
  for (const size of Object.keys(SIZE_SPECS)) {
    const S = SIZE_SPECS[size];
    const svgs = new Set();
    for (const [blend, decaf, infused] of combos) {
      const r = {
        ...ROW,
        BAND_BLEND: blend ? "1" : "0",
        BAND_DECAF: decaf ? "1" : "0",
        BAND_INFUSED: infused ? "1" : "0",
      };
      const { svg } = buildLabelSVG(r, designFor(size, "band"));
      svgs.add(svg);
      assert.ok(svg.includes(">ETHIOPIA<"), `${size}: 원산지 원문 유지`);
      assert.ok(
        !svg.includes("DECAF") &&
          !svg.includes("INFUSED") &&
          !svg.includes("FLAVORED") &&
          !svg.includes("BLEND"),
        `${size}: 분류 텍스트 미표시`,
      );
      for (const m of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)) {
        assert.ok(+m[1] >= 0 && +m[1] <= S.W, `${size} text x=${m[1]}`);
        assert.ok(+m[2] >= 0 && +m[2] <= S.H, `${size} text y=${m[2]}`);
      }
      for (const m of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
        assert.ok(+m[1] + +m[3] <= S.W + 0.01, `${size} rect 우측 초과 ${m[0]}`);
        assert.ok(+m[2] + +m[4] <= S.H + 0.01, `${size} rect 하단 초과 ${m[0]}`);
      }
    }
    assert.equal(svgs.size, 8, `${size}: 8조합 SVG가 모두 구별됨`);
  }
});

test("분류 띠: 지역·농장 등이 없어 타이틀이 원산지면 윗줄에 원산지를 한 번 더 쓰지 않는다 (#202)", () => {
  const onlyOrigin = { ORIGIN: "Ethiopia", BAND_BLEND: "0", BAND_DECAF: "0", BAND_INFUSED: "0" };
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(onlyOrigin, designFor(size, "band"));
    const hits = [...svg.matchAll(/>([^<]*)</g)].filter((m) => m[1].trim().toUpperCase() === "ETHIOPIA");
    assert.equal(hits.length, 1, `${size}: ETHIOPIA는 한 번만`);
    // 남는 건 원문 타이틀이고, 빠지는 건 대문자 원산지 윗줄이다
    assert.ok(svg.includes(">Ethiopia<"), `${size}: 타이틀 유지`);
    assert.ok(!svg.includes(">ETHIOPIA<"), `${size}: 원산지 윗줄 제외`);
  }
  // 지역이 있으면 윗줄 원산지 + 지역 타이틀은 그대로다
  const { svg } = buildLabelSVG({ ...onlyOrigin, REGION: "Yirgacheffe" }, designFor("50x30", "band"));
  assert.ok(svg.includes(">ETHIOPIA<"), "원산지 윗줄 유지");
  assert.ok(svg.includes("Yirgacheffe"), "지역 타이틀 유지");
});

test("분류 띠(06·08 블렌드 디카페인): 모든 사이즈에서 주 띠 속이 0.25mm 이상 비고 노트·푸터와 겹치지 않는다", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    for (const infused of ["0", "1"]) {
      const row = { ...ROW, BAND_BLEND: "1", BAND_DECAF: "1", BAND_INFUSED: infused };
      const { svg } = buildLabelSVG(row, designFor(size, "band"));
      const m =
        /<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)" fill="none" stroke="#000" stroke-width="([\d.]+)"/.exec(
          svg,
        );
      assert.ok(m, `${size} 속 빈 주 띠 존재`);
      const [y, h, stroke] = [+m[1], +m[2], +m[3]];
      assert.ok(h - stroke >= 0.25 - 0.011, `${size} 속 ${(h - stroke).toFixed(2)}mm`);
      const bottom = y + h + stroke / 2;
      const ySize = (t) => new RegExp(`y="([\\d.]+)"[^>]*font-size="([\\d.]+)"[^>]*>${t}`).exec(svg);
      const note = ySize("Jasmine");
      const foot = ySize("Roasted");
      assert.ok(+note[1] - +note[2] * 0.75 > bottom + 0.25, `${size} 노트가 띠 아래`);
      assert.ok(+foot[1] - +foot[2] * 0.75 > +note[1], `${size} 푸터가 노트 아래`);
    }
  }
});

test("분류 띠(03·04·07·08 가향): 모든 사이즈에서 물결이 203dpi 4도트(0.5mm) 이상 오르내리고, 08은 마루가 주 띠에 붙는다", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    for (const [blend, decaf] of [
      ["0", "0"],
      ["0", "1"],
      ["1", "0"],
      ["1", "1"],
    ]) {
      const label = `${size} blend=${blend} decaf=${decaf}`;
      const row = { ...ROW, BAND_BLEND: blend, BAND_DECAF: decaf, BAND_INFUSED: "1" };
      const { svg } = buildLabelSVG(row, designFor(size, "band"));
      const d = /<path d="([^"]+)"/.exec(svg)[1];
      const pts = [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
      // 싱글은 윗면(x 증가 구간)만 본다 — 아랫면은 같은 물결이 되돌아온다.
      const turn = pts.findIndex((p, i) => i > 0 && p[0] <= pts[i - 1][0]);
      const ys = (turn > 0 ? pts.slice(0, turn) : pts).map((p) => p[1]);
      const waveH = Math.max(...ys) - Math.min(...ys);
      const want = blend === "1" && decaf === "1" ? 0.7 : 0.5;
      assert.ok(Math.abs(waveH - want) <= 0.03, `${label} 물결 높이 ${waveH.toFixed(2)}mm`);
      const note = /y="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>Jasmine/.exec(svg);
      const bottom = Math.max(...pts.map((p) => p[1])) + 0.25;
      assert.ok(+note[1] - +note[2] * 0.75 > bottom, `${label} 노트가 물결 아래`);
      if (blend === "1" && decaf === "1") {
        const m = /y="([\d.]+)" width="[\d.]+" height="([\d.]+)" fill="none"/.exec(svg);
        const crestGap = Math.min(...ys) - (+m[1] + +m[2] + 0.125);
        assert.ok(Math.abs(crestGap) <= 0.04, `${label} 마루가 주 띠에 붙음 (${crestGap.toFixed(2)}mm)`);
      }
      if (blend === "1" && decaf === "0") {
        const main = [
          ...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="#000"/g),
        ].find((m) => +m[2] > SIZE_SPECS[size].W / 2);
        assert.ok(Math.min(...ys) - 0.125 - (+main[1] + +main[3]) >= 0.18, `${label} 주 띠와 물결 간격`);
      }
    }
  }
});

test("분류 띠: 이름·스펙·노트가 긴 원두도 8조합·전 사이즈에서 띠가 위 글자·QR·노트를 침범하지 않는다", () => {
  const LOGO = "data:image/png;base64,iVBORw0KGgo=";
  const NOTE = "Jasmine, Bergamot, White peach, Blood orange, Caramel, Syrupy";
  const beans = [
    {
      COFFEE_NAME: "Signature House Blend",
      ORIGIN: "ETHIOPIA, COLOMBIA",
      REGION: "Yirgacheffe, Gedeb",
      WASHING_STATION: "Worka Sakaro",
      PROCESS: "Washed",
    },
    {
      COFFEE_NAME: "Pink Bourbon Reserve",
      ORIGIN: "COLOMBIA",
      BLEND_RATIO: "Colombia Pink Bourbon 60%\nEthiopia Yirgacheffe 40%",
      PROCESS: "Washed, Natural",
      VARIETY: "Pink Bourbon",
      ALTITUDE: "1800m",
      HARVEST: "25.12",
      AGTRON: "#85",
    },
    {
      COFFEE_NAME: "Pink Bourbon Reserve",
      ORIGIN: "COLOMBIA",
      REGION: "Huila",
      PROCESS: "Washed",
      VARIETY: "Pink Bourbon",
      ALTITUDE: "1800m",
      HARVEST: "25.12",
      AGTRON: "#85",
    },
  ];
  // 띠가 실제로 칠하는 세로 범위 — 주 띠·외곽선·물결·점선을 모두 포함한다.
  const bandInk = (svg, W) => {
    const ys = [];
    for (const m of svg.matchAll(
      /<rect x="[\d.]+" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="(none|#000)"/g,
    )) {
      if (+m[2] < W / 2) continue;
      const half = m[4] === "none" ? 0.125 : 0;
      ys.push(+m[1] - half, +m[1] + +m[3] + half);
    }
    for (const m of svg.matchAll(/<path d="([^"]+)" fill="(none|#000)"/g)) {
      const pts = [...m[1].matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((p) => +p[1]);
      const half = m[2] === "none" ? 0.125 : 0;
      const dot = m[1].includes("h0.25v") ? 0.25 : half;
      ys.push(Math.min(...pts) - half, Math.max(...pts) + dot);
    }
    return [Math.min(...ys), Math.max(...ys)];
  };
  for (const size of Object.keys(SIZE_SPECS)) {
    for (const [i, bean] of beans.entries()) {
      for (const logo of [null, LOGO]) {
        for (let code = 0; code < 8; code++) {
          const row = {
            KEY: "TEST26-001",
            ROASTERY: "DANCHE",
            ROAST_DATE: "26.12.10",
            PACKAGE_DATE: "26.12.17",
            NET_WEIGHT: "20g",
            TASTING_NOTE: NOTE,
            ...bean,
            BAND_BLEND: String((code >> 2) & 1),
            BAND_INFUSED: String((code >> 1) & 1),
            BAND_DECAF: String(code & 1),
          };
          const label = `${size} 0${code + 1} 원두${i} 로고=${!!logo}`;
          const { svg, W } = buildLabelSVG(row, designFor(size, "band"), logo, { dpi: 203 });
          const [top, bottom] = bandInk(svg, W);
          const texts = [
            ...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*?font-size="([\d.]+)"[^>]*>([^<]*)/g),
          ];
          const note = texts.find((m) => m[3].startsWith("Jasmine"));
          assert.ok(+note[1] - +note[2] * 0.72 - bottom >= 0.2, `${label} 노트와 띠 간격`);
          // 노트는 첫 줄과 같은 x·글자 크기로 이어진다 — 실제로 찍힌 마지막 줄을 푸터와 비교한다.
          const noteEnd = texts
            .filter((m) => m[2] === note[2] && /Jasmine|peach|orange|Syrupy/.test(m[3]))
            .at(-1);
          const weight = texts.find((m) => m[3] === "20g");
          const gapToWeight = +weight[1] - +weight[2] * 0.72 - (+noteEnd[1] + +noteEnd[2] * 0.22);
          assert.ok(gapToWeight >= 0, `${label} 노트 끝과 용량 간격 ${gapToWeight.toFixed(2)}mm`);
          const image = /<image [^>]*? y="([\d.]+)"/.exec(svg);
          if (image) {
            assert.ok(+image[1] - (+noteEnd[1] + +noteEnd[2] * 0.22) >= 0, `${label} 노트 끝과 로고 간격`);
          }
          const above = texts.filter((m) => +m[1] < +note[1] - 0.01);
          // 디센더 끝이 1도트 안쪽으로 닿는 것까지만 허용한다.
          const textBottom = Math.max(...above.map((m) => +m[1] + +m[2] * 0.22));
          assert.ok(
            top - textBottom >= -0.125,
            `${label} 위 글자와 띠 간격 ${(top - textBottom).toFixed(2)}mm`,
          );
          if (size !== "20x40" && size !== "30x50") {
            const qr = [...svg.matchAll(/y="([\d.]+)" width="(0\.\d+)" height="\2"/g)];
            const qrBottom = Math.max(...qr.map((m) => +m[1] + +m[2]));
            assert.ok(top - qrBottom >= 0.75, `${label} QR과 띠 간격 ${(top - qrBottom).toFixed(2)}mm`);
          }
        }
      }
    }
  }
});

test("분류 띠: 이름 없는 블렌드는 첫 비율을 타이틀로, 나머지 비율을 보조 줄로 싣는다", () => {
  const row = {
    KEY: "TEST26-001",
    ORIGIN: "블렌드",
    BLEND_RATIO: "Brazil 60%\nEthiopia 40%",
    TASTING_NOTE: "Cocoa",
  };
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(row, designFor(size, "band"));
    assert.equal(svg.match(/Brazil 60%/g)?.length, 1, `${size} 첫 비율은 타이틀 한 번만`);
    assert.ok(svg.includes("Ethiopia 40%"), `${size} 둘째 비율`);
  }
});

test("한 줄을 넘는 첫 단어 뒤의 이름이 잘리면 말줄임표로 드러낸다", () => {
  // 최소 글자 크기에서도 한 줄을 넘는 단어라야 wrapWords의 "단일 어절 초과" 분기를 탄다.
  const long = "SupercalifragilisticexpialidociousExtraLong";
  const { svg } = buildLabelSVG({ ...ROW, COFFEE_NAME: `${long} Reserve Lot` }, designFor("40x20", "band"));
  assert.ok(!svg.includes("Reserve"));
  assert.ok(svg.includes(`${long}…`));
});

test("분류 띠 20x40: 가향 물결 마루가 바로 위 스펙 줄에 닿지 않는다", () => {
  const row = {
    ...ROW,
    COFFEE_NAME: "SantaBarbaras PinkBourbons",
    ORIGIN: "COLOMBIA",
    REGION: "Yirgacheffe, Gedeb",
    WASHING_STATION: "Worka Sakaro",
    PROCESS: "Washed, Natural",
    VARIETY: "Pink Bourbon, Caturra",
    BAND_BLEND: "0",
    BAND_INFUSED: "1",
  };
  for (const decaf of ["0", "1"]) {
    const { svg } = buildLabelSVG({ ...row, BAND_DECAF: decaf }, designFor("20x40", "band"), null, {
      dpi: 203,
    });
    const ys = [.../<path d="([^"]+)"/.exec(svg)[1].matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => +m[1]);
    const top = Math.min(...ys) - (decaf === "1" ? 0.125 : 0);
    const texts = [...svg.matchAll(/<text x="[\d.]+" y="([\d.]+)"[^>]*?font-size="([\d.]+)"/g)];
    const above = texts.filter((m) => +m[1] < top + 0.5).map((m) => +m[1] + +m[2] * 0.22);
    assert.ok(
      top - Math.max(...above) >= -0.125,
      `디카페인=${decaf} 간격 ${(top - Math.max(...above)).toFixed(2)}mm`,
    );
  }
});

test("분류 띠 40x20: 로고와 하단 글자 최대 크기에서도 노트가 용량에 닿지 않는다", () => {
  const LOGO = "data:image/png;base64,iVBORw0KGgo=";
  const { min, max } = SIZE_SPECS["40x20"].specVal;
  // 슬라이더 중간값까지 훑는다 — 06·08 띠의 도트 반올림은 특정 크기에서만 한계를 넘었다(2.8).
  const steps = Math.round((max - min) / 0.1) + 1;
  for (let i = 0; i < steps * 8; i++) {
    const code = i % 8;
    const specValueSize = +(min + Math.floor(i / 8) * 0.1).toFixed(2);
    const design = { ...designFor("40x20", "band"), showLogo: true, specValueSize };
    const row = {
      ...ROW,
      BAND_BLEND: String((code >> 2) & 1),
      BAND_INFUSED: String((code >> 1) & 1),
      BAND_DECAF: String(code & 1),
    };
    const { svg } = buildLabelSVG(row, design, LOGO, { dpi: 203 });
    const at = (t) => new RegExp(`y="([\\d.]+)"[^>]*?font-size="([\\d.]+)"[^>]*>${t}`).exec(svg);
    const note = at("Jasmine");
    const weight = at("60g");
    const gap = +weight[1] - +weight[2] * 0.72 - (+note[1] + +note[2] * 0.22);
    assert.ok(gap >= -0.011, `0${code + 1} 크기 ${specValueSize} 노트와 용량 간격 ${gap.toFixed(2)}mm`);
  }
});

test("분류 띠 20x40: 향미 노트가 한 줄이면 두 줄 자리를 비워 두느라 스펙을 빼지 않는다", () => {
  const row = {
    KEY: "TEST26-001",
    ROASTERY: "DANCHE",
    ORIGIN: "ETHIOPIA",
    COFFEE_NAME: "Signature House Blend",
    REGION: "Yirgacheffe, Gedeb",
    WASHING_STATION: "Worka Sakaro",
    PROCESS: "Washed, Natural",
    VARIETY: "Heirloom, Caturra",
    TASTING_NOTE: "Jasmine, bergamot",
  };
  const { svg, droppedSpecs } = buildLabelSVG(row, designFor("20x40", "band"), null, { dpi: 203 });
  assert.ok(svg.includes("Heirloom"), "품종이 남아 있어야 한다");
  assert.ok(!droppedSpecs.includes("VARIETY"));
});

test("분류 띠(03·04 싱글 인퓨즈드): 아래면만이 아니라 위아래 가장자리 모두 물결친다", () => {
  for (const decaf of ["0", "1"]) {
    const { svg } = buildLabelSVG(
      { ...ROW, BAND_BLEND: "0", BAND_DECAF: decaf, BAND_INFUSED: "1" },
      designFor("50x30", "band"),
    );
    const pathD = /<path d="([^"]+)"/.exec(svg)?.[1] ?? "";
    assert.ok(pathD, "물결 패스 존재");
    const coords = [...pathD.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
    // 앞쪽 절반이 윗면 경로 — y가 일정하지 않고 물결쳐야 한다
    const topHalf = coords.slice(0, Math.floor(coords.length / 2));
    const ys = topHalf.map((p) => p[1]);
    assert.ok(
      Math.max(...ys) - Math.min(...ys) > 0.3,
      `decaf=${decaf}: 윗면도 물결 (편차 ${Math.max(...ys) - Math.min(...ys)})`,
    );
  }
});

for (const size of Object.keys(SIZE_SPECS)) {
  test(`분류 띠 ${size} @300dpi: QR 모듈 경계가 픽셀 경계에 떨어지고 외곽 여백이 대칭이다`, () => {
    const { svg, moduleCount } = buildLabelSVG(ROW, designFor(size, "band"), null, { dpi: 300 });
    const { drawW } = canvasGeometry(svg, 300);
    const S = SIZE_SPECS[size];
    const pxPerMM = drawW / S.W;
    const rects = qrRects(svg);
    assert.ok(rects.length > 100, `QR 다크 모듈 수 ${rects.length}`);
    for (const r of rects) {
      for (const mm of [r.x, r.y, r.x + r.s, r.y + r.s]) {
        const px = mm * pxPerMM;
        assert.ok(Math.abs(px - Math.round(px)) < 0.01, `${size}: ${mm}mm → ${px}px`);
      }
      assert.equal(Math.round(r.s * pxPerMM), 4, "모듈 = 4픽셀(도트)");
    }
    const minX = Math.min(...rects.map((r) => r.x));
    const maxX = Math.max(...rects.map((r) => r.x + r.s));
    const minY = Math.min(...rects.map((r) => r.y));
    const maxY = Math.max(...rects.map((r) => r.y + r.s));
    const rightPad = S.W - maxX;
    const bottomQr = size === "20x40" || size === "30x50";
    assert.ok(minX > S.W * 0.45, `${size}: QR은 우측에 위치 (${minX})`);
    if (bottomQr) {
      const bottomPad = S.H - maxY;
      assert.ok(minY > S.H * 0.6, `${size}: 좁은 세로형 QR은 하단에 위치 (${minY})`);
      assert.ok(
        Math.abs(bottomPad - rightPad) <= dotPitch(300) + 0.001,
        `${size}: QR 하단 여백(${bottomPad.toFixed(3)}) === 우측 여백(${rightPad.toFixed(3)})`,
      );
    } else {
      assert.ok(minY < S.H * 0.25, `${size}: QR은 상단에 위치 (${minY})`);
      assert.ok(
        Math.abs(minY - rightPad) <= dotPitch(300) + 0.001,
        `${size}: QR 상단 여백(${minY.toFixed(3)}) === 우측 여백(${rightPad.toFixed(3)})`,
      );
    }
    assert.ok(!svg.includes("TEST26-001"), `${size}: 분류 띠는 고유번호(KEY) 텍스트 미출력`);
    assert.equal(moduleCount, 25);
  });
}

test("분류 띠: 테이스팅 노트는 40x20을 포함한 세 사이즈 모두에 ' · '로 표시된다", () => {
  for (const size of Object.keys(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(ROW, designFor(size, "band"));
    assert.ok(svg.includes("Jasmine · bergamot"), `${size}: 필수 향미 정보 표시`);
  }
});

test("분류 띠: 푸터(Roasted/Packed·용량·로스터리/로고)와 컬러 모드 동작", () => {
  const d = designFor("50x30", "band");
  const { svg } = buildLabelSVG(ROW, d);
  assert.match(svg, />Roasted on</);
  assert.match(svg, />Packed on</);
  assert.match(svg, />60g</);
  assert.match(svg, />\[DANCHE\]</);
  assert.ok(!svg.includes('"#e8341c"'), "기본 mono는 레드 미사용");

  const noPack = buildLabelSVG({ ...ROW, PACKAGE_DATE: "" }, d).svg;
  assert.ok(!noPack.includes("Packed on"), "소분일 비우면 생략");

  const noNet = buildLabelSVG(ROW, { ...d, specFields: d.specFields.filter((k) => k !== "NET_WEIGHT") }).svg;
  assert.ok(!noNet.includes(">60g<"), "NET_WEIGHT 끄면 용량 생략");

  const withLogo = buildLabelSVG(ROW, d, "data:image/png;base64,AA==").svg;
  assert.ok(withLogo.includes("<image "), "로고 삽입");
  assert.ok(!withLogo.includes(">[DANCHE]<"), "로고가 있으면 우하단 로스터리 글자 대신 로고 표시");

  // 세로형(20x40 · 30x50)과 긴 로스터리명도 대괄호 닫힘이 유지된다
  const portraitSvg = buildLabelSVG(ROW, designFor("20x40", "band")).svg;
  assert.match(portraitSvg, />\[DANCHE\]</);
  const longRst = buildLabelSVG(
    { ...ROW, ROASTERY: "SUPER LONG SPECIALTY COFFEE ROASTERS KOREA" },
    designFor("20x40", "band"),
  ).svg;
  assert.match(longRst, />\[[^\]]+…\]</);

  const colored = buildLabelSVG(ROW, { ...d, colorMode: "color" }).svg;
  assert.ok(colored.includes('"#e8341c"'), "color 모드에서 레드 채널 사용");
});

test("분류 띠: 블렌드는 별도 BLEND 텍스트 없이 BLEND_RATIO를 보조 줄에 싣고 중복 '블렌드' 스펙은 뺀다", () => {
  const d = designFor("50x30", "band");
  const blendRow = {
    ...ROW,
    ORIGIN: "블렌드",
    COFFEE_NAME: "Signature No.01",
    BLEND_RATIO: "Brazil 60%\nEthiopia 40%",
    VARIETY: "블렌드 (여러 품종 혼합)",
    PROCESS: "Natural · Washed",
  };
  const { svg } = buildLabelSVG(blendRow, d);
  assert.ok(!svg.includes(">BLEND<"), "별도 BLEND 텍스트 미표시");
  assert.match(svg, />Signature No\.01</);
  assert.ok(svg.includes("Brazil 60%") && svg.includes("Ethiopia 40%"));
  assert.ok(svg.includes("Natural · Washed"));
  assert.ok(!svg.includes("블렌드"), "중복 블렌드 스펙 값 생략");
});

test("분류 띠: 스펙이 여러 개일 때 한 줄에 몰지 않고 가용 줄로 나눠 배치한다", () => {
  const { svg } = buildLabelSVG(ROW, designFor("40x20", "band"));
  // ROW는 REGION이 타이틀로 쓰여 보조 줄이 비어 있으므로, PROCESS·VARIETY·AGTRON·ALTITUDE가 2줄로 나뉘어야 한다
  const procY = /<text x="[\d.]+" y="([\d.]+)"[^>]*>[^<]*Washed/.exec(svg)?.[1];
  const altY = /<text x="[\d.]+" y="([\d.]+)"[^>]*>[^<]*2100m/.exec(svg)?.[1];
  assert.ok(procY && altY, "가공·고도 모두 표시");
  assert.notEqual(procY, altY, `한 줄에 몰리지 않고 두 줄로 분리 (${procY} vs ${altY})`);
});

test("분류 띠: 띠와 향미 노트는 하단이 아니라 상단 정보 블록에 상대 배치된다", () => {
  const d = designFor("40x20", "band");
  const full = buildLabelSVG(ROW, d, null, { dpi: 300 }).svg;
  const sparse = buildLabelSVG(
    { ...ROW, PROCESS: "Washed", VARIETY: "", AGTRON: "", ALTITUDE: "" },
    d,
    null,
    { dpi: 300 },
  ).svg;
  const noteY = (s) => +/<text x="[\d.]+" y="([\d.]+)"[^>]*>Jasmine/.exec(s)[1];
  assert.ok(
    noteY(sparse) < noteY(full),
    `상단 줄이 적으면 향미 노트도 따라 올라간다 (${noteY(sparse)} < ${noteY(full)})`,
  );
  const footY = +/<text x="[\d.]+" y="([\d.]+)"[^>]*>Roasted</.exec(full)[1];
  assert.ok(footY - noteY(full) > 2.5, `향미 노트와 하단 푸터 사이 여백 확보 (${footY - noteY(full)}mm)`);
});

test("글꼴 선택: 기본은 산세리프(sans), 세리프(serif) 선택 시 band·basic 모두 IBM Plex Serif 적용", () => {
  assert.equal(DEFAULT_DESIGN.font, "sans");
  assert.ok(LABEL_FONTS.sans && LABEL_FONTS.serif);
  for (const style of ["band", "basic"]) {
    const sansSvg = buildLabelSVG(ROW, { ...designFor("50x30", style), font: "sans" }).svg;
    const serifSvg = buildLabelSVG(ROW, { ...designFor("50x30", style), font: "serif" }).svg;
    assert.ok(sansSvg.includes(`'${LABEL_FONT_SANS}'`), `${style} sans`);
    assert.ok(!sansSvg.includes(`'${LABEL_FONT_SERIF}'`), `${style} sans에 serif 없음`);
    assert.ok(serifSvg.includes(`'${LABEL_FONT_SERIF}'`), `${style} serif`);
    assert.ok(serifSvg.includes(`'${LABEL_FONT_MONO}'`), `${style} serif에서도 KEY는 mono 유지`);
  }
});

test("분류 판별: 등록 시 저장된 DECAF/INFUSED('1'|'0')가 텍스트 자동 판별보다 우선한다", () => {
  assert.deepEqual(classifyBean({ ORIGIN: "COLOMBIA", PROCESS: "Washed", DECAF: "1", INFUSED: "1" }), {
    blend: false,
    decaf: true,
    infused: true,
  });
  // 텍스트에 Decaf·Co-ferment가 있어도 명시적으로 "0"을 저장하면 끈다
  assert.deepEqual(
    classifyBean({
      ORIGIN: "COLOMBIA",
      PROCESS: "Swiss Water Decaf",
      COFFEE_NAME: "Peach Co-ferment",
      DECAF: "0",
      INFUSED: "0",
    }),
    { blend: false, decaf: false, infused: false },
  );
  // 빈 값("")인 레거시 원두는 텍스트 자동 판별로 폴백
  assert.deepEqual(
    classifyBean({
      ORIGIN: "블렌드",
      PROCESS: "EA Decaf",
      COFFEE_NAME: "Infused House",
      DECAF: "",
      INFUSED: "",
    }),
    { blend: true, decaf: true, infused: true },
  );
});

test("줄바꿈·타이틀 축소: 어절 단위로만 줄바꿈하고, 어절로도 넘치는 타이틀은 폰트 크기를 줄여 맞춘다", () => {
  const d20Serif = { ...designFor("20x40", "band"), font: "serif" };
  // 단일 긴 어절 타이틀: 단어 중간을 쪼개지 않고 폰트 크기를 줄여 한 줄에 통째로 넣는다
  const singleLong = buildLabelSVG({ ...ROW, COFFEE_NAME: "Huehuetenango" }, d20Serif).svg;
  const singleMatch = /font-size="([\d.]+)"[^>]*>Huehuetenango</.exec(singleLong);
  assert.ok(singleMatch, "단일 긴 어절 타이틀이 중간 끊김·말줄임 없이 통째로 표시");
  assert.ok(
    Number(singleMatch[1]) < d20Serif.headlineSize,
    `타이틀 폰트 자동 축소 (${singleMatch[1]} < ${d20Serif.headlineSize})`,
  );

  // 한글 단일 어절도 글자 중간에서 끊지 않고 축소해 한 줄로 맞춘다
  const koSingle = buildLabelSVG({ ...ROW, COFFEE_NAME: "에티오피아예가체프" }, d20Serif).svg;
  const koMatch = /font-size="([\d.]+)"[^>]*>에티오피아예가체프</.exec(koSingle);
  assert.ok(koMatch, "한글 단일 어절도 중간 끊김 없이 통째로 표시");
  assert.ok(Number(koMatch[1]) < d20Serif.headlineSize);

  // 여러 어절 중 긴 어절이 포함된 타이틀: 어절 경계로 줄바꿈 + 폰트 축소로 모든 어절 보존
  const multi = buildLabelSVG({ ...ROW, COFFEE_NAME: "Peach Co-fermentation" }, d20Serif).svg;
  assert.match(multi, />Peach</);
  const coMatch = /font-size="([\d.]+)"[^>]*>Co-fermentation</.exec(multi);
  assert.ok(coMatch, "Co-fermentation이 중간 끊김 없이 통째로 표시");
  assert.ok(Number(coMatch[1]) < d20Serif.headlineSize);

  // 보조 줄 블렌드 구성은 항목 단위로 줄바꿈해 'Brazil' / '30%'처럼 깨지지 않는다
  const blend30 = buildLabelSVG(
    {
      ...ROW,
      ORIGIN: "블렌드",
      COFFEE_NAME: "Night Routine",
      BLEND_RATIO: "Colombia 70%\nBrazil 30%",
    },
    { ...designFor("30x50", "band"), font: "serif" },
  ).svg;
  assert.match(blend30, />Colombia 70%</);
  assert.match(blend30, />Brazil 30%</);
});

test("베이직 세리프: 좁은 산세리프가 아니라 세리프 폭으로 배치 예산을 잡는다", () => {
  const widths = (font) => {
    const { svg } = buildLabelSVG(ROW, { ...designFor("50x60", "basic"), font });
    return [...svg.matchAll(/<text [^>]*font-size="([\d.]+)" textLength="([\d.]+)"[^>]*>([^<]+)</g)].map(
      (m) => ({
        text: m[3],
        perSize: +m[2] / +m[1],
      }),
    );
  };
  const serif = new Map(widths("serif").map((t) => [t.text, t.perSize]));
  const sans = widths("sans").filter((t) => serif.has(t.text) && t.text !== ROW.KEY);
  assert.ok(sans.length >= 5);
  const wider = sans.filter((t) => serif.get(t.text) > t.perSize);
  assert.ok(wider.length >= sans.length - 1, "대부분의 글자가 세리프에서 더 넓은 자리를 받는다");
});

// 모든 글자가 라벨 안에 드는지 — 속성 순서에 기대지 않고, 글자를 하나도 못 찾으면 실패한다.
function assertTextsInside(svg, S, what) {
  const texts = [...svg.matchAll(/<text ([^>]*)>([^<]*)</g)];
  assert.ok(texts.length > 0, `${what}: 글자가 없음`);
  for (const [, attrs, body] of texts) {
    const attr = (name) => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(attrs)?.[1];
    const [x, y, w] = ["x", "y", "textLength"].map((n) => Number(attr(n)));
    assert.ok([x, y, w].every(Number.isFinite), `${what} "${body}": 좌표·폭 속성 누락`);
    const anchor = attr("text-anchor");
    const left = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
    assert.ok(left >= -0.01 && left + w <= S.W + 0.01, `${what} "${body}": 가로 ${left}~${left + w}`);
    assert.ok(y >= 0 && y <= S.H, `${what} "${body}": y=${y}`);
  }
}

test("베이직 세리프 가로형: 스펙 줄을 세리프 폭으로 나눠 잘리지 않고, 전 사이즈에서 영역 안에 든다", () => {
  const words = "Pink Bourbon Caturra Castillo Geisha Typica Java Sidra Pacas".split(" ");
  for (const size of ["40x20", "50x30"]) {
    for (let n = 1; n <= words.length; n++) {
      for (const process of ["Washed", "Natural Anaerobic", "Honey Slow Dry Lot"]) {
        const row = { ...ROW, PROCESS: process, VARIETY: words.slice(0, n).join(" "), TASTING_NOTE: "" };
        const { svg } = buildLabelSVG(row, { ...designFor(size, "basic"), font: "serif" });
        const what = `${size} ${process} / ${row.VARIETY}`;
        assert.ok(!svg.includes("…"), what);
        assertTextsInside(svg, SIZE_SPECS[size], what);
      }
    }
  }
  for (const [size, S] of Object.entries(SIZE_SPECS)) {
    const { svg } = buildLabelSVG(ROW, { ...designFor(size, "basic"), font: "serif" });
    assertTextsInside(svg, S, size);
  }
});
