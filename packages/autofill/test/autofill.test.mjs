// 자동 채우기 휴리스틱 파서 단위 테스트 — vitest

import assert from "node:assert/strict";
import { parseBeanText } from "@bnhd/autofill";
import { test } from "vitest";

test("라벨: 값 형식 스펙시트 인식", () => {
  const out = parseBeanText(
    [
      "Origin: Ethiopia",
      "Region: Yirgacheffe",
      "Area: Gedeb",
      "Variety: 74158",
      "Process: Washed",
      "Altitude: 1900-2250m",
      "Harvest: 2025/2026",
      "Net Weight: 200g",
      "Tasting Notes: Jasmine, bergamot, white peach",
    ].join("\n"),
  );
  assert.equal(out.ORIGIN, "ETHIOPIA"); // 알려진 국가는 대문자 표준화
  assert.equal(out.REGION, "Yirgacheffe, Gedeb"); // REGION 계열은 콤마 병합
  assert.equal(out.VARIETY, "74158");
  assert.equal(out.PROCESS, "Washed");
  assert.equal(out.ALTITUDE, "1900-2250"); // 단위 제거 (폼이 자동 부착)
  assert.equal(out.HARVEST, "25/26");
  assert.equal(out.NET_WEIGHT, undefined); // 용량은 퇴역(#112) — 본문에 있어도 채우지 않는다
  assert.equal(out.TASTING_NOTE, "Jasmine, bergamot, white peach");
});

test("자유 텍스트: 국가·가공(가장 긴 매치)·JARC 품종·고도·URL (용량은 추출하지 않음)", () => {
  const out = parseBeanText(
    "This washed coffee from Colombia. Washed (36 hours wet fermentation, 21 days drying) lot. " +
      "Variety 74110 grown at 2100 masl. 1kg bag. https://shop.example/bean",
  );
  assert.equal(out.ORIGIN, "COLOMBIA");
  assert.ok(out.PROCESS.startsWith("Washed (36 hours")); // 짧은 매치 대신 괄호 포함 긴 매치
  assert.equal(out.VARIETY, "74110");
  assert.equal(out.ALTITUDE, "2100");
  assert.equal(out.NET_WEIGHT, undefined);
  assert.equal(out.SOURCE_URL, "https://shop.example/bean");
});

test("수확시기: 월 범위 → 점 표기 정규화", () => {
  const out = parseBeanText("Harvest: December 2025 – January 2026");
  assert.equal(out.HARVEST, "25.12-26.01");
});

test("용량 표기(g/kg)는 라벨이든 본문이든 추출하지 않는다", () => {
  assert.equal(
    parseBeanText("용량: 200g\n1kg bag\nOur roastery processes 600kg per day.").NET_WEIGHT,
    undefined,
  );
});

test("빈 텍스트는 빈 결과", () => {
  assert.deepEqual(parseBeanText("   \n  "), {});
});

test("라벨 한 줄 + 다음 줄 값 (콜론 없이 블록으로만 분리되는 사이트 구조)", () => {
  // <div>Region</div><div>Villa Rica, Junín</div> 류가 htmlToText를 거치면 이런 모양이 된다
  const out = parseBeanText(
    [
      "Region",
      "Villa Rica, Junín",
      "Producer",
      "Gilber Sedano",
      "Variety",
      "Catimor",
      "Process",
      "Washed",
    ].join("\n"),
  );
  assert.equal(out.REGION, "Villa Rica, Junín");
  assert.equal(out.PRODUCER, "Gilber Sedano");
  assert.equal(out.VARIETY, "Catimor");
  assert.equal(out.PROCESS, "Washed");
});

