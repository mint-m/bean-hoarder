// Niimbot 직접 인쇄 (#140) — USB(Web Serial)·Bluetooth(Web Bluetooth), 기종 무관.
//
// 렌더러는 하나뿐이다: buildLabelSVG(기기 dpi 스냅) → renderCanvas(기기 dpi) → 1비트 흑백 → verifyQr → 전송.
// 기종 차이는 연결된 기기의 메타데이터(dpi·출력 방향·헤드 폭)로만 흡수한다 — 모델 이름으로 분기하지 않는다.
// 사용자가 만질 설정은 두지 않는다 — 흑백 강제, 용지(다이컷 WithGaps), 농도(기기 기본값)는 여기서 정한다.
// niimbluelib은 버튼을 누를 때 dynamic import로 불러온다(랩 초기 번들에 넣지 않는다).
import { buildLabelSVG, type LabelDesign, refitTextToFonts, renderCanvas, verifyQrPixels } from "@bnhd/label";
import type { NiimbotAbstractClient } from "@mmote/niimbluelib";

export type Transport = "usb" | "bluetooth";

/** 인쇄할 수 있는 해상도 — niimbluelib이 아는 Niimbot 기종은 모두 203 또는 300dpi다. 그 밖은 QR 스냅을 보장 못 해 거부한다. */
export const SUPPORTED_DPIS = [203, 300] as const;
export type PrintDpi = (typeof SUPPORTED_DPIS)[number];

export function isSupportedDpi(dpi: number | undefined): dpi is PrintDpi {
  return SUPPORTED_DPIS.includes(dpi as PrintDpi);
}

export type PrintDirection = "left" | "top";

/** 헤드 폭이 이보다 더 모자라면 잘라 찍지 않고 거부한다 — 50mm 라벨을 48mm 헤드에 찍는 정도(양옆 약 1mm)까지만 허용.
 * 2mm 딱 맞게 두면 203dpi 도트 반올림(16px = 2.002mm) 때문에 B1의 50mm가 거부된다 — 여유를 둔다. */
const MAX_CROP_MM = 2.5;

type Nav = Navigator & { serial?: { getPorts(): Promise<unknown[]> }; bluetooth?: unknown };

/** 이 브라우저에서 쓸 수 있는 연결 방식과, 하나도 없을 때의 이유. */
export function printSupport(): { usb: boolean; bluetooth: boolean; reason: string } {
  if (typeof window === "undefined" || typeof navigator === "undefined")
    return { usb: false, bluetooth: false, reason: "브라우저에서만 인쇄할 수 있습니다." };
  if (!window.isSecureContext)
    return {
      usb: false,
      bluetooth: false,
      reason: "HTTPS(또는 localhost)에서만 프린터에 연결할 수 있습니다.",
    };
  const nav = navigator as Nav;
  const usb = "serial" in nav;
  const bluetooth = "bluetooth" in nav;
  return {
    usb,
    bluetooth,
    reason:
      usb || bluetooth ? "" : "이 브라우저는 프린터 연결을 지원하지 않습니다 — Chrome이나 Edge를 쓰세요.",
  };
}

/**
 * 캔버스 픽셀을 순수 흑/백으로 만든다(제자리). 인코더는 흰색(0xffffff)이 아닌 픽셀을 전부 검게 찍으므로
 * 안티앨리어싱 회색을 그대로 보내면 글자가 번진다. 투명은 흰 바탕으로 본다.
 */
export function toMonochrome(image: { data: Uint8ClampedArray }, threshold = 128): void {
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = (d[i + 3] ?? 255) / 255;
    // 흰 바탕 위에 합성한 휘도
    const lum =
      (0.299 * (d[i] ?? 255) + 0.587 * (d[i + 1] ?? 255) + 0.114 * (d[i + 2] ?? 255)) * a + 255 * (1 - a);
    const v = lum < threshold ? 0 : 255;
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
}

