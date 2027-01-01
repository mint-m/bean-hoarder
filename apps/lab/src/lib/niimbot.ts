// Niimbot 직접 인쇄 (#140) — USB(Web Serial)·Bluetooth(Web Bluetooth), 기종 무관.
//
// 렌더러는 하나뿐이다: buildLabelSVG(기기 dpi 스냅) → renderCanvas(기기 dpi) → 1비트 흑백 → verifyQr → 전송.
// 기종 차이는 연결된 기기의 메타데이터(dpi·출력 방향·헤드 폭)로만 흡수한다 — 모델 이름으로 분기하지 않는다.
// 사용자가 만질 설정은 두지 않는다 — 흑백 강제, 용지(다이컷 WithGaps), 농도(기기 기본값)는 여기서 정한다.
// niimbluelib은 인쇄 버튼이 보일 때 dynamic import로 미리 받는다(랩 초기 번들에 넣지 않는다). 누른 뒤에 받으면
// 느린 회선(폰)에서 기기 선택 창을 열 수 있는 시간(누른 뒤 약 5초)이 지나 연결이 막힌다(#164).
import {
  buildLabelSVG,
  type LabelDesign,
  refitTextToFonts,
  renderCanvas,
  verifyQrPixels,
  withEmbeddedFonts,
} from "@bnhd/label";
import type { NiimbotAbstractClient } from "@mmote/niimbluelib";
import { labelFontCss } from "./label-fonts";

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

type Nav = Navigator & { serial?: unknown; bluetooth?: unknown };

/** iPhone·iPad인지 — iPadOS Safari는 Mac이라고 말하므로 터치 지점 수로 가른다(터치되는 Mac은 없다). */
export function isIOS(nav: { userAgent: string; maxTouchPoints?: number }): boolean {
  return (
    /iPhone|iPad|iPod/.test(nav.userAgent) ||
    (/Macintosh/.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1)
  );
}

/**
 * 연결 버튼 순서 — 안드로이드는 블루투스가 먼저다. 안드로이드 Chrome에도 navigator.serial이 있지만(138부터)
 * 공식으로 확인된 건 블루투스 시리얼뿐이라, USB를 앞세우면 폰에서 안 되는 버튼을 먼저 누르게 된다(#164).
 * iPhone·iPad도 같다 — 확장 프로그램(beacio)이 넣어 주는 것은 블루투스뿐이다.
 */
export function transportOrder(nav: { userAgent: string; maxTouchPoints?: number }): readonly Transport[] {
  return /Android/.test(nav.userAgent) || isIOS(nav) ? ["bluetooth", "usb"] : ["usb", "bluetooth"];
}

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
  // iPhone·iPad는 Safari도 Chrome도 연결 API가 없다 — Chrome을 권하면 깔아도 안 되는 길로 보낸다.
  // Safari에 블루투스 확장 프로그램(beacio)을 켜면 생긴다 — 켜는 순서는 PrintButtons가 펼쳐 보인다.
  const unsupported = isIOS(nav)
    ? "iPhone·iPad에서 바로 인쇄하려면 Safari에 beacio 확장 프로그램이 필요합니다 — 없으면 아래 PNG를 저장해 프린터 앱으로 인쇄하세요."
    : "이 브라우저는 프린터 연결을 지원하지 않습니다 — Chrome이나 Edge를 쓰세요.";
  const usb = "serial" in nav;
  const bluetooth = "bluetooth" in nav;
  return {
    usb,
    bluetooth,
    reason: usb || bluetooth ? "" : unsupported,
  };
}

export type PrintSupport = ReturnType<typeof printSupport>;

/**
 * 연결 방식이 없던 브라우저에 나중에 생기는지 지켜본다. iPhone Safari의 블루투스 확장 프로그램은 화면이 뜬 뒤에
 * navigator.bluetooth를 넣기도 해서, 처음 한 번만 보면 인쇄 버튼이 새로고침 전까지 꺼져 있다.
 * 처음 10초는 자주, 그 뒤에는 확장 프로그램 메뉴에서 돌아올 때마다 본다. 돌려받은 함수로 멈춘다.
 */