test("MEMO: About/Description 표제 다음 여러 줄 문단을 이어붙이고 다음 라벨 줄에서 멈춤", () => {
  const out = parseBeanText(
    [
      "About this coffee",
      "This lot was grown by smallholder farmers on the slopes above the village.",
      "It was selected during our 2026 cupping trip for its floral sweetness.",
      "Region",
      "Yirgacheffe",
    ].join("\n"),
  );
  assert.equal(
    out.MEMO,
    "This lot was grown by smallholder farmers on the slopes above the village. " +
      "It was selected during our 2026 cupping trip for its floral sweetness.",
  );
  assert.equal(out.REGION, "Yirgacheffe");
});

test("라벨 한 줄 패턴도 이미 채워진 필드는 덮어쓰지 않는다", () => {
  const out = parseBeanText(["Region: Gedeb", "Region", "Yirgacheffe"].join("\n"));
  assert.equal(out.REGION, "Gedeb, Yirgacheffe"); // REGION은 계층 병합이 의도된 예외
});

test("PROCESS가 이미 짧게 채워진 뒤 별도 'PROCESSING' 상세 문단이 나오면 메모로 돌린다", () => {
  const out = parseBeanText(
    [
      "Variety",
      "Chiroso",
      "Process",
      "CHIROSO - WASHED",
      "PROCESSING",
      "Hand-picked at peak ripeness. Floated. De-pulped on the day of harvest. " +
        "Fermented underwater for 6 days. Dried on raised beds until moisture content reaches ~10%.",
    ].join("\n"),
  );
  assert.equal(out.PROCESS, "CHIROSO - WASHED");
  assert.equal(
    out.MEMO,
    "Hand-picked at peak ripeness. Floated. De-pulped on the day of harvest. " +
      "Fermented underwater for 6 days. Dried on raised beds until moisture content reaches ~10%.",
  );
});

test("같은 줄(label: value) 패턴에서도 짧은 필드에 뒤늦게 붙는 상세 문단은 메모로 돌린다", () => {
  const out = parseBeanText(
    [
      "Process: Washed",
      "Processing: Hand-picked at peak ripeness. Floated and fermented underwater for six days before drying.",
    ].join("\n"),
  );
  assert.equal(out.PROCESS, "Washed");
  assert.equal(
    out.MEMO,
    "Hand-picked at peak ripeness. Floated and fermented underwater for six days before drying.",
  );
});

// #77 — 사람(생산자)·장소(농장)·시설(워싱스테이션)을 가른다. findFieldForLabel은 부분 일치로 첫 항목을 잡으므로
// FARM이 PRODUCER보다 앞에 오면 "Farmer"가 "farm"에 걸린다 — 그 순서 회귀를 잠근다.
test("Farm·Producer·Farmer가 한 입력에 있어도 각자 제 필드로", () => {
  const out = parseBeanText(
    ["Farm: Finca El Paraiso", "Producer: Diego Bermudez", "Washing Station: Gatomboya"].join("\n"),
  );
  assert.equal(out.FARM, "Finca El Paraiso");
  assert.equal(out.PRODUCER, "Diego Bermudez");
  assert.equal(out.WASHING_STATION, "Gatomboya");
  assert.equal(parseBeanText("Farmer: Diego Bermudez").PRODUCER, "Diego Bermudez");
  assert.equal(parseBeanText("Farmer: Diego Bermudez").FARM, undefined);
});

test("농장: → FARM (예전엔 PRODUCER가 물고 있었다)", () => {
  const out = parseBeanText("농장: 라 카바냐\n생산자: 윌리엄 오르티스");
  assert.equal(out.FARM, "라 카바냐");
  assert.equal(out.PRODUCER, "윌리엄 오르티스");
});

test("세부 지역·세부 가공·프로젝트는 각자 제 필드로 — Process Detail이 PROCESS에 먹히지 않는다", () => {
  const out = parseBeanText(
    [
      "Region: Cauca",
      "District: Piendamó",
      "Process: Washed",
      "Process Detail: Thermal shock, 96h anaerobic",
      "Project: Lychee Project",
    ].join("\n"),
  );
  assert.equal(out.REGION, "Cauca");
  assert.equal(out.DISTRICT, "Piendamó");
  assert.equal(out.PROCESS, "Washed");
  assert.equal(out.PROCESS_DETAIL, "Thermal shock, 96h anaerobic");
  assert.equal(out.PROJECT, "Lychee Project");
});