/**
 * 비트맵 폭이 프린트헤드보다 넓으면 가운데를 잘라 낼 시작 x. 50mm 라벨은 헤드(약 48mm)보다 넓어
 * 양옆 1mm가 물리적으로 찍히지 않는다 — 가운데 정렬로 잘라야 도안이 라벨 중앙에 놓인다.
 */
export function cropStart(width: number, printhead: number | undefined): number {
  if (!printhead || printhead <= 0 || width <= printhead) return 0;
  return Math.floor((width - printhead) / 2);
}

/**
 * 프린트헤드가 가로지르는 비트맵 축의 길이(px). 출력 방향이 "left"인 기종(D 시리즈 등)은 인코더가 90° 돌려
 * 보내므로 헤드가 라벨의 세로를 가로지른다.
 */
export function acrossHead(pxW: number, pxH: number, direction: PrintDirection): number {
  return direction === "left" ? pxH : pxW;
}

/** 헤드가 라벨을 다 덮지 못해 잘라야 하는 폭이 한도를 넘으면 그 이유를, 아니면 null. */
export function headTooNarrow(across: number, printhead: number | undefined, dpi: number): string | null {
  if (!printhead || printhead <= 0 || across <= printhead) return null;
  const mm = (v: number) => (v * 25.4) / dpi;
  if (mm(across - printhead) <= MAX_CROP_MM) return null;
  return `이 프린터는 폭 ${mm(printhead).toFixed(0)}mm까지 찍습니다 — ${mm(across).toFixed(0)}mm 라벨은 인쇄할 수 없습니다.`;
}

// ── 연결 (같은 페이지 안에서 재사용) ──────────────────────────
let client: NiimbotAbstractClient | null = null;
let clientTransport: Transport | null = null;

const loadLib = () => import("@mmote/niimbluelib");

export function connectedTransport(): Transport | null {
  return client?.isConnected() ? clientTransport : null;
}

/** 연결된 기기의 모델 이름(예: "B1_PRO" → "B1 PRO"). 모르면 null. */
export function connectedModel(): string | null {
  if (!client?.isConnected()) return null;
  return client.getModelMetadata()?.model.replace(/_/g, " ") ?? null;
}

/** 이미 권한을 준 USB 포트가 있는지 — 있으면 선택 창 없이 바로 붙는다. */
export async function hasAuthorizedUsb(): Promise<boolean> {
  const nav = navigator as Nav;
  if (!nav.serial) return false;
  try {
    return (await nav.serial.getPorts()).length > 0;
  } catch {
    return false;
  }
}

