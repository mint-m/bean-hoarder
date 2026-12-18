// 라벨·QR SVG를 비트맵으로 — 캔버스 렌더, PNG 만들기, QR 디코드 검증. canvasGeometry·verifyQrPixels 외에는 브라우저 전용.
import jsQR from "jsqr";
import { dotPitch } from "./qr.js";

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