test("블렌드 구성: 표제 다음 여러 줄을 줄바꿈 그대로 모으고 다음 라벨 줄에서 멈춘다", () => {
  const out = parseBeanText(
    ["Blend Composition", "Ethiopia West Arsi 50%", "Ethiopia Karamo 50%", "Process", "Natural"].join("\n"),
  );
  assert.equal(out.BLEND_RATIO, "Ethiopia West Arsi 50%\nEthiopia Karamo 50%");
  assert.equal(out.PROCESS, "Natural");
});

test("AI 응답: 상세 5열을 받아들인다 (#77) — 허용 키에 없으면 조용히 버려진다", async () => {
  const { parseAiResponse } = await import("@bnhd/autofill/ai");
  const fields = {
    FARM: "La Cabaña",
    DISTRICT: "Bruselas",
    PROCESS_DETAIL: "72h anaerobic",
    PROJECT: "End of Season",
    BLEND_RATIO: "A 50%\nB 50%",
  };
  const text = JSON.stringify(fields);
  assert.deepEqual(parseAiResponse({ candidates: [{ content: { parts: [{ text }] } }] }), fields);
});

// 리뷰 지적(#154) — 한글 "세부지역"이 REGION의 "지역"에 부분 일치로 먼저 걸리던 회귀
test("세부지역·세부 지역: 한 줄 입력이 REGION이 아니라 DISTRICT로", () => {
  const out = parseBeanText("지역: Huila\n세부지역: Bruselas");
  assert.equal(out.REGION, "Huila");
  assert.equal(out.DISTRICT, "Bruselas");
  assert.equal(parseBeanText("세부 지역: Bruselas").DISTRICT, "Bruselas");
  assert.equal(parseBeanText("세부 지역: Bruselas").REGION, undefined);
});

test('가공소·세부가공·세부 프로세싱: PROCESS의 "가공"에 먹히지 않는다', () => {
  const out = parseBeanText("가공방식: Washed\n가공소: Gedeb CWS\n세부가공: 72h anaerobic");
  assert.equal(out.PROCESS, "Washed");
  assert.equal(out.WASHING_STATION, "Gedeb CWS");
  assert.equal(out.PROCESS_DETAIL, "72h anaerobic");
  assert.equal(parseBeanText("세부 프로세싱: Thermal shock").PROCESS_DETAIL, "Thermal shock");
});

test("블렌드 구성: 뒤따르는 '라벨: 값' 줄에서 멈추고, 'Finca … - 50%' 같은 구성 줄에서는 멈추지 않는다", () => {
  const out = parseBeanText(
    [
      "Blend Composition",
      "Colombia Finca El Paraiso - 50%",
      "Ethiopia Karamo: 50%",
      "Process: Natural",
      "Altitude: 2000",
    ].join("\n"),
  );
  assert.equal(out.BLEND_RATIO, "Colombia Finca El Paraiso - 50%\nEthiopia Karamo: 50%");
  assert.equal(out.PROCESS, "Natural");
});

// 리뷰 지적(#154 라운드 2) — 끝 판정은 "라벨 - 값"·1글자 동의어("랏")도 알아보되, 라벨 판정은 정확 일치여야 한다.
// 부분 일치로 보면 "Finca La Esmeralda"의 "finca"가 FARM에 걸려 구성 중간에서 끊긴다.
test("블렌드 구성: 'Process - Natural'·'랏: …'에서 멈추고, 동의어를 품은 구성 줄에서는 멈추지 않는다", () => {
  const out = parseBeanText(
    [
      "Blend Composition",
      "Finca La Esmeralda - 40%",
      "Finca El Paraiso: 60%",
      "Process - Natural",
      "Altitude - 2000",
    ].join("\n"),
  );
  assert.equal(out.BLEND_RATIO, "Finca La Esmeralda - 40%\nFinca El Paraiso: 60%");
  assert.equal(out.PROCESS, "Natural");
  assert.equal(
    parseBeanText("블렌드 구성\nEthiopia 50%\nKenya 50%\n랏: Lot 7").BLEND_RATIO,
    "Ethiopia 50%\nKenya 50%",
  );
});

