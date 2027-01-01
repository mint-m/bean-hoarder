// Niimbot 직접 인쇄 버튼 — 인쇄 화면(PrintPanel)의 주 버튼.
// 설정 없이 한 번 누르면 끝나게 둔다(흑백·용지·농도는 lib/niimbot이 정한다).
import { type LabelDesign, SIZE_SPECS } from "@bnhd/label";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { loadRotateForRoll, saveRotateForRoll } from "../lib/design";
import {
  disconnectPrinter,
  getPrinterSnapshot,
  isIOS,
  isPrinterLoaded,
  PrintCancelledError,
  type PrintSupport,
  preloadPrinter,
  printLabel,
  subscribePrinter,
  type Transport,
  transportOrder,
} from "../lib/niimbot";

const TRANSPORT_KO: Record<Transport, string> = { usb: "USB", bluetooth: "블루투스" };

/** iPhone·iPad에서 바로 인쇄하는 길 — 켜면 이 화면의 버튼이 새로고침 없이 켜진다(watchPrintSupport). */
function BeacioGuide() {
  return (
    <details className="adv print-guide">
      <summary>beacio로 바로 인쇄하는 방법</summary>
      <ol className="hint">
        <li>
          <a href="https://apps.apple.com/app/id6761301368" target="_blank" rel="noopener">
            App Store에서 beacio 설치 ↗
          </a>{" "}
          — 무료, iOS·iPadOS 18 이상
        </li>
        <li>
          Safari에서 이 화면을 열고, 주소창 왼쪽 버튼 → 확장 프로그램 관리에서 beacio를 켭니다. iPad는 설정 →
          앱 → Safari → 확장 프로그램에서 켭니다.
        </li>
        <li>
          같은 메뉴의 beacio를 눌러 이 사이트를 허용합니다. “Enable Web Bluetooth”가 보이면 그것도 켭니다.
        </li>
        <li>이 화면의 인쇄 버튼이 켜지면 눌러서 프린터를 고릅니다.</li>
      </ol>
      <p className="hint">beacio는 다른 회사의 앱이며, 블루투스를 쓴 사이트의 주소가 그 회사로 전송됩니다.</p>
    </details>
  );
}

interface Props {
  /** 라벨에 들어가는 값(buildLabelSVG의 row) — 인쇄는 이 값으로 기기 dpi에 맞춘 도안을 다시 굽는다 */
  row: Record<string, string>;
  /** 인쇄할 라벨 디자인 — 마지막으로 저장된 사이즈·옵션 그대로 */
  design: LabelDesign;
  logoDataUrl: string | null;
  /** 이 브라우저에서 쓸 수 있는 연결 방식 — 나중에 생길 수도 있어 화면(PrintPanel)이 지켜본다 */
  support: PrintSupport;
  /** 아직 인쇄할 수 없는 상태(예: 소분 용량 미입력) — 버튼을 끈다. 이유는 화면이 그 칸 옆에서 말한다 */
  blocked?: boolean;
  /** 한 장을 다 찍었을 때 — 찍은 라벨의 KEY */
  onPrinted?: (key: string) => void;
}

/**
 * Niimbot 직접 인쇄 — 설정 없이 한 번 누르면 끝나게 둔다(흑백·용지·농도는 lib/niimbot이 정한다).
 * 연결 전에는 USB/블루투스 중 하나를 고르는 버튼, 연결 뒤에는 그 연결로 인쇄하는 버튼과 "연결 끊기".
 * 연결·인쇄 상태는 lib/niimbot의 모듈 상태를 구독한다 — 기기가 끊기거나 다른 화면에서 인쇄 중이면 여기도 바로 반영된다.
 */
