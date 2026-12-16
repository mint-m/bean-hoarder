// Bean-Hoarder — 라벨 렌더러 단일 모듈 (@bnhd/label)
// 미리보기, PNG/SVG 다운로드, QR 검증이 모두 이 코드를 사용한다 (렌더러 이중화 제거).
// 헤드라인 조합 규칙은 조회·덱과 공유하는 단일 소스(@bnhd/schema/headline)에서 가져온다.
// 값의 대소문자는 **여기서 바꾸지 않는다** — 로스터리는 저장될 때 이미 대문자로 올라오고
// (@bnhd/schema normalizeRoastery), 나머지는 원문이 기준이다. 라벨이 혼자 올리면 화면과 갈린다.
// KEY만 예외로 .toUpperCase()를 거는데, 그건 표기가 아니라 형식(KEY_RE) 방어다.
import {
  buildHeadlineParts,
  displayValue,
  headlineUsedFields,
  isBlend,
  stripParen,
} from "@bnhd/schema/headline";
import jsQR from "jsqr";
import qrcode from "qrcode-generator";
//
// 사이즈 3종을 지원한다. 40×20·50×30은 가로형, 50×60은 세로 카드형 — 배치 원칙은 셋이 같다(SIZE_SPECS 머리 주석).
// 위계는 색이 아니라 글자 크기·굵기·여백으로 세운다(DESIGN.md): 색 띠·도트·이탤릭·점선 없이 가는 실선만 쓴다.
// QR은 3사이즈 모두 동일한 물리 크기(203dpi 약 9.4mm, 300dpi 인쇄용 약 8.5mm — 인쇄 대상 dpi의 도트 격자에 스냅)로 고정한다 — 스캔에
// 필요한 크기는 라벨이 커진다고 늘어나지 않으므로, 커진 여백은 QR 확대가 아니라
// 정보 표시량 차이(부제목·스펙 항목 수)로 반영한다. 사용자 조절 대상이 아니다.

export const BASE_URL = "HTTPS://BNHD.PAGES.DEV";

// 라벨 글꼴 — 감열 인쇄 시인성을 위해 오픈 글꼴(IBM Plex Sans Condensed·Mono, OFL)을 쓴다.
// 이 모듈은 글꼴 파일을 모른다: 랩이 같은 이름으로 FontFace를 등록하고(미리보기·폭 측정), 래스터화·내려받기
// 직전에 withEmbeddedFonts로 SVG에 심는다(<img>로 그리는 SVG는 문서 글꼴을 못 본다).
// 글꼴이 없으면(테스트·다른 환경) 뒤의 시스템 글꼴로 내려간다. 예전 Consolas→Courier New 대체는 Mac에서
// 가는 세리프가 돼 실기기 인쇄에서 KEY가 읽히지 않았다.
// 헤드라인 폭 추정 계수(글자 크기 대비 평균 글자 폭) — 좁은 라벨 글꼴(Plex Sans Condensed Bold) 기준.
// 실제 폭은 인쇄 직전 refitTextToFonts가 그 기기 글꼴로 다시 재서 넘치면 줄이므로, 추정은 약간 넉넉하면 된다.
const HEAD_FACTOR = 0.52;
export const LABEL_FONT_SANS = "BNHD Label Sans";
export const LABEL_FONT_SERIF = "BNHD Label Serif";
export const LABEL_FONT_MONO = "BNHD Label Mono";
const SANS = `'${LABEL_FONT_SANS}', 'Arial Narrow', Arial, Helvetica, sans-serif`;
const SERIF = `'${LABEL_FONT_SERIF}', Georgia, 'Times New Roman', serif`;
const MONO = `'${LABEL_FONT_MONO}', Menlo, Consolas, monospace`;

/**
 * SVG에 @font-face CSS를 심는다 — <img>·파일로 열 때도 같은 글꼴로 그려지게.
 * @param {string} svg buildLabelSVG 결과
 * @param {string} fontCss data: URL을 담은 @font-face 규칙들. 비어 있으면 원본 그대로
 */
export function withEmbeddedFonts(svg, fontCss) {
  if (!fontCss) return svg;
  return svg.replace(/(<svg [^>]*>)/, `$1\n<style>${fontCss}</style>`);
}
const _QUIET = 1.3;

// 감열 라벨 프린터(203dpi) 도트 피치 ≈ 0.12512mm. 렌더 캔버스가 mm→px 반올림되므로
// 0.125mm(8px/mm) 격자로 스냅하면 검증·다운로드 PNG에서 QR 모듈 경계가 픽셀에 정확히 떨어진다.
// (실제 도트와 0.1% 차이 — 물리 인쇄에는 무의미)
const DOT = 0.125;

/**
 * 인쇄 대상 dpi의 도트 피치(mm). 203dpi만 0.125mm(8px/mm)로 근사한다 — 기존 미리보기·PNG·verifyQr가
 * 이 격자를 기준으로 맞춰져 있어 바꾸면 출력이 달라진다. 그 밖의 dpi(Niimbot 300dpi 기종 등)는 근사하면
 * 라벨 전체가 늘어나 인쇄되므로(300dpi를 12px/mm로 두면 1.6%) 정확한 25.4/dpi를 쓴다.
 * @param {number} dpi
 */
export function dotPitch(dpi = 203) {
  return dpi === 203 ? DOT : 25.4 / dpi;
}

/**
 * 사이즈별 QR 모듈당 도트 수. SIZE_SPECS.qrDots는 203dpi 기준(3도트 = 0.375mm)이고,
 * 다른 dpi에서는 같은 물리 크기에 가장 가까운 정수 도트를 고른다 — 300dpi면 4도트(0.339mm, QR 약 8.5mm).
 * 정수여야 모듈 경계가 인쇄 도트에 떨어진다.
 */
export function qrDotsFor(size, dpi = 203) {
  const S = SIZE_SPECS[size] || SIZE_SPECS["40x20"];
  if (dpi === 203) return S.qrDots;
  return Math.max(1, Math.round((S.qrDots * DOT) / dotPitch(dpi)));
}

// 2도 감열 인쇄(블랙+레드)용 레드 채널. QR·본문은 블랙만 사용.
const RED = "#e8341c";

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

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// 한글 등 전각 문자는 라틴 대비 약 1.8배 폭으로 계산
function unitsOf(ch) {
  return /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1.8 : 1;
}
function textUnits(text) {
  let u = 0;
  for (const ch of text) u += unitsOf(ch);
  return u;
}

// 폭 초과 시 글자를 눌러 찌그러뜨리는 대신 말줄임(…)으로 잘라낸다.
function fitText(text, size, factor, maxW) {
  const unitW = size * factor;
  if (textUnits(text) * unitW <= maxW) return text;
  const budget = maxW / unitW - 1; // "…" 자리 확보
  let u = 0,
    out = "";
  for (const ch of text) {
    u += unitsOf(ch);
    if (u > budget) break;
    out += ch;
  }
  return `${out.trimEnd()}…`;
}

// 한 줄 텍스트가 폭에 넘치면 min까지 글자 크기를 줄여 본다 — 그래도 넘칠 때만 fitText가 말줄임한다.
function fitSize(text, size, min, factor, maxW) {
  const need = textUnits(text) * factor;
  if (!need || need * size <= maxW) return size;
  return Math.max(min, Math.floor((maxW / need) * 100) / 100);
}

// 단어(어절) 단위 줄바꿈 — 공백 경계에서만 줄을 바꾸며, 단어 중간을 쪼개지 않는다.
// maxLines를 넘기면 마지막 줄은 들어가는 단어까지만 남기고 말줄임(…)을 붙인다.
function wrapWords(text, size, factor, maxW, maxLines) {
  const unitW = size * factor;
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || maxLines <= 0) return { lines: [], overflow: false };

  const lines = [];
  let cur = "";
  let i = 0;

  while (i < words.length) {
    const w = words[i];
    // 줄 첫머리에 구분점(·)이 단독으로 끌려 오지 않게 건너뛴다
    if (!cur && w === "·") {
      i += 1;
      continue;
    }
    const candidate = cur ? `${cur} ${w}` : w;
    if (textUnits(candidate) * unitW <= maxW) {
      cur = candidate;
      i += 1;
      continue;
    }
    if (!cur) {
      // 단일 어절 자체가 한 줄 폭보다 길다 — 단어 중간을 쪼개지 않고 한 줄에 통째로 둔다.
      i += 1;
      const isLast = lines.length === maxLines - 1;
      // 마지막 줄인데 단어가 남으면 잘렸음을 말줄임(…)으로 드러낸다
      lines.push(isLast && i < words.length ? `${w}…` : w);
      if (isLast) return { lines, overflow: i < words.length || textUnits(w) * unitW > maxW };
      continue;
    }
    if (lines.length === maxLines - 1) {
      // 마지막 줄에서 넘침: 단어 경계에서 자르고 말줄임(…)을 붙인다
      const trimmed = cur.replace(/\s*·$/, "");
      if (textUnits(`${trimmed}…`) * unitW <= maxW) {
        lines.push(`${trimmed}…`);
      } else {
        const parts = trimmed.split(" ");
        while (parts.length > 1 && textUnits(`${parts.join(" ").replace(/\s*·$/, "")}…`) * unitW > maxW) {
          parts.pop();
        }
        lines.push(`${parts.join(" ").replace(/\s*·$/, "")}…`);
      }
      return { lines, overflow: true };
    }
    // 구분점(·)은 줄 끝에 남기지 않는다
    lines.push(cur.replace(/\s*·$/, ""));
    cur = "";
  }
  if (cur) lines.push(cur.replace(/\s*·$/, ""));
  const overflow = lines.some((l) => textUnits(l) * unitW > maxW);
  return { lines, overflow };
}

// 폭 예산에 맞춰 최대 maxLines줄로 단어(어절) 단위 줄바꿈한다.
function wrapN(text, size, factor, maxW, maxLines) {
  return wrapWords(text, size, factor, maxW, maxLines).lines;
}

