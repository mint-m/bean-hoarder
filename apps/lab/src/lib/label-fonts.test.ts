// SVG에 심는 글꼴 — 실제로 쓰는 글꼴·굵기만, 같은 파일은 한 번만.
import {
  buildLabelSVG,
  DEFAULT_DESIGN,
  LABEL_FONT_MONO,
  LABEL_FONT_SANS,
  LABEL_FONT_SERIF,
} from "@bnhd/label";
import { expect, test } from "vitest";
import { fontFaceCss, type LabelFace } from "./label-fonts";

const faces: LabelFace[] = [
  { family: LABEL_FONT_SANS, weights: [300], url: "data:sans500" },
  { family: LABEL_FONT_SANS, weights: [400], url: "data:sans400" },
  { family: LABEL_FONT_SANS, weights: [500], url: "data:sans500" },
  { family: LABEL_FONT_SANS, weights: [600, 700], url: "data:sans600" },
  { family: LABEL_FONT_SERIF, weights: [300, 400], url: "data:serif400" },
  { family: LABEL_FONT_SERIF, weights: [500], url: "data:serif500" },
  { family: LABEL_FONT_SERIF, weights: [600, 700], url: "data:serif600" },
  { family: LABEL_FONT_MONO, weights: [400], url: "data:mono400" },
];
const ROW = {
  KEY: "TEST26-001",
  ROASTERY: "E2E",
  ORIGIN: "ETHIOPIA",
  REGION: "Yirgacheffe",
  PROCESS: "Washed",
  VARIETY: "Heirloom",
  ROAST_DATE: "26.06.28",
  NET_WEIGHT: "20g",
  TASTING_NOTE: "Jasmine, Peach",
};

for (const style of ["band", "basic"] as const) {
  for (const font of ["sans", "serif"] as const) {
    test(`${style}·${font}: 쓰는 글꼴만, 파일 중복 없이 심는다`, () => {
      const { svg } = buildLabelSVG(ROW, { ...DEFAULT_DESIGN, style, font });
      const css = fontFaceCss(faces, svg);
      const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]);
      expect(urls.length).toBeGreaterThan(1);
      expect(new Set(urls).size).toBe(urls.length);
      expect(css.includes(font === "sans" ? LABEL_FONT_SERIF : LABEL_FONT_SANS)).toBe(false);
    });
  }
}

test("bold는 600·700을 함께 맡는 규칙 하나로 심는다", () => {
  const css = fontFaceCss(
    faces,
    `<text font-family="'${LABEL_FONT_SANS}', Arial" font-weight="bold">A</text>`,
  );
  expect(css).toBe(
    `@font-face{font-family:'${LABEL_FONT_SANS}';font-weight:600 700;src:url(data:sans600) format('woff2');}`,
  );
});
