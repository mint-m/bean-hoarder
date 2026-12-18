// 라벨 사이즈별 지오메트리(mm)·인쇄 필드 풀·기본 디자인 — 배치 코드가 읽는 값만 둔다.

// 2도 감열 인쇄(블랙+레드)용 레드 채널. QR·본문은 블랙만 사용.
export const RED = "#e8341c";

// [필드키, 라벨 인쇄 표기, 관리자 화면 표시명] — 인쇄 표기는 약어 대신 풀어 쓴 영문(세로형 스펙 표의 항목 라벨).
// 로스팅일·소분일은 이 풀에 넣지 않고 하단 칸에 고정 인쇄한다. 용량(NET)은 이 풀의 토글을 따르되 인쇄 자리는 하단 칸이다.
// 용량(NET_WEIGHT)·소분일(PACKAGE_DATE)은 원두 DB에 저장하지 않고 라벨 출력 시점에 입력한다(#112).
// 배열 순서 = 기본 표시 우선순위(공간이 부족할 때 뒤쪽부터 자동으로 숨겨짐) — 랩에서 사용자가 직접 재정렬 가능.
// 우선순위 체계(#27): 용량(NET)은 소분 라벨 필수라 1위, 가공·품종은 2순위(향미·정체성), 로스팅 레벨, 고도·수확시기는 3순위.
export const SPEC_POOL = [
  ["NET_WEIGHT", "NET", "용량"],
  ["PROCESS", "PROCESS", "가공"],
  ["VARIETY", "VARIETY", "품종"],
  ["AGTRON", "AGTRON", "로스팅 레벨"],
  ["ALTITUDE", "ALTITUDE", "고도"],
  ["HARVEST", "HARVEST", "수확시기"],
];
// 부제목 줄(헤드라인 바로 아래 한 줄) — 지역·랏·워싱스테이션·생산자 중 최대 3개 선택.
export const SUB_POOL = [
  ["REGION", "지역"],
  ["LOT", "랏"],
  ["WASHING_STATION", "워싱스테이션"],
  ["PRODUCER", "생산자"],
];