// 타이틀 전용: 단어(어절) 단위 줄바꿈만으로 maxLines 안에 모든 단어가 들어가는 최대 글자 크기를 찾는다.
// 단일 단어가 한 줄보다 길거나 maxLines에 안 들어가면 글자 크기를 minSize까지 줄여 맞춘다.
function fitTitleLines(title, maxSize, minSize, factor, maxW, maxLines) {
  const clean = title.trim();
  if (!clean) return { lines: [], size: maxSize };
  const floor = Math.min(maxSize, minSize);
  for (let s = maxSize; s >= floor - 1e-6; s = +(s - 0.05).toFixed(2)) {
    const size = Math.max(floor, s);
    const res = wrapWords(clean, size, factor, maxW, maxLines);
    if (!res.overflow && res.lines.length <= maxLines) return { lines: res.lines, size };
    if (size === floor) break;
  }
  // minSize에서도 단일 어절이 한 줄을 넘으면(공백 없는 긴 이름 등) 한 줄에 맞도록 추가 축소한다
  const fallback = wrapWords(clean, floor, factor, maxW, maxLines);
  const widest = fallback.lines.reduce((m, l) => Math.max(m, textUnits(l)), 0);
  const needed = widest * factor;
  const finalSize =
    needed && needed * floor > maxW ? Math.max(1.0, Math.floor((maxW / needed) * 100) / 100) : floor;
  return { lines: fallback.lines, size: finalSize };
}

// 토큰을 구분자로 이어붙이며 폭 예산 안에서 최대한 채운다 — 넘치는 토큰은 통째로 생략(말줄임 없이).
function fitJoin(tokens, sep, size, factor, maxW) {
  let out = "";
  for (const t of tokens) {
    const candidate = out ? `${out}${sep}${t}` : t;
    if (textUnits(candidate) * size * factor <= maxW) out = candidate;
    else break;
  }
  return out;
}

// 테이스팅 노트는 한 줄만 인쇄한다. 콤마로 구분된 항목(예: "Grape, Cherry Cordial, Tropical Citrus")을
// 통째로 넣어보고 안 들어가면 다 들어가는 항목까지만 남긴다 — 말줄임(…)으로 단어 중간을 자르는 대신
// "Grape, Cherry Cordial"처럼 완전한 항목만 보여준다.
function fitNoteLine(text, size, factor, maxW) {
  const segments = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!segments.length) return "";
  const out = fitJoin(segments, ", ", size, factor, maxW);
  if (out) return out;
  // 첫 항목조차 안 들어가면 단어 경계까지만(말줄임 없이) 줄인다.
  return fitJoin(segments[0].split(/\s+/), " ", size, factor, maxW);
}

function textEl(x, y, text, size, opts) {
  if (!text) return "";
  const { factor, maxW, font = SANS, weight, style, spacing, anchor, fill } = opts;
  const fitted = fitText(text, size, factor, maxW);
  const w = Math.min(textUnits(fitted) * size * factor, maxW);
  let attrs = `x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-family="${font}" font-size="${size}" textLength="${w.toFixed(2)}" lengthAdjust="spacingAndGlyphs"`;
  if (weight) attrs += ` font-weight="${weight}"`;
  if (style) attrs += ` font-style="${style}"`;
  if (spacing != null) attrs += ` letter-spacing="${spacing}"`;
  if (anchor) attrs += ` text-anchor="${anchor}"`;
  if (fill) attrs += ` fill="${fill}"`;
  return `<text ${attrs}>${esc(fitted)}</text>`;
}

// 글자 폭 추정 계수(글자 크기 대비 평균 글자 폭). 실제 폭은 인쇄 직전 refitTextToFonts가 다시 잰다.
const BODY_FACTOR = 0.5; // 본문(Regular) — 장소·스펙·노트
const VALUE_FACTOR = 0.52; // 하단 값(Bold) — 날짜·용량
const LABEL_FACTOR = 0.55; // 항목 라벨(대문자)
const SEP = " · ";

// 항목 라벨(ROASTED·PACKED·NET·PROCESS…) — 대문자 마이크로 캡스. 값과 위계를 가르려고 가벼운 굵기에 자간을 준다.
// 굵기 300은 랩이 Medium 파일에 매핑한다(label-fonts.ts) — 감열에서 너무 가늘게 빠지지 않는 가장 가벼운 단계다.
const LABEL_WEIGHT = "300";
function labelEl(x, y, label, size, ink, maxW, factor = LABEL_FACTOR) {
  return textEl(x, y, label, size, {
    factor,
    maxW,
    weight: LABEL_WEIGHT,
    spacing: +(size * 0.1).toFixed(2),
    fill: ink,
  });
}
const labelWidth = (label, size, factor = LABEL_FACTOR) => textUnits(label) * size * factor;
const fits = (text, size, factor, maxW) => textUnits(text) * size * factor <= maxW;

// 가로형 스펙: 값만 " · "로 이어 줄마다 채운다(항목 라벨 없음 — 값이 스스로 무엇인지 말한다).
// 우선순위 순서대로 싣고, 한 항목이 줄보다 길면 남은 줄로 줄바꿈한다. 자리가 없으면 그 항목과
// 그 뒤(더 낮은 순위)를 모두 뺀다 — 낮은 순위가 높은 순위를 건너뛰어 실리지 않게.
function flowSpecValues(items, size, widths, factor = BODY_FACTOR) {
  const lines = []; // { text, open } — open=false면 줄바꿈된 긴 값이라 뒤에 잇지 않는다
  const shown = [];
  for (const [f, v] of items) {
    const last = lines[lines.length - 1];
    if (last?.open && fits(last.text + SEP + v, size, factor, widths[lines.length - 1])) {
      last.text += SEP + v;
      shown.push(f);
      continue;
    }
    const li = lines.length;
    if (li >= widths.length) break;
    if (fits(v, size, factor, widths[li])) {
      lines.push({ text: v, open: true });
      shown.push(f);
      continue;
    }
    const wrapped = wrapN(v, size, factor, widths[li], 99);
    if (li + wrapped.length > widths.length) break;
    for (const t of wrapped) lines.push({ text: t, open: false });
    shown.push(f);
  }
  return { lines: lines.map((l) => l.text), shown };
}

// ── 분류 띠 (Band) 컨셉 ─────────────────────────────────────────
// 원두 성격을 3축(싱글/블렌드 · 인퓨즈드 · 디카페인) 8조합의 수평 띠로 시각화한다.
// 203dpi 감열(1도트 0.125mm) 기준, 회색 없이 흑백만: 외곽선·가는 선 0.25mm, 점 0.25mm 정사각(0.5mm 간격), 물결 주기 6mm.

const BAND_STROKE = 0.25;
const BAND_DOT = 0.25;
const BAND_DOT_STEP = 0.5;
const BAND_WAVE_PERIOD = 6.0;
// 블렌드 디카페인(06·08)의 속 빈 주 띠 최소 두께 — 위아래 외곽선 사이에 흰 속이 0.25mm(203dpi 2도트)는 남아야
// 감열에서 메워지지 않는다.
const BAND_HOLLOW_MIN = BAND_STROKE * 3;
// 인퓨즈드 물결의 진폭(중심선→마루). 주기가 같으니 사이즈와 무관하게 같은 값 — 줄이면 203dpi에서 직선처럼 찍힌다.
const BAND_WAVE_AMP = 0.25;
// 07(물결선)은 마루와 주 띠 사이를 이만큼 띄운다.
const BAND_WAVE_CLEAR = 0.2;
// 08(물결 점선)은 마루가 주 띠에 붙는다 — 점선은 물결이 약하게 보여, 띄울 자리를 파고에 써서 물결로 읽히게 한다.
const BAND_DOT_WAVE_AMP = 0.35;
// 자리가 빠듯할 때 띠 아래끝과 향미 노트 대문자 윗변 사이에 남기는 최소 여백.
const BAND_NOTE_CLEAR = 0.25;

/** 싱글 가향(03·04) 리본의 두께와 전체 높이 — 물결이 오르내리는 만큼 기본 높이보다 높다. */
function ribbonMetrics(h) {
  const thick = h <= 1.05 ? 0.72 : h <= 1.45 ? 1.02 : 1.12;
  return { thick, total: Math.max(h, thick + BAND_WAVE_AMP * 2) };
}

/** 블렌드 띠의 주 띠 두께와 전체 높이 — 속 빈 주 띠(06·08)·물결(07·08)이 사이즈 기본 높이에 안 들어가면 늘린다. */
function blendBandMetrics(h, cls) {
  const solidH = h <= 1.05 ? 0.5 : h <= 1.45 ? 0.7 : 0.82;
  const topH = cls.decaf ? Math.max(solidH, BAND_HOLLOW_MIN) : solidH;
  const amp = cls.decaf ? BAND_DOT_WAVE_AMP : BAND_WAVE_AMP;
  const below = cls.infused ? (cls.decaf ? 0 : BAND_WAVE_CLEAR) + amp * 2 : BAND_STROKE;
  return { topH, amp, total: Math.max(h, topH + below + BAND_STROKE) };
}

/**
 * 원두 행에서 분류 띠 3축(블렌드 · 디카페인 · 인퓨즈드)을 판별한다.
 * 인퓨즈드(infused)는 코퍼멘트·가향 등을 아우르는 넓은 개념으로 내부·UI 모두 하나로 통일한다.
 * 등록 시 저장된 DECAF/INFUSED("1"|"0")를 우선하고, 비어 있으면(기존 레거시 원두) 텍스트에서 자동 판별한다.
 */
export function classifyBean(row) {
  const g = (k) => String(row?.[k] ?? "").trim();
  const origin = g("ORIGIN");
  const textAll = [origin, g("COFFEE_NAME"), g("PROCESS"), g("PROCESS_DETAIL"), g("LOT"), g("PROJECT")].join(
    " ",
  );

  const autoBlend = isBlend(origin) || /\bblend\b|블렌드/i.test(origin) || !!g("BLEND_RATIO");
  const autoDecaf =
    /\bdecaf(?:feinated)?\b|디카페인|sugarcane\s*ea\b|\bswiss\s*water\b|\bmountain\s*water\b|\bea\s*decaf\b|\bco2\s*decaf\b/i.test(
      textAll,
    );
  const autoInfused =
    /\bco-?ferment(?:ed|ation)?\b|코퍼멘|\binfused\b|인퓨즈|\bflavored\b|\bflavoured\b|가향/i.test(textAll);

  const pick = (keys, fallback) => {
    for (const key of keys) {
      const v = g(key).toLowerCase();
      if (v === "1" || v === "true" || v === "y" || v === "yes") return true;
      if (v === "0" || v === "false" || v === "n" || v === "no") return false;
    }
    return fallback;
  };

  return {
    blend: pick(["BAND_BLEND"], autoBlend),
    decaf: pick(["DECAF", "BAND_DECAF"], autoDecaf),
    infused: pick(["INFUSED", "BAND_INFUSED"], autoInfused),
  };
}

