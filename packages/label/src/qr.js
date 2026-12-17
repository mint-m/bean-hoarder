// 라벨 QR — 인쇄 dpi의 도트 격자 스냅과, 라벨 없이 QR만 내보내는 SVG.
import qrcode from "qrcode-generator";
import { SIZE_SPECS } from "./specs.js";

export const BASE_URL = "HTTPS://BNHD.PAGES.DEV";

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
