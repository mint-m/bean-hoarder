// 라벨 글자 배치 공용 도구 — 글자 폭 추정, 말줄임·줄바꿈·축소, <text> 요소 만들기. DOM 없이 돈다.
import { SANS } from "./fonts.js";

// 헤드라인 폭 추정 계수(글자 크기 대비 평균 글자 폭) — 좁은 라벨 글꼴(Plex Sans Condensed Bold) 기준.
// 실제 폭은 인쇄 직전 refitTextToFonts가 그 기기 글꼴로 다시 재서 넘치면 줄이므로, 추정은 약간 넉넉하면 된다.
export const HEAD_FACTOR = 0.52;

// 글자 폭 추정 계수(글자 크기 대비 평균 글자 폭). 실제 폭은 인쇄 직전 refitTextToFonts가 다시 잰다.
export const BODY_FACTOR = 0.5; // 본문(Regular) — 장소·스펙·노트
export const VALUE_FACTOR = 0.52; // 하단 값(Bold) — 날짜·용량
export const LABEL_FACTOR = 0.55; // 항목 라벨(대문자)
export const SEP = " · ";

function esc(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// 한글 등 전각 문자는 라틴 대비 약 1.8배 폭으로 계산
function unitsOf(ch) {
  return /[ᄀ-ᇿ　-鿿가-힯＀-￯]/.test(ch) ? 1.8 : 1;
}
export function textUnits(text) {
  let u = 0;
  for (const ch of text) u += unitsOf(ch);
  return u;
}

// 폭 초과 시 글자를 눌러 찌그러뜨리는 대신 말줄임(…)으로 잘라낸다.
export function fitText(text, size, factor, maxW) {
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
export function fitSize(text, size, min, factor, maxW) {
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
export function wrapN(text, size, factor, maxW, maxLines) {
  return wrapWords(text, size, factor, maxW, maxLines).lines;
}

// 타이틀 전용: 단어(어절) 단위 줄바꿈만으로 maxLines 안에 모든 단어가 들어가는 최대 글자 크기를 찾는다.
// 단일 단어가 한 줄보다 길거나 maxLines에 안 들어가면 글자 크기를 minSize까지 줄여 맞춘다.
export function fitTitleLines(title, maxSize, minSize, factor, maxW, maxLines) {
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
export function fitJoin(tokens, sep, size, factor, maxW) {
  let out = "";
  for (const t of tokens) {
    const candidate = out ? `${out}${sep}${t}` : t;
    if (textUnits(candidate) * size * factor <= maxW) out = candidate;
    else break;
  }
  return out;
}

export function textEl(x, y, text, size, opts) {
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

export const fits = (text, size, factor, maxW) => textUnits(text) * size * factor <= maxW;