/** 분류 3축 → 01~08 코드와 한국어 표기 (시안 규칙표 기준). */
export function bandCodeOf({ blend, decaf, infused }) {
  const idx = (blend ? 4 : 0) + (infused ? 2 : 0) + (decaf ? 1 : 0);
  const table = [
    { code: "01", label: "싱글" },
    { code: "02", label: "싱글 · 디카페인" },
    { code: "03", label: "싱글 · 인퓨즈드" },
    { code: "04", label: "싱글 · 인퓨즈드 · 디카페인" },
    { code: "05", label: "블렌드" },
    { code: "06", label: "블렌드 · 디카페인" },
    { code: "07", label: "블렌드 · 인퓨즈드" },
    { code: "08", label: "블렌드 · 인퓨즈드 · 디카페인" },
  ];
  return table[idx] || table[0];
}

/** 상단 원산지 줄 — 블렌드·디카페인·인퓨즈드는 분류 띠로만 표현하고 별도 분류 텍스트를 붙이지 않는다. */
function bandHeaderText(row) {
  const raw = stripParen(String(row?.ORIGIN ?? "").trim());
  if (!raw || isBlend(raw) || /^blend$/i.test(raw)) return "";
  return raw.toUpperCase();
}

/**
 * 8종 분류 띠 SVG 조각 (PDF 2~9쪽 레퍼런스 기준).
 * - 01~02 싱글: 직선 띠 (꽉 찬 / 속 빈)
 * - 03~04 싱글·인퓨즈드: 위아래 모두 물결 리본 띠 (꽉 찬 / 속 빈)
 * - 05~08 블렌드: 굵은 주 띠(꽉 찬 / 속 빈) + 아래 가는 선(실선 / 점선 / 물결선 / 물결 점선)
 * 점선은 정사각 `<rect>` 대신 단일 `<path>`로 그려 SVG를 줄이고 QR 모듈 rect 매칭과 섞이지 않게 한다.
 */
function renderClassificationBand(x, y, w, h, cls, ink) {
  const f = (v) => v.toFixed(2);
  const waveY = (dx, cy, amp) => cy + Math.sin((dx / BAND_WAVE_PERIOD) * Math.PI * 2) * amp;
  const s = BAND_STROKE;
  const parts = [];

  if (!cls.blend) {
    if (!cls.infused) {
      if (!cls.decaf) {
        parts.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${ink}"/>`);
      } else {
        parts.push(
          `<rect x="${f(x + s / 2)}" y="${f(y + s / 2)}" width="${f(w - s)}" height="${f(h - s)}" fill="none" stroke="${ink}" stroke-width="${s}"/>`,
        );
      }
    } else {
      // 03·04 싱글 인퓨즈드: 위아래 가장자리 모두 물결치는 리본 띠
      const inset = cls.decaf ? s / 2 : 0;
      const x0 = x + inset;
      const x1 = x + w - inset;
      const amp = BAND_WAVE_AMP;
      const { thick: outerThick, total } = ribbonMetrics(h);
      const halfThick = outerThick / 2 - inset;
      const cy = y + total / 2;
      const step = 0.25;
      const topPts = [];
      for (let px = x0; px < x1; px += step) {
        topPts.push(`${px === x0 ? "M" : "L"}${f(px)} ${f(waveY(px - x, cy - halfThick, amp))}`);
      }
      topPts.push(`L${f(x1)} ${f(waveY(x1 - x, cy - halfThick, amp))}`);
      const botPts = [];
      for (let px = x1; px > x0; px -= step) {
        botPts.push(`L${f(px)} ${f(waveY(px - x, cy + halfThick, amp))}`);
      }
      botPts.push(`L${f(x0)} ${f(waveY(x0 - x, cy + halfThick, amp))}`);
      const d = `${topPts.join(" ")} ${botPts.join(" ")} Z`;
      parts.push(
        cls.decaf
          ? `<path d="${d}" fill="none" stroke="${ink}" stroke-width="${s}" stroke-linejoin="miter"/>`
          : `<path d="${d}" fill="${ink}"/>`,
      );
    }
    return parts.join("\n");
  }

  // 블렌드: 굵은 주 띠 + 아래 가는 선(05 실선 / 06 점선 / 07 물결선 / 08 물결 점선)
  const { topH, amp: subAmp, total } = blendBandMetrics(h, cls);
  if (!cls.decaf) {
    parts.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(topH)}" fill="${ink}"/>`);
  } else {
    parts.push(
      `<rect x="${f(x + s / 2)}" y="${f(y + s / 2)}" width="${f(w - s)}" height="${f(topH - s)}" fill="none" stroke="${ink}" stroke-width="${s}"/>`,
    );
  }

  const subBaseY = y + total - s;
  const subWaveCy = y + total - s / 2 - subAmp;

  if (!cls.infused && !cls.decaf) {
    parts.push(`<rect x="${f(x)}" y="${f(subBaseY)}" width="${f(w)}" height="${s}" fill="${ink}"/>`);
  } else if (!cls.infused && cls.decaf) {
    const segs = [];
    for (let dx = 0; dx + BAND_DOT <= w + 0.001; dx += BAND_DOT_STEP) {
      segs.push(`M${f(x + dx)} ${f(subBaseY)}h${BAND_DOT}v${BAND_DOT}h-${BAND_DOT}Z`);
    }
    if (segs.length) parts.push(`<path d="${segs.join("")}" fill="${ink}"/>`);
  } else if (cls.infused && !cls.decaf) {
    const step = 0.25;
    const cmds = [`M${f(x)} ${f(waveY(0, subWaveCy, subAmp))}`];
    for (let dx = step; dx < w; dx += step) {
      cmds.push(`L${f(x + dx)} ${f(waveY(dx, subWaveCy, subAmp))}`);
    }
    cmds.push(`L${f(x + w)} ${f(waveY(w, subWaveCy, subAmp))}`);
    parts.push(`<path d="${cmds.join(" ")}" fill="none" stroke="${ink}" stroke-width="${s}"/>`);
  } else {
    const segs = [];
    for (let dx = 0; dx + BAND_DOT <= w + 0.001; dx += BAND_DOT_STEP) {
      const dy = waveY(dx + BAND_DOT / 2, subWaveCy, subAmp) - BAND_DOT / 2;
      segs.push(`M${f(x + dx)} ${f(dy)}h${BAND_DOT}v${BAND_DOT}h-${BAND_DOT}Z`);
    }
    if (segs.length) parts.push(`<path d="${segs.join("")}" fill="${ink}"/>`);
  }

  return parts.join("\n");
}

// 테이스팅 노트 여러 줄 배치 — 콤마 항목을 sep(" · ")로 잇고, 항목 중간을 자르지 않는다.
function fitNoteLines(text, size, factor, maxW, maxLines = 1, sep = SEP) {
  const segments = text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!segments.length) return [];
  const lines = [];
  let idx = 0;
  while (idx < segments.length && lines.length < maxLines) {
    let cur = "";
    while (idx < segments.length) {
      const candidate = cur ? `${cur}${sep}${segments[idx]}` : segments[idx];
      if (textUnits(candidate) * size * factor <= maxW) {
        cur = candidate;
        idx += 1;
      } else break;
    }
    if (!cur) {
      // 첫 항목 자체가 줄보다 길면 단어 경계까지만 줄이고 끝낸다
      const partial = fitJoin(segments[idx].split(/\s+/), " ", size, factor, maxW);
      if (partial) lines.push(partial);
      break;
    }
    lines.push(cur);
  }
  return lines;
}

const BAND_SEP = "  ·  ";

// 가로형 분류 띠 스펙 배치 — 한 줄에 항목을 몰아넣지 않고, 쓸 수 있는 줄에 나눠 시각 구분을 높인다.
// 2줄을 쓸 수 있을 때는 1줄당 최대 2항목으로 균등 분배(예: 2개→1+1, 3개→2+1, 4개→2+2)한다.
function layoutBandSpecs(items, size, factor, widths) {
  if (!items.length || !widths.length) return { lines: [], shown: [] };
  const fitsLine = (t, maxW) => textUnits(t) * size * factor <= maxW;
  const maxPerLine =
    widths.length >= 2 ? Math.min(2, Math.max(1, Math.ceil(items.length / widths.length))) : 99;
  const lines = []; // { text, count, open }
  const shown = [];
  for (const [f, v] of items) {
    const last = lines[lines.length - 1];
    if (
      last?.open &&
      last.count < maxPerLine &&
      fitsLine(last.text + BAND_SEP + v, widths[lines.length - 1])
    ) {
      last.text += BAND_SEP + v;
      last.count += 1;
      shown.push(f);
      continue;
    }
    const li = lines.length;
    if (li >= widths.length) break;
    if (fitsLine(v, widths[li])) {
      lines.push({ text: v, count: 1, open: true });
      shown.push(f);
      continue;
    }
    const wrapped = wrapN(v, size, factor, widths[li], 99);
    if (li + wrapped.length > widths.length) break;
    for (const t of wrapped) lines.push({ text: t, count: maxPerLine, open: false });
    shown.push(f);
  }
  return { lines: lines.map((l) => l.text), shown };
}

