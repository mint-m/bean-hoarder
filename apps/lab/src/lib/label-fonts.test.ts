// SVG에 심는 글꼴 — 실제로 쓰는 글꼴·굵기만, 같은 파일은 한 번만.
import {
  buildLabelSVG,
  DEFAULT_DESIGN,
  LABEL_FONT_MONO,
  LABEL_FONT_SANS,
  LABEL_FONT_SERIF,
} from "@bnhd/label";
import { expect, test } from "vitest";
import { fontFaceCss, labelFaces } from "./label-fonts";

const faces = labelFaces({
  sans400: "data:sans400",
  sans500: "data:sans500",
  sans600: "data:sans600",
  serif400: "data:serif400",
  serif500: "data:serif500",
  serif600: "data:serif600",
  mono400: "data:mono400",
  mono500: "data:mono500",
  mono600: "data:mono600",
});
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
      // 라벨의 모든 글자가 심은 규칙 중 하나로 덮인다 — 빠지면 시스템 글꼴로 찍힌다
      const rules = [...css.matchAll(/font-family:'([^']+)';font-weight:(\d+)(?: (\d+))?;/g)];
      const texts = [...svg.matchAll(/<text ([^>]*)>([^<]*)</g)];
      expect(texts.length).toBeGreaterThan(4);
      for (const [, attrs = "", body] of texts) {
        const family = /font-family="'([^']+)'/.exec(attrs)?.[1];
        const raw = /font-weight="([^"]+)"/.exec(attrs)?.[1] ?? "400";
        const weight = raw === "bold" ? 700 : Number(raw);
        const covered = rules.some(
          ([, f, lo, hi]) => f === family && weight >= Number(lo) && weight <= Number(hi ?? lo),
        );
        expect(covered, `${body}: ${family} ${weight}`).toBe(true);
      }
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