export default function PrintButtons({ row, design, logoDataUrl, support, blocked, onPrinted }: Props) {
  const printer = useSyncExternalStore(subscribePrinter, getPrinterSnapshot);
  const [status, setStatus] = useState<{ msg: string; cls: string }>({ msg: "", cls: "" });
  const [rotateForRoll, setRotateForRoll] = useState(loadRotateForRoll);
  const canConnect = support.usb || support.bluetooth;
  // 인쇄 코드를 다 받기 전에는 연결 버튼을 끈다 — 누른 뒤에 받으면 폰에서 기기 선택 창이 막힌다(lib/niimbot 머리 주석)
  const [ready, setReady] = useState(isPrinterLoaded);
  useEffect(() => {
    if (!canConnect) return;
    let alive = true;
    void preloadPrinter().then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [canConnect]);
  const connected = printer.transport;
  const busy = printer.printing;
  const model = printer.model ?? "Niimbot";
  const spec = SIZE_SPECS[design.size];
  const size = `${spec?.W ?? ""}×${spec?.H ?? ""}`;
  // 20×40·30×50 세로 도안은 보통 가로 용지(40×20·50×30)에 90° 돌려 찍는다 — 세로 전용 용지면 끌 수 있다.
  const rotatable = design.size === "20x40" || design.size === "30x50";

  // 원두·사이즈·소분 정보가 바뀌면 직전 인쇄 결과 문구는 더 이상 이 라벨 얘기가 아니다.
  // 세대 번호로 바뀜을 센다 — 인쇄가 끝났을 때 그사이 대상이 바뀌었으면 "무엇을" 찍었는지 밝혀 적는다.
  const targetGen = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 라벨 대상이 바뀔 때만 지운다
  useEffect(() => {
    targetGen.current += 1;
    setStatus({ msg: "", cls: "" });
  }, [
    row.KEY,
    design.size,
    design.style,
    design.font,
    row.NET_WEIGHT,
    row.PACKAGE_DATE,
    row.ORIGIN,
    row.DECAF,
    row.INFUSED,
  ]);

  async function run(t: Transport) {
    const gen = targetGen.current;
    const what = [row.KEY, size, row.NET_WEIGHT].filter(Boolean).join(" · ");
    setStatus({ msg: connected ? "인쇄 중…" : `${TRANSPORT_KO[t]}로 연결 중…`, cls: "" });
    try {
      await printLabel(t, row, design, logoDataUrl, { rotate90: rotatable && rotateForRoll });
      if (row.KEY) onPrinted?.(row.KEY);
      setStatus({
        msg: gen === targetGen.current ? "인쇄했습니다." : `직전 라벨(${what})을 인쇄했습니다.`,
        cls: "ok",
      });
    } catch (e) {
      // 기기 선택 창을 닫은 것만 오류가 아니다 — 나머지는 메시지에 "cancel"이 들어 있어도 알린다.
      if (e instanceof PrintCancelledError) setStatus({ msg: "", cls: "" });
      else {
        // 성공 분기와 같은 기준 — 그사이 대상이 바뀌었으면 어느 라벨의 실패인지 밝힌다.
        const msg = e instanceof Error ? e.message : String(e);
        setStatus({
          msg: gen === targetGen.current ? `인쇄 실패: ${msg}` : `직전 라벨(${what}) 인쇄 실패: ${msg}`,
          cls: "error",
        });
      }
    }
  }

  if (!canConnect) {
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
        {window.isSecureContext && isIOS(navigator) && <BeacioGuide />}
      </>
    );
  }

  return (
    <>
      {rotatable && spec && (
        <div className="toggles print-rotate">
          <label>
            <input
              type="checkbox"
              checked={rotateForRoll}
              onChange={(e) => {
                setRotateForRoll(e.target.checked);
                saveRotateForRoll(e.target.checked);
              }}
            />{" "}
            가로 용지({spec.H}×{spec.W})에 90° 돌려 인쇄
          </label>
        </div>
      )}
      <div className="btnrow">
        {connected ? (
          <>
            <button
              type="button"
              className="primary"
              disabled={busy || blocked}
              onClick={() => run(connected)}
            >
              {size} 라벨 인쇄 ({model} · {TRANSPORT_KO[connected]})
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setStatus({ msg: "", cls: "" });
                void disconnectPrinter();
              }}
            >
              연결 끊기
            </button>
          </>
        ) : (
          transportOrder(navigator).map((t) => (
            <button
              key={t}
              type="button"
              className="primary"
              disabled={busy || blocked || !ready || !support[t]}
              title={support[t] ? undefined : "이 브라우저는 이 연결 방식을 지원하지 않습니다."}
              onClick={() => run(t)}
            >
              {size} 라벨 인쇄 (Niimbot · {TRANSPORT_KO[t]})
            </button>
          ))
        )}
      </div>
      <div role="status" className={`status-line ${blocked ? "" : status.cls}`}>
        {blocked ? "" : ready ? status.msg : "프린터 연결 준비 중…"}
      </div>
    </>
  );
}