const BAND_SPECS = {
  "40x20": {
    margin: 1.3,
    quiet: 1.2,
    originY: 2.4,
    originSize: 1.45,
    titleY: 5.5,
    titleMaxLines: 1,
    subY: 7.9,
    subSize: 1.75,
    specY: 10.0,
    specSize: 1.7,
    specLH: 2.1,
    bandGap: 1.0,
    bandH: 1.0,
    noteGap: 2.0,
    noteSize: 1.9,
    noteMaxLines: 1,
    footLabel1: "Roasted",
    footLabel2: "Packed",
    footLabelSize: 1.3,
    footValueSize: 1.55,
    footDateOff: 6.1,
    footY1: 17.2,
    footY2: 19.1,
    weightSize: 1.75,
    weightY: 17.2,
    weightYLogo: 16.6,
    roasterySize: 1.7,
    roasteryY: 19.1,
    logoW: 9.0,
    logoH: 2.5,
    logoY: 16.8,
  },
  "20x40": {
    margin: 1.4,
    quiet: 1.0,
    qrPos: "bottom",
    originY: 2.8,
    originSize: 1.45,
    titleY: 6.1,
    titleMaxLines: 2,
    subSize: 1.65,
    subGap: 2.6,
    subLH: 2.1,
    subMaxLines: 2,
    specSize: 1.6,
    specGap: 2.5,
    specLH: 2.1,
    specMaxLines: 2,
    bandGap: 1.5,
    bandH: 1.25,
    noteSize: 1.8,
    noteGap: 2.3,
    noteLH: 2.3,
    noteMaxLines: 2,
    footStacked: true,
    footLabel1: "Roasted",
    footLabel2: "Packed",
    footLabelSize: 1.15,
    footValueSize: 1.35,
    footRowGap: 1.65,
    footBlockGap: 2.3,
    footHeaderGap: 2.0,
    weightSize: 1.75,
    roasterySize: 1.65,
    logoW: 10.0,
    logoH: 3.4,
  },
  "50x30": {
    margin: 2.3,
    quiet: 1.5,
    originY: 3.5,
    originSize: 1.85,
    titleY: 7.7,
    titleMaxLines: 1,
    subY: 10.4,
    subSize: 2.15,
    specY: 12.9,
    specSize: 2.1,
    specLH: 2.5,
    bandGap: 1.2,
    bandH: 1.4,
    noteGap: 3.1,
    noteSize: 2.45,
    noteMaxLines: 1,
    footLabel1: "Roasted on",
    footLabel2: "Packed on",
    footLabelSize: 1.7,
    footValueSize: 1.95,
    footDateOff: 10.0,
    footY1: 25.1,
    footY2: 27.7,
    weightSize: 2.2,
    weightY: 24.7,
    weightYLogo: 23.5,
    roasterySize: 2.25,
    roasteryY: 27.7,
    logoW: 13.0,
    logoH: 4.0,
    logoY: 24.1,
  },
  "30x50": {
    margin: 2.0,
    quiet: 1.4,
    qrPos: "bottom",
    originY: 3.8,
    originSize: 1.75,
    titleY: 7.9,
    titleMaxLines: 2,
    subSize: 2.05,
    subGap: 3.1,
    subLH: 2.6,
    subMaxLines: 2,
    specSize: 2.0,
    specGap: 2.9,
    specLH: 2.6,
    specMaxLines: 3,
    bandGap: 1.9,
    bandH: 1.4,
    noteSize: 2.3,
    noteGap: 3.1,
    noteLH: 3.0,
    noteMaxLines: 2,
    footStacked: false,
    footLabel1: "Roasted",
    footLabel2: "Packed",
    footLabelSize: 1.45,
    footValueSize: 1.65,
    footDateOff: 6.5,
    footHeaderGap: 2.4,
    weightSize: 2.1,
    roasterySize: 2.05,
    logoW: 13.0,
    logoH: 4.2,
  },
  "50x60": {
    margin: 2.5,
    quiet: 1.8,
    originY: 4.6,
    originSize: 2.1,
    titleY: 10.2,
    titleMaxLines: 2,
    subSize: 2.5,
    subGap: 3.7,
    subLH: 3.1,
    subMaxLines: 2,
    specLabelSize: 1.45,
    specValueX: 13.0,
    specSize: 2.35,
    specGap: 3.6,
    specLH: 3.4,
    specMaxRows: 5,
    bandGap: 2.6,
    bandH: 1.6,
    noteSize: 2.85,
    noteGap: 4.2,
    noteLH: 3.6,
    noteMaxLines: 2,
    footLabel1: "Roasted on",
    footLabel2: "Packed on",
    footLabelSize: 1.85,
    footValueSize: 2.3,
    footDateOff: 11.4,
    footY1: 53.0,
    footY2: 56.6,
    weightSize: 2.6,
    weightY: 52.8,
    weightYLogo: 50.6,
    roasterySize: 2.65,
    roasteryY: 56.6,
    logoW: 14.0,
    logoH: 5.6,
    logoY: 51.4,
  },
};

// 분류 띠 스타일의 주 타이틀 결정 — 상단 줄에 원산지(또는 BLEND)가 이미 들어가므로,
// 원두 이름(COFFEE_NAME)이 있으면 그것을, 없으면 대표 장소(지역·가공소·농장·랏·생산자)를 크게 쓴다.
function bandTitleOf(row, cls) {
  const g = (k) => String(row?.[k] ?? "").trim();
  const name = g("COFFEE_NAME");
  if (name) return { title: name, usedField: null };
  if (cls.blend) {
    const firstRatio = g("BLEND_RATIO")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)[0];
    return {
      title: firstRatio || stripParen(g("ORIGIN")) || "Blend",
      usedField: firstRatio ? "BLEND_RATIO" : null,
    };
  }
  for (const k of ["REGION", "WASHING_STATION", "FARM", "LOT", "PRODUCER"]) {
    const v = stripParen(g(k));
    if (v) return { title: v, usedField: k };
  }
  return { title: stripParen(g("ORIGIN")), usedField: "ORIGIN" };
}

