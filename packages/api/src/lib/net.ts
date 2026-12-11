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
 * `<select>` 안에 있는 페이지가 있어 버리면 정작 필요한 값이 사라진다.
 */
const NOISE_BLOCKS = ["noscript", "template", "svg", "iframe", "canvas", "nav", "footer"];
/** 안의 글자를 마크업으로 읽지 않는 요소(HTML raw text) — `"<!--"` 같은 문자열을 품을 수 있어 주석보다 먼저 지운다. */
const RAW_TEXT_BLOCKS = ["script", "style"];

/*
 * 블록 제거는 정규식이 아니라 indexOf로 앞으로만 훑는다. `<(nav)\b[\s\S]*?<\/\1>` 같은 정규식은 닫는 태그가
 * 없는 시작 태그마다 문서 끝까지 다시 훑어(O(N²)), 2MB 외부 페이지 하나로 Workers CPU 한도를 넘길 수 있다.
 * 여기서는 닫는 태그(또는 `>`)가 더 없으면 그 뒤 시작 태그도 닫힐 수 없으므로 곧바로 멈춘다.
 */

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

/** `<tag …>…</tag>`를 통째로 공백 하나로. svg만 `<svg … />`를 닫힌 것으로 본다 — HTML 파서는 SVG·MathML(외래
 * 요소) 밖에서는 `/>`를 무시하므로 `<iframe />`은 열린 태그이고, 닫힐 때까지가 그려지지 않는 내용이다. */
function stripBlock(s: string, tag: string): string {
  const low = s.toLowerCase();
  const open = `<${tag}`;
  let out = "";
  let pos = 0;
  for (let i = low.indexOf(open, pos); i >= 0; i = low.indexOf(open, Math.max(pos, i + 1))) {
    if (!nameEnds(low, i + open.length)) continue;
    const gt = low.indexOf(">", i);
    if (gt < 0) break;
    let end: number;
    if (tag === "svg" && low[gt - 1] === "/") end = gt + 1;
    else {
      const close = findClose(low, tag, gt + 1);
      if (close < 0) break;
      const closeGt = low.indexOf(">", close);
      if (closeGt < 0) break;
      end = closeGt + 1;
    }
    out += `${s.slice(pos, i)} `;
    pos = end;
  }
  return out + s.slice(pos);
}

/** `<!-- … -->`를 공백 하나로 — 닫히지 않은 주석은 거기서 멈춘다(정규식의 O(N²)을 피해서). */
function stripComments(s: string): string {
  let out = "";
  let pos = 0;
  for (let i = s.indexOf("<!--"); i >= 0; i = s.indexOf("<!--", pos)) {
    const end = s.indexOf("-->", i + 4);
    if (end < 0) break;
    out += `${s.slice(pos, i)} `;
    pos = end + 3;
  }
  return out + s.slice(pos);
}

