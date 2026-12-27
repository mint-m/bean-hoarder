// "베이직" 스타일 라벨 배치 — 로스터리·헤드라인·스펙·실선·하단 칸·우하단 QR.
import { buildHeadlineParts, displayValue, headlineUsedFields, stripParen } from "@bnhd/schema/headline";
import { roastShortText } from "@bnhd/schema/roast";
import qrcode from "qrcode-generator";
import { MONO, SANS, SERIF } from "./fonts.js";
import { BASE_URL, dotPitch, qrDotsFor } from "./qr.js";
import { RED, SIZE_SPECS, SPEC_POOL, SUB_POOL } from "./specs.js";
import {
  BODY_FACTOR,
  fitJoin,
  fitSize,
  fits,
  fitTitleLines,
  HEAD_FACTOR,
  LABEL_FACTOR,
  SEP,
  textEl,
  textUnits,
  VALUE_FACTOR,
  wrapN,
} from "./text.js";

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

export function buildBasicLabelSVG(row, design, logoDataUrl, opts = {}) {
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
    if (f === "AGTRON") return roastShortText(g(f));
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