test("블렌드 구성 줄의 비율만 있는 값은 다른 필드로 새지 않는다 — 'Finca …: 60%'가 FARM=60%가 되지 않게", () => {
  const out = parseBeanText(
    ["Blend Composition", "Finca El Paraiso: 60%", "Kenya Karogoto - 40%"].join("\n"),
  );
  assert.equal(out.FARM, undefined);
  assert.equal(out.BLEND_RATIO, "Finca El Paraiso: 60%\nKenya Karogoto - 40%");
});

// 리뷰 지적(#154 라운드 3) — 끝 판정이 알아보는 줄은 1단계도 값으로 읽어야 한다(끊기만 하고 버리면 유실)
test("블렌드 구성을 끊은 '랏: …'·불릿 라벨 줄은 제 필드로도 들어간다", () => {
  const out = parseBeanText("블렌드 구성\nEthiopia 50%\nKenya 50%\n랏: Lot 7");
  assert.equal(out.BLEND_RATIO, "Ethiopia 50%\nKenya 50%");
  assert.equal(out.LOT, "Lot 7");
  const bullet = parseBeanText("Blend Composition\nEthiopia 50%\nKenya 50%\n- Farm: La Cabaña");
  assert.equal(bullet.BLEND_RATIO, "Ethiopia 50%\nKenya 50%");
  assert.equal(bullet.FARM, "La Cabaña");
});

test("블렌드 구성 블록 안의 줄은 비율 뒤에 무엇이 붙어도 다른 필드로 새지 않는다", () => {
  const a = parseBeanText("Blend Composition\nFinca El Paraiso: 60% Washed\nKenya Karogoto - 40% Natural");
  assert.equal(a.FARM, undefined);
  assert.equal(a.BLEND_RATIO, "Finca El Paraiso: 60% Washed\nKenya Karogoto - 40% Natural");
  const b = parseBeanText("블렌드 구성\n콜롬비아 라 카바냐 농장 - 60% 워시드\n에티오피아 구지 - 40% 내추럴");
  assert.equal(b.FARM, undefined);
  assert.equal(b.BLEND_RATIO, "콜롬비아 라 카바냐 농장 - 60% 워시드\n에티오피아 구지 - 40% 내추럴");
  const c = parseBeanText("Blend Composition\nLot 1: Colombia 50%\nLot 2: Ethiopia 50%\nProcess: Natural");
  assert.equal(c.LOT, undefined);
  assert.equal(c.BLEND_RATIO, "Lot 1: Colombia 50%\nLot 2: Ethiopia 50%");
  assert.equal(c.PROCESS, "Natural");
});

// 불변식 — 블렌드 구성 수집을 끊는 줄은 반드시 어떤 필드의 값으로도 읽힌다(줄 분류 규칙이 하나라서 성립).
test("구성 수집을 끊는 라벨 줄은 형식(콜론·대시·불릿·1글자)과 무관하게 값이 버려지지 않는다", () => {
  const cases = [
    ["랏: Lot 7", "LOT", "Lot 7"],
    ["- Farm: La Cabaña", "FARM", "La Cabaña"],
    ["• Variety: Gesha", "VARIETY", "Gesha"],
    ["Process - Natural", "PROCESS", "Natural"],
    ["고도: 2000", "ALTITUDE", "2000"],
  ];
  for (const [line, field, value] of cases) {
    const out = parseBeanText(`Blend Composition\nA 50%\nB 50%\n${line}`);
    assert.equal(out.BLEND_RATIO, "A 50%\nB 50%", line);
    assert.equal(out[field], value, line);
  }
});

