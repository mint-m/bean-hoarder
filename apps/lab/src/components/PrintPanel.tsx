// 인쇄 화면 — 등록의 종착점이자 재인쇄(덱 카드 메뉴 → /lab/?print=KEY)의 도착지. 인쇄는 여기 한 곳에서만 한다.
//
// 미리보기가 곧 인쇄될 라벨이라, 지금 어떤 설정으로 찍히는지 늘 보인다. 글꼴·크기·표시 항목은 매번 만지는 게
// 아니라서 "라벨 도안 바꾸기" 뒤에 접어 두고, QR만 필요한 사람의 길(QrExport)은 그 아래에 접어 둔다.
// 소분 용량(NET, 필수)과 소분일(PACKED, 기본값 오늘)은 DB가 아니라 이 화면에서만 입력한다(#112) —
// 같은 원두(KEY)로 용량만 바꿔 여러 장 바로 출력할 수 있게. Niimbot 직접 인쇄가 주 버튼이고(#140)
// PNG/SVG 다운로드가 그 뒤다.
import {
  LABEL_FONTS,
  type LabelDesign,
  type LabelFont,
  renderPngBlob,
  SIZE_SPECS,
  withEmbeddedFonts,
} from "@bnhd/label";
import { type ReactNode, useEffect, useState } from "react";
import { designForSize, parseSizeGroup, resolveSizeForGroup, SIZE_OPTION_GROUPS } from "../lib/design";
import { copyText, download } from "../lib/format";
import { labelFontCss, loadLabelFonts } from "../lib/label-fonts";
import { printSupport } from "../lib/niimbot";
import { packageDateChips, WEIGHT_OPTIONS } from "../lib/suggest";
import type { FormState, StatusLine } from "../types";
import { CopyButton, Field, SuggestChips } from "./FormBits";
import PrintButtons from "./PrintButtons";
import PrintQueue, { type QueueItem } from "./PrintQueue";

interface Props {
  label: { svg: string; content: string };
  /** 라벨에 들어가는 값(buildLabelSVG의 row) — 인쇄는 이 값으로 기기 dpi에 맞춘 도안을 다시 굽는다 */
  row: Record<string, string>;
  logoDataUrl: string | null;
  design: LabelDesign;
  setDesign: (updater: (d: LabelDesign) => LabelDesign) => void;
  form: FormState;
  pruneSelections: (form: FormState) => void;
  confirmedKey: string;
  site: string;
  /** 등록·수정 저장 결과 — 저장하자마자 이 화면으로 넘어오므로 여기서 말한다 */
  status: StatusLine;
  /** 라벨 출력 시점 소분 용량(g 단위 숫자) — 필수 입력, DB 미저장 */
  printWeight: string;
  setPrintWeight: (v: string) => void;
  /** 라벨 출력 시점 소분일(ISO yyyy-mm-dd) — 기본값 오늘, DB 미저장 */
  printPackDate: string;
  setPrintPackDate: (v: string) => void;
  onBack: () => void;
  onNew: () => void;
  /** 복원한 값을 다시 읽는 중 — 미리보기가 복원 전 값이라 인쇄·내려받기를 잠시 막는다 */
  syncing?: boolean;
  /** 덱에서 여러 장 골라 온 원두들(#202) — 한 장이면 비어 있다 */
  queue: QueueItem[];
  /** 연속 인쇄의 다음 원두 — 마지막이면 null */
  nextKey: string | null;
  onPick: (key: string) => void;
  /** Niimbot으로 한 장을 다 찍었다 — 그사이 다른 원두로 넘어갔어도 찍은 원두의 KEY */
  onPrinted: (key: string) => void;
  /** 표시 정보 등 도안 세부 옵션(DesignCard) — "라벨 도안 바꾸기" 안에 놓인다 */
  children?: ReactNode;
  /** QR만 내보내기(QrExport) */
  qrExport: ReactNode;
}