// ── 사이즈별 지오메트리 (mm) ─────────────────────────────────
// 세 사이즈가 한 원칙을 따른다: 위에서부터 로스터리(마이크로 캡스) → 국가(주 헤드라인) → 장소·랏(부) →
// 스펙 → 가는 실선 → 하단 칸(ROASTED·PACKED·NET). QR은 우하단, KEY는 그 아래. 색 띠·도트는 쓰지 않는다.
// headline.def는 주 헤드라인 기본 크기, specVal.def는 하단 칸 값(날짜·용량) 기본 크기 — min/max는 랩 슬라이더 범위.
// qrBottom = QR 아래 변의 y. 가로형은 KEY가 하단 값과 같은 기준선에 오도록, 세로형은 하단 값 기준선에 QR 아래 변을 맞춘다.
export const SIZE_SPECS = {
  "40x20": {
    W: 40,
    H: 20,
    orient: "landscape",
    label: "40×20 (기본)",
    margin: 1.6,
    quiet: 1.3,
    qrDots: 3,
    qrBottom: 16.4,
    keySize: 1.5,
    keyGap: 1.8,
    // 가장 작은 라벨 — 감열(203dpi) 가독성이 관건이라 노트는 싣지 않고, 날짜·용량을 가장 크게 둔다.
    headline: { def: 3.4, min: 2.6, max: 4.0 },
    specVal: { def: 2.5, min: 1.9, max: 2.9 },
    roasterySize: 1.45,
    roasteryY: 3.0,
    headY: 6.9,
    headMaxLines: 1,
    whereSize: 1.8,
    whereGap: 2.6,
    specSize: 1.7,
    specGap: 2.4,
    specLH: 2.2,
    noteSize: 0,
    ruleY: 13.3,
    footLabelSize: 1.1,
    footLabelY: 15.1,
    footValueY: 18.2,
    footGap: 1.2,
    logoBox: [32.7, 1.3, 6.0, 5.0],
  },
  "20x40": {
    W: 20,
    H: 40,
    orient: "portrait",
    label: "20×40 (세로)",
    margin: 1.4,
    quiet: 1.1,
    qrDots: 3,
    qrBottom: 36.6,
    keySize: 1.35,
    keyGap: 1.8,
    headline: { def: 3.0, min: 2.2, max: 3.6 },
    specVal: { def: 1.9, min: 1.4, max: 2.3 },
    roasterySize: 1.35,
    roasteryY: 2.8,
    headY: 6.4,
    headMaxLines: 2,
    whereSize: 1.65,
    whereGap: 2.5,
    whereMaxLines: 2,
    specSize: 1.55,
    specGap: 2.4,
    specLH: 2.2,
    specLabelSize: 1.0,
    specValueX: 6.6,
    noteSize: 1.6,
    footAboveQr: true,
    footLabelSize: 1.0,
    footLabelY: 23.0,
    footValueY: 25.4,
    footGap: 1.0,
    logoBox: [13.2, 1.2, 5.4, 4.4],
  },
  "50x30": {
    W: 50,
    H: 30,
    orient: "landscape",
    label: "50×30 (여유형)",
    margin: 2.0,
    quiet: 1.6,
    qrDots: 3,
    qrBottom: 24.2,
    keySize: 1.8,
    keyGap: 2.4,
    headline: { def: 4.2, min: 3.2, max: 5.0 },
    specVal: { def: 3.0, min: 2.3, max: 3.4 },
    roasterySize: 1.7,
    roasteryY: 3.6,
    headY: 8.4,
    headMaxLines: 1,
    whereSize: 2.1,
    whereGap: 3.1,
    specSize: 1.95,
    specGap: 2.8,
    specLH: 2.5,
    noteSize: 1.95,
    ruleY: 20.4,
    footLabelSize: 1.3,
    footLabelY: 22.6,
    footValueY: 26.6,
    footGap: 1.6,
    logoBox: [40.5, 1.8, 7.5, 6.0],
  },
  "30x50": {
    W: 30,
    H: 50,
    orient: "portrait",
    label: "30×50 (세로)",
    margin: 2.0,
    quiet: 1.4,
    qrDots: 3,
    qrBottom: 45.8,
    keySize: 1.6,
    keyGap: 2.1,
    headline: { def: 3.9, min: 2.8, max: 4.6 },
    specVal: { def: 2.4, min: 1.8, max: 2.8 },
    roasterySize: 1.65,
    roasteryY: 4.0,
    headY: 8.8,
    headMaxLines: 2,
    whereSize: 2.0,
    whereGap: 3.0,
    whereMaxLines: 2,
    specSize: 1.9,
    specGap: 3.0,
    specLH: 2.8,
    specLabelSize: 1.15,
    specValueX: 9.6,
    noteSize: 1.95,
    footAboveQr: true,
    footLabelSize: 1.15,
    footLabelY: 31.6,
    footValueY: 34.4,
    footGap: 1.4,
    logoBox: [21.6, 1.6, 6.4, 5.2],
  },
  "50x60": {
    W: 50,
    H: 60,
    orient: "portrait",
    label: "50×60 (카드형)",
    margin: 2.4,
    quiet: 1.8,
    qrDots: 3,
    qrBottom: 54.6,
    keySize: 2.0,
    keyGap: 2.7,
    headline: { def: 5.2, min: 4.0, max: 6.0 },
    specVal: { def: 3.2, min: 2.4, max: 3.6 },
    roasterySize: 1.9,
    roasteryY: 5.0,
    headY: 12.0,
    headMaxLines: 2,
    whereSize: 2.4,
    whereGap: 3.9,
    whereMaxLines: 2,
    specSize: 2.2,
    specGap: 4.0,
    specLH: 3.6,
    specLabelSize: 1.3,
    specValueX: 12.6,
    noteSize: 2.2,
    footLabelSize: 1.3,
    footLabelY: 50.4,
    footValueY: 54.6,
    footGap: 1.4,
    logoBox: [39.6, 2.0, 8.0, 6.5],
  },
};