function buildBandLabelSVG(row, design, logoDataUrl, opts = {}) {
  const dpi = opts.dpi || 203;
  const PITCH = dotPitch(dpi);
  const S = SIZE_SPECS[design.size] || SIZE_SPECS["40x20"];
  const B = BAND_SPECS[design.size] || BAND_SPECS["40x20"];
  const { W, H } = S;
  const M = B.margin;
  const portrait = S.orient === "portrait";
  const headlineSize = design.headlineSize || S.headline.def;
  const valueScale = (design.specValueSize || S.specVal.def) / S.specVal.def;
  const g = (k) => (row[k] || "").trim();
  const cls = classifyBean(row);

  // QR: 도트 격자 스냅 (분류 띠 컨셉에서는 고유번호(KEY) 텍스트를 인쇄하지 않는다)
  // 가로형·카드형(50×60)은 우상단(상단 여백 === 우측 여백), 좁은 세로형(20×40·30×50)은 우하단(하단 여백 === 우측 여백).
  const key = g("KEY").toUpperCase();
  const content = `${BASE_URL}/${key}`;
  const qr = qrcode(0, "M");
  qr.addData(content, "Alphanumeric");
  qr.make();
  const n = qr.getModuleCount();
  const module = qrDotsFor(design.size, dpi) * PITCH;
  const QR_SIZE = module * n;
  const qrBottom = B.qrPos === "bottom";
  const QR_X = Math.round((W - M - QR_SIZE) / PITCH) * PITCH;
  const rightPad = W - (QR_X + QR_SIZE);
  const QR_Y = qrBottom
    ? Math.round((H - rightPad - QR_SIZE) / PITCH) * PITCH
    : Math.round(rightPad / PITCH) * PITCH;
  const QR_BOTTOM = QR_Y + QR_SIZE;

  const hasLogo = design.showLogo && logoDataUrl;
  const INK = design.colorMode === "mono" ? "#000" : RED;
  const isSerif = design.font === "serif";
  const BODY_FONT = isSerif ? SERIF : SANS;
  const TITLE_F = isSerif ? 0.56 : 0.48;
  const BODY_F = isSerif ? 0.54 : BODY_FACTOR;
  const ORIGIN_F = isSerif ? 0.66 : 0.62;
  const VAL_F = isSerif ? 0.56 : VALUE_FACTOR;
  const txt = (x, y, text, size, opts) => textEl(x, y, text, size, { font: BODY_FONT, ...opts });
  const FULL_W = W - M * 2;
  const LEFT_W = QR_X - B.quiet - M;
  const TOP_W = qrBottom ? FULL_W : LEFT_W;
  const widthAt = (y, size) => (qrBottom ? FULL_W : y - size * 0.75 < QR_BOTTOM + 0.6 ? LEFT_W : FULL_W);

  const els = [];

  // 1) 상단 원산지 줄 — 블렌드·디카페인·인퓨즈드는 분류 띠로만 표현하고 별도 텍스트를 붙이지 않는다.
  // 감열 인쇄에서 과도한 굵기(700)는 획이 번지므로 원산지는 Medium(500), 강조는 SemiBold(600), 본문은 Regular(400)를 쓴다.
  const headerText = bandHeaderText(row);
  if (headerText) {
    els.push(
      txt(M, B.originY, headerText, B.originSize, {
        factor: ORIGIN_F,
        maxW: TOP_W,
        weight: "500",
        spacing: +(B.originSize * 0.12).toFixed(2),
        fill: INK,
      }),
    );
  }

  // 2) 주 타이틀 (Yirgacheffe / Signature No.01 …) — 상단 원산지 줄이 없으면 QR 상단과 맞춰 올린다
  // 어절(단어) 단위로만 줄바꿈하고, 어절 단위로도 줄바꿈·배치가 어려우면 글자 크기를 줄여 맞춘다.
  const { title, usedField } = bandTitleOf(row, cls);
  let y = headerText ? B.titleY : B.titleY - (B.originSize + 0.7);
  if (title) {
    const titleMin = Math.min(1.4, +(S.headline.min * 0.6).toFixed(2));
    const { lines, size } = fitTitleLines(title, headlineSize, titleMin, TITLE_F, TOP_W, B.titleMaxLines);
    lines.forEach((line, i) => {
      if (i > 0) y += size * 1.1;
      els.push(txt(M, y, line, size, { factor: TITLE_F, maxW: widthAt(y, size), weight: "600" }));
    });
  }

  // 3) 보조 줄 — 블렌드는 BLEND_RATIO, 싱글은 선택한 부제목(주 타이틀 중복 제외)
  const labelVal = (f) => (f === "REGION" ? stripParen(g(f)) : g(f));
  // 첫 비율 줄을 주 타이틀로 썼으면 나머지 줄만 싣는다
  let subItems = cls.blend
    ? g("BLEND_RATIO")
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(usedField === "BLEND_RATIO" ? 1 : 0)
    : [];
  if (!subItems.length) {
    const subOrder = ["PRODUCER", "WASHING_STATION", "REGION", "LOT"];
    subItems = subOrder
      .filter((k) => k !== usedField && design.subFields.includes(k))
      .map(labelVal)
      .filter(Boolean);
  }
  const subText = subItems.join(BAND_SEP);
  const wrapSubItems = (maxW) => {
    const unitW = B.subSize * BODY_F;
    const out = [];
    for (const item of subItems) {
      if (out.length >= B.subMaxLines) break;
      const last = out[out.length - 1];
      if (last && textUnits(last + BAND_SEP + item) * unitW <= maxW) {
        out[out.length - 1] = last + BAND_SEP + item;
        continue;
      }
      const rem = B.subMaxLines - out.length;
      if (rem <= 0) break;
      for (const l of wrapN(item, B.subSize, BODY_F, maxW, rem)) out.push(l);
    }
    return out;
  };

  // 스펙 후보 준비 (NET_WEIGHT는 하단 용량 칸이 맡는다)
  const specPoolKeys = new Set(SPEC_POOL.map(([k]) => k));
  const labelOf = (k) => (SPEC_POOL.find(([key]) => key === k) || [k, k])[1];
  const specVal = (f) => {
    if (f === "AGTRON") return g(f).split(/\s+/)[0];
    if (f === "PROCESS" || f === "VARIETY") return displayValue(g(f));
    return g(f);
  };
  const allSpecs = design.specFields
    .slice(0, 8)
    .filter((f) => specPoolKeys.has(f) && f !== "NET_WEIGHT" && !design.subFields.includes(f))
    .map((f) => [f, specVal(f)])
    // 블렌드는 분류 띠로 이미 드러나므로 "블렌드" 중복 스펙 값은 뺀다
    .filter(([, v]) => v && !(cls.blend && isBlend(v)));

  let shown = [];
  let topEndY = y;

  // 띠가 내려갈 수 있는 한계 — 향미 노트가 푸터에 닿지 않는 자리. 07·08처럼 기본보다 높은 띠는 늘어난 만큼을
  // 노트와의 여백에서 먼저 흡수한다(그러지 않으면 띠가 위로 밀려 스펙 줄·QR 여백을 침범한다).
  const footerHeadY = qrBottom ? QR_Y - B.footHeaderGap : B.footY1;
  let bandH = B.bandH;
  if (cls.blend) bandH = blendBandMetrics(B.bandH, cls).total;
  else if (cls.infused) bandH = ribbonMetrics(B.bandH).total;
  const footValSize = Math.max(1.2, +(B.footValueSize * valueScale).toFixed(2));
  const weightValSize = Math.max(1.3, +(B.weightSize * valueScale).toFixed(2));
  const note = B.noteSize ? g("TASTING_NOTE") : "";
  const noteLines = note ? fitNoteLines(note, B.noteSize, TITLE_F, FULL_W, B.noteMaxLines || 1, SEP) : [];
  // 첫 줄 아래로 실제로 더 쓰는 높이만 비운다 — 한 줄 노트에 두 줄 자리를 남기면 멀쩡한 스펙이 빠진다.
  const noteExtraH = Math.max(0, noteLines.length - 1) * (B.noteLH || 0);
  let maxNoteY = qrBottom
    ? footerHeadY - (hasLogo ? B.logoH : B.roasterySize) - noteExtraH - 1.0
    : B.footY1 - B.footValueSize - 0.8;
  const minNoteGap = B.noteSize * 0.72 + BAND_NOTE_CLEAR;
  let tightNoteGap = Math.min(B.noteGap, Math.max(B.noteGap - (bandH - B.bandH), minNoteGap));
  if (!qrBottom) {
    // 노트 마지막 줄이 푸터 용량(로고가 있으면 더 위)에 닿지 않게 한다. 두 줄 노트(50×60)는 띠와의 여백을 줄여 자리를 낸다.
    const weightTop = (hasLogo ? B.weightYLogo : B.weightY) - weightValSize * 0.72;
    const clear = noteExtraH ? BAND_NOTE_CLEAR : 0;
    maxNoteY = Math.min(maxNoteY, weightTop - B.noteSize * 0.22 - clear - noteExtraH);
    if (noteExtraH) tightNoteGap = minNoteGap;
  }
  // 속 빈 주 띠(06·08)는 아래에서 도트 격자로 반올림한다 — 한계도 격자로 내려야 반올림이 한계를 넘지 않는다.
  const rawMaxBandY = maxNoteY - bandH - tightNoteGap;
  const maxBandY = cls.blend && cls.decaf ? Math.floor(rawMaxBandY / PITCH + 1e-9) * PITCH : rawMaxBandY;

  if (!portrait) {
    // 가로형(40×20 · 50×30): 보조 줄 + 스펙 줄 — 한 줄에 몰아넣지 않고 쓸 수 있는 줄에 나눠 구분한다
    const yShift = headerText ? 0 : -(B.originSize + 0.5);
    const subY = B.subY + yShift;
    const specY = B.specY + yShift;
    const specYs = [];
    if (subText) {
      els.push(txt(M, subY, subText, B.subSize, { factor: BODY_F, maxW: LEFT_W }));
      topEndY = subY;
      specYs.push(specY);
    } else {
      specYs.push(subY, specY);
    }
    const flow = layoutBandSpecs(
      allSpecs,
      B.specSize,
      BODY_F,
      specYs.map(() => LEFT_W),
    );
    shown = flow.shown;
    flow.lines.forEach((line, i) => {
      topEndY = specYs[i];
      els.push(txt(M, specYs[i], line, B.specSize, { factor: BODY_F, maxW: LEFT_W }));
    });
  } else if (qrBottom) {
    // 좁은 세로형(20×40 · 30×50): 상단 전폭 흐름(보조 줄 → 스펙 2~3줄) → 분류 띠 → 향미 → 하단 푸터+QR
    let cy = y;
    if (subItems.length) {
      cy += B.subGap;
      const lines = wrapSubItems(FULL_W);
      lines.forEach((line, i) => {
        if (i > 0) cy += B.subLH;
        els.push(txt(M, cy, line, B.subSize, { factor: BODY_F, maxW: FULL_W }));
      });
    }
    if (allSpecs.length) {
      const firstSpecY = cy + B.specGap;
      const specYs = [];
      for (let i = 0; i < B.specMaxLines; i++) {
        // 띠에 닿을 줄은 쓰지 않는다 — 넘친 스펙은 "자리 부족"으로 빠진다.
        const lineY = firstSpecY + i * B.specLH;
        // (디센더 끝이 1도트 안쪽으로 닿는 정도는 정보를 빼는 것보다 낫다)
        if (lineY + B.specSize * 0.22 - 0.125 > maxBandY) break;
        specYs.push(lineY);
      }
      const flow = layoutBandSpecs(
        allSpecs,
        B.specSize,
        BODY_F,
        specYs.map(() => FULL_W),
      );
      shown = flow.shown;
      flow.lines.forEach((line, i) => {
        cy = specYs[i];
        els.push(txt(M, cy, line, B.specSize, { factor: BODY_F, maxW: FULL_W }));
      });
    }
    topEndY = cy;
  } else {
    // 세로 카드형(50×60): 각 스펙을 항목명 + 값의 개별 행으로 분리해 시인성을 높인다
    let cy = y;
    if (subItems.length) {
      cy += B.subGap;
      const w0 = widthAt(cy, B.subSize);
      const lines = wrapSubItems(w0);
      lines.forEach((line, i) => {
        if (i > 0) cy += B.subLH;
        els.push(txt(M, cy, line, B.subSize, { factor: BODY_F, maxW: widthAt(cy, B.subSize) }));
      });
    }
    if (allSpecs.length) {
      let ry = Math.max(cy + B.specGap, QR_BOTTOM + 2.4);
      const valueX = M + B.specValueX;
      const valueW = W - M - valueX;
      const maxBottom = B.footY1 - 15.5;
      for (const [f, v] of allSpecs.slice(0, B.specMaxRows)) {
        const vLines = wrapN(v, B.specSize, BODY_F, valueW, 2);
        const nextBottom = ry + (vLines.length - 1) * B.specSize * 1.2;
        if (nextBottom > maxBottom) break;
        els.push(
          txt(M, ry, labelOf(f), B.specLabelSize, {
            factor: LABEL_FACTOR,
            maxW: B.specValueX - 1.0,
            weight: "500",
            spacing: +(B.specLabelSize * 0.08).toFixed(2),
            fill: INK,
          }),
        );
        vLines.forEach((line, j) => {
          if (j > 0) ry += B.specSize * 1.2;
          els.push(txt(valueX, ry, line, B.specSize, { factor: BODY_F, maxW: valueW }));
        });
        cy = ry;
        ry += B.specLH;
        shown.push(f);
      }
    }
    topEndY = cy;
  }

  // 4) 분류 띠 — 하단 푸터가 아니라 상단 정보 블록 바로 아래에 상대 배치한다.
  // 남는 여백은 향미 노트와 하단 푸터 사이에 모인다(PDF 2~9쪽 레이아웃 기준).
  const topAnchorY = qrBottom ? topEndY : Math.max(topEndY, QR_BOTTOM);
  const flowY = Math.min(maxBandY, topAnchorY + B.bandGap);
  // 속 빈 주 띠는 도트 격자에 맞춘다 — 어긋나면 흑백 변환에서 외곽선이 1도트 두꺼워져 속이 좁아진다.
  const bandY = cls.blend && cls.decaf ? Math.round(flowY / PITCH) * PITCH : flowY;
  els.push(renderClassificationBand(M, bandY, FULL_W, B.bandH, cls, INK));

  // 5) 테이스팅 노트 (필수 표시 정보 — 분류 띠 바로 아래에 상대 배치, 전폭 SemiBold, " · " 구분, 전 사이즈 표시)
  if (noteLines.length) {
    const startY = Math.max(bandY + bandH + tightNoteGap, Math.min(bandY + bandH + B.noteGap, maxNoteY));
    noteLines.forEach((line, i) => {
      els.push(
        txt(M, startY + i * (B.noteLH || 0), line, B.noteSize, {
          factor: TITLE_F,
          maxW: FULL_W,
          weight: "600",
        }),
      );
    });
  }

  // 6) 하단 푸터
  const roastDate = g("ROAST_DATE");
  const packDate = g("PACKAGE_DATE");
  const netVal = design.specFields.includes("NET_WEIGHT") ? g("NET_WEIGHT") : "";
  const formatRoastery = (raw, size, maxW) => {
    const clean = raw.replace(/^\[|\]$/g, "").trim();
    if (!clean) return "";
    const bracketW = 2 * size * ORIGIN_F;
    const inner = fitText(clean, size, ORIGIN_F, Math.max(size * ORIGIN_F, maxW - bracketW));
    return `[${inner}]`;
  };

  if (qrBottom) {
    // 좁은 세로형(20×40 · 30×50): QR 바로 위 전폭에 로스터리(좌)·용량(우), QR 왼쪽에 날짜 배치
    const weightW = netVal ? textUnits(netVal) * weightValSize * VAL_F : 0;
    const rstMaxW = Math.max(6, FULL_W - (weightW ? weightW + 1.2 : 0));
    if (hasLogo) {
      const lw = Math.min(B.logoW, rstMaxW);
      els.push(
        `<image x="${M.toFixed(2)}" y="${(footerHeadY - B.logoH + 0.4).toFixed(2)}" width="${lw.toFixed(2)}" height="${B.logoH}" preserveAspectRatio="xMinYMax meet" href="${logoDataUrl}"/>`,
      );
    } else {
      const rst = formatRoastery(g("ROASTERY"), B.roasterySize, rstMaxW);
      if (rst) {
        els.push(
          txt(M, footerHeadY, rst, B.roasterySize, {
            factor: ORIGIN_F,
            maxW: rstMaxW,
            weight: "600",
          }),
        );
      }
    }
    if (netVal) {
      els.push(
        txt(W - M, footerHeadY, netVal, weightValSize, {
          factor: VAL_F,
          maxW: FULL_W * 0.45,
          weight: "600",
          anchor: "end",
        }),
      );
    }
    const qrLeftW = Math.max(5, QR_X - B.quiet - M);
    if (B.footStacked) {
      // 20×40: 폭이 좁아 라벨/날짜를 세로로 2단 적층
      const rLabelY = QR_Y + 1.3;
      const rValY = rLabelY + B.footRowGap;
      els.push(txt(M, rLabelY, B.footLabel1, B.footLabelSize, { factor: BODY_F, maxW: qrLeftW, fill: INK }));
      if (roastDate) {
        els.push(
          textEl(M, rValY, roastDate, footValSize, {
            factor: 0.58,
            maxW: qrLeftW,
            font: MONO,
            weight: "500",
          }),
        );
      }
      if (packDate) {
        const pLabelY = rValY + B.footBlockGap;
        const pValY = pLabelY + B.footRowGap;
        els.push(
          txt(M, pLabelY, B.footLabel2, B.footLabelSize, { factor: BODY_F, maxW: qrLeftW, fill: INK }),
        );
        els.push(
          textEl(M, pValY, packDate, footValSize, {
            factor: 0.58,
            maxW: qrLeftW,
            font: MONO,
            weight: "500",
          }),
        );
      }
    } else {
      // 30×50: QR 왼쪽에 Roasted / Packed 한 줄씩, QR 하단과 맞춤
      const fy2 = QR_BOTTOM - 0.5;
      const fy1 = fy2 - 2.9;
      const dateX = M + B.footDateOff;
      const dateW = Math.max(6, qrLeftW - B.footDateOff);
      els.push(
        txt(M, fy1, B.footLabel1, B.footLabelSize, { factor: BODY_F, maxW: B.footDateOff - 0.5, fill: INK }),
      );
      if (roastDate) {
        els.push(
          textEl(dateX, fy1, roastDate, footValSize, {
            factor: 0.58,
            maxW: dateW,
            font: MONO,
            weight: "500",
          }),
        );
      }
      if (packDate) {
        els.push(
          txt(M, fy2, B.footLabel2, B.footLabelSize, {
            factor: BODY_F,
            maxW: B.footDateOff - 0.5,
            fill: INK,
          }),
        );
        els.push(
          textEl(dateX, fy2, packDate, footValSize, {
            factor: 0.58,
            maxW: dateW,
            font: MONO,
            weight: "500",
          }),
        );
      }
    }
  } else {
    const dateX = M + B.footDateOff;
    const dateMaxW = Math.max(8, textUnits(roastDate || packDate || "2026.09.27") * footValSize * 0.58);
    const rightMaxW = Math.max(6, W - M - (dateX + dateMaxW + 1.2));

    // 좌측 날짜 (고정폭 Medium 숫자로 두 줄 자릿수 정렬 + 감열 번짐 방지)
    els.push(
      txt(M, B.footY1, B.footLabel1, B.footLabelSize, {
        factor: BODY_F,
        maxW: B.footDateOff - 0.5,
        fill: INK,
      }),
    );
    if (roastDate) {
      els.push(
        textEl(dateX, B.footY1, roastDate, footValSize, {
          factor: 0.58,
          maxW: dateMaxW + 1.0,
          font: MONO,
          weight: "500",
        }),
      );
    }
    if (packDate) {
      els.push(
        txt(M, B.footY2, B.footLabel2, B.footLabelSize, {
          factor: BODY_F,
          maxW: B.footDateOff - 0.5,
          fill: INK,
        }),
      );
      els.push(
        textEl(dateX, B.footY2, packDate, footValSize, {
          factor: 0.58,
          maxW: dateMaxW + 1.0,
          font: MONO,
          weight: "500",
        }),
      );
    }

    // 우측 용량 · 로스터리(또는 로고)
    if (netVal) {
      els.push(
        txt(W - M, hasLogo ? B.weightYLogo : B.weightY, netVal, weightValSize, {
          factor: VAL_F,
          maxW: rightMaxW,
          weight: "600",
          anchor: "end",
        }),
      );
    }
    if (hasLogo) {
      const lw = Math.min(B.logoW, rightMaxW);
      els.push(
        `<image x="${(W - M - lw).toFixed(2)}" y="${B.logoY}" width="${lw.toFixed(2)}" height="${B.logoH}" preserveAspectRatio="xMaxYMax meet" href="${logoDataUrl}"/>`,
      );
    } else {
      const rst = formatRoastery(g("ROASTERY"), B.roasterySize, rightMaxW);
      if (rst) {
        els.push(
          txt(W - M, B.roasteryY, rst, B.roasterySize, {
            factor: ORIGIN_F,
            maxW: rightMaxW,
            weight: "600",
            anchor: "end",
          }),
        );
      }
    }
  }

  // 7) 우상단 QR (고유번호 텍스트 제외)
  let rects = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) {
        rects += `<rect x="${(QR_X + c * module).toFixed(4)}" y="${(QR_Y + r * module).toFixed(4)}" width="${module.toFixed(4)}" height="${module.toFixed(4)}" fill="#000"/>`;
      }
    }
  }
  els.push(rects);

  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">\n<rect width="${W}" height="${H}" fill="#fff"/>\n${els.filter(Boolean).join("\n")}\n</svg>`;
  const svg = design.font === "serif" ? rawSvg.replaceAll(SANS, SERIF) : rawSvg;
  const droppedSpecs = allSpecs.map(([f]) => f).filter((f) => !shown.includes(f));
  return { svg, content, moduleCount: n, W, H, droppedSpecs };
}