export default function PrintPanel(p: Props) {
  const detailUrl = `${p.site}/${p.confirmedKey}`;
  const hasWeight = !!p.printWeight.trim();
  const blocked = !hasWeight || !!p.syncing;
  // 프린터에 연결할 수 없는 브라우저(iPhone·Safari)에서는 PNG가 인쇄로 가는 유일한 길이라 주 버튼이 된다(#202)
  const [canConnect] = useState(() => {
    const s = printSupport();
    return s.usb || s.bluetooth;
  });
  const next = p.queue.find((q) => q.key === p.nextKey);
  // 미리보기가 인쇄와 같은 글꼴로 보이게 — 실리면 브라우저가 알아서 다시 그린다.
  useEffect(() => {
    void loadLabelFonts();
  }, []);
  const svgWithFonts = async () => withEmbeddedFonts(p.label.svg, await labelFontCss(p.label.svg));

  function selectSize(key: string) {
    p.setDesign((d) => designForSize(d, key));
    p.pruneSelections(p.form); // 사이즈가 바뀌면 기본 표시 항목이 달라진다 — 값 없는 선택 정리
  }

  const { group: sizeGroup, orientation } = parseSizeGroup(p.design.size);
  const currentSpec = SIZE_SPECS[p.design.size];
  const previewMaxW = currentSpec ? Math.min(420, Math.round(460 * (currentSpec.W / currentSpec.H))) : 420;
  const landscapeSpec = sizeGroup.landscape ? SIZE_SPECS[sizeGroup.landscape] : null;
  const portraitSpec = sizeGroup.portrait ? SIZE_SPECS[sizeGroup.portrait] : null;

  // 접힌 채로도 지금 어떤 도안으로 찍히는지 말한다
  const designSummary = [
    currentSpec ? `${currentSpec.W}×${currentSpec.H}` : p.design.size,
    LABEL_FONTS[p.design.font as LabelFont]?.label,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="card print-stage">
      <div className="stage-head">
        <button type="button" className="stage-back" onClick={p.onBack}>
          ← 입력으로
        </button>
        {/* 재인쇄는 덱에서 시작하니 끝나면 덱으로 돌아가는 길도 둔다(#202) */}
        <a className="stage-back" href="/deck">
          덱으로 →
        </a>
      </div>

      <h2>
        라벨 인쇄 <span className="h2-aux">확정 KEY {p.confirmedKey}</span>
      </h2>
      {/* 라이브 리전은 늘 둔다 — 메시지와 함께 새로 끼우면 화면 낭독기가 첫 알림을 놓친다(빈 줄은 CSS가 접는다) */}
      <div role="status" className={`status-line ${p.status.cls}`}>
        {p.status.msg}
      </div>

      {p.queue.length > 1 && (
        <PrintQueue items={p.queue} current={p.confirmedKey} disabled={!!p.syncing} onPick={p.onPick} />
      )}

      <div className="label-split">
        <div className="label-split-col">
          <Field label="소분 용량" required invalid={!hasWeight}>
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
            ordered
            options={WEIGHT_OPTIONS}
            value={p.printWeight}
            onPick={p.setPrintWeight}
          />
        </div>

        <div className="label-split-col">
          <Field label="소분일">
            <input type="date" value={p.printPackDate} onChange={(e) => p.setPrintPackDate(e.target.value)} />
          </Field>
          <SuggestChips
            ariaLabel="소분일 추천"
            ordered
            options={[...packageDateChips(), { label: "생략", value: "" }]}
            value={p.printPackDate}
            onPick={p.setPrintPackDate}
          />
        </div>
      </div>

      <div className="preview-wrap">
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: 라벨 SVG는 우리 렌더러(@bnhd/label)가 escape를 책임지는 신뢰 출력 */}
        <div style={{ maxWidth: previewMaxW }} dangerouslySetInnerHTML={{ __html: p.label.svg }} />
      </div>

      {!hasWeight && <p className="hint label-net-need">라벨을 출력하려면 소분 용량(g)을 입력하세요.</p>}

      {p.syncing && <p className="hint">복원한 값을 확인하는 중입니다 — 확인되면 인쇄할 수 있습니다.</p>}

      <PrintButtons
        row={p.row}
        design={p.design}
        logoDataUrl={p.logoDataUrl}
        blocked={blocked}
        onPrinted={p.onPrinted}
      />

      <div className="btnrow">
        <button
          type="button"
          className={canConnect ? undefined : "primary"}
          disabled={blocked}
          onClick={async () =>
            download(`${p.confirmedKey}_${p.design.size}.png`, await renderPngBlob(await svgWithFonts(), 203))
          }
        >
          PNG 내려받기
        </button>
        <button
          type="button"
          disabled={blocked}
          onClick={async () =>
            download(
              `${p.confirmedKey}_${p.design.size}_고해상도.png`,
              await renderPngBlob(await svgWithFonts(), 320),
            )
          }
        >
          PNG (고해상도)
        </button>
        <button
          type="button"
          disabled={blocked}
          onClick={async () =>
            download(
              `${p.confirmedKey}_${p.design.size}.svg`,
              new Blob([await svgWithFonts()], { type: "image/svg+xml" }),
            )
          }
        >
          SVG
        </button>
      </div>

      {next && (
        <div className="btnrow">
          <button
            type="button"
            className="queue-next"
            disabled={!!p.syncing}
            onClick={() => p.onPick(next.key)}
          >
            다음 원두 — {next.title} →
          </button>
        </div>
      )}

      {/* 주소 자체가 도착지로 가는 링크다 — 스캔하면 무엇이 뜨는지 여기서 바로 열어 본다 */}
      <div className="qr-field print-dest">
        <span className="qr-label">QR을 스캔하면 열리는 주소</span>
        <a className="qr-url" href={`/${p.confirmedKey}`} target="_blank" rel="noopener">
          {detailUrl}
        </a>
        <CopyButton label="URL 복사" onCopy={() => copyText(detailUrl)} />
        <a className="qr-open" href={`/${p.confirmedKey}`} target="_blank" rel="noopener">
          카드 보기 ↗
        </a>
      </div>

      <details className="card acc">
        <summary>
          라벨 도안 바꾸기 <span className="h2-aux">{designSummary}</span>
        </summary>
        <div className="label-controls">
          <div className="label-control-row">
            <span className="label-control-key">글꼴</span>
            <div className="toggles">
              {(Object.entries(LABEL_FONTS) as [LabelFont, { label: string }][]).map(([key, F]) => (
                <label key={key}>
                  <input
                    type="radio"
                    name="lbl-font"
                    value={key}
                    checked={p.design.font === key}
                    onChange={() => p.setDesign((d) => ({ ...d, font: key }))}
                  />{" "}
                  {F.label}
                </label>
              ))}
            </div>
          </div>

          <div className="label-control-row">
            <span className="label-control-key">크기</span>
            <div className="toggles">
              {SIZE_OPTION_GROUPS.map((G) => (
                <label key={G.id}>
                  <input
                    type="radio"
                    name="lbl-size-quick"
                    value={G.id}
                    checked={sizeGroup.id === G.id}
                    onChange={() => selectSize(resolveSizeForGroup(p.design.size, G.id))}
                  />{" "}
                  {G.label}
                </label>
              ))}
            </div>
          </div>

          <div className="label-control-row">
            <span className="label-control-key">방향</span>
            <div className="toggles">
              <label>
                <input
                  type="radio"
                  name="lbl-orientation"
                  value="landscape"
                  checked={orientation === "landscape"}
                  disabled={!sizeGroup.landscape}
                  onChange={() => sizeGroup.landscape && selectSize(sizeGroup.landscape)}
                />{" "}
                {landscapeSpec ? `가로 (${landscapeSpec.W}×${landscapeSpec.H})` : "가로"}
              </label>
              <label>
                <input
                  type="radio"
                  name="lbl-orientation"
                  value="portrait"
                  checked={orientation === "portrait"}
                  disabled={!sizeGroup.portrait}
                  onChange={() => sizeGroup.portrait && selectSize(sizeGroup.portrait)}
                />{" "}
                {portraitSpec ? `세로 (${portraitSpec.W}×${portraitSpec.H})` : "세로"}
              </label>
            </div>
          </div>
        </div>
        {p.children}
      </details>

      {p.qrExport}

      <div className="stage-foot">
        <button type="button" onClick={p.onNew}>
          새 원두 등록
        </button>
      </div>
    </div>
  );
}
