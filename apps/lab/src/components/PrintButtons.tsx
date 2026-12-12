// Niimbot 직접 인쇄 버튼 — QR 화면과 라벨 화면이 함께 쓴다(인쇄까지 가는 길을 줄이려고 두 곳에 둔다).
// 설정 없이 한 번 누르면 끝나게 둔다(흑백·용지·농도는 lib/niimbot이 정한다).
import { type LabelDesign, SIZE_SPECS } from "@bnhd/label";
import { useState } from "react";
import { connectedModel, connectedTransport, printLabel, printSupport, type Transport } from "../lib/niimbot";

const TRANSPORT_KO: Record<Transport, string> = { usb: "USB", bluetooth: "블루투스" };

interface Props {
  /** 라벨에 들어가는 값(buildLabelSVG의 row) — 인쇄는 이 값으로 기기 dpi에 맞춘 도안을 다시 굽는다 */
  row: Record<string, string>;
  /** 인쇄할 라벨 디자인 — 마지막으로 저장된 사이즈·옵션 그대로 */
  design: LabelDesign;
  logoDataUrl: string | null;
  /** 아직 인쇄할 수 없는 상태(예: 소분 용량 미입력) — 버튼을 끄고, blockedReason이 있으면 보여 준다 */
  blocked?: boolean;
  blockedReason?: string;
}

/**
 * Niimbot 직접 인쇄 — 설정 없이 한 번 누르면 끝나게 둔다(흑백·용지·농도는 lib/niimbot이 정한다).
 * 연결 전에는 USB/블루투스 중 하나를 고르는 버튼, 연결 뒤에는 그 연결로 인쇄하는 버튼 하나.
 */
export default function PrintButtons({ row, design, logoDataUrl, blocked, blockedReason }: Props) {
  const support = printSupport();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ msg: string; cls: string }>({ msg: "", cls: "" });
  const [, rerender] = useState(0);
  const connected = connectedTransport();
  const model = connectedModel() ?? "Niimbot";
  const size = `${SIZE_SPECS[design.size]?.W ?? ""}×${SIZE_SPECS[design.size]?.H ?? ""}`;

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
            Niimbot으로 인쇄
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
          <button type="button" className="primary" disabled={busy || blocked} onClick={() => run(connected)}>
            {size} 라벨 인쇄 ({model} · {TRANSPORT_KO[connected]})
          </button>
        ) : (
          (["usb", "bluetooth"] as const).map((t) => (
            <button
              key={t}
              type="button"
              className="primary"
              disabled={busy || blocked || !support[t]}
              title={support[t] ? undefined : "이 브라우저는 이 연결 방식을 지원하지 않습니다."}
              onClick={() => run(t)}
            >
              {size} 라벨 인쇄 (Niimbot · {TRANSPORT_KO[t]})
            </button>
          ))
        )}
      </div>
      <div role="status" className={`status-line ${status.cls}`}>
        {blocked && !status.msg ? (blockedReason ?? "") : status.msg}
      </div>
    </>
  );
}
