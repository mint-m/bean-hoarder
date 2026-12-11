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
const NOISE_BLOCKS = ["script", "style", "noscript", "template", "svg", "iframe", "canvas", "nav", "footer"];
const NOISE_RE = new RegExp(`<(${NOISE_BLOCKS.join("|")})\\b[\\s\\S]*?<\\/\\1\\s*>`, "gi");
/** `<svg … />` — SVG는 HTML에서 자기 닫힘이 실제로 닫힘이다(다른 잡음 블록은 `/>`를 무시하고 열린다).
 * 먼저 지우지 않으면 NOISE_RE가 다음 `</svg>`까지 상품 본문을 통째로 삼킨다. */
const SELF_CLOSING_SVG_RE = /<svg\b[^>]*\/>/gi;

export function htmlToText(html: string): string {
  const s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(SELF_CLOSING_SVG_RE, " ")
    .replace(NOISE_RE, " ")
    // 표/정의목록의 키-값 셀을 "라벨: 값" 줄로 변환해 autofill 파서가 읽을 수 있게 한다
    .replace(/<\/(th|dt|td)>/gi, ": ")
    .replace(/<\/(tr|p|div|li|h[1-6]|dd|section|article|header|footer)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return dedupeLines(decodeEntities(s));
}

/** 줄 단위 정리 — 공백을 접고, 빈 줄과 **이미 나온 줄**을 버린다(반복되는 카드·메뉴·옵션 문구). */
function dedupeLines(s: string): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of s.split("\n")) {
    const l = raw
      .replace(/[ \t]+/g, " ")
      .trim()
      .replace(/[:：]$/, "");
    if (!l || seen.has(l)) continue;
    seen.add(l);
    out.push(l);
  }
  return out.join("\n");
}

const META_DESC_MAX = 2000;

/** `<meta property|name="key" content="…">`의 content — 속성 순서가 뒤바뀐 경우도 읽는다. */
function metaContent(html: string, key: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:property|name)\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (name?.toLowerCase() !== key) continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return decodeEntities(content?.[1] ?? content?.[2] ?? "").trim();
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

/** 문자열·숫자(`additionalProperty`의 `"value": 1900` 같은)·`{name}` 객체를 한 줄 글자로. */
const ldText = (v: unknown): string =>
  typeof v === "number" && Number.isFinite(v)
    ? String(v)
    : typeof v === "string"
      ? decodeEntities(v.replace(/<[^>]+>/g, " "))
          .replace(/\s+/g, " ")
          .trim()
      : v && typeof v === "object" && typeof (v as LdNode).name === "string"
        ? ldText((v as LdNode).name)
        : "";

/**
 * 페이지 메타의 상품 정보 — JSON-LD Product(이름·브랜드·설명·추가 속성)와 og:title·og:description.
 * 사이트가 기계용으로 정리해 둔 값이라 짧고 정확하다. 본문(htmlToText)은 `<script>`·`<meta>`를 버리므로
 * 따로 뽑지 않으면 사라진다. 본문 앞에 붙어 2만 자 상한에 잘리지 않는다.
 */
export function pageMeta(html: string): string[] {
  const lines: string[] = [];
  for (const m of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let data: unknown;
    try {
      data = JSON.parse(m[1] ?? "");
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
        const v = ldText(prop?.value);
        if (k && v) lines.push(`${k}: ${v}`);
      }
    }
  }
  for (const key of ["og:title", "og:description", "description"]) {
    const v = metaContent(html, key).slice(0, META_DESC_MAX);
    if (v) lines.push(v);
  }
  return lines;
}

/** /api/fetch가 돌려줄 텍스트 — 메타의 상품 정보를 앞에, 본문을 뒤에. 겹치는 줄은 한 번만 남는다. */
export function pageToText(html: string): string {
  return dedupeLines([...pageMeta(html), htmlToText(html)].join("\n"));
}
