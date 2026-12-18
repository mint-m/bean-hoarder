// 분류 띠 — 원두를 싱글/블렌드·인퓨즈드·디카페인 8종으로 나누고 그 띠를 SVG로 그린다.
import { isBlend } from "@bnhd/schema/headline";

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
export const BAND_NOTE_CLEAR = 0.25;

/** 싱글 가향(03·04) 리본의 두께와 전체 높이 — 물결이 오르내리는 만큼 기본 높이보다 높다. */
export function ribbonMetrics(h) {
  const thick = h <= 1.05 ? 0.72 : h <= 1.45 ? 1.02 : 1.12;
  return { thick, total: Math.max(h, thick + BAND_WAVE_AMP * 2) };
}

/** 블렌드 띠의 주 띠 두께와 전체 높이 — 속 빈 주 띠(06·08)·물결(07·08)이 사이즈 기본 높이에 안 들어가면 늘린다. */
export function blendBandMetrics(h, cls) {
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

/**
 * 8종 분류 띠 SVG 조각 (PDF 2~9쪽 레퍼런스 기준).
 * - 01~02 싱글: 직선 띠 (꽉 찬 / 속 빈)
 * - 03~04 싱글·인퓨즈드: 위아래 모두 물결 리본 띠 (꽉 찬 / 속 빈)
 * - 05~08 블렌드: 굵은 주 띠(꽉 찬 / 속 빈) + 아래 가는 선(실선 / 점선 / 물결선 / 물결 점선)
 * 점선은 정사각 `<rect>` 대신 단일 `<path>`로 그려 SVG를 줄이고 QR 모듈 rect 매칭과 섞이지 않게 한다.
 */
export function renderClassificationBand(x, y, w, h, cls, ink) {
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
