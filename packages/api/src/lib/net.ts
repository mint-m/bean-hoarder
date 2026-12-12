// 링크 가져오기 프록시의 SSRF 가드와 HTML 텍스트 추출.

export function isPrivateIp(ip: string): boolean {
  // IPv6 (v4-mapped 포함)
  if (ip.includes(":")) {
    const low = ip.toLowerCase();
    if (low === "::1" || low === "::") return true;
    if (/^f[cd]/.test(low)) return true; // fc00::/7 (ULA)
    if (/^fe[89ab]/.test(low)) return true; // fe80::/10 (link-local)
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(low);
    if (mapped?.[1]) return isPrivateIp(mapped[1]);
    return false;
  }
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / 클라우드 메타데이터
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  return false;
}

export function hostBlocked(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (/\.(local|internal)$/.test(h)) return true;
  if (h === "metadata.google.internal") return true;
  if (/^[\d.]+$/.test(h) || h.includes(":")) return isPrivateIp(h);
  return false;
}

/**
 * content-type 헤더의 charset으로 응답 바디를 디코딩한다 — 국내 구형 쇼핑몰·로스터리
 * 사이트의 EUC-KR 대응. 미지정·미지원 charset이면 utf-8로 폴백한다.
 */
export function decodeBody(buf: ArrayBuffer, contentType: string): string {
  const charset = (/charset=([^;\s]+)/i.exec(contentType)?.[1] || "utf-8").trim().replace(/^["']|["']$/g, "");
  try {
    return new TextDecoder(charset).decode(buf);
  } catch (_e) {
    return new TextDecoder("utf-8").decode(buf);
  }
}

/** 숫자 엔티티 → 문자. 범위 밖(0x10FFFF 초과)은 fromCodePoint가 던지므로 원문을 그대로 둔다 —
 * 외부 페이지가 정하는 값이라 던지면 /api/fetch가 500이 된다. */
const codePoint = (whole: string, cp: number): string =>
  Number.isSafeInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : whole;

/** HTML 엔티티 해제 — 본문과 메타 값이 같은 규칙을 쓴다. */
function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&(?:apos|#0?39);/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => codePoint(m, Number.parseInt(n, 16)))
    .replace(/&#(\d+);/g, (m, n) => codePoint(m, Number(n)))
    .replace(/&amp;/gi, "&");
}

/**
 * 원두 정보가 들어 있을 리 없는 블록 — 안의 글자까지 통째로 버린다. 쇼핑몰 페이지는 메뉴·푸터(사업자 정보·
 * 약관)가 본문보다 긴 경우가 흔해, 태그만 지우면 그 글자가 AI 토큰과 2만 자 상한을 먼저 차지한다.
 * `header`·`aside`·`form`·`select`는 남긴다 — 상품명이 `<header>` 안에, 용량 옵션(200g/500g)이
 * `<select>` 안에 있는 페이지가 있어 버리면 정작 필요한 값이 사라진다. 같은 이유로 `template`도 남긴다 —
 * 탭·모달 테마가 상세 스펙을 거기 넣어 두고 스크립트로 꺼낸다.
 */
const NOISE_BLOCKS = ["svg", "canvas"];

/**
 * 사이트 틀일 때만 잡음인 블록 — `article`·`main` 밖의 메뉴·푸터는 버리고, 안의 것은 남긴다. HTML5에서
 * `<footer>`·`<nav>`는 섹션마다 둘 수 있어, 상품 카드의 꼬리(`<article>…<footer>원산지·가공</footer>`)나
 * 상세 탭 메뉴가 본 상품 정보를 품는다.
 */
const FRAME_BLOCKS = ["nav", "footer"];
/** 본문 영역 — 이 안의 FRAME_BLOCKS는 지우지 않는다. */
const CONTENT_BLOCKS = ["article", "main"];

/*
 * 블록 제거는 정규식이 아니라 indexOf로 앞으로만 훑는다. `<(nav)\b[\s\S]*?<\/\1>` 같은 정규식은 닫는 태그가
 * 없는 시작 태그마다 문서 끝까지 다시 훑어(O(N²)), 2MB 외부 페이지 하나로 Workers CPU 한도를 넘길 수 있다.
 * 여기서는 닫는 태그(또는 `>`)가 더 없으면 그 뒤 시작 태그도 닫힐 수 없으므로 곧바로 멈춘다.
 */

/** 길이를 바꾸지 않는 소문자 — `toLowerCase()`는 `İ`(U+0130)를 두 글자로 늘려 원문과 인덱스가 어긋난다. */
const asciiLower = (s: string): string => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());

/** 태그 이름 뒤 경계 — `\b`는 `-`에서도 성립해 `<footer-note>` 같은 커스텀 요소를 `<footer>`로 오인한다. */
const nameEnds = (low: string, i: number): boolean => {
  const c = low[i];
  return c === undefined || c === ">" || c === "/" || /\s/.test(c);
};

/** `from`부터 `</tag>`(이름 경계 확인)의 시작 위치, 없으면 -1. */
function findClose(low: string, tag: string, from: number): number {
  const needle = `</${tag}`;
  for (let i = low.indexOf(needle, from); i >= 0; i = low.indexOf(needle, i + 1)) {
    if (nameEnds(low, i + needle.length)) return i;
  }
  return -1;
}

/**
 * 시작 태그 `<tag …>`를 HTML 토큰화 규칙대로 읽는다 — `=` 바로 뒤의 `"`·`'`만 따옴표 값을 열고, 무따옴표 값
 * (`title=Men's`)이나 속성 이름 속 따옴표는 보통 글자다. 그래서 따옴표 값 안의 `>`(`data-x="a>b"`)는 건너뛰고,
 * 아포스트로피 하나가 문서 끝까지 따옴표를 여는 일은 없다. 끝 `>`가 없으면(닫히지 않은 따옴표 값 포함) `end`는 -1 —
 * 부르는 쪽이 그 종류를 더 찾지 않으므로 선형이 유지된다.
 */
function readStartTag(s: string, i: number, collect = true): { end: number; attrs: Record<string, string> } {
  const attrs: Record<string, string> = {};
  let j = i + 1;
  while (j < s.length && /[A-Za-z0-9-]/.test(s[j] as string)) j++; // 태그 이름
  const ws = (c: string | undefined) => c !== undefined && /\s/.test(c);
  while (j < s.length) {
    while (j < s.length && (ws(s[j]) || s[j] === "/")) j++;
    if (j >= s.length) break;
    if (s[j] === ">") return { end: j, attrs };
    const nameStart = j;
    while (j < s.length && !ws(s[j]) && s[j] !== "/" && s[j] !== ">" && (s[j] !== "=" || j === nameStart))
      j++;
    const name = collect ? asciiLower(s.slice(nameStart, j)) : "";
    while (j < s.length && ws(s[j])) j++;
    let value = "";
    if (s[j] === "=") {
      j++;
      while (j < s.length && ws(s[j])) j++;
      const q = s[j];
      if (q === '"' || q === "'") {
        const e = s.indexOf(q, j + 1);
        if (e < 0) return { end: -1, attrs };
        if (collect) value = s.slice(j + 1, e);
        j = e + 1;
      } else {
        const vs = j;
        while (j < s.length && !ws(s[j]) && s[j] !== ">") j++;
        if (collect) value = s.slice(vs, j);
      }
    }
    if (name && !(name in attrs)) attrs[name] = value;
  }
  return { end: -1, attrs };
}

/** 끝 위치만 — 잡음 블록 경계를 찾을 때는 속성을 모으지 않는다. */
const tagEnd = (s: string, i: number): number => readStartTag(s, i, false).end;

/** `from`부터 이름 경계가 맞는 `<tag`의 위치, 없으면 -1. */
function findOpen(low: string, tag: string, from: number): number {
  const needle = `<${tag}`;
  for (let i = low.indexOf(needle, from); i >= 0; i = low.indexOf(needle, i + 1)) {
    if (nameEnds(low, i + needle.length)) return i;
  }
  return -1;
}

/**
 * `<tag …>…</tag>` 블록들의 [시작, 끝) — 같은 태그의 중첩을 세어 짝이 맞는 닫는 태그까지. 짝이 끝내 맞지 않으면
 * (위쪽 `<nav>`가 닫히지 않은 깨진 페이지) 지우지 않고 멈춘다: 첫 `</nav>`까지 지우면 그 사이 상품 본문이 사라진다.
 * svg만 `<svg … />`를 닫힌 것으로 본다 — HTML 파서는 SVG·MathML(외래 요소) 밖에서는 `/>`를 무시하므로
 * `<iframe />`은 열린 태그이고, 닫힐 때까지가 그려지지 않는 내용이다.
 * (`iframe`·`noscript`는 안을 글자로만 읽어 중첩이 없으므로 여기가 아니라 `stripRawAndComments`가 맡는다.)
 */
function topBlocks(low: string, tag: string, openEnded = false): Array<[number, number]> {
  const selfClosed = (gt: number) => tag === "svg" && low[gt - 1] === "/";
  const blocks: Array<[number, number]> = [];
  // 다음 여는·닫는 태그 위치를 기억해 두고 지나친 것만 다시 찾는다(선형)
  let nextOpen = findOpen(low, tag, 0);
  let nextClose = -2;
  const closeAfter = (at: number) => {
    if (nextClose !== -1 && nextClose < at) nextClose = findClose(low, tag, at);
    return nextClose;
  };
  while (nextOpen >= 0) {
    const i = nextOpen;
    const gt = tagEnd(low, i);
    if (gt < 0) break;
    let end = -1;
    if (selfClosed(gt)) end = gt + 1;
    else {
      let depth = 1;
      let cur = gt + 1;
      while (depth > 0) {
        if (nextOpen !== -1 && nextOpen < cur) nextOpen = findOpen(low, tag, cur);
        const c = closeAfter(cur);
        if (c < 0) break;
        if (nextOpen >= 0 && nextOpen < c) {
          const g = tagEnd(low, nextOpen);
          if (g < 0) break;
          if (!selfClosed(g)) depth++;
          cur = g + 1;
        } else {
          const g = low.indexOf(">", c);
          if (g < 0) break;
          depth--;
          cur = g + 1;
        }
      }
      if (depth > 0) {
        // 닫히지 않은 블록 — 지울 때는 멈추고(본문을 잃지 않게), 보호할 영역을 셀 때는 문서 끝까지로 본다(브라우저처럼)
        if (openEnded) blocks.push([i, low.length]);
        break;
      }
      end = cur;
    }
    blocks.push([i, end]);
    nextOpen = findOpen(low, tag, end);
  }
  return blocks;
}

/** `tag` 블록을 공백 하나로 — `keep` 영역(시작순·겹침 없음) 안에서 시작하는 블록은 남긴다. */
function stripBlock(s: string, tag: string, keep: Array<[number, number]> = []): string {
  let out = "";
  let pos = 0;
  let k = 0;
  for (const [i, end] of topBlocks(asciiLower(s), tag)) {
    while ((keep[k]?.[1] ?? Number.POSITIVE_INFINITY) <= i) k++;
    if ((keep[k]?.[0] ?? Number.POSITIVE_INFINITY) <= i) continue;
    out += `${s.slice(pos, i)} `;
    pos = end;
  }
  return out + s.slice(pos);
}

/** 본문 영역들 — 시작순으로 정렬해 겹침을 합친다. */
function contentAreas(s: string): Array<[number, number]> {
  const low = asciiLower(s);
  const all = CONTENT_BLOCKS.flatMap((t) => topBlocks(low, t, true)).sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [a, b] of all) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged;
}

/**
 * 주석과 raw text 요소(`script`·`style` — 안의 글자를 마크업으로 읽지 않는다)를 **문서 순서대로** 한 번에 걷어 낸다.
 * 둘을 따로 돌리면 어느 쪽을 먼저 해도 반대쪽이 깨진다: 스크립트 속 `"<!--"`가 뒤 주석과 짝지어지거나,
 * 주석 속 `<script src=…>`가 뒤 `</script>`까지 본문을 삼킨다. 브라우저처럼 먼저 나온 것이 이긴다.
 * JSON-LD 스크립트의 내용은 `ldJson`으로 따로 모은다(메타 추출용). `extraRaw`는 같은 방식으로 걷어 낼 RAWTEXT 요소다
 * (본문 추출은 iframe·noscript를 넘기고 noscript는 `keepInner`로 안을 남기며, 메타 추출은 `<noscript>` 안의 `<meta>`도 읽도록 넘기지 않는다).
 */
function stripRawAndComments(
  html: string,
  extraRaw: readonly string[] = [],
  keepInner: readonly string[] = [],
): { rest: string; ldJson: string[] } {
  const low = asciiLower(html);
  const ldJson: string[] = [];
  let out = "";
  let pos = 0;
  // 종류마다 다음 위치를 기억해 두고 지나친 것만 다시 찾는다 — 매번 새로 찾으면 먼 쪽 종류를 거듭 훑어 O(N²)이다.
  // 닫힘이 더는 없는 종류는 -1로 꺼 둔다.
  const kinds = ["<!--", "<script", "<style", ...extraRaw.map((t) => `<${t}`)];
  const at = new Map(kinds.map((k) => [k, -2]));
  const next = (from: number): [number, string] | null => {
    let best: [number, string] | null = null;
    for (const k of kinds) {
      const cached = at.get(k) ?? -1;
      if (cached !== -1 && cached < from) {
        let i = low.indexOf(k, from);
        while (i >= 0 && k !== "<!--" && !nameEnds(low, i + k.length)) i = low.indexOf(k, i + 1);
        at.set(k, i);
      }
      const i = at.get(k) ?? -1;
      if (i >= 0 && (!best || i < best[0])) best = [i, k];
    }
    return best;
  };
  for (let hit = next(0); hit; hit = next(pos)) {
    const [i, kind] = hit;
    let end: number;
    if (kind === "<!--") {
      const c = low.indexOf("-->", i + 4);
      if (c < 0) {
        // 닫히지 않은 주석 — 브라우저는 끝까지 주석으로 보지만, 깨진 페이지의 `<!--` 하나로 본문을 다 잃지 않게 남긴다
        at.set(kind, -1);
        continue;
      }
      end = c + 3;
    } else {
      const tag = kind.slice(1);
      const gt = tagEnd(low, i);
      const close = gt < 0 ? -1 : findClose(low, tag, gt + 1);
      const closeGt = close < 0 ? -1 : low.indexOf(">", close);
      if (closeGt < 0) {
        at.set(kind, -1);
        continue;
      }
      if (tag === "script" && LD_TYPE_RE.test(html.slice(i, gt))) ldJson.push(html.slice(gt + 1, close));
      end = closeGt + 1;
      if (keepInner.includes(tag)) {
        // 안을 스크립트 없이 그려지는 HTML로 다시 읽는다 — 그 안의 script·iframe은 여전히 걷는다. 겹치지 않는
        // 구간이라 전체는 선형이고, 안에는 같은 태그가 닫힌 채로 있을 수 없어 한 단계로 끝난다.
        const inner = stripRawAndComments(
          html.slice(gt + 1, close),
          extraRaw.filter((t) => !keepInner.includes(t)),
        );
        out += `${html.slice(pos, i)}\n${inner.rest}\n`;
        pos = end;
        continue;
      }
    }
    out += `${html.slice(pos, i)} `;
    pos = end;
  }
  return { rest: out + html.slice(pos), ldJson };
}

/** `type`이 JSON-LD인 `<script …>` 시작 태그 — `; charset=…`이 붙거나 따옴표가 없어도, `data-type`은 아니게. */
const LD_TYPE_RE = /\stype\s*=\s*["']?application\/ld\+json(?=[\s"';>]|$)/i;

/** 안을 글자로만 읽는(RAWTEXT) 요소 — 중첩이 없고, 주석·script·style과 같은 문서 순서 스캔에서 먼저 열린 쪽이
 * 이긴다. 따로 돌면 `<iframe>` 대체 문구 속 `<noscript>`가 뒤 `</noscript>`까지 본문을 삼킨다.
 * `noscript`는 경계만 이렇게 잡고 안의 글자는 남긴다 — 스크립트 없이 보는 사람용 대체 본문(상품 설명)일 수 있다. */
const RAWTEXT_NOISE = ["iframe", "noscript"] as const;

/** 잡음 제거 순서: 주석·raw text(문서 순서) → 나머지 블록 → 본문 영역 밖의 틀. */
function stripNoise(html: string): string {
  let s = stripRawAndComments(html, RAWTEXT_NOISE, ["noscript"]).rest;
  for (const t of NOISE_BLOCKS) s = stripBlock(s, t);
  // 지울 때마다 위치가 바뀌므로 본문 영역은 매번 다시 잰다(각각 선형)
  for (const t of FRAME_BLOCKS) s = stripBlock(s, t, contentAreas(s));
  return s;
}

export function htmlToText(html: string): string {
  const s = stripNoise(html)
    // 표/정의목록의 키-값 셀을 "라벨: 값" 줄로 변환해 autofill 파서가 읽을 수 있게 한다
    .replace(/<\/(th|dt|td)>/gi, ": ")
    .replace(/<\/(tr|p|div|li|h[1-6]|dd|section|article|header|footer)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    // `[^<>]`라 다음 `<`에서 멈춘다 — `[^>]+`는 `>` 없는 `<`마다 끝까지 훑어 O(N²)이 된다
    .replace(/<[^<>]*>/g, " ");
  return dedupeLines(decodeEntities(s));
}

/** 줄 단위 정리 — 공백을 접고, 빈 줄과 **바로 앞과 같은 줄**(나란히 반복되는 카드·옵션 문구)을 버린다.
 * 떨어져서 다시 나오는 줄은 남긴다: 상단 배지 `FRITZ`와 스펙 블록 `Roastery` 다음 줄의 `FRITZ`처럼
 * 같은 글자가 라벨-값 쌍의 값일 수 있어, 지우면 규칙 파서가 라벨 다음 줄을 엉뚱한 값으로 읽는다. */
function dedupeLines(s: string): string {
  const out: string[] = [];
  for (const raw of s.split("\n")) {
    const l = raw
      .replace(/[ \t]+/g, " ")
      .trim()
      .replace(/[:：]$/, "");
    if (!l || l === out[out.length - 1]) continue;
    out.push(l);
  }
  return out.join("\n");
}

const META_DESC_MAX = 2000;
/** 상품 하나의 추가 속성 줄 수 상한 — 원두 스펙은 열 줄 남짓이다. 본문과 겹치는지 줄마다 찾으므로 비용도 묶는다. */
const META_PROPS_MAX = 50;
/** 설명이 아닌 메타 한 줄(이름·브랜드·속성)의 상한 — 상품명·스펙 한 줄은 이만하면 넉넉하다. 외부 JSON이 정하는 길이라 묶는다. */
const META_LINE_MAX = 300;

/** `n`자를 넘으면 자르고 `…`를 붙인다 — pageToText가 "끝이 잘린 줄"로 알아보고, AI도 잘렸음을 안다. */
const clip = (s: string, n: number): string => {
  if (s.length <= n) return s;
  // 서로게이트 쌍(이모지 🍑 등) 한가운데서 자르면 짝 없는 반쪽이 남아 JSON에서 U+FFFD로 깨진다
  const cut = /[\uD800-\uDBFF]/.test(s[n - 1] ?? "") ? n - 1 : n;
  return `${s.slice(0, cut).trimEnd()}…`;
};
/**
 * 본문 앞에 붙이는 메타의 몫 — 메타는 2만 자 상한 안에서 본문과 자리를 나눠 쓴다. 설명 셋(JSON-LD·og·description)이
 * 다 붙으면 6천 자까지 차지해, 2만 자에 가까운 본문의 끝(흔히 스펙 표)을 상한 밖으로 밀어낸다.
 */
export const META_FRONT_MAX = 3000;

/**
 * `<meta …>` 태그들의 속성 — 따옴표 상태를 따라가며 한 번 훑는다. 따옴표 안의 `<`·`>`(`content="산도 < 단맛"`)도
 * 값으로 읽고, 다른 속성 값 안의 `content=`를 속성으로 오인하지 않는다. 닫히지 않은 태그를 만나면 멈춘다(선형).
 */
function metaTags(html: string): Record<string, string>[] {
  const low = asciiLower(html);
  const tags: Record<string, string>[] = [];
  for (let i = low.indexOf("<meta"); i >= 0; i = low.indexOf("<meta", i + 1)) {
    if (!nameEnds(low, i + 5)) continue;
    const { end, attrs } = readStartTag(html, i);
    if (end < 0) break;
    tags.push(attrs);
    i = end;
  }
  return tags;
}

/** `<meta property|name="key" content="…">`의 content — 둘 중 하나만 맞아도, 같은 키의 앞 태그가 비어 있어도 읽는다. */
function metaContent(tags: Record<string, string>[], key: string): string {
  for (const t of tags) {
    if (t.property?.toLowerCase() !== key && t.name?.toLowerCase() !== key) continue;
    // 공백을 접어 한 줄로 — 줄바꿈이 섞인 설명이 수천 줄로 쪼개지면 pageToText의 메타 배치가 줄 수의 세제곱이 된다.
    // 접으면 메타는 이름·브랜드·속성(META_PROPS_MAX)·og:title·설명 셋으로 많아야 56줄이다.
    const v = decodeEntities(t.content ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (v) return v;
  }
  return "";
}

type LdNode = Record<string, unknown>;

const PRODUCT_TYPES = ["Product", "ProductGroup"];
const isProduct = (o: LdNode): boolean => {
  const t = o["@type"];
  return Array.isArray(t)
    ? t.some((x) => PRODUCT_TYPES.includes(x as string))
    : PRODUCT_TYPES.includes(t as string);
};

/**
 * 페이지가 내세운 상품 후보 — 최상위(배열·`@graph`·`mainEntity`)의 Product·ProductGroup만. 다른 노드 **안의** 상품
 * (추천 `ItemList`, `isRelatedTo`·`isSimilarTo`, 묶음 상품의 `hasVariant`)은 본 상품이 아니다. 그걸 함께 앞에 붙이면
 * 먼저 나온 값을 쓰는 규칙 파서가 연관 상품의 산지·가공으로 채운다.
 */
function topProducts(node: unknown, out: LdNode[] = [], depth = 0): LdNode[] {
  if (depth > 6 || !node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const n of node) topProducts(n, out, depth + 1);
    return out;
  }
  const obj = node as LdNode;
  if (isProduct(obj)) out.push(obj);
  for (const k of ["@graph", "mainEntity"]) if (obj[k]) topProducts(obj[k], out, depth + 1);
  return out;
}

/** 비교용 — 공백을 접고 대소문자를 무시한다. */
const looseKey = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

/** 상품의 추가 속성을 `이름: 값` 줄로 — 값이 나오는 것만, META_PROPS_MAX개까지. schema.org는 하나를 배열 없이 써도 된다. */
function propLines(p: LdNode): string[] {
  const raw = p.additionalProperty;
  const props = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const out: string[] = [];
  for (const prop of (props as LdNode[]).slice(0, META_PROPS_MAX)) {
    const k = ldText(prop?.name);
    // 단위(unitText)를 붙여야 프롬프트의 ft→m·kg→g 환산과 규칙 파서가 숫자를 바로 읽는다
    const v = withUnit(prop?.value, prop?.unitText);
    if (k && v) out.push(clip(`${k}: ${v}`, META_LINE_MAX));
  }
  return out;
}

/** 상품 노드에서 실제로 글자가 나오는 필드 수 — `@id`만 든 참조 스텁, `brand: {"@id": "#org"}`, 빈 배열은 0이다. */
const filled = (p: LdNode): number =>
  ["name", "brand", "description"].filter((k) => ldText(p[k]) !== "").length +
  (propLines(p).length > 0 ? 1 : 0);

/** 사전순 비교 — 앞 항목이 같을 때만 다음 항목을 본다. */
const lexGreater = (a: number[], b: number[]): boolean => {
  for (let i = 0; i < a.length; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/**
 * 후보 가운데 본 상품 하나 — 값이 없는 스텁은 빼고, og:title과 이름이 겹치는 것 중에서 (1) 실제로 겹친 길이가 긴 것
 * (짧은 이름은 여러 상품의 공통 앞부분일 수 있다), (2) og:title과 길이 차가 작은 것(제목을 품은 더 긴 이름은 세트·
 * 디카페인 같은 다른 상품일 수 있다 — 완전 일치가 0으로 가장 앞선다), (3) 값이 많은 것. 겹치는 게 없으면 값이 든 첫 후보.
 */
function mainProduct(products: LdNode[], title: string): LdNode | undefined {
  const real = products.filter((p) => filled(p) > 0);
  const t = looseKey(title);
  let best: LdNode | undefined;
  let bestScore: number[] = [];
  if (t) {
    for (const p of real) {
      const n = looseKey(ldText(p.name));
      if (!n || !(t.includes(n) || n.includes(t))) continue;
      const score = [Math.min(n.length, t.length), -Math.abs(n.length - t.length), filled(p)];
      if (!best || lexGreater(score, bestScore)) {
        best = p;
        bestScore = score;
      }
    }
  }
  return best ?? real[0];
}

/** JSON-LD 값을 한 줄 글자로 — 문자열·숫자, 배열(`"value": ["Bourbon", "Caturra"]`)은 쉼표로 잇고,
 * 객체는 `value`+`unitText`(QuantitativeValue 같은), 없으면 `name`을 읽는다. 깊이 제한은 외부 JSON이 정하는 값이라서. */
const ldText = (v: unknown, depth = 0): string => {
  if (depth > 4) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "string")
    return decodeEntities(v.replace(/<[^<>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  if (Array.isArray(v))
    return v
      .map((x) => ldText(x, depth + 1))
      .filter(Boolean)
      .join(", ");
  if (v && typeof v === "object") {
    const o = v as LdNode;
    // 값을 먼저 — QuantitativeValue는 name과 value를 함께 가질 수 있고, Brand·Organization엔 value가 없다
    return withUnit(o.value, o.unitText, depth + 1) || ldText(o.name, depth + 1);
  }
  return "";
};

/** 값과 단위(`unitText`: "ft"·"kg" 등)를 한 칸 띄워 잇는다 — QuantitativeValue·PropertyValue 공통. */
function withUnit(value: unknown, unit: unknown, depth = 0): string {
  const v = ldText(value, depth);
  const u = ldText(unit, depth);
  return v && u ? `${v} ${u}` : v;
}

/**
 * 페이지 메타의 상품 정보 — JSON-LD Product(이름·브랜드·설명·추가 속성)와 og:title·og:description.
 * 사이트가 기계용으로 정리해 둔 값이라 짧고 정확하다. 본문(htmlToText)은 `<script>`·`<meta>`를 버리므로
 * 따로 뽑지 않으면 사라진다. 본문 앞에 붙어 2만 자 상한에 잘리지 않는다.
 */
export function pageMeta(html: string): string[] {
  // 주석 처리된 옛 JSON-LD·메타, 스크립트 문자열 속 가짜 <meta>는 화면에도 없는 값이다
  const { rest, ldJson } = stripRawAndComments(html);
  const tags = metaTags(rest);
  const lines: string[] = [];
  const products: LdNode[] = [];
  for (const block of ldJson) {
    try {
      topProducts(JSON.parse(block), products);
    } catch (_e) {
      // 깨진 JSON-LD는 흔하다 — 본문으로 충분하므로 조용히 건너뛴다
    }
  }
  // 짧고 정확한 구조화 값을 먼저, 긴 설명은 뒤에 — 앞에 붙일 몫(META_FRONT_MAX)이 모자라면 설명부터 밀린다
  const descs: string[] = [];
  const main = mainProduct(products, metaContent(tags, "og:title"));
  if (main) {
    for (const v of [ldText(main.name), ldText(main.brand)]) if (v) lines.push(clip(v, META_LINE_MAX));
    lines.push(...propLines(main));
    descs.push(clip(ldText(main.description), META_DESC_MAX));
  }
  const title = clip(metaContent(tags, "og:title"), META_LINE_MAX);
  if (title) lines.push(title);
  for (const key of ["og:description", "description"])
    descs.push(clip(metaContent(tags, key), META_DESC_MAX));
  lines.push(...descs.filter(Boolean));
  return lines;
}

/** /api/fetch가 돌려주는 텍스트의 상한. */
export const PAGE_TEXT_MAX = 20_000;

/** 단어를 이루는 글자 — 한글·악센트 라틴 문자, 결합 부호(NFD `n`+`◌̃`, 범주 Mn·Mc)도 포함해야 `나무`가 `소나무` 안에서 "본문에
 * 있다"로 잡히지 않는다. */
// 이모지의 일부는 글자가 아니다 — 변형 선택자(☕️의 U+FE0F, 범주 Mn)와 둘러싸기 부호(1️⃣의 U+20E3, 범주 Me)는 뺀다
const WORD = /^(?!\p{Variation_Selector})[\p{L}\p{N}\p{Mn}\p{Mc}]$/u;

/** `s`에서 위치 `i`에 **시작하는** 코드 포인트가 단어 글자인지 — 보충 평면 문자(𝐁·이모지)는 서로게이트 쌍으로 읽는다. */
const wordAt = (s: string, i: number): boolean => {
  const c = s.codePointAt(i);
  return c !== undefined && WORD.test(String.fromCodePoint(c));
};

/** `s`에서 위치 `i` **바로 앞에서 끝나는** 코드 포인트가 단어 글자인지. */
const wordBefore = (s: string, i: number): boolean => {
  if (i <= 0) return false;
  const lowSur = /[\uDC00-\uDFFF]/.test(s[i - 1] ?? "") && /[\uD800-\uDBFF]/.test(s[i - 2] ?? "");
  return wordAt(s, lowSur ? i - 2 : i - 1);
};

/**
 * `needle`이 `hay`에 온전히 들어 있는 첫 자리의 **끝** 위치(+1), 없으면 0. 양끝이 글자면 단어 중간 일치는 건너뛴다 —
 * 브랜드 `PRO`가 본문 `PROCESS` 안에 있다고 "본문에 있다"로 보면 로스터리 이름이 사라진다. `openRight`면 오른쪽
 * 경계는 보지 않는다(말줄임표로 잘린 설명은 단어 중간에서 끝난다). KMP로 한 번만 훑는다 — 경계에 걸릴 때마다
 * `indexOf`를 다시 부르면 반복 문자열로 짠 페이지에서 O(|hay|·|needle|)이 된다.
 */
function findWhole(hay: string, needle: string, openRight = false): number {
  const m = needle.length;
  if (m === 0 || m > hay.length) return 0;
  const edgeL = wordAt(needle, 0);
  const edgeR = !openRight && wordBefore(needle, m);
  const fail = new Int32Array(m);
  for (let i = 1, k = 0; i < m; i++) {
    while (k > 0 && needle[i] !== needle[k]) k = fail[k - 1] ?? 0;
    if (needle[i] === needle[k]) k++;
    fail[i] = k;
  }
  for (let i = 0, k = 0; i < hay.length; i++) {
    while (k > 0 && hay[i] !== needle[k]) k = fail[k - 1] ?? 0;
    if (hay[i] === needle[k]) k++;
    if (k === m) {
      const start = i - m + 1;
      const okL = !edgeL || !wordBefore(hay, start);
      const okR = !edgeR || !wordAt(hay, i + 1);
      if (okL && okR) return i + 1;
      k = fail[k - 1] ?? 0;
    }
  }
  return 0;
}

/**
 * /api/fetch가 돌려줄 텍스트 — 메타에만 있는 상품 정보를 앞에, 본문을 뒤에, 합쳐 `max`자 안에서. 본문에 이미 있는
 * 메타 줄은 빼고 본문은 손대지 않는다: 본문 쪽을 지우면 `Roastery` / `FRITZ` 같은 라벨-값 블록이 갈라져 규칙
 * 파서가 라벨 다음 줄을 엉뚱한 값으로 읽는다. 단 "본문에 있다"는 상한 안에 **실제로 남는** 본문 기준이다 —
 * 잘려 나갈 뒤쪽에만 있는 상품명을 메타에서 빼면 둘 다 사라진다. 앞에 붙는 메타는 `META_FRONT_MAX`까지만 —
 * 메타가 본문 끝의 스펙을 밀어내지 않게.
 */
export function pageToText(html: string, max = PAGE_TEXT_MAX): string {
  const body = htmlToText(html);
  const meta = [...new Set(dedupeLines(pageMeta(html).join("\n")).split("\n"))].filter(Boolean);
  // 메타 줄이 상한 안의 본문에서 처음 끝나는 위치 — 줄이 통째로 같을 때만이 아니라 본문 줄 **안에** 있어도 본문에
  // 있는 것으로 본다(og:description은 대개 본문 문단을 자르고 "…"를 붙인 것이다). 말줄임표만 떼고 전체를 찾는다 —
  // 앞부분만 찾으면 뒤에 붙은 본문에 없는 스펙을 버리고, 끝 위치도 실제보다 짧게 재 상한에 걸리는 줄을 놓친다.
  const head = body.slice(0, max);
  const firstEnd = new Map<string, number>();
  for (const l of meta) {
    const probe = l.replace(/\s*(?:\.{3}|…)$/, "");
    const at = findWhole(head, probe, probe.length < l.length);
    if (at) firstEnd.set(l, at);
  }
  // 앞에 둘 메타(front) — 상한 안의 본문에 남지 않는 줄을 **우선순위 순으로**(pageMeta가 짧은 구조화 값을 앞에 둔다)
  // 하나씩 넣는다. 하나를 넣으면 본문이 그만큼 밀려 더 높은 순위의 줄이 상한 밖으로 나갈 수 있으므로, 그 줄들도 함께
  // 넣어야 할 몫까지 합쳐 META_FRONT_MAX를 넘으면 그 줄을 포기한다 — 긴 설명이 짧은 스펙을 밀어내지 않게.
  const rank = new Map(meta.map((l, i) => [l, i]));
  const front = new Set<string>();
  const dropped = new Set<string>();
  let metaLen = 0;
  const pushedOut = (l: string, len: number) => !firstEnd.has(l) || (firstEnd.get(l) ?? 0) > max - len;
  for (;;) {
    const c = meta.find((l) => !front.has(l) && !dropped.has(l) && pushedOut(l, metaLen));
    if (c === undefined) break;
    const adding = [c];
    let len = metaLen + c.length + 1;
    for (let grew = true; grew; ) {
      grew = false;
      for (const l of meta) {
        if ((rank.get(l) ?? 0) >= (rank.get(c) ?? 0)) break;
        if (front.has(l) || dropped.has(l) || adding.includes(l) || !firstEnd.has(l) || !pushedOut(l, len))
          continue;
        adding.push(l);
        len += l.length + 1;
        grew = true;
      }
    }
    if (len > META_FRONT_MAX) dropped.add(c);
    else {
      for (const l of adding) front.add(l);
      metaLen = len;
    }
  }
  return [...meta.filter((l) => front.has(l)), body].filter(Boolean).join("\n").slice(0, max);
}