// 리뷰 지적(#154 라운드 4) — 대시는 양쪽에 공백이 있을 때만 구분자다. 붙은 하이픈은 이름의 일부다.
test("하이픈 복합어(Lot-1·Cup-of-Excellence)는 라벨 구분자가 아니다 — 구성 수집도 안 끊기고 값도 안 샌다", () => {
  const out = parseBeanText(
    ["Blend Composition", "Lot-1: Colombia 50%", "Cup-of-Excellence Panama 50%", "Process: Natural"].join(
      "\n",
    ),
  );
  assert.equal(out.BLEND_RATIO, "Lot-1: Colombia 50%\nCup-of-Excellence Panama 50%");
  assert.equal(out.LOT, undefined);
  assert.equal(out.TASTING_NOTE, undefined);
  assert.equal(out.PROCESS, "Natural");
  // 공백으로 감싼 대시는 여전히 구분자
  assert.equal(parseBeanText("Process - Natural").PROCESS, "Natural");
});

test("구성 줄 없이 표제만 있으면 다음 라벨 줄을 구성으로 가져오지 않는다", () => {
  const out = parseBeanText("Blend Composition\nProcess: Natural");
  assert.equal(out.BLEND_RATIO, undefined);
  assert.equal(out.PROCESS, "Natural");
});

test("원두 분류: 디카페인·인퓨즈드 키워드를 DECAF·INFUSED('1')로 추출한다", () => {
  const decaf = parseBeanText("Colombia Huila Sugarcane EA Decaf Washed");
  assert.equal(decaf.DECAF, "1");
  assert.equal(decaf.INFUSED, undefined);

  const infused = parseBeanText("Colombia Jairo Arcila Peach Co-ferment Castillo");
  assert.equal(infused.INFUSED, "1");
  assert.equal(infused.DECAF, undefined);

  const plain = parseBeanText("Ethiopia Yirgacheffe Washed Heirloom");
  assert.equal(plain.DECAF, undefined);
  assert.equal(plain.INFUSED, undefined);
});

// #192 — 단서(로스팅일·Roasted·볶은 날…)가 붙은 날짜는 로스팅일이다. 수확시기로 새면 라벨에 엉뚱한 연도가 찍힌다.
test("로스팅 단서가 붙은 날짜는 ROAST_DATE(yy.mm.dd)로 넣고 수확시기에 넣지 않는다", () => {
  const ko = parseBeanText("로스팅일 2026.12.15");
  assert.equal(ko.ROAST_DATE, "26.12.15");
  assert.equal(ko.HARVEST, undefined);

  const en = parseBeanText("Roasted 2026-12-15");
  assert.equal(en.ROAST_DATE, "26.12.15");
  assert.equal(en.HARVEST, undefined);

  const cases = [
    ["Roast date: 2026/12/03", "26.12.03"],
    ["볶은 날: 2026년 12월 3일", "26.12.03"],
    ["로스팅 날짜 - 26.12.15", "26.12.15"],
    ["Roasted on Dec 3, 2026", "26.12.03"],
    ["로스팅일\n2026.12.15", "26.12.15"],
  ];
  for (const [text, want] of cases) {
    const out = parseBeanText(text);
    assert.equal(out.ROAST_DATE, want, text);
    assert.equal(out.HARVEST, undefined, text);
  }
});

test("로스팅일과 수확시기가 함께 있으면 각자 자리로 간다", () => {
  const out = parseBeanText("Harvest: 2025/2026\nRoasted: 2026.12.15");
  assert.equal(out.HARVEST, "25/26");
  assert.equal(out.ROAST_DATE, "26.12.15");
  // 단서 없는 본문 연도는 지금처럼 수확시기 후보다
  const plain = parseBeanText("Ethiopia Guji 2025/26 crop, roasted 2026.12.01");
  assert.equal(plain.HARVEST, "25/26");
  assert.equal(plain.ROAST_DATE, "26.12.01");
});

