// 라벨 도안 화면 — 선택 부가물.
//
// 라벨 레이아웃은 사람마다 원하는 바가 다르고 프린터 호환도 제각각이다. 그래서 서비스의 산출물은
// QR이고, 라벨 도안은 "원하는 사람만" 들어오는 별도 화면으로 둔다.
// 소분 용량(NET, 필수)과 소분일(PKGD, 기본값 오늘)은 DB가 아니라 이 인쇄 화면에서만 입력한다(#112) —
// 같은 원두(KEY)로 용량만 바꿔 여러 장 바로 출력할 수 있게. Niimbot 직접 인쇄도 여기서 한다(#140).
import { type LabelDesign, renderPngBlob, SIZE_SPECS } from "@bnhd/label";
import { type ReactNode, useState } from "react";
import { designForSize } from "../lib/design";
import { download } from "../lib/format";
import { connectedTransport, printLabel, printSupport, type Transport } from "../lib/niimbot";
import { CHIP_LIMIT, packageDateChips, WEIGHT_OPTIONS } from "../lib/suggest";
import type { FormState } from "../types";
import { Field, SuggestChips } from "./FormBits";

interface Props {
  label: { svg: string; content: string };
  /** 라벨에 들어가는 값(buildLabelSVG의 row) — 인쇄는 이 값으로 300dpi 도안을 다시 굽는다 */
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

const TRANSPORT_KO: Record<Transport, string> = { usb: "USB", bluetooth: "블루투스" };

/**
 * B1 Pro 직접 인쇄 — 설정 없이 한 번 누르면 끝나게 둔다(흑백·용지·농도는 lib/niimbot이 정한다).
 * 연결 전에는 USB/블루투스 중 하나를 고르는 버튼, 연결 뒤에는 그 연결로 인쇄하는 버튼 하나.
 */
function PrintButtons({ row, design, logoDataUrl }: Pick<Props, "row" | "design" | "logoDataUrl">) {
  const support = printSupport();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ msg: string; cls: string }>({ msg: "", cls: "" });
  const [, rerender] = useState(0);
  const connected = connectedTransport();

  async function run(t: Transport) {
    setBusy(true);
    setStatus({ msg: connected ? "인쇄 중…" : `${TRANSPORT_KO[t]}로 연결 중…`, cls: "" });
    try {
      await printLabel(t, row, design, logoDataUrl);
      setStatus({ msg: "인쇄했습니다.", cls: "ok" });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // 기기 선택 창을 닫은 것은 오류가 아니다
      const cancelled = /cancel|No port selected|User cancelled|NotFoundError/i.test(msg);
      setStatus(cancelled ? { msg: "", cls: "" } : { msg: `인쇄 실패: ${msg}`, cls: "error" });
    } finally {
      setBusy(false);
      rerender((n) => n + 1); // 연결 상태 반영
    }
  }

  if (!support.usb && !support.bluetooth) {
    return (
      <>
        <div className="btnrow">
          <button type="button" disabled title={support.reason}>
            B1 Pro로 인쇄
          </button>
        </div>
        <div role="status" className="status-line">
          {support.reason}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="btnrow">
        {connected ? (
          <button type="button" disabled={busy} onClick={() => run(connected)}>
            B1 Pro로 인쇄 ({TRANSPORT_KO[connected]})
          </button>
        ) : (
          (["usb", "bluetooth"] as const).map((t) => (
            <button
              key={t}
              type="button"
              disabled={busy || !support[t]}
              title={support[t] ? undefined : "이 브라우저는 이 연결 방식을 지원하지 않습니다."}
              onClick={() => run(t)}
            >
              B1 Pro로 인쇄 ({TRANSPORT_KO[t]})
            </button>
          ))
        )}
      </div>
      <div role="status" className={`status-line ${status.cls}`}>
        {status.msg}
      </div>
    </>
  );
}

export default function LabelPanel(p: Props) {
  const hasWeight = !!p.printWeight.trim();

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

      <div className="btnrow">
        <button
          type="button"
          disabled={!hasWeight}
          onClick={async () =>
            download(`${p.currentKey}_${p.design.size}.png`, await renderPngBlob(p.label.svg, 203))
          }
        >
          PNG 내려받기
        </button>
        <button
          type="button"
          disabled={!hasWeight}
          onClick={async () =>
            download(`${p.currentKey}_${p.design.size}_고해상도.png`, await renderPngBlob(p.label.svg, 320))
          }
        >
          PNG (고해상도)
        </button>
        <button
          type="button"
          disabled={!hasWeight}
          onClick={() =>
            download(
              `${p.currentKey}_${p.design.size}.svg`,
              new Blob([p.label.svg], { type: "image/svg+xml" }),
            )
          }
        >
          SVG
        </button>
      </div>

      <PrintButtons row={p.row} design={p.design} logoDataUrl={p.logoDataUrl} />

      {p.children}
    </div>
  );
}
