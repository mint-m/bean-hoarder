// 가짜 Niimbot B1 Pro(블루투스) — 폰 인쇄 e2e용. navigator.bluetooth 자리에 끼워 실제 niimbluelib이 보내는
// 패킷에 응답하고, 받은 행을 비트맵으로 되짚어 "프린터가 받은 라벨"의 QR을 읽게 한다. 실기기 출력을 대신하지는 않는다.
import type { Page } from "@playwright/test";
import jsQR from "jsqr";

export interface FakePrinterOptions {
  /** 인쇄 도중 연결이 끊기는 기기 — 비트맵 행을 이만큼 받으면 끊는다 */
  dropAfterRows?: number;
}

interface PrintedPage {
  rows: number;
  cols: number;
  /** 행마다 바이트 배열(MSB가 왼쪽 픽셀) */
  bitmap: number[][];
}

interface FakeState {
  chooserOpened: number;
  maxWrite: number;
  pages: PrintedPage[];
}

type FakeWindow = Window & { __niimbot: FakeState };

/** 페이지가 뜨기 전에 가짜 프린터를 심는다. 안드로이드 Chrome처럼 navigator.serial도 있는 상태로 둔다. */
export async function installFakeNiimbot(page: Page, options: FakePrinterOptions = {}): Promise<void> {
  await page.addInitScript((opts: FakePrinterOptions) => {
    const state: FakeState = { chooserOpened: 0, maxWrite: 0, pages: [] };
    (window as unknown as FakeWindow).__niimbot = state;

    const channel = Object.assign(new EventTarget(), {
      uuid: "bef8d6c9-9c21-4c9e-b632-bd58c1009f9f",
      properties: { notify: true, writeWithoutResponse: true },
      value: undefined as DataView | undefined,
      startNotifications: async () => channel,
      writeValueWithoutResponse: async (buf: ArrayBuffer) => {
        if (!connected) throw new DOMException("GATT Server is disconnected.", "NetworkError");
        state.maxWrite = Math.max(state.maxWrite, buf.byteLength);
        receive(new Uint8Array(buf.slice(0)));
      },
    });
    const service = {
      uuid: "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
      getCharacteristics: async () => [channel],
    };
    let connected = false;
    let bitmapRows = 0;
    const server = {
      connect: async () => {
        connected = true;
        return server;
      },
      disconnect: () => {
        if (!connected) return;
        connected = false;
        device.dispatchEvent(new Event("gattserverdisconnected"));
      },
      getPrimaryServices: async () => [service],
    };
    const device = Object.assign(new EventTarget(), { name: "B1 Pro-E2E", gatt: server });

    const u16 = (d: Uint8Array, i: number) => ((d[i] ?? 0) << 8) | (d[i + 1] ?? 0);
    function reply(cmd: number, data: number[]) {
      const sum = data.reduce((a, b) => a ^ b, cmd ^ data.length);
      const bytes = new Uint8Array([0x55, 0x55, cmd, data.length, ...data, sum, 0xaa, 0xaa]);
      setTimeout(() => {
        channel.value = new DataView(bytes.buffer);
        channel.dispatchEvent(new Event("characteristicvaluechanged"));
      }, 1);
    }
    function putRow(pos: number, repeats: number, row: number[]) {
      const current = state.pages.at(-1);
      for (let r = 0; current && r < repeats; r++) current.bitmap[pos + r] = row;
      bitmapRows += 1;
      if (opts.dropAfterRows && bitmapRows >= opts.dropAfterRows) server.disconnect();
    }

    function receive(raw: Uint8Array) {
      const bytes = raw[0] === 0x03 ? raw.subarray(1) : raw; // 연결 패킷만 0x03이 앞에 붙는다
      const cmd = bytes[2] ?? 0;
      const d = bytes.subarray(4, 4 + (bytes[3] ?? 0));
      const cols = state.pages.at(-1)?.cols ?? 0;
      if (cmd === 0xc1) return reply(0xc2, [3]);
      if (cmd === 0xa5) return reply(0xb5, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 2]); // 프로토콜 5
      if (cmd === 0x40 && d[0] === 8) return reply(0x48, [0x10, 0x01]); // 모델 4097 = B1 Pro
      if (cmd === 0xdc && d[0] === 3) return reply(0xdf, [1, 0, 1, 0, 0x02, 0x38, 2, 0, 1, 0]); // 헤드 568px
      if (cmd === 0xdc && d[0] === 4) return reply(0xd9, [0, 0, 4, 25, 0, 0, 0, 0, 0]);
      if (cmd === 0xdc) return; // 인쇄 끝의 heartbeat는 응답을 기다리지 않는다
      if (cmd === 0x1a) return reply(0x1b, [0]); // RFID 없는(비정품) 라벨
      if (cmd === 0x23) return reply(0x33, [1]);
      if (cmd === 0x21) return reply(0x31, [1]);
      if (cmd === 0x01) return reply(0x02, [1]);
      if (cmd === 0x13) {
        state.pages.push({ rows: u16(d, 0), cols: u16(d, 2), bitmap: [] });
        return reply(0x14, [1]);
      }
      if (cmd === 0x84) return putRow(u16(d, 0), d[2] ?? 1, new Array(cols / 8).fill(0));
      if (cmd === 0x85) return putRow(u16(d, 0), d[5] ?? 1, [...d.subarray(6)]);
      if (cmd === 0x83) {
        const row = new Array(cols / 8).fill(0);
        for (let i = 6; i < d.length; i += 2) row[u16(d, i) >> 3] |= 0x80 >> (u16(d, i) & 7);
        return putRow(u16(d, 0), d[5] ?? 1, row);
      }
      if (cmd === 0xe3) return reply(0xe4, [1]);
      if (cmd === 0xa3) return reply(0xb3, [0, 1, 100, 100]);
      if (cmd === 0xf3) return reply(0xf4, [1]);
      return reply(0x00, [0]); // 지원하지 않는 요청
    }

    // 실제 Chrome과 같은 조건 — 버튼을 누른 효력이 남아 있을 때만 선택 창을 연다
    const requireGesture = () => {
      if (!navigator.userActivation.isActive)
        throw new DOMException(
          "Must be handling a user gesture to show a permission request.",
          "SecurityError",
        );
    };
    Object.defineProperty(navigator, "bluetooth", {
      configurable: true,
      value: {
        requestDevice: async () => {
          requireGesture();
          state.chooserOpened += 1;
          return device;
        },
      },
    });
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: {
        requestPort: async () => {
          throw new DOMException("No port selected by the user.", "NotFoundError");
        },
      },
    });
  }, options);
}

export const fakeState = (page: Page): Promise<FakeState> =>
  page.evaluate(() => (window as unknown as FakeWindow).__niimbot);

/** 프린터가 받은 비트맵의 QR을 읽는다 — 못 읽으면 null. 둘레에는 흰 여백을 둔다(라벨 밖은 흰 종이다). */
export function decodePrinted(page: PrintedPage): string | null {
  const pad = 24;
  const [w, h] = [page.cols + pad * 2, page.rows + pad * 2];
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < page.rows; y++)
    for (let x = 0; x < page.cols; x++)
      if (((page.bitmap[y]?.[x >> 3] ?? 0) >> (7 - (x & 7))) & 1)
        rgba.fill(0, ((y + pad) * w + x + pad) * 4, ((y + pad) * w + x + pad) * 4 + 3);
  return jsQR(rgba, w, h)?.data ?? null;
}
