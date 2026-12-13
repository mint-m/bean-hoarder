// 라벨 글꼴(IBM Plex Sans Condensed·Mono, OFL) 싣기 — 감열 인쇄 시인성 때문에 시스템 글꼴 대신 쓴다.
// 문서에 FontFace로 등록해 미리보기·폭 측정(refitTextToFonts)이 같은 글꼴을 보게 하고, 래스터화·SVG 내려받기에는
// 같은 글꼴을 @font-face CSS로 돌려준다(<img>로 그리는 SVG는 문서 글꼴을 못 봐서 SVG 안에 심어야 한다).
// 굵기는 감열에서 가늘게 빠지지 않게 한 단계 올려 매핑한다: 항목 라벨(300) → Medium, 보통(400) → SemiBold,
// 굵게(700) → Bold. 300을 쓰는 곳은 항목 라벨뿐이다(packages/label LABEL_WEIGHT).
// 글꼴 파일은 라벨 화면에 들어올 때 dynamic import로 불러온다(랩 초기 번들에 넣지 않는다).
import { LABEL_FONT_MONO, LABEL_FONT_SANS } from "@bnhd/label";

let loading: Promise<string> | null = null;

/** 글꼴을 등록하고 SVG에 심을 @font-face CSS를 돌려준다. 실패하면 빈 문자열(시스템 글꼴로 내려간다). */
export function loadLabelFonts(): Promise<string> {
  loading ??= (async () => {
    const files = await Promise.all([
      import(
        "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-500-normal.woff2?inline"
      ),
      import(
        "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-600-normal.woff2?inline"
      ),
      import(
        "@fontsource/ibm-plex-sans-condensed/files/ibm-plex-sans-condensed-latin-700-normal.woff2?inline"
      ),
      import("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-600-normal.woff2?inline"),
      import("@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-700-normal.woff2?inline"),
    ]);
    const [sansLabel, sans, sansBold, mono, monoBold] = files.map((m) => m.default);
    const faces: [string, string, string][] = [
      [LABEL_FONT_SANS, "300", sansLabel as string],
      [LABEL_FONT_SANS, "400", sans as string],
      [LABEL_FONT_SANS, "700", sansBold as string],
      [LABEL_FONT_MONO, "400", mono as string],
      [LABEL_FONT_MONO, "700", monoBold as string],
    ];
    await Promise.all(
      faces.map(async ([family, weight, url]) => {
        const face = new FontFace(family, `url(${url})`, { weight });
        await face.load();
        document.fonts.add(face);
      }),
    );
    return faces
      .map(
        ([family, weight, url]) =>
          `@font-face{font-family:'${family}';font-weight:${weight};src:url(${url}) format('woff2');}`,
      )
      .join("");
  })().catch(() => {
    loading = null; // 다음에 다시 시도
    return "";
  });
  return loading;
}
