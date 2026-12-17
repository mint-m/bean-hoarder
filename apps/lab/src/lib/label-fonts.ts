// 라벨 글꼴(IBM Plex Sans Condensed·Serif·Mono, 모두 SIL OFL 1.1) 싣기 — 감열 인쇄 시인성 때문에 시스템 글꼴 대신 쓴다.
// 문서에 FontFace로 등록해 미리보기·폭 측정(refitTextToFonts)이 같은 글꼴을 보게 하고, 래스터화·SVG 내려받기에는
// 그 SVG가 실제로 쓰는 글꼴·굵기만 @font-face CSS로 돌려준다(<img>로 그리는 SVG는 문서 글꼴을 못 봐서 심어야 한다).
//
// 감열 1비트 변환(MONO_THRESHOLD = 200)은 안티앨리어싱 가장자리를 검게 칠해 획을 한 단계 두껍게 만든다.
// 예전에 400→600(SemiBold), 700→700(Bold)으로 올려 매핑했더니 실기기 출력에서 획이 뭉개지고 구멍(e·a·o·8)이 막혔다.
// 본문(400)은 실제 Regular(400), 중간(500)은 Medium(500), 강조(600·700)는 SemiBold(600)로 상한을 둬
// 작은 글자도 안 끊기면서 굵은 글자가 번지지 않게 맞춘다(300은 basic의 아주 작은 항목 라벨 전용 → Medium 500).
// 글꼴 파일은 인쇄 화면에 들어올 때 dynamic import로 불러온다(랩 초기 번들에 넣지 않는다).
import { LABEL_FONT_MONO, LABEL_FONT_SANS, LABEL_FONT_SERIF } from "@bnhd/label";

export interface LabelFace {
  family: string;
  /** 이 파일이 맡는 굵기(오름차순) — 이어진 굵기는 한 규칙으로 묶어 같은 파일을 두 번 심지 않는다 */
  weights: number[];
  url: string;
}

const weightRange = (weights: number[]) => [...new Set([weights[0], weights.at(-1)])].join(" ");

/** svg의 글자가 실제로 쓰는 글꼴·굵기에 해당하는 규칙만 만든다 — 안 쓰는 글꼴까지 심으면 파일이 수백 KB 커진다. */
export function fontFaceCss(faces: LabelFace[], svg: string): string {
  const used = new Set<string>();
  for (const [, attrs = ""] of svg.matchAll(/<text ([^>]*)>/g)) {
    const family = /font-family="'([^']+)'/.exec(attrs)?.[1];
    const weight = /font-weight="([^"]+)"/.exec(attrs)?.[1] ?? "400";
    used.add(`${family}|${weight === "bold" ? 700 : weight === "normal" ? 400 : weight}`);
  }
  return faces
    .filter((f) => f.weights.some((w) => used.has(`${f.family}|${w}`)))
    .map(
      (f) =>
        `@font-face{font-family:'${f.family}';font-weight:${weightRange(f.weights)};src:url(${f.url}) format('woff2');}`,
    )
    .join("");
}

/** 글꼴을 싣고 이 svg에 심을 @font-face CSS를 돌려준다. 싣지 못하면 빈 문자열(시스템 글꼴로 내려간다). */
export async function labelFontCss(svg: string): Promise<string> {
  return fontFaceCss(await loadLabelFonts(), svg);
}

type FontFile = `${"sans" | "serif" | "mono"}${400 | 500 | 600}`;

/** 글꼴 파일 URL을 글꼴·굵기에 매핑한다. 파일이 하나라도 빠지면 컴파일에서 걸리게 이름으로 받는다. */
export function labelFaces(files: Record<FontFile, string>): LabelFace[] {
  const { sans400, sans500, sans600, serif400, serif500, serif600, mono400, mono500, mono600 } = files;
  const face = (family: string, weights: number[], url: string): LabelFace => ({ family, weights, url });
  return [
    face(LABEL_FONT_SANS, [300], sans500),
    face(LABEL_FONT_SANS, [400], sans400),
    face(LABEL_FONT_SANS, [500], sans500),
    face(LABEL_FONT_SANS, [600, 700], sans600),
    face(LABEL_FONT_SERIF, [300, 400], serif400),
    face(LABEL_FONT_SERIF, [500], serif500),
    face(LABEL_FONT_SERIF, [600, 700], serif600),
    face(LABEL_FONT_MONO, [400], mono400),
    face(LABEL_FONT_MONO, [500], mono500),
    face(LABEL_FONT_MONO, [600, 700], mono600),
  ];
}

let loading: Promise<LabelFace[]> | null = null;

/** 글꼴을 문서에 등록한다(한 번만). 실패하면 빈 목록 — 다음에 다시 시도한다. */
export function loadLabelFonts(): Promise<LabelFace[]> {
  loading ??= (async () => {
    const [sans400, sans500, sans600, serif400, serif500, serif600, mono400, mono500, mono600] =
      await Promise.all([
        import(
          "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-400-normal.woff2?inline"
        ),
        import(
          "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-500-normal.woff2?inline"
        ),
        import(
          "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-600-normal.woff2?inline"
        ),
        import("@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-400-normal.woff2?inline"),
        import("@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-500-normal.woff2?inline"),
        import("@fontsource/ibm-plex-serif/files/ibm-plex-serif-latin-600-normal.woff2?inline"),
        import("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2?inline"),
        import("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2?inline"),
        import("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2?inline"),
      ]);
    const faces = labelFaces({
      sans400: sans400.default,
      sans500: sans500.default,
      sans600: sans600.default,
      serif400: serif400.default,
      serif500: serif500.default,
      serif600: serif600.default,
      mono400: mono400.default,
      mono500: mono500.default,
      mono600: mono600.default,
    });
    await Promise.all(
      faces.map(async (f) => {
        const ff = new FontFace(f.family, `url(${f.url})`, { weight: weightRange(f.weights) });
        await ff.load();
        document.fonts.add(ff);
      }),
    );
    return faces;
  })().catch(() => {
    loading = null; // 다음에 다시 시도
    return [];
  });
  return loading;
}
