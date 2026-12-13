// 라벨 도안 화면 — 선택 부가물.
//
// 라벨 레이아웃은 사람마다 원하는 바가 다르고 프린터 호환도 제각각이다. 그래서 서비스의 산출물은
// QR이고, 라벨 도안은 "원하는 사람만" 들어오는 별도 화면으로 둔다.
// 소분 용량(NET, 필수)과 소분일(PKGD, 기본값 오늘)은 DB가 아니라 이 인쇄 화면에서만 입력한다(#112) —
// 같은 원두(KEY)로 용량만 바꿔 여러 장 바로 출력할 수 있게. Niimbot 직접 인쇄가 주 버튼이고(#140)
// PNG/SVG 다운로드가 그 뒤, 세부 옵션은 children(DesignCard).
import { type LabelDesign, renderPngBlob, SIZE_SPECS, withEmbeddedFonts } from "@bnhd/label";
import { type ReactNode, useEffect } from "react";
import { designForSize } from "../lib/design";
import { download } from "../lib/format";
import { loadLabelFonts } from "../lib/label-fonts";
import { CHIP_LIMIT, packageDateChips, WEIGHT_OPTIONS } from "../lib/suggest";
import type { FormState } from "../types";
import { Field, SuggestChips } from "./FormBits";
import PrintButtons from "./PrintButtons";

interface Props {
  label: { svg: string; content: string };
  /** 라벨에 들어가는 값(buildLabelSVG의 row) — 인쇄는 이 값으로 기기 dpi에 맞춘 도안을 다시 굽는다 */
  row: Record<string, string>;
  logoDataUrl: string | null;
  design: LabelDesign;
  setDesign: (updater: (d: LabelDesign) => LabelDesign) => void;
  form: FormState;
  pruneSelections: (form: FormState) => void;
  currentKey: string;
  /** 라벨 출력 시점 소분 용량(g 단위 숫자) — 필수 입력, DB 미저장 */
  printWeight: string;
  setPrintWeight: (v: string) => void;
  /** 라벨 출력 시점 소분일(ISO yyyy-mm-dd) — 기본값 오늘, DB 미저장 */
  printPackDate: string;
  setPrintPackDate: (v: string) => void;
  onBack: () => void;
  /** 라벨 옵션(DesignCard) */
  children?: ReactNode;
}

export default function LabelPanel(p: Props) {
  const hasWeight = !!p.printWeight.trim();
  // 미리보기가 인쇄와 같은 글꼴로 보이게 — 실리면 브라우저가 알아서 다시 그린다.
  useEffect(() => {
    void loadLabelFonts();
  }, []);
  const svgWithFonts = async () => withEmbeddedFonts(p.label.svg, await loadLabelFonts());

  function selectSize(key: string) {
    p.setDesign((d) => designForSize(d, key));
    p.pruneSelections(p.form); // 사이즈가 바뀌면 기본 표시 항목이 달라진다 — 값 없는 선택 정리
  }

  return (
    <div className="card label-stage">
      <div className="stage-head">
        <button type="button" className="stage-back" onClick={p.onBack}>
          ← QR로
        </button>
      </div>

      <h2>
        라벨 도안 <span className="h2-aux">선택 — 쓰던 양식이 있으면 QR만 써도 됩니다</span>
      </h2>

      <div className="toggles">
        {Object.entries(SIZE_SPECS).map(([key, S]) => (
          <label key={key}>
            <input
              type="radio"
              name="lbl-size-quick"
              value={key}
              checked={p.design.size === key}
              onChange={() => selectSize(key)}
            />{" "}
            {S.label}
          </label>
        ))}
      </div>

      <div className="label-split">
        <Field label="소분 용량" required invalid={!hasWeight} aux="라벨에만 인쇄 (DB 미저장)">
          <span className="unit-wrap">
            <input
              type="text"
              inputMode="decimal"
              placeholder="20"
              value={p.printWeight}
              onChange={(e) => p.setPrintWeight(e.target.value)}
            />
            <span className="unit">g</span>
          </span>
        </Field>
        <SuggestChips
          ariaLabel="소분 용량 추천"
          limit={CHIP_LIMIT}
          options={WEIGHT_OPTIONS}
          value={p.printWeight}
          onPick={p.setPrintWeight}
        />

        <Field label="소분일 (PKGD)" aux="기본 오늘 — 비우면 라벨에서 생략">
          <input type="date" value={p.printPackDate} onChange={(e) => p.setPrintPackDate(e.target.value)} />
        </Field>
        <SuggestChips
          ariaLabel="소분일 추천"
          options={[...packageDateChips(), { label: "생략", value: "" }]}
          value={p.printPackDate}
          onPick={p.setPrintPackDate}
        />
      </div>

      <div className="preview-wrap">
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 라벨 SVG는 우리 렌더러(@bnhd/label)가 escape를 책임지는 신뢰 출력 */}
        <div dangerouslySetInnerHTML={{ __html: p.label.svg }} />
      </div>

      {!hasWeight && <p className="hint label-net-need">라벨을 출력하려면 소분 용량(g)을 입력하세요.</p>}

      <PrintButtons row={p.row} design={p.design} logoDataUrl={p.logoDataUrl} blocked={!hasWeight} />

      <div className="btnrow">
        <button
          type="button"
          disabled={!hasWeight}
          onClick={async () =>
            download(`${p.currentKey}_${p.design.size}.png`, await renderPngBlob(await svgWithFonts(), 203))
          }
        >
          PNG 내려받기
        </button>
        <button
          type="button"
          disabled={!hasWeight}
          onClick={async () =>
            download(
              `${p.currentKey}_${p.design.size}_고해상도.png`,
              await renderPngBlob(await svgWithFonts(), 320),
            )
          }
        >
          PNG (고해상도)
        </button>
        <button
          type="button"
          disabled={!hasWeight}
          onClick={async () =>
            download(
              `${p.currentKey}_${p.design.size}.svg`,
              new Blob([await svgWithFonts()], { type: "image/svg+xml" }),
            )
          }
        >
          SVG
        </button>
      </div>

      {p.children}
    </div>
  );
}