export function watchPrintSupport(onFound: (support: PrintSupport) => void): () => void {
  const events = ["focus", "pageshow", "visibilitychange"];
  const stop = () => {
    clearInterval(timer);
    for (const e of events) window.removeEventListener(e, check, true);
  };
  const check = () => {
    const support = printSupport();
    if (!support.usb && !support.bluetooth) return;
    stop();
    onFound(support);
  };
  let left = 40;
  const timer = setInterval(() => {
    if (--left <= 0) clearInterval(timer);
    check();
  }, 250);
  for (const e of events) window.addEventListener(e, check, true);
  return stop;
}

/**
 * 캔버스 픽셀을 순수 흑/백으로 만든다(제자리). 인코더는 흰색(0xffffff)이 아닌 픽셀을 전부 검게 찍으므로
 * 안티앨리어싱 회색을 그대로 보내면 글자가 번진다. 투명은 흰 바탕으로 본다.
 * 문턱을 중간(128)보다 높게(200) 둔다 — 1.2mm KEY·스펙 라벨 같은 가는 고정폭 글자는 획이 1px 남짓이라
 * 대부분 회색으로 그려지는데, 128이면 그 회색이 흰색으로 떨어져 획이 끊긴다(실기기에서 KEY가 안 읽혔다).
 */
