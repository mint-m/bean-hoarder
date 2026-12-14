// 라벨 글꼴(IBM Plex Sans Condensed·Serif·Mono, 모두 SIL OFL 1.1) 싣기 — 감열 인쇄 시인성 때문에 시스템 글꼴 대신 쓴다.
// 문서에 FontFace로 등록해 미리보기·폭 측정(refitTextToFonts)이 같은 글꼴을 보게 하고, 래스터화·SVG 내려받기에는
// 같은 글꼴을 @font-face CSS로 돌려준다(<img>로 그리는 SVG는 문서 글꼴을 못 봐서 SVG 안에 심어야 한다).
//
// 감열 1비트 변환(MONO_THRESHOLD = 200)은 안티앨리어싱 가장자리를 검게 칠해 획을 한 단계 두껍게 만든다.
// 예전에 400→600(SemiBold), 700→700(Bold)으로 올려 매핑했더니 실기기 출력에서 획이 뭉개지고 구멍(e·a·o·8)이 막혔다.
// 본문(400)은 실제 Regular(400), 중간(500)은 Medium(500), 강조(600·700)는 SemiBold(600)로 상한을 둬
// 작은 글자도 안 끊기면서 굵은 글자가 번지지 않게 맞춘다(300은 basic의 아주 작은 항목 라벨 전용 → Medium 500).
// 글꼴 파일은 라벨 화면에 들어올 때 dynamic import로 불러온다(랩 초기 번들에 넣지 않는다).
import { LABEL_FONT_MONO, LABEL_FONT_SANS, LABEL_FONT_SERIF } from "@bnhd/label";

let loading: Promise<string> | null = null;

/** 글꼴을 등록하고 SVG에 심을 @font-face CSS를 돌려준다. 실패하면 빈 문자열(시스템 글꼴로 내려간다). */
export function loadLabelFonts(): Promise<string> {
  loading ??= (async () => {
    const files = await Promise.all([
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
    const [sans400, sans500, sans600, serif400, serif500, serif600, mono400, mono500, mono600] = files.map(
      (m) => m.default,
    );
    const faces: [string, string, string][] = [
      [LABEL_FONT_SANS, "300", sans500 as string],
      [LABEL_FONT_SANS, "400", sans400 as string],
      [LABEL_FONT_SANS, "500", sans500 as string],
      [LABEL_FONT_SANS, "600", sans600 as string],
      [LABEL_FONT_SANS, "700", sans600 as string],
      [LABEL_FONT_SERIF, "300", serif400 as string],
      [LABEL_FONT_SERIF, "400", serif400 as string],
      [LABEL_FONT_SERIF, "500", serif500 as string],
      [LABEL_FONT_SERIF, "600", serif600 as string],
      [LABEL_FONT_SERIF, "700", serif600 as string],
      [LABEL_FONT_MONO, "400", mono400 as string],
      [LABEL_FONT_MONO, "500", mono500 as string],
      [LABEL_FONT_MONO, "600", mono600 as string],
      [LABEL_FONT_MONO, "700", mono600 as string],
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