/**
 * @param {{dpi?: number}} [opts] dpi = 인쇄 대상 해상도. QR을 그 dpi의 도트 격자에 스냅한다(기본 203).
 */
export function buildLabelSVG(row, design = DEFAULT_DESIGN, logoDataUrl = null, opts = {}) {
  if ((design?.style || "band") !== "basic") {
    return buildBandLabelSVG(row, design, logoDataUrl, opts);
  }
  const dpi = opts.dpi || 203;
  const PITCH = dotPitch(dpi);
  const S = SIZE_SPECS[design.size] || SIZE_SPECS["40x20"];
  const { W, H } = S;
  const M = S.margin;
  const headlineSize = design.headlineSize || S.headline.def;
  const valueSize = design.specValueSize || S.specVal.def;
  const g = (k) => (row[k] || "").trim();
  const portrait = S.orient === "portrait";
  // 세리프는 좁은 산세리프보다 글자 폭이 넓다 — 줄바꿈·축소·하단 칸을 그 폭으로 계산한다(분류 띠 스타일과 같은 비율).
  const isSerif = design.font === "serif";
  const HEAD_F = isSerif ? 0.6 : HEAD_FACTOR;
  const BODY_F = isSerif ? 0.54 : BODY_FACTOR;
  const VAL_F = isSerif ? 0.56 : VALUE_FACTOR;
  const LABEL_F = isSerif ? 0.6 : LABEL_FACTOR;

  // QR을 먼저 만들어 도트 격자에 스냅된 실제 크기·위치를 확정한다 — 우하단, 아래 변을 S.qrBottom에 맞춘다.
  const key = g("KEY").toUpperCase();
  const content = `${BASE_URL}/${key}`;
  const qr = qrcode(0, "M");
  qr.addData(content, "Alphanumeric");
  qr.make();
  const n = qr.getModuleCount();
  const module = qrDotsFor(design.size, dpi) * PITCH;
  const QR_SIZE = module * n;
  const QR_X = Math.round((W - M - QR_SIZE) / PITCH) * PITCH;
  const QR_Y = Math.round((S.qrBottom - QR_SIZE) / PITCH) * PITCH;

  const hasLogo = design.showLogo && logoDataUrl;
  // 흑백 프린터용 옵션: 레드 채널을 전부 블랙으로 대체한다 (2도 인쇄가 불가능한 감열 프린터가 많음).
  const INK = design.colorMode === "mono" ? "#000" : RED;

  // 기준선 y·글자 크기 size인 줄이 쓸 수 있는 폭 — 로고(우상단)·QR(우하단)과 세로로 겹치면 그 왼쪽까지만.
  const widthAt = (y, size) => {
    let right = W - M;
    if (hasLogo && y - size * 0.75 < S.logoBox[1] + S.logoBox[3]) right = Math.min(right, S.logoBox[0] - 0.8);
    if (y + size * 0.25 > QR_Y - 0.4) right = Math.min(right, QR_X - S.quiet);
    return right - M;
  };
  const rule = (y) => {
    const x2 = M + widthAt(y, 0);
    return `<line x1="${M}" y1="${y.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y.toFixed(2)}" stroke="${INK}" stroke-width="0.12"/>`;
  };

  const els = [];
  if (hasLogo) {
    const [lx, ly, lw, lh] = S.logoBox;
    els.push(
      `<image x="${lx}" y="${ly}" width="${lw}" height="${lh}" preserveAspectRatio="xMaxYMin meet" href="${logoDataUrl}"/>`,
    );
  }

  // 로스터리: 저장된 표기 그대로, 자간을 준 마이크로 캡스
  const rst = g("ROASTERY");
  if (rst) {
    els.push(
      textEl(M, S.roasteryY, rst, S.roasterySize, {
        factor: isSerif ? 0.66 : 0.62,
        maxW: widthAt(S.roasteryY, S.roasterySize),
        weight: "bold",
        spacing: +(S.roasterySize * 0.12).toFixed(2),
        fill: INK,
      }),
    );
  }

  // 헤드라인 — 주(국가)는 크게, 부(장소·랏)는 그 아래 본문 크기로. 대문자로 강제하지 않는다(고유명사의 결).
  // 말줄임 전에 글자 크기를 줄이고(가로형), 세로형은 줄을 바꾼다 — 이름이 잘리면 라벨이 무엇인지 모른다.
  const head = buildHeadlineParts(row);
  let y = S.headY;
  if (head.primary) {
    const hw = widthAt(y, headlineSize);
    const titleMin = Math.min(1.4, +(S.headline.min * 0.6).toFixed(2));
    const { lines, size } = fitTitleLines(head.primary, headlineSize, titleMin, HEAD_F, hw, S.headMaxLines);
    lines.forEach((line, i) => {
      if (i > 0) y += size * 1.1;
      els.push(textEl(M, y, line, size, { factor: HEAD_F, maxW: widthAt(y, size), weight: "bold" }));
    });
  }

  // 장소 줄: 헤드라인 부 + 고른 부제목(헤드라인이 이미 쓴 장소·랏은 빼서 중복 인쇄를 막는다)
  const labelVal = (f) => (f === "REGION" ? stripParen(g(f)) : g(f));
  const usedInHead = headlineUsedFields(row);
  const subItems = SUB_POOL.map(([k]) => k)
    .filter((k) => design.subFields.includes(k) && !usedInHead.includes(k))
    .map(labelVal)
    .filter(Boolean);
  // 장소 줄은 라벨의 핵심 정보라 자르지 않는다(우선순위 부제목 > 스펙 > 노트) — 조금 줄여 보고, 그래도
  // 넘치면 줄을 바꾼다. 가로형은 늘어난 줄만큼 스펙 자리가 줄어 스펙이 먼저 빠진다.
  const whereText = [head.secondary, ...subItems].filter(Boolean).join(SEP);
  let base = y; // 다음 블록이 이어질 마지막 기준선
  if (whereText) {
    y += S.whereGap;
    const ww = widthAt(y, S.whereSize);
    // 줄이는 건 그걸로 한 줄에 다 들어갈 때만 — 어차피 줄을 바꿀 거면 원래 크기로 바꾼다
    const shrunk = fitSize(whereText, S.whereSize, +(S.whereSize * 0.88).toFixed(2), BODY_F, ww);
    const size = fits(whereText, shrunk, BODY_F, ww) ? shrunk : S.whereSize;
    const lh = size * 1.2;
    const bottom = portrait ? y + lh * (S.whereMaxLines - 1) : S.ruleY - 1.0;
    const maxLines = Math.max(1, Math.floor((bottom - y) / lh + 1e-6) + 1);
    wrapN(whereText, size, BODY_F, ww, maxLines).forEach((line, i) => {
      if (i > 0) y += lh;
      els.push(textEl(M, y, line, size, { factor: BODY_F, maxW: widthAt(y, size) }));
    });
    base = y;
  }

  // 스펙 후보 — 용량(NET)은 하단 칸이 맡으므로 여기서 뺀다. 선택 순서가 우선순위(최대 8개).
  const specPoolKeys = new Set(SPEC_POOL.map(([k]) => k));
  const labelOf = (k) => (SPEC_POOL.find(([key]) => key === k) || [k, k])[1];
  const specVal = (f) => {
    if (f === "AGTRON") return g(f).split(/\s+/)[0];
    if (f === "PROCESS" || f === "VARIETY") return displayValue(g(f));
    return g(f);
  };
  const allSpecs = design.specFields
    .slice(0, 8)
    .filter((f) => specPoolKeys.has(f) && f !== "NET_WEIGHT" && !design.subFields.includes(f))
    .map((f) => [f, specVal(f)])
    .filter(([, v]) => v);
  const note = S.noteSize ? g("TASTING_NOTE") : "";
  let shown = [];

  if (!portrait) {
    // 가로형: 스펙 값 줄 → (노트) → 실선 → 하단 칸. 노트는 스펙보다 먼저 자리를 받는다.
    const noteY = S.ruleY - 1.2;
    const limit = (note ? noteY - S.specLH : S.ruleY - 1.0) + 0.001;
    const first = base + S.specGap;
    const widths = [];
    for (let ly = first; ly <= limit; ly += S.specLH) widths.push(widthAt(ly, S.specSize));
    const flow = flowSpecValues(allSpecs, S.specSize, widths, BODY_F);
    shown = flow.shown;
    flow.lines.forEach((line, i) => {
      const ly = first + i * S.specLH;
      els.push(textEl(M, ly, line, S.specSize, { factor: BODY_F, maxW: widths[i] }));
    });
    if (note) {
      const nw = widthAt(noteY, S.noteSize);
      const line = fitNoteLine(note, S.noteSize, BODY_F, nw);
      if (line) els.push(textEl(M, noteY, line, S.noteSize, { factor: BODY_F, maxW: nw }));
    }
    els.push(rule(S.ruleY));
  } else {
    // 세로형: 실선 → 스펙 표(항목 라벨 + 값, 긴 값은 2줄까지) → 실선 → 노트 → 하단 칸
    const rule1 = base + 2.6;
    const firstRow = rule1 + S.specGap;
    const bodyBottom = S.footLabelY - S.footLabelSize - 2.0; // 노트(또는 마지막 실선)가 내려올 수 있는 한계
    const valueX = M + S.specValueX;
    const valueW = W - M - valueX;
    const rowsOf = (list) => list.map(([f, v]) => ({ f, lines: wrapN(v, S.specSize, BODY_F, valueW, 2) }));
    const heightOf = (rows) =>
      rows.reduce((h, r, i) => h + (i ? S.specLH : 0) + (r.lines.length - 1) * S.specSize * 1.2, 0);
    // 스펙 표 뒤에 이어지는 것(실선·노트)이 한계 안에 드는가
    const tailFits = (rows) => {
      const lastY = rows.length ? firstRow + heightOf(rows) : base;
      const rule2 = rows.length ? lastY + 2.4 : rule1;
      return (note ? rule2 + 3.8 : rule2) <= bodyBottom;
    };
    const list = allSpecs.slice();
    let rows = rowsOf(list);
    while (list.length && !tailFits(rows)) {
      list.pop();
      rows = rowsOf(list);
    }
    shown = list.map(([f]) => f);
    if (rows.length || note) els.push(rule(rule1));
    let afterY = rule1;
    let ry = firstRow;
    rows.forEach((r, i) => {
      if (i) ry += S.specLH;
      els.push(labelEl(M, ry, labelOf(r.f), S.specLabelSize, INK, S.specValueX - 0.8, LABEL_F));
      r.lines.forEach((line, j) => {
        if (j) ry += S.specSize * 1.2;
        els.push(textEl(valueX, ry, line, S.specSize, { factor: BODY_F, maxW: valueW }));
      });
    });
    // 노트는 QR(또는 QR 위 하단 칸) 바로 위까지 내려 하단 칸에 붙인다 — 스펙이 짧아도 붕 뜨지 않게.
    let noteY = afterY + 3.8;
    const noteAnchor = S.footAboveQr ? bodyBottom : QR_Y - 1.2;
    if (rows.length) {
      if (note) noteY = Math.min(bodyBottom, Math.max(ry + 2.4 + 3.8, noteAnchor));
      afterY = noteY - 3.8;
      if (note) els.push(rule(afterY));
    }
    if (note) {
      const nw = widthAt(noteY, S.noteSize);
      const line = fitNoteLine(note, S.noteSize, BODY_F, nw);
      if (line) els.push(textEl(M, noteY, line, S.noteSize, { factor: BODY_F, maxW: nw }));
    }
  }

  // 하단 칸: 로스팅일 · 소분일(인쇄 시점 입력, 비우면 생략 — #112) · 용량. 라벨에서 가장 큰 정보다.
  // 로스팅일은 필수라 값이 비어도 칸을 남긴다(손으로 적을 자리). 용량은 스펙 토글(NET_WEIGHT)을 따른다.
  // 칸이 QR 왼쪽 폭에 다 들어갈 때까지 값 글자 크기를 줄인다(칸을 빼지 않는다).
  const cells = [
    ["ROASTED", g("ROAST_DATE")],
    ["PACKED", g("PACKAGE_DATE")],
    ["NET", design.specFields.includes("NET_WEIGHT") ? g("NET_WEIGHT") : ""],
  ].filter(([label, v]) => v || label === "ROASTED");
  const footW = S.footAboveQr ? W - M * 2 : widthAt(S.footValueY, valueSize);
  const cellW = (label, v, s) =>
    Math.max(labelWidth(label, S.footLabelSize, LABEL_F), textUnits(v || "00.00.00") * s * VAL_F);
  const total = (s) => cells.reduce((a, [l, v]) => a + cellW(l, v, s), 0) + S.footGap * (cells.length - 1);
  let vs = valueSize;
  while (vs > 0.9 && total(vs) > footW) vs = Math.round((vs - 0.05) * 100) / 100;
  let fx = M;
  for (const [label, v] of cells) {
    const cw = cellW(label, v, vs);
    els.push(labelEl(fx, S.footLabelY, label, S.footLabelSize, INK, cw, LABEL_F));
    els.push(textEl(fx, S.footValueY, v, vs, { factor: VAL_F, maxW: M + footW - fx, weight: "bold" }));
    fx += cw + S.footGap;
  }

  // QR 렌더: 도트 격자 스냅 좌표 (소수 4자리 유지로 누적 오차 방지)
  let rects = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) {
        rects += `<rect x="${(QR_X + c * module).toFixed(4)}" y="${(QR_Y + r * module).toFixed(4)}" width="${module.toFixed(4)}" height="${module.toFixed(4)}" fill="#000"/>`;
      }
    }
  }
  els.push(rects);
  els.push(
    textEl(QR_X + QR_SIZE / 2, QR_Y + QR_SIZE + S.keyGap, key, S.keySize, {
      factor: 0.55,
      // QR 폭보다 조금 넓게 허용한다 — 300dpi QR(약 8.5mm)은 KEY 10자보다 좁아 KEY가 잘렸다.
      maxW: QR_SIZE + 2 * Math.min(S.quiet, M),
      font: MONO,
      anchor: "middle",
    }),
  );

  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}">\n<rect width="${W}" height="${H}" fill="#fff"/>\n${els.filter(Boolean).join("\n")}\n</svg>`;
  const svg = isSerif ? rawSvg.replaceAll(SANS, SERIF) : rawSvg;
  const droppedSpecs = allSpecs.map(([f]) => f).filter((f) => !shown.includes(f));
  return { svg, content, moduleCount: n, W, H, droppedSpecs };
}

