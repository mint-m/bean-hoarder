// Bean-Hoarder — 라벨 렌더러의 공개 입구 (@bnhd/label)
// 미리보기, PNG/SVG 다운로드, QR 검증이 모두 이 코드를 사용한다 (렌더러 이중화 제거).
// 헤드라인 조합 규칙은 조회·덱과 공유하는 단일 소스(@bnhd/schema/headline)에서 가져온다.
// 값의 대소문자는 **여기서 바꾸지 않는다** — 로스터리는 저장될 때 이미 대문자로 올라오고
// (@bnhd/schema normalizeRoastery), 나머지는 원문이 기준이다. 라벨이 혼자 올리면 화면과 갈린다.
// KEY만 예외로 .toUpperCase()를 거는데, 그건 표기가 아니라 형식(KEY_RE) 방어다.
//
// 사이즈 3종을 지원한다. 40×20·50×30은 가로형, 50×60은 세로 카드형 — 배치 원칙은 셋이 같다(SIZE_SPECS 머리 주석).
// 위계는 색이 아니라 글자 크기·굵기·여백으로 세운다(DESIGN.md): 색 띠·도트·이탤릭·점선 없이 가는 실선만 쓴다.
// QR은 3사이즈 모두 동일한 물리 크기(203dpi 약 9.4mm, 300dpi 인쇄용 약 8.5mm — 인쇄 대상 dpi의 도트 격자에 스냅)로 고정한다 — 스캔에
// 필요한 크기는 라벨이 커진다고 늘어나지 않으므로, 커진 여백은 QR 확대가 아니라
// 정보 표시량 차이(부제목·스펙 항목 수)로 반영한다. 사용자 조절 대상이 아니다.
//
// 밖에서는 이 파일만 import한다. 구현은 옆 파일에 있다 — specs(사이즈·필드)·fonts·text(글자 배치)·qr·
// band(분류 띠)·layout-band·layout-basic(스타일별 배치)·raster(캔버스·검증).
import { buildBandLabelSVG } from "./layout-band.js";
import { buildBasicLabelSVG } from "./layout-basic.js";
import { DEFAULT_DESIGN } from "./specs.js";

export { bandCodeOf, classifyBean } from "./band.js";
export {
  LABEL_FONT_MONO,
  LABEL_FONT_SANS,
  LABEL_FONT_SERIF,
  refitTextToFonts,
  withEmbeddedFonts,
} from "./fonts.js";
export { BASE_URL, buildQrSVG, dotPitch, QR_DOT_OPTIONS, qrDotsFor, qrSizeMM } from "./qr.js";
export { canvasGeometry, renderCanvas, renderPngBlob, verifyQr, verifyQrPixels } from "./raster.js";
export {
  DEFAULT_DESIGN,
  LABEL_FONTS,
  LABEL_STYLES,
  LEGACY_DEFAULT_FIELDS,
  SIZE_DEFAULT_FIELDS,
  SIZE_SPECS,
  SPEC_POOL,
  SUB_POOL,
} from "./specs.js";

/**
 * @param {{dpi?: number}} [opts] dpi = 인쇄 대상 해상도. QR을 그 dpi의 도트 격자에 스냅한다(기본 203).
 */
export function buildLabelSVG(row, design = DEFAULT_DESIGN, logoDataUrl = null, opts = {}) {
  if ((design?.style || "band") !== "basic") {
    return buildBandLabelSVG(row, design, logoDataUrl, opts);
  }
  return buildBasicLabelSVG(row, design, logoDataUrl, opts);
}