test("로스팅 단서 비슷한 말(로스터리·로스팅 포인트)과 없는 날짜는 로스팅일이 아니다", () => {
  assert.equal(parseBeanText("Roastery 2026-12-15").ROAST_DATE, undefined);
  assert.equal(parseBeanText("로스팅 포인트: Light").ROAST_DATE, undefined);
  assert.equal(parseBeanText("Roasted 2026-13-40").ROAST_DATE, undefined);
});

test("한글 국가명을 기존 표기(영문 대문자)로 인식한다", () => {
  assert.equal(parseBeanText("에티오피아 구지 함벨라 워시드").ORIGIN, "ETHIOPIA");
  assert.equal(parseBeanText("산지: 케냐").ORIGIN, "KENYA");
  assert.equal(parseBeanText("국가\n콜롬비아").ORIGIN, "COLOMBIA");
  assert.equal(parseBeanText("과테말라 우에우에테낭고").ORIGIN, "GUATEMALA");
  assert.equal(parseBeanText("브라질 세하도 내추럴").ORIGIN, "BRAZIL");
  assert.equal(parseBeanText("코스타리카 타라주").ORIGIN, "COSTA RICA");
  assert.equal(parseBeanText("엘 살바도르 산타아나").ORIGIN, "EL SALVADOR");
  // "인도"는 "인도네시아"에 들어 있다 — 긴 이름이 이긴다
  assert.equal(parseBeanText("인도네시아 수마트라 만델링").ORIGIN, "INDONESIA");
  assert.equal(parseBeanText("인도 몬순 말라바").ORIGIN, "INDIA");
  // 영문 표기가 있으면 지금처럼 그쪽이다
  assert.equal(parseBeanText("Kenya AA 케냐").ORIGIN, "KENYA");
});

// #212 리뷰 라운드 1 — 로스팅일 추출의 경계
test("로스팅일이 두 번 적혀 있어도 둘째가 수확시기로 새지 않는다", () => {
  const out = parseBeanText("에티오피아 구지 (로스팅일: 2026.12.15)\n로스팅일자: 2026.12.15");
  assert.equal(out.ROAST_DATE, "26.12.15");
  assert.equal(out.HARVEST, undefined);
});

test("달력에 없는 날짜는 로스팅일이 아니다", () => {
  for (const text of ["로스팅일 2026.02.30", "로스팅일 2026.02.29", "Roasted 2026-04-31"]) {
    assert.equal(parseBeanText(text).ROAST_DATE, undefined, text);
  }
  assert.equal(parseBeanText("로스팅일 2028.02.29").ROAST_DATE, "28.02.29"); // 윤년
});

test("Unroasted는 로스팅 단서가 아니다", () => {
  assert.equal(parseBeanText("Unroasted 2026-01-15").ROAST_DATE, undefined);
});

test("로스팅일을 떼어 내도 앞뒤 줄이 붙지 않고 괄호가 남지 않는다", () => {
  const out = parseBeanText("품종: Gesha 로스팅일\n2026.12.15 가공: Washed");
  assert.equal(out.ROAST_DATE, "26.12.15");
  assert.equal(out.VARIETY, "Gesha");
  assert.equal(out.PROCESS, "Washed");
  const paren = parseBeanText("Variety: Gesha 로스팅일 (2026.12.15)");
  assert.equal(paren.ROAST_DATE, "26.12.15");
  assert.equal(paren.VARIETY, "Gesha");
});

test("맨 '로스팅'은 다음 줄의 날짜를 가져가지 않는다", () => {
  const out = parseBeanText("로스터리: 프릳츠 로스팅\n2025/2026 수확");
  assert.equal(out.ROAST_DATE, undefined);
  assert.equal(out.HARVEST, "25/26");
});

