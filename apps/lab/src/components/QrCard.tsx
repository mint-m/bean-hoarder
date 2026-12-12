// QR 발급 화면 — 이 서비스가 책임지는 산출물.
//
// 라벨 레이아웃은 쓰는 사람마다 다르고 프린터 호환도 보장할 수 없다. 그래서 끝까지 책임지는 것은
// "어떤 라벨 소프트웨어에 얹어도 스캔되는 QR"과 그 QR이 도착하는 상세 페이지다.
//
// 등록(KEY 확정)은 입력 화면이 맡고, 여기는 확정된 KEY로 만든 결과물만 보여준다 — 한 화면에 한 맥락.
// Niimbot 직접 인쇄는 맨 위에 둔다 — 등록 직후 가장 흔한 다음 행동이 "바로 인쇄"라서, 라벨 도안 화면을
// 거치지 않고 마지막으로 쓴 라벨 설정 그대로 찍는다(바꿀 때만 라벨 도안으로 들어간다).
import { type LabelDesign, QR_DOT_OPTIONS, qrSizeMM, renderPngBlob } from "@bnhd/label";
import { copyImage, copyText, download } from "../lib/format";
import { printSupport } from "../lib/niimbot";
import { CHIP_LIMIT, WEIGHT_OPTIONS } from "../lib/suggest";
import type { StatusLine } from "../types";
import { CopyButton, SuggestChips } from "./FormBits";
import PrintButtons from "./PrintButtons";

interface Props {
  qr: { svg: string; content: string; moduleCount: number; codeSize: number; size: number };
  qrDots: number;
  setQrDots: (dots: number) => void;
  verify: { text: string; cls: string };
  confirmedKey: string;
  site: string;
  status: StatusLine;
  setStatus: (s: StatusLine) => void;
  onBackToInput: () => void;
  onLabel: () => void;
  onNew: () => void;
  /** 직접 인쇄용 — 라벨 값·마지막 라벨 디자인·로고 */
  row: Record<string, string>;
  design: LabelDesign;
  logoDataUrl: string | null;
  /** 인쇄 시점 소분 용량(g, DB 미저장, #112) — 라벨 화면과 같은 값. 등록 직후엔 비어 있어 여기서도 고른다 */
  printWeight: string;
  setPrintWeight: (v: string) => void;
}

export default function QrCard(p: Props) {
  const detailUrl = `${p.site}/${p.confirmedKey}`;
  // 프린터에 연결할 수 없는 브라우저에선 용량을 골라도 인쇄로 이어지지 않는다 — 입력 칸을 내지 않는다.
  const support = printSupport();
  const canPrint = support.usb || support.bluetooth;

  async function copyQrPng() {
    // 클립보드용은 화면 붙여넣기가 목적이라 넉넉한 해상도로
    const blob = await renderPngBlob(p.qr.svg, 600);
    const r = await copyImage(blob);
    if (!r.ok) {
      download(`${p.confirmedKey}_qr.png`, r.blob);
      p.setStatus({ msg: "이 브라우저는 이미지 클립보드를 지원하지 않아 PNG로 내려받았습니다.", cls: "ok" });
    }
    return r.ok;
  }

  return (
    <div className="card qr-card">
      <div className="stage-head">
        <button type="button" className="stage-back" onClick={p.onBackToInput}>
          ← 입력으로
        </button>
      </div>

      <h2>
        QR 발급 <span className="h2-aux">확정 KEY {p.confirmedKey}</span>
      </h2>

      <div className="qr-field">
        <span className="qr-label">바로 인쇄 — 마지막 라벨 설정 그대로</span>
        {canPrint && (
          <>
            <span className="unit-wrap">
              <input
                type="text"
                inputMode="decimal"
                placeholder="20"
                aria-label="소분 용량"
                value={p.printWeight}
                onChange={(e) => p.setPrintWeight(e.target.value)}
              />
              <span className="unit">g</span>
            </span>
            <SuggestChips
              ariaLabel="소분 용량 추천"
              limit={CHIP_LIMIT}
              options={WEIGHT_OPTIONS}
              value={p.printWeight}
              onPick={p.setPrintWeight}
            />
          </>
        )}
        <PrintButtons
          row={p.row}
          design={p.design}
          logoDataUrl={p.logoDataUrl}
          blocked={!p.row.NET_WEIGHT}
          blockedReason="소분 용량(g)을 고르면 인쇄할 수 있습니다."
        />
      </div>

      <div className="qr-out">
        <div className="qr-visual">
          {/* biome-ignore lint/security/noDangerouslySetInnerHtml: QR SVG는 우리 렌더러(@bnhd/label)가 만든 신뢰 출력 */}
          <div className="qr-img" dangerouslySetInnerHTML={{ __html: p.qr.svg }} />
          <div className={`verify ${p.verify.cls}`}>{p.verify.text}</div>
        </div>

        <div className="qr-meta">
          {/* ① 도착지 — 주소와 그 주소로 가는 일은 한 묶음이다 (주소 자체가 링크라 별도 버튼이 필요 없다) */}
          <div className="qr-field">
            <span className="qr-label">스캔하면 열리는 주소</span>
            <a className="qr-url" href={`/${p.confirmedKey}`} target="_blank" rel="noopener">
              {detailUrl}
            </a>
            <div className="btnrow">
              <CopyButton label="URL 복사" onCopy={() => copyText(detailUrl)} />
            </div>
          </div>

          {/* ② 인쇄물 — 크기를 고르고 그 크기의 이미지를 가져가는 일이 한 묶음 */}
          <div className="qr-field">
            <span className="qr-label">인쇄 크기</span>
            <div className="toggles">
              {QR_DOT_OPTIONS.map((d) => (
                <label key={d}>
                  <input
                    type="radio"
                    name="qr-dots"
                    checked={p.qrDots === d}
                    onChange={() => p.setQrDots(d)}
                  />{" "}
                  {qrSizeMM(d, p.qr.moduleCount).toFixed(1)}mm
                </label>
              ))}
            </div>
            <div className="btnrow">
              <CopyButton label="QR 이미지 복사" onCopy={copyQrPng} />
              <button
                type="button"
                onClick={async () => download(`${p.confirmedKey}_qr.png`, await renderPngBlob(p.qr.svg, 203))}
              >
                PNG 내려받기
              </button>
              <button
                type="button"
                onClick={() =>
                  download(`${p.confirmedKey}_qr.svg`, new Blob([p.qr.svg], { type: "image/svg+xml" }))
                }
              >
                SVG (크기 자유)
              </button>
            </div>
          </div>

          <div role="status" className={`status-line ${p.status.cls}`}>
            {p.status.msg}
          </div>

          <p className="hint">
            여백은 최소로만 넣었습니다 — <b>주변은 흰 바탕</b>이어야 스캔됩니다.
          </p>
        </div>
      </div>

      <div className="stage-foot">
        <button type="button" onClick={p.onLabel}>
          라벨 도안 보기·바꾸기 →
        </button>
        <button type="button" className="primary" onClick={p.onNew}>
          새 원두 등록
        </button>
      </div>
    </div>
  );
}
