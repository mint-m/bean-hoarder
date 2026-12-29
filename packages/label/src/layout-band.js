// "분류 띠" 스타일(기본) 라벨 배치 — 사이즈별 수치(BAND_SPECS)와 SVG 조립.
import { displayValue, isBlend, stripParen } from "@bnhd/schema/headline";
import { roastShortText } from "@bnhd/schema/roast";
import qrcode from "qrcode-generator";
import {
  BAND_NOTE_CLEAR,
  blendBandMetrics,
  classifyBean,
  renderClassificationBand,
  ribbonMetrics,
} from "./band.js";
import { MONO, SANS, SERIF } from "./fonts.js";
import { BASE_URL, dotPitch, qrDotsFor } from "./qr.js";
import { RED, SIZE_SPECS, SPEC_POOL } from "./specs.js";
import {
  BODY_FACTOR,
  fitJoin,
  fitText,
  fitTitleLines,
  LABEL_FACTOR,
  SEP,
  textEl,
  textUnits,
  VALUE_FACTOR,
  wrapN,
} from "./text.js";

/** 상단 원산지 줄 — 블렌드·디카페인·인퓨즈드는 분류 띠로만 표현하고 별도 분류 텍스트를 붙이지 않는다. */
function bandHeaderText(row) {
  const raw = stripParen(String(row?.ORIGIN ?? "").trim());
  if (!raw || isBlend(raw) || /^blend$/i.test(raw)) return "";
  return raw.toUpperCase();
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

export function buildBandLabelSVG(row, design, logoDataUrl, opts = {}) {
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
  // 주 타이틀이 원산지 자체로 떨어지면(지역·농장 등이 없는 원두) 같은 말을 두 줄로 쓰지 않는다 — 윗줄을 빼고
  // 타이틀을 올린다(#202).
  const { title, usedField } = bandTitleOf(row, cls);
  const originText = bandHeaderText(row);
  const headerText = originText && title.toUpperCase() === originText ? "" : originText;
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
    if (f === "AGTRON") return roastShortText(g(f));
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
