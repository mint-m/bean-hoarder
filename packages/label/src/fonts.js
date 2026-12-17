// 라벨 글꼴 — 글꼴 이름과 대체 순서, SVG에 글꼴 심기, 실제 글꼴 폭으로 글자 다시 맞추기.

// 라벨 글꼴 — 감열 인쇄 시인성을 위해 오픈 글꼴(IBM Plex Sans Condensed·Mono, OFL)을 쓴다.
// 이 모듈은 글꼴 파일을 모른다: 랩이 같은 이름으로 FontFace를 등록하고(미리보기·폭 측정), 래스터화·내려받기
// 직전에 withEmbeddedFonts로 SVG에 심는다(<img>로 그리는 SVG는 문서 글꼴을 못 본다).
// 글꼴이 없으면(테스트·다른 환경) 뒤의 시스템 글꼴로 내려간다. 예전 Consolas→Courier New 대체는 Mac에서
// 가는 세리프가 돼 실기기 인쇄에서 KEY가 읽히지 않았다.
export const LABEL_FONT_SANS = "BNHD Label Sans";
export const LABEL_FONT_SERIF = "BNHD Label Serif";
export const LABEL_FONT_MONO = "BNHD Label Mono";
export const SANS = `'${LABEL_FONT_SANS}', 'Arial Narrow', Arial, Helvetica, sans-serif`;
export const SERIF = `'${LABEL_FONT_SERIF}', Georgia, 'Times New Roman', serif`;
export const MONO = `'${LABEL_FONT_MONO}', Menlo, Consolas, monospace`;

/**
 * SVG에 @font-face CSS를 심는다 — <img>·파일로 열 때도 같은 글꼴로 그려지게.
 * @param {string} svg buildLabelSVG 결과
 * @param {string} fontCss data: URL을 담은 @font-face 규칙들. 비어 있으면 원본 그대로
 */
export function withEmbeddedFonts(svg, fontCss) {
  if (!fontCss) return svg;
  return svg.replace(/(<svg [^>]*>)/, `$1\n<style>${fontCss}</style>`);
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/**
 * 글자 폭을 **실제 글꼴로 재서** 다시 맞춘 SVG를 돌려준다 (#140 실기기에서 드러남).
 *
 * buildLabelSVG는 DOM 없이 돌아야 해서 폭을 글자 수 × 추정 계수로 잡고 textLength로 강제한다.
 * 그 추정은 Arial 기준이라, Arial이 없는 기기(안드로이드 등)에서는 대체 글꼴이 더 넓으면
 * spacingAndGlyphs가 글자를 가로로 눌러 찌그러뜨린다. 여기서는 강제 폭을 없애고:
 *  - 실제 폭이 예산 안이면 그대로 둔다(늘이지 않는다),
 *  - 넘치면 글자 크기를 비율 그대로 줄여 예산에 맞춘다(가로세로 비 유지).
 * 배치 예산(textLength)은 그대로 지키므로 레이아웃은 깨지지 않는다.
 *
 * @param {string} svg buildLabelSVG 결과
 * @param {(text: string, font: string) => number} measure CSS font 문자열(크기 100px)로 그린 폭(px) —
 *   브라우저에서는 canvas measureText. 주입받는 이유는 이 모듈을 Node 테스트에서도 돌리기 위해서다.
 */
export function refitTextToFonts(svg, measure) {
  return svg.replace(/<text ([^>]*)>([^<]*)<\/text>/g, (whole, attrs, body) => {
    const num = (name) => {
      const m = new RegExp(` ${name}="([^"]*)"`).exec(` ${attrs}`); // 앞 공백 필수 — x="…"가 dx="…"에 걸리지 않게
      return m ? m[1] : null;
    };
    const L = parseFloat(num("textLength") ?? "");
    const size = parseFloat(num("font-size") ?? "");
    if (!(L > 0) || !(size > 0)) return whole;
    const text = unescapeXml(body);
    const family = unescapeXml(num("font-family") || "") || "sans-serif";
    const font = `${num("font-style") || "normal"} ${num("font-weight") || "normal"} 100px ${family}`;
    const glyphs = (measure(text, font) / 100) * size; // 글리프 폭(user unit)
    if (!(glyphs > 0)) return whole; // 잴 수 없으면 기존 강제 폭을 유지한다
    const spacing = parseFloat(num("letter-spacing") ?? "0") || 0;
    const n = [...text].length;
    const natural = glyphs + spacing * n;
    let next = attrs.replace(/ textLength="[^"]*"/, "").replace(/ lengthAdjust="[^"]*"/, "");
    if (natural > L) {
      // 글자 크기와 자간을 같은 비율로 줄인다 — 자간만 남기고 크기만 줄이면 자간이 폭을 다 먹을 때 크기가 0이 된다.
      const scale = L / natural;
      next = next.replace(/font-size="[^"]*"/, `font-size="${(size * scale).toFixed(3)}"`);
      if (spacing)
        next = next.replace(/letter-spacing="[^"]*"/, `letter-spacing="${(spacing * scale).toFixed(3)}"`);
    }
    return `<text ${next}>${body}</text>`;
  });
}
