// QR만 내보내기 — 인쇄 화면 아래 접힌 보조 경로("다른 프린터·양식용").
//
// 쓰던 라벨 양식이나 다른 프린터가 있는 사람은 QR 이미지만 있으면 된다. 주 동선은 라벨 인쇄라 평소엔 접어 둔다.
// QR은 KEY를 담으므로 등록으로 KEY가 확정된 뒤에만 보인다 — 확정 전 QR은 없는 곳을 가리킨다.
import { QR_DOT_OPTIONS, qrSizeMM, renderPngBlob } from "@bnhd/label";
import { useState } from "react";
import { copyImage, download } from "../lib/format";
import type { StatusLine } from "../types";
import { CopyButton } from "./FormBits";

interface Props {
  qr: { svg: string; moduleCount: number };
  qrDots: number;
  setQrDots: (dots: number) => void;
  verify: { text: string; cls: string };
  confirmedKey: string;
}

export default function QrExport(p: Props) {
  const [status, setStatus] = useState<StatusLine>({ msg: "", cls: "" });

  async function copyQrPng() {
    // 클립보드용은 화면 붙여넣기가 목적이라 넉넉한 해상도로
    const blob = await renderPngBlob(p.qr.svg, 600);
    const r = await copyImage(blob);
    if (!r.ok) {
      download(`${p.confirmedKey}_qr.png`, r.blob);
      setStatus({ msg: "이 브라우저는 이미지 클립보드를 지원하지 않아 PNG로 내려받았습니다.", cls: "ok" });
    }
    return r.ok;
  }

  return (
    <details className="card acc qr-export">
      <summary>다른 프린터·양식용 — QR만 내려받기</summary>
      <div className="qr-out">
        <div className="qr-visual">
          {/* biome-ignore lint/security/noDangerouslySetInnerHtml: QR SVG는 우리 렌더러(@bnhd/label)가 만든 신뢰 출력 */}
          <div className="qr-img" dangerouslySetInnerHTML={{ __html: p.qr.svg }} />
          <div className={`verify ${p.verify.cls}`}>{p.verify.text}</div>
        </div>

        <div className="qr-meta">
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
                QR PNG
              </button>
              <button
                type="button"
                onClick={() =>
                  download(`${p.confirmedKey}_qr.svg`, new Blob([p.qr.svg], { type: "image/svg+xml" }))
                }
              >
                QR SVG (크기 자유)
              </button>
            </div>
          </div>

          <div role="status" className={`status-line ${status.cls}`}>
            {status.msg}
          </div>

          <p className="hint">
            여백은 최소로만 넣었습니다 — <b>주변은 흰 바탕</b>이어야 스캔됩니다.
          </p>
        </div>
      </div>
    </details>
  );
}