/** 잡음 제거 순서: raw text(script·style) → 주석 → 나머지 블록. */
function stripNoise(html: string): string {
  let s = html;
  for (const t of RAW_TEXT_BLOCKS) s = stripBlock(s, t);
  s = stripComments(s);
  for (const t of NOISE_BLOCKS) s = stripBlock(s, t);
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

/** 속성 값 — 앞이 공백이어야 이름으로 친다(`data-content`를 `content`로 읽지 않게). 따옴표 없는 값도 읽는다. */
function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

/** `<meta …>` 태그 — 따옴표 안의 `>`(`content="원두 > 에티오피아"`)에서 끊기지 않는다. 따옴표 안에서도 `<`는 받지
 * 않아 한 번 훑는 범위가 다음 `<`까지로 묶인다(닫히지 않은 태그가 반복돼도 O(N²)이 되지 않게). */
const META_TAG_RE = /<meta(?=[\s/>])(?:[^<>"']|"[^"<]*"|'[^'<]*')*>/gi;

/** `<meta property|name="key" content="…">`의 content — 속성 순서가 뒤바뀌어도, 같은 키의 앞 태그가 비어 있어도 읽는다. */
function metaContent(html: string, key: string): string {
  for (const [tag] of html.matchAll(META_TAG_RE)) {
    if ((attr(tag, "property") ?? attr(tag, "name"))?.toLowerCase() !== key) continue;
    const v = decodeEntities(attr(tag, "content") ?? "").trim();
    if (v) return v;
  }
  return "";
}

type LdNode = Record<string, unknown>;

/** JSON-LD 트리에서 @type이 Product인 노드를 모두 찾는다(@graph·배열·중첩 포함). */
function findProducts(node: unknown, out: LdNode[] = [], depth = 0): LdNode[] {
  if (depth > 6 || !node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const n of node) findProducts(n, out, depth + 1);
    return out;
  }
  const obj = node as LdNode;
  const type = obj["@type"];
  if (type === "Product" || (Array.isArray(type) && type.includes("Product"))) out.push(obj);
  for (const v of Object.values(obj)) if (v && typeof v === "object") findProducts(v, out, depth + 1);
  return out;
}

/** JSON-LD 값을 한 줄 글자로 — 문자열·숫자, 배열(`"value": ["Bourbon", "Caturra"]`)은 쉼표로 잇고,
 * 객체는 `name`, 없으면 `value`+`unitText`(QuantitativeValue 같은)를 읽는다. 깊이 제한은 외부 JSON이 정하는 값이라서. */
const ldText = (v: unknown, depth = 0): string => {
  if (depth > 4) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "string")
    return decodeEntities(v.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  if (Array.isArray(v))
    return v
      .map((x) => ldText(x, depth + 1))
      .filter(Boolean)
      .join(", ");
  if (v && typeof v === "object") {
    const o = v as LdNode;
    return ldText(o.name, depth + 1) || withUnit(o.value, o.unitText, depth + 1);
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
/** `type`이 JSON-LD인 `<script …>` 시작 태그 — `; charset=…`이 붙거나 따옴표가 없어도, `data-type`은 아니게. */
const LD_TYPE_RE = /\stype\s*=\s*["']?application\/ld\+json(?=[\s"';>]|$)/i;

/** JSON-LD `<script>`의 내용 — indexOf로 앞으로만 훑는다(stripBlock과 같은 이유). */
function ldJsonBlocks(html: string): string[] {
  const low = html.toLowerCase();
  const out: string[] = [];
  for (let i = low.indexOf("<script"); i >= 0; i = low.indexOf("<script", i + 1)) {
    if (!nameEnds(low, i + 7)) continue;
    const gt = low.indexOf(">", i);
    if (gt < 0) break;
    const close = findClose(low, "script", gt + 1);
    if (close < 0) break;
    if (LD_TYPE_RE.test(html.slice(i, gt))) out.push(html.slice(gt + 1, close));
    i = close;
  }
  return out;
}

export function pageMeta(html: string): string[] {
  // 주석 처리된 옛 JSON-LD·메타는 화면에도 없는 값이다
  const page = stripComments(html);
  const lines: string[] = [];
  for (const block of ldJsonBlocks(page)) {
    let data: unknown;
    try {
      data = JSON.parse(block);
    } catch (_e) {
      continue; // 깨진 JSON-LD는 흔하다 — 본문으로 충분하므로 조용히 건너뛴다
    }
    for (const p of findProducts(data)) {
      for (const v of [ldText(p.name), ldText(p.brand), ldText(p.description).slice(0, META_DESC_MAX)]) {
        if (v) lines.push(v);
      }
      // schema.org는 값 하나를 배열 없이 객체로 쓰는 것도 허용한다
      const raw = p.additionalProperty;
      const props = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
      for (const prop of props as LdNode[]) {
        const k = ldText(prop?.name);
        // 단위(unitText)를 붙여야 프롬프트의 ft→m·kg→g 환산과 규칙 파서가 숫자를 바로 읽는다
        const v = withUnit(prop?.value, prop?.unitText);
        if (k && v) lines.push(`${k}: ${v}`);
      }
    }
  }
  for (const key of ["og:title", "og:description", "description"]) {
    const v = metaContent(page, key).slice(0, META_DESC_MAX);
    if (v) lines.push(v);
  }
  return lines;
}

/**
 * /api/fetch가 돌려줄 텍스트 — 메타에만 있는 상품 정보를 앞에, 본문을 뒤에. 본문에 이미 있는 메타 줄은 빼고
 * 본문은 손대지 않는다: 본문 쪽을 지우면 `Roastery` / `FRITZ` 같은 라벨-값 블록이 갈라져 규칙 파서가 라벨
 * 다음 줄을 엉뚱한 값으로 읽는다.
 */
export function pageToText(html: string): string {
  const body = htmlToText(html);
  const inBody = new Set(body.split("\n"));
  const meta = dedupeLines(pageMeta(html).join("\n"))
    .split("\n")
    .filter((l) => l && !inBody.has(l));
  return [...new Set(meta), body].filter(Boolean).join("\n");
}