// 사이즈가 커질수록 물리적 여유가 생기므로 기본으로 표시하는 항목 수도 늘린다.
// (사용자가 직접 토글을 바꾼 뒤에는 사이즈를 바꿔도 이 기본값으로 되돌리지 않는다 — lab.js 참고)
// 2순위(가공·품종)를 기본 노출하고, 사이즈가 커질수록 3순위(고도)까지 더한다.
// 테이스팅 노트는 별도 토글 없이 값이 있으면 항상 표시된다(buildLabelSVG의 노트 예약 로직).
// 기본은 전부 켠다 — 값 없는 항목은 랩이 걷어 내고, 자리가 모자라면 우선순위 낮은 스펙부터 빠진다
// (buildLabelSVG의 droppedSpecs로 랩이 "자리 부족"을 보여 준다). 부제목은 최대 3개라 풀 앞 3개.
const ALL_SUB = SUB_POOL.slice(0, 3).map(([k]) => k);
const ALL_SPEC = SPEC_POOL.map(([k]) => k);
export const SIZE_DEFAULT_FIELDS = {
  "40x20": { subFields: ALL_SUB, specFields: ALL_SPEC },
  "20x40": { subFields: ALL_SUB, specFields: ALL_SPEC },
  "50x30": { subFields: ALL_SUB, specFields: ALL_SPEC },
  "30x50": { subFields: ALL_SUB, specFields: ALL_SPEC },
  "50x60": { subFields: ALL_SUB, specFields: ALL_SPEC },
};

/** 전부 켜기 전의 사이즈별 기본값 — 저장된 디자인이 이것과 같으면 손대지 않은 것으로 보고 새 기본값으로 올린다. */
export const LEGACY_DEFAULT_FIELDS = {
  "40x20": { subFields: ["REGION"], specFields: ["NET_WEIGHT", "PROCESS"] },
  "20x40": { subFields: ["REGION"], specFields: ["NET_WEIGHT", "PROCESS"] },
  "50x30": { subFields: ["REGION"], specFields: ["NET_WEIGHT", "PROCESS", "VARIETY"] },
  "30x50": { subFields: ["REGION"], specFields: ["NET_WEIGHT", "PROCESS", "VARIETY"] },
  "50x60": { subFields: ["REGION"], specFields: ["NET_WEIGHT", "PROCESS", "VARIETY", "ALTITUDE"] },
};

/**
 * 라벨 디자인 스타일.
 * - band(기본): 상단 원산지 + 우상단 QR + 중앙 분류 띠(싱글/블렌드·인퓨즈드·디카페인 8종) + 테이스팅 노트 + 하단 날짜·용량·로스터리.
 * - basic: 기존 기본 디자인(로스터리·주/부 헤드라인·스펙·가는 실선·하단 칸·우하단 QR).
 */
export const LABEL_STYLES = {
  band: { label: "분류 띠 (기본)" },
  basic: { label: "베이직" },
};

/**
 * 라벨 글꼴 선택 — 모두 SIL OFL 1.1 오픈 라이선스이며 감열(203/300dpi) 소형 글자 시인성이 높다.
 * - sans(기본): IBM Plex Sans Condensed
 * - serif: IBM Plex Serif
 */
export const LABEL_FONTS = {
  sans: { label: "산세리프 (IBM Plex Sans)" },
  serif: { label: "세리프 (IBM Plex Serif)" },
};

export const DEFAULT_DESIGN = {
  style: "band",
  font: "sans",
  size: "40x20",
  colorMode: "mono", // "color"(레드+블랙 2도 인쇄) | "mono"(블랙만) — 흑백만 지원하는 감열 프린터가 많아 기본값으로 둔다
  headlineSize: SIZE_SPECS["40x20"].headline.def,
  specValueSize: SIZE_SPECS["40x20"].specVal.def,
  subFields: SIZE_DEFAULT_FIELDS["40x20"].subFields.slice(),
  specFields: SIZE_DEFAULT_FIELDS["40x20"].specFields.slice(),
  showLogo: true,
};