/** 첫 연결은 사용자 클릭 안에서만 부른다(브라우저의 기기 선택 창이 사용자 제스처를 요구한다). */
async function connect(transport: Transport): Promise<NiimbotAbstractClient> {
  if (client?.isConnected() && clientTransport === transport) return client;
  if (client) await client.disconnect().catch(() => {});
  client = null;
  clientTransport = null;

  const lib = await loadLib();
  let c: NiimbotAbstractClient;
  if (transport === "usb") {
    const serial = new lib.NiimbotSerialClient();
    // 이미 허락한 포트가 하나뿐이면 선택 창을 건너뛴다.
    const ports = await (navigator as Nav).serial?.getPorts().catch(() => []);
    const authorizedPort =
      ports?.length === 1
        ? (ports[0] as NonNullable<Parameters<typeof serial.connect>[0]>["authorizedPort"])
        : undefined;
    await serial.connect(authorizedPort ? { authorizedPort } : undefined);
    c = serial;
  } else {
    const bt = new lib.NiimbotBluetoothClient();
    await bt.connect();
    c = bt;
  }
  const meta = c.getModelMetadata();
  if (!meta) {
    await c.disconnect().catch(() => {});
    throw new Error("프린터 모델을 알아내지 못했습니다 — Niimbot 라벨 프린터인지 확인하세요.");
  }
  if (!isSupportedDpi(meta.dpi)) {
    await c.disconnect().catch(() => {});
    throw new Error(
      `${meta.model}(${meta.dpi}dpi)는 지원하지 않습니다 — 203·300dpi 기종만 인쇄할 수 있습니다.`,
    );
  }
  c.on("disconnect", () => {
    if (client === c) {
      client = null;
      clientTransport = null;
    }
  });
  client = c;
  clientTransport = transport;
  return c;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** SVG를 <img>로 그릴 때와 같은 시스템 글꼴 매칭으로 폭을 잰다. */
function measureText(text: string, font: string): number {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return 0;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

/**
 * 기기 dpi의 1비트 비트맵을 만들고 그 비트맵 그대로 QR을 디코드해 본다. 실패하면 던진다.
 * 헤드보다 넓은 축은 가운데를 잘라 낸다(한도를 넘으면 던진다).
 */
export async function rasterizeForPrint(
  row: Record<string, string>,
  design: LabelDesign,
  logoDataUrl: string | null,
  device: { dpi: PrintDpi; direction: PrintDirection; printhead?: number },
): Promise<HTMLCanvasElement> {
  const { dpi, direction, printhead } = device;
  // 단색 프린터 — 레드 설정과 무관하게 흑백으로 그린다.
  const { svg, content } = buildLabelSVG(row, { ...design, colorMode: "mono" }, logoDataUrl, {
    dpi,
  });
  // 이 기기의 실제 글꼴 폭으로 다시 맞춘다 — 추정 폭(textLength) 강제는 대체 글꼴에서 글자를 찌그러뜨린다.
  const { canvas, ctx, pxW, pxH } = await renderCanvas(refitTextToFonts(svg, measureText), dpi);
  const image = ctx.getImageData(0, 0, pxW, pxH);
  toMonochrome(image);
  ctx.putImageData(image, 0, 0);

  const check = verifyQrPixels(image, content);
  if (!check.ok) throw new Error(`${dpi}dpi 비트맵에서 QR이 읽히지 않아 인쇄를 멈췄습니다.`);

  const across = acrossHead(pxW, pxH, direction);
  const narrow = headTooNarrow(across, printhead, dpi);
  if (narrow) throw new Error(narrow);
  const offset = cropStart(across, printhead);
  if (!offset || !printhead) return canvas;
  const cropped = document.createElement("canvas");
  const vertical = direction === "left";
  cropped.width = vertical ? pxW : printhead;
  cropped.height = vertical ? printhead : pxH;
  cropped.getContext("2d")?.drawImage(canvas, vertical ? 0 : -offset, vertical ? -offset : 0);
  return cropped;
}

/** 라벨 한 장 인쇄. 연결이 없으면 transport로 연결한다(사용자 클릭 안에서 부를 것). */
export async function printLabel(
  transport: Transport,
  row: Record<string, string>,
  design: LabelDesign,
  logoDataUrl: string | null,
): Promise<void> {
  const c = await connect(transport);
  const lib = await loadLib();
  const meta = c.getModelMetadata();
  const taskName = c.getPrintTaskType();
  if (!meta || !taskName || !isSupportedDpi(meta.dpi))
    throw new Error("프린터 모델을 알아내지 못했습니다 — 다시 연결해 보세요.");

  const canvas = await rasterizeForPrint(row, design, logoDataUrl, {
    dpi: meta.dpi,
    direction: meta.printDirection,
    printhead: c.getPrinterInfo().printheadWidth,
  });
  const encoded = lib.ImageEncoder.encodeCanvas(canvas, lib.PageColorType.SingleColor, meta.printDirection);
  const task = c.protocol.newPrintTask(taskName, {
    totalPages: 1,
    // 세 사이즈 모두 다이컷이라 용지는 갭 라벨로 고정한다(RFID 용지 감지에 기대지 않는다 — 비정품 라벨도 같은 경로).
    labelType: lib.LabelType.WithGaps,
    density: meta.densityDefault,
  });
  try {
    await task.printInit();
    await task.printPage(encoded, 1);
    await task.waitForPageFinished();
    await task.waitForFinished();
  } finally {
    await task.printEnd().catch(() => {});
  }
}