export const MONO_THRESHOLD = 200;
export function toMonochrome(image: { data: Uint8ClampedArray }, threshold = MONO_THRESHOLD): void {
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
// 연결·인쇄 상태는 모듈에 하나뿐이다(기기도 하나). 화면은 subscribe/getSnapshot으로 구독한다 —
// 인쇄 화면을 나갔다 들어와도 같은 연결 상태를 보고, 인쇄가 겹쳐 패킷이 섞이지 않게.
let client: NiimbotAbstractClient | null = null;
let clientTransport: Transport | null = null;
let printing = false;

export interface PrinterSnapshot {
  transport: Transport | null;
  /** 연결된 모델 이름(예: "B1 PRO"). 모르면 null */
  model: string | null;
  printing: boolean;
}

let snapshot: PrinterSnapshot = { transport: null, model: null, printing: false };
const listeners = new Set<() => void>();

function publish(): void {
  const connected = !!client?.isConnected();
  snapshot = {
    transport: connected ? clientTransport : null,
    model: connected ? (client?.getModelMetadata()?.model.replace(/_/g, " ") ?? null) : null,
    printing,
  };
  for (const l of listeners) l();
}

export function subscribePrinter(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPrinterSnapshot(): PrinterSnapshot {
  return snapshot;
}

let libLoaded = false;
const loadLib = async () => {
  const lib = await import("@mmote/niimbluelib");
  libLoaded = true;
  return lib;
};

/** 인쇄 코드를 이미 받았는지 — 인쇄 화면을 다시 열 때 준비 문구가 깜빡이지 않게 첫 렌더부터 안다. */
export const isPrinterLoaded = (): boolean => libLoaded;

/** 인쇄 코드를 미리 받는다. 실패해도 던지지 않는다 — 버튼을 누르면 connect가 다시 받아 보고 그때 알린다. */
export async function preloadPrinter(): Promise<void> {
  await loadLib().catch(() => {});
}

/** 사용자가 기기 선택 창을 닫은 것 — 오류로 보이지 않는다. 그 밖의 실패(GATT 없음 등)는 그대로 알린다. */
export class PrintCancelledError extends Error {}

/**
 * 브라우저 선택 창 취소인지. 취소는 requestPort/requestDevice의 DOMException NotFoundError로 오는데,
 * 같은 이름을 블루투스 어댑터 없음 같은 진짜 실패도 쓰므로 메시지까지 본다.
 */
export function isChooserCancel(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const { name, message } = e as { name?: unknown; message?: unknown };
  return name === "NotFoundError" && /No port selected|User cancelled/i.test(String(message ?? ""));
}

async function dropClient(c: NiimbotAbstractClient | null): Promise<void> {
  if (c) await c.disconnect().catch(() => {});
  if (client === c) {
    client = null;
    clientTransport = null;
  }
}

/**
 * 연결 끊기 — 연결 방식이나 프린터를 바꿀 때. 인쇄 중에는 끊지 않고, 끊는 동안은 인쇄와 같은 잠금을 잡아
 * 닫히는 중인 연결로 인쇄가 들어오지 못하게 한다.
 */
export async function disconnectPrinter(): Promise<void> {
  if (printing || !client) return;
  printing = true;
  publish();
  try {
    await dropClient(client);
  } finally {
    printing = false;
    publish();
  }
}

/**
 * 첫 연결은 사용자 클릭 안에서만 부른다(브라우저의 기기 선택 창이 사용자 제스처를 요구한다).
 * USB도 매번 선택 창을 연다 — 권한 준 포트로 조용히 붙는 지름길은 포트가 바뀌거나 엉뚱한 기기에 권한을 줬을 때
 * 선택 창을 다시 열 길을 막아 버린다. 연결은 페이지 안에서 재사용하므로 창은 처음 한 번만 뜬다.
 */
async function connect(transport: Transport): Promise<NiimbotAbstractClient> {
  if (client?.isConnected() && clientTransport === transport) return client;
  await dropClient(client);

  const lib = await loadLib();
  const c: NiimbotAbstractClient =
    transport === "usb" ? new lib.NiimbotSerialClient() : new lib.NiimbotBluetoothClient();
  try {
    await c.connect();
  } catch (e) {
    await c.disconnect().catch(() => {});
    if (isChooserCancel(e)) throw new PrintCancelledError();
    throw e;
  }
  const meta = c.getModelMetadata();
  // 인쇄 프로토콜까지 확인한 뒤에만 캐시한다 — 못 쓰는 연결을 붙잡아 두면 다음 클릭도 같은 오류만 반복한다.
  if (!meta || !c.getPrintTaskType()) {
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
      publish();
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
 * 픽셀을 시계 방향 90° 옮긴 새 버퍼(폭·높이가 뒤바뀐다). 캔버스 rotate()는 보간으로 회색이 섞일 수 있어
 * 정수 좌표로 직접 옮긴다 — 인코더는 흰색이 아닌 픽셀을 모두 검게 찍는다.
 */
export function rotatePixels90CW(src: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const from = new Uint32Array(src.buffer, src.byteOffset, w * h);
  const to = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) to[x * h + (h - 1 - y)] = from[y * w + x] as number;
  return new Uint8ClampedArray(to.buffer);
}

/** 1비트 이미지를 90° 돌린 캔버스 — 20×40·30×50 세로 도안을 가로 용지(40×20·50×30)에 찍을 때 쓴다. */
function rotatedCanvas(image: ImageData): { canvas: HTMLCanvasElement; image: ImageData } {
  const canvas = document.createElement("canvas");
  canvas.width = image.height;
  canvas.height = image.width;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("회전용 캔버스를 만들지 못했습니다.");
  const out = ctx.createImageData(canvas.width, canvas.height);
  out.data.set(rotatePixels90CW(image.data, image.width, image.height));
  ctx.putImageData(out, 0, 0);
  return { canvas, image: out };
}

/**
 * 기기 dpi의 1비트 비트맵을 만든다. 헤드보다 넓은 축은 가운데를 잘라 내고(한도를 넘으면 던진다),
 * **프린터로 보낼 바로 그 비트맵**(회전·자른 뒤)으로 QR을 디코드해 본다 — 실패하면 던진다.
 */
export async function rasterizeForPrint(
  row: Record<string, string>,
  design: LabelDesign,
  logoDataUrl: string | null,
  device: { dpi: PrintDpi; direction: PrintDirection; printhead?: number; rotate90?: boolean },
): Promise<HTMLCanvasElement> {
  const { dpi, direction, printhead, rotate90 } = device;
  // 단색 프린터 — 레드 설정과 무관하게 흑백으로 그린다.
  const { svg, content } = buildLabelSVG(row, { ...design, colorMode: "mono" }, logoDataUrl, {
    dpi,
  });
  // 이 기기의 실제 글꼴 폭으로 다시 맞춘다 — 추정 폭(textLength) 강제는 대체 글꼴에서 글자를 찌그러뜨린다.
  // 라벨 글꼴을 먼저 싣는다 — 폭 측정과 래스터화가 같은 글꼴을 봐야 맞춘 폭이 맞는다.
  const fontCss = await labelFontCss(svg);
  const { canvas, ctx, pxW, pxH } = await renderCanvas(
    withEmbeddedFonts(refitTextToFonts(svg, measureText), fontCss),
    dpi,
  );
  const image = ctx.getImageData(0, 0, pxW, pxH);
  toMonochrome(image);
  ctx.putImageData(image, 0, 0);

  let work = canvas;
  let workImage = image;
  if (rotate90) {
    const rotated = rotatedCanvas(image);
    work = rotated.canvas;
    workImage = rotated.image;
  }

  const across = acrossHead(work.width, work.height, direction);
  const narrow = headTooNarrow(across, printhead, dpi);
  if (narrow) throw new Error(narrow);

  let out = work;
  let finalImage = workImage;
  if (printhead && printhead > 0 && across > printhead) {
    // 1px 넘칠 때 cropStart는 0이지만 폭은 여전히 줄여야 한다 — offset이 아니라 폭으로 판단한다.
    const offset = cropStart(across, printhead);
    const vertical = direction === "left";
    const cropped = document.createElement("canvas");
    cropped.width = vertical ? work.width : printhead;
    cropped.height = vertical ? printhead : work.height;
    const cctx = cropped.getContext("2d");
    if (!cctx) throw new Error("인쇄용 캔버스를 만들지 못했습니다.");
    cctx.drawImage(work, vertical ? 0 : -offset, vertical ? -offset : 0);
    out = cropped;
    finalImage = cctx.getImageData(0, 0, cropped.width, cropped.height);
  }

  const check = verifyQrPixels(finalImage, content);
  if (!check.ok) throw new Error(`${dpi}dpi 비트맵에서 QR이 읽히지 않아 인쇄를 멈췄습니다.`);
  return out;
}

/**
 * 라벨 한 장 인쇄. 연결이 없으면 transport로 연결한다(사용자 클릭 안에서 부를 것).
 * 인쇄는 한 번에 하나 — 진행 중에 또 부르면 거절한다.
 */
export async function printLabel(
  transport: Transport,
  row: Record<string, string>,
  design: LabelDesign,
  logoDataUrl: string | null,
  opts?: { rotate90?: boolean },
): Promise<void> {
  if (printing) throw new Error("이미 인쇄 중입니다.");
  printing = true;
  publish();
  try {
    const c = await connect(transport);
    publish();
    const lib = await loadLib();
    const meta = c.getModelMetadata();
    const taskName = c.getPrintTaskType();
    if (!meta || !taskName || !isSupportedDpi(meta.dpi)) {
      await dropClient(c);
      throw new Error("프린터 모델을 알아내지 못했습니다 — 다시 연결해 보세요.");
    }

    const canvas = await rasterizeForPrint(row, design, logoDataUrl, {
      dpi: meta.dpi,
      direction: meta.printDirection,
      printhead: c.getPrinterInfo().printheadWidth,
      rotate90: opts?.rotate90,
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
  } finally {
    printing = false;
    publish();
  }
}
