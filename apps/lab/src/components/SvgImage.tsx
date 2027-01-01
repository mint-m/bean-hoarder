// 라벨·QR 미리보기 — SVG를 페이지에 그대로 넣지 않고 <img>로 그린다. 인라인 SVG는 다크 모드 확장 프로그램이
// 잉크와 바탕 색까지 바꿔, 라벨이 통째로 하얗게 보인 적이 있다(iPhone Safari). 이미지 안쪽은 건드리지 못한다.
import { withEmbeddedFonts } from "@bnhd/label";
import { useEffect, useMemo, useState } from "react";
import { labelFontCss } from "../lib/label-fonts";

interface Props {
  svg: string;
  /** 무엇의 그림인지 — 뒤에 그림 속 글자를 이어 붙여 화면 낭독기로도 라벨 내용을 읽을 수 있게 한다 */
  label: string;
}

export function SvgImage({ svg, label }: Props) {
  // <img> 속 SVG는 문서 글꼴을 못 본다 — 글꼴을 받으면 심어서 다시 그린다. 받기 전에는 시스템 글꼴로 보인다.
  const [fontCss, setFontCss] = useState("");
  useEffect(() => {
    let alive = true;
    void labelFontCss(svg).then((css) => alive && setFontCss(css));
    return () => {
      alive = false;
    };
  }, [svg]);
  const alt = useMemo(() => {
    const texts = new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll("text");
    return [label, ...Array.from(texts, (t) => t.textContent)].join(" · ");
  }, [svg, label]);
  const src = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withEmbeddedFonts(svg, fontCss))}`,
    [svg, fontCss],
  );
  return <img src={src} alt={alt} />;
}