// ── QR 단독 (라벨 없이 QR만) ──────────────────────────────────
// 라벨 레이아웃은 쓰는 사람마다 다르고 프린터 호환도 보장할 수 없다. 그래서 서비스가 책임지는 산출물은
// "어떤 라벨 소프트웨어에 얹어도 스캔되는 QR"이고, 그 인쇄 기하를 여기서 라벨과 같은 근거로 만든다.
// (랩에 복제하지 않는 이유 — BASE_URL·DOT·인코딩 모드가 갈라지면 인쇄된 라벨과 어긋난다.)

/** 모듈당 도트 수 선택지 — DOT의 정수배라야 203dpi에서 모듈 경계가 픽셀에 정확히 떨어진다. */
export const QR_DOT_OPTIONS = [3, 4, 5];

/**
 * 콰이엇존(여백) 모듈 수.
 *
 * QR 규격(ISO/IEC 18004)은 4모듈을 요구하지만, 이 이미지는 **라벨 위에 얹는 부품**이다 —
 * 라벨의 흰 바탕이 나머지 여백을 대신해 주므로 이미지 자체는 2모듈만 갖는다. 4모듈로 내보내면
 * 배치할 때 눈에 보이는 여백이 과해 라벨 레이아웃이 불편해진다.
 * **전제**: QR 주변은 흰색이어야 한다. 어두운 배경·테두리에 바로 붙이면 스캔이 깨질 수 있다.
 */