test("'인도'는 다른 낱말(인도양·인도하는·인도네시안)에 걸리지 않는다", () => {
  assert.equal(parseBeanText("인도네시안 수마트라 만델링").ORIGIN, "INDONESIA");
  assert.equal(parseBeanText("향미를 인도하는 산미").ORIGIN, undefined);
  assert.equal(parseBeanText("인도양의 바람").ORIGIN, undefined);
  assert.equal(parseBeanText("인도산 로부스타").ORIGIN, "INDIA");
  assert.equal(parseBeanText("산지: 인도").ORIGIN, "INDIA");
});

// #212 리뷰 라운드 2
test("단서 낱말 사이 줄바꿈은 단서가 아니다(…로스팅\\n날짜: · …Roast\\nDate:)", () => {
  const ko = parseBeanText("로스터리: 프릳츠 로스팅\n날짜: 2026.12.15");
  assert.equal(ko.ROAST_DATE, undefined);
  assert.equal(ko.ROASTERY, "프릳츠 로스팅");
  const en = parseBeanText("Roastery: Acme Roast\nDate: 2026-12-15");
  assert.equal(en.ROAST_DATE, undefined);
  assert.equal(en.ROASTERY, "Acme Roast");
});

test("괄호째 적힌 로스팅일을 떼어 내도 빈 괄호가 값에 남지 않는다", () => {
  assert.equal(parseBeanText("산지: 에티오피아 (로스팅일: 2026.12.15)").ORIGIN, "ETHIOPIA");
  assert.equal(parseBeanText("품종: Gesha (로스팅일: 2026.12.15)").VARIETY, "Gesha");
  const own = parseBeanText("Origin\n(로스팅일: 2026.12.15)\nEthiopia");
  assert.equal(own.ROAST_DATE, "26.12.15");
  assert.equal(own.ORIGIN, "ETHIOPIA");
  // 바깥 괄호는 짝이 맞게 남는다
  const outer = parseBeanText("메모: (에티오피아, 로스팅일 2026.12.15)");
  assert.equal(outer.ROAST_DATE, "26.12.15");
  assert.match(outer.MEMO, /^\(에티오피아,\s+\)$/);
});

// #212 리뷰 라운드 3
test("단서 안·뒤의 NBSP·전각 공백도 같은 줄 띄어쓰기로 받는다", () => {
  for (const text of [
    "Roast\u00a0Date: 2026-12-15",
    "Roasted\u00a0on 2026-12-15",
    "로스팅\u00a0날짜: 2026.12.15",
    "로스팅\u3000일자: 2026.12.15",
    "볶은\u00a0날 2026.12.15",
    "로스팅\u00a02026.12.15",
    "Roast\u3000on 2026-12-15",
  ]) {
    const out = parseBeanText(text);
    assert.equal(out.ROAST_DATE, "26.12.15", JSON.stringify(text));
    assert.equal(out.HARVEST, undefined, JSON.stringify(text));
  }
});

test("NBSP가 있어도 줄바꿈이 끼면 한 단서가 아니다", () => {
  const en = parseBeanText("Roastery: Acme Roast\u00a0\nDate: 2026-12-15");
  assert.equal(en.ROAST_DATE, undefined);
  const ko = parseBeanText("로스터리: 프릳츠 로스팅\u3000\n2025/2026 수확");
  assert.equal(ko.ROAST_DATE, undefined);
  assert.equal(ko.HARVEST, "25/26");
});

test("닫는 괄호 앞 공백도 짝 괄호와 함께 지운다", () => {
  assert.equal(parseBeanText("산지: 에티오피아 ( 로스팅일: 2026.12.15 )").ORIGIN, "ETHIOPIA");
  assert.equal(parseBeanText("품종: Gesha ( 로스팅일: 2026.12.15\u00a0)").VARIETY, "Gesha");
  // 바깥 괄호면 ')'는 남는다
  const outer = parseBeanText("메모: (에티오피아, 로스팅일 2026.12.15 )");
  assert.equal(outer.ROAST_DATE, "26.12.15");
  assert.match(outer.MEMO, /^\(에티오피아,\s+\)$/);
});
