// Niimbot 연결 상태의 잠금 불변식 — 연결 끊기 중에는 인쇄와 같은 잠금을 잡아 닫히는 연결로 인쇄가 못 들어오고,
// 끝나면 연결 없음·잠금 해제로 돌아온다. 기기 대신 niimbluelib 클라이언트를 흉내 낸다.
import { expect, test, vi } from "vitest";

let releaseDisconnect: () => void = () => {};
const disconnect = vi.fn(
  () =>
    new Promise<void>((r) => {
      releaseDisconnect = r;
    }),
);

vi.mock("@mmote/niimbluelib", () => {
  class FakeClient {
    connected = false;
    async connect() {
      this.connected = true;
    }
    disconnect() {
      this.connected = false;
      return disconnect();
    }
    isConnected() {
      return this.connected;
    }
    getModelMetadata() {
      return { model: "B1_PRO", dpi: 300, printDirection: "left", printheadPixels: 384 };
    }
    getPrintTaskType() {
      return "B1";
    }
    on() {}
  }
  return { NiimbotSerialClient: FakeClient, NiimbotBluetoothClient: FakeClient };
});

const { disconnectPrinter, getPrinterSnapshot, printLabel } = await import("./niimbot");

test("연결 끊기 중엔 인쇄가 거절되고, 끝나면 연결 없음·잠금 해제로 돌아온다", async () => {
  // 연결만 맺는다 — 래스터화는 이 환경(DOM 없음)에서 실패하지만 연결은 캐시된다.
  await printLabel("usb", {}, { size: "40x20" } as never, null).catch(() => {});
  expect(getPrinterSnapshot()).toMatchObject({ transport: "usb", printing: false });

  const pending = disconnectPrinter();
  expect(getPrinterSnapshot().printing).toBe(true);
  await expect(printLabel("usb", {}, { size: "40x20" } as never, null)).rejects.toThrow(
    "이미 인쇄 중입니다.",
  );
  await disconnectPrinter(); // 겹친 끊기는 무시
  expect(disconnect).toHaveBeenCalledTimes(1);

  releaseDisconnect();
  await pending;
  expect(getPrinterSnapshot()).toMatchObject({ transport: null, model: null, printing: false });
});