const QR_QUIET_MODULES = 2;

/**
 * 인쇄되는 QR 이미지 한 변의 mm — **콰이엇존 포함 전체**다.
 *
 * buildQrSVG가 쓰는 바로 그 식이라, 이 값을 화면에 적어 두면 파일과 어긋날 수 없다.
 * 랩이 크기를 표시하려고 DOT을 손으로 다시 적던 것을 대신한다 — 203dpi 도트 피치나
 * 콰이엇존을 바꾸면 SVG와 표시가 함께 움직여야 하고, 그러려면 식이 한 곳에 있어야 한다.
 *
 * @param {number} dots 모듈당 도트 수 (QR_DOT_OPTIONS)
 * @param {number} moduleCount QR 한 변의 모듈 수 (buildQrSVG가 돌려주는 moduleCount)
 */
export function qrSizeMM(dots, moduleCount) {
  return dots * DOT * (moduleCount + 2 * QR_QUIET_MODULES);
}

/**
 * 인쇄용 QR 단독 SVG.
 * @param {string} key 라벨 KEY (`{유저코드4}{연도2}-{순번3}`)
 * @param {number} dots 모듈당 도트 수 (QR_DOT_OPTIONS)
 * @returns {{svg:string, content:string, moduleCount:number, codeSize:number, size:number}}
 *   codeSize = QR 자체 한 변(mm), size = 콰이엇존 포함 전체(mm)
 */
export function buildQrSVG(key, dots = 3) {
  const k = String(key || "").toUpperCase();
  const content = `${BASE_URL}/${k}`;
  const qr = qrcode(0, "M");
  qr.addData(content, "Alphanumeric");
  qr.make();
  const n = qr.getModuleCount();
  const module = dots * DOT;
  const quiet = QR_QUIET_MODULES * module;
  const codeSize = module * n;
  const size = qrSizeMM(dots, n);

  let rects = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) {
        rects += `<rect x="${(quiet + c * module).toFixed(4)}" y="${(quiet + r * module).toFixed(4)}" width="${module.toFixed(4)}" height="${module.toFixed(4)}" fill="#000"/>`;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}mm" height="${size}mm" viewBox="0 0 ${size} ${size}">\n<rect width="${size}" height="${size}" fill="#fff"/>\n${rects}\n</svg>`;
  return { svg, content, moduleCount: n, codeSize, size };
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/**
 * 글자 폭을 **실제 글꼴로 재서** 다시 맞춘 SVG를 돌려준다 (#140 실기기에서 드러남).
 *
 * buildLabelSVG는 DOM 없이 돌아야 해서 폭을 글자 수 × 추정 계수로 잡고 textLength로 강제한다.
 * 그 추정은 Arial 기준이라, Arial이 없는 기기(안드로이드 등)에서는 대체 글꼴이 더 넓으면
 * spacingAndGlyphs가 글자를 가로로 눌러 찌그러뜨린다. 여기서는 강제 폭을 없애고:
 *  - 실제 폭이 예산 안이면 그대로 둔다(늘이지 않는다),
 *  - 넘치면 글자 크기를 비율 그대로 줄여 예산에 맞춘다(가로세로 비 유지).
 * 배치 예산(textLength)은 그대로 지키므로 레이아웃은 깨지지 않는다.
 *
 * @param {string} svg buildLabelSVG 결과
 * @param {(text: string, font: string) => number} measure CSS font 문자열(크기 100px)로 그린 폭(px) —
 *   브라우저에서는 canvas measureText. 주입받는 이유는 이 모듈을 Node 테스트에서도 돌리기 위해서다.
 */
export function refitTextToFonts(svg, measure) {
  return svg.replace(/<text ([^>]*)>([^<]*)<\/text>/g, (whole, attrs, body) => {
    const num = (name) => {
      const m = new RegExp(` ${name}="([^"]*)"`).exec(` ${attrs}`); // 앞 공백 필수 — x="…"가 dx="…"에 걸리지 않게
      return m ? m[1] : null;
    };
    const L = parseFloat(num("textLength") ?? "");
    const size = parseFloat(num("font-size") ?? "");
    if (!(L > 0) || !(size > 0)) return whole;
    const text = unescapeXml(body);
    const family = unescapeXml(num("font-family") || "") || "sans-serif";
    const font = `${num("font-style") || "normal"} ${num("font-weight") || "normal"} 100px ${family}`;
    const glyphs = (measure(text, font) / 100) * size; // 글리프 폭(user unit)
    if (!(glyphs > 0)) return whole; // 잴 수 없으면 기존 강제 폭을 유지한다
    const spacing = parseFloat(num("letter-spacing") ?? "0") || 0;
    const n = [...text].length;
    const natural = glyphs + spacing * n;
    let next = attrs.replace(/ textLength="[^"]*"/, "").replace(/ lengthAdjust="[^"]*"/, "");
    if (natural > L) {
      // 글자 크기와 자간을 같은 비율로 줄인다 — 자간만 남기고 크기만 줄이면 자간이 폭을 다 먹을 때 크기가 0이 된다.
      const scale = L / natural;
      next = next.replace(/font-size="[^"]*"/, `font-size="${(size * scale).toFixed(3)}"`);
      if (spacing)
        next = next.replace(/letter-spacing="[^"]*"/, `letter-spacing="${(spacing * scale).toFixed(3)}"`);
    }
    return `<text ${next}>${body}</text>`;
  });
}

function b64EncodeUnicode(str) {
  return btoa(encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (_, p1) => String.fromCharCode(`0x${p1}`)));
}

// SVG 문자열의 viewBox에서 라벨 실치수(mm)를 읽는다 — 사이즈별 렌더 크기 대응
function svgDims(svg) {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  return m ? { W: parseFloat(m[1]), H: parseFloat(m[2]) } : { W: 40, H: 20 };
}

/**
 * 렌더 캔버스의 픽셀 크기와 mm당 픽셀 배율.
 * 300dpi(인쇄 격자)는 mm→px 반올림을 배율에 섞지 않는다 — 40mm가 472.44px라 반올림한 폭에 맞춰
 * 늘리면 배율이 11.8px/mm로 틀어져 QR 모듈이 픽셀 경계에서 미끄러진다. 정확한 배율로 그리고
 * 마지막 1px 미만은 잘라낸다(라벨 가장자리 여백이라 인쇄에 영향 없음).
 * 그 밖의 dpi는 기존 그대로 반올림 크기에 맞춰 늘린다(203dpi는 8px/mm라 두 방식이 같은 값).
 */
export function canvasGeometry(svg, dpi) {
  const { W, H } = svgDims(svg);
  if (dpi === 300) {
    const scale = 1 / dotPitch(dpi);
    return { pxW: Math.round(W * scale), pxH: Math.round(H * scale), drawW: W * scale, drawH: H * scale };
  }
  const pxW = Math.round((W / 25.4) * dpi);
  const pxH = Math.round((H / 25.4) * dpi);
  return { pxW, pxH, drawW: pxW, drawH: pxH };
}

export function renderCanvas(svg, dpi) {
  return new Promise((resolve, reject) => {
    const { pxW, pxH, drawW, drawH } = canvasGeometry(svg, dpi);
    const canvas = document.createElement("canvas");
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const img = new Image();
    img.onload = () => {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, pxW, pxH);
      ctx.drawImage(img, 0, 0, drawW, drawH);
      resolve({ canvas, ctx, pxW, pxH });
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;base64,${b64EncodeUnicode(svg)}`;
  });
}

export async function renderPngBlob(svg, dpi) {
  const { canvas } = await renderCanvas(svg, dpi);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

// 203dpi(감열 프린터 인쇄 해상도)로 래스터화한 뒤 jsQR로 실제 디코드 — 인쇄 전 자동 검증.
export async function verifyQr(svg, expectedContent, dpi = 203) {
  const { ctx, pxW, pxH } = await renderCanvas(svg, dpi);
  return verifyQrPixels(ctx.getImageData(0, 0, pxW, pxH), expectedContent);
}

/**
 * 이미 래스터화된 비트맵(ImageData 형태)을 jsQR로 디코드한다 — 인쇄 경로가 프린터로 보낼 바로 그
 * 1비트 비트맵을 검증할 때 쓴다(다시 렌더하면 검증한 것과 보낸 것이 갈라질 수 있다).
 * @param {{data: Uint8ClampedArray, width: number, height: number}} image
 */
export function verifyQrPixels(image, expectedContent) {
  const result = jsQR(image.data, image.width, image.height);
  return { ok: !!result && result.data === expectedContent, decoded: result ? result.data : null };
}
